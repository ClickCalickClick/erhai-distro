// SPDX-License-Identifier: GPL-2.0-only
// Bypass charging toggle in the quick settings: battery charging is held
// off and a connected charger powers the tablet directly.

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';

import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';
import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {QuickToggle, SystemIndicator} from 'resource:///org/gnome/shell/ui/quickSettings.js';

const PATH = '/sys/class/power_supply/qcom-battmgr-bat/charge_behaviour';
const ICON = 'battery-full-charging-symbolic';

const UPOWER = 'org.freedesktop.UPower';
const UPOWER_PATH = '/org/freedesktop/UPower';
const CHARGING = 1; // UPower's state for a charging battery

function bypassActive(file) {
    try {
        const [, data] = file.load_contents(null);
        // The selected behaviour is shown in brackets.
        return new TextDecoder().decode(data).includes('[inhibit-charge]');
    } catch (e) {
        return false;
    }
}

function setBypass(file, on) {
    try {
        // sysfs attributes take a plain write; no temporary file.
        const s = file.append_to(Gio.FileCreateFlags.NONE, null);
        s.write_all(new TextEncoder().encode(on ? 'inhibit-charge' : 'auto'), null);
        s.close(null);
    } catch (e) {
        console.warn(`bypass-charging: ${e.message}`);
    }
}

// Read UPower's properties from the proxy's cache, which follows its signals,
// so that the shell never waits for the battery firmware.
class ChargeLimit {
    constructor() {
        this._cancellable = new Gio.Cancellable();
        this._watch('_manager', UPOWER_PATH, UPOWER);
        this._watch('_battery', `${UPOWER_PATH}/devices/battery_qcom_battmgr_bat`,
            `${UPOWER}.Device`);
    }

    _watch(name, path, iface) {
        Gio.DBusProxy.new_for_bus(Gio.BusType.SYSTEM, Gio.DBusProxyFlags.NONE,
            null, UPOWER, path, iface, this._cancellable, (_, result) => {
                try {
                    this[name] = Gio.DBusProxy.new_for_bus_finish(result);
                } catch (e) {
                    if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                        console.warn(`bypass-charging: ${e.message}`);
                }
            });
    }

    // The limit that holds off charging now, in percent, or 0.
    get holding() {
        const get = (proxy, name) => proxy?.get_cached_property(name)?.deepUnpack();
        const held = get(this._manager, 'OnBattery') === false &&
            get(this._battery, 'ChargeThresholdEnabled') === true &&
            get(this._battery, 'State') !== CHARGING &&
            get(this._battery, 'Percentage') >= get(this._battery, 'ChargeStartThreshold');
        return held ? get(this._battery, 'ChargeEndThreshold') : 0;
    }

    destroy() {
        this._cancellable.cancel();
        this._manager = this._battery = null;
    }
}

const BypassToggle = GObject.registerClass(
class BypassToggle extends QuickToggle {
    _init(file, limit) {
        super._init({
            title: 'Bypass Charging',
            iconName: ICON,
            toggleMode: true,
        });
        this._file = file;
        this._limit = limit;
        this.checked = bypassActive(file);
        this._describe();
        this.connect('notify::checked', () => {
            if (this.checked !== bypassActive(this._file))
                setBypass(this._file, this.checked);
            this._describe();
        });
    }

    _describe() {
        const limit = this._limit.holding;
        if (this.checked)
            this.subtitle = 'Battery not charged';
        else
            this.subtitle = limit ? `Held at ${limit}% limit` : 'Charging allowed';
    }

    sync() {
        this.checked = bypassActive(this._file);
        this._describe();
    }
});

const BypassIndicator = GObject.registerClass(
class BypassIndicator extends SystemIndicator {
    _init(file, limit) {
        super._init();
        this._indicator = this._addIndicator();
        this._indicator.iconName = ICON;
        this.toggle = new BypassToggle(file, limit);
        this.toggle.bind_property('checked', this._indicator, 'visible',
            GObject.BindingFlags.SYNC_CREATE);
        this.quickSettingsItems.push(this.toggle);
    }
});

export default class BypassChargingExtension extends Extension {
    enable() {
        this._file = Gio.File.new_for_path(PATH);
        if (!this._file.query_exists(null))
            return;
        this._limit = new ChargeLimit();
        this._indicator = new BypassIndicator(this._file, this._limit);
        Main.panel.statusArea.quickSettings.addExternalIndicator(this._indicator);
        // Follow a change made elsewhere, such as from a terminal.
        this._poll = GLib.timeout_add_seconds(GLib.PRIORITY_LOW, 5, () => {
            this._indicator.toggle.sync();
            return GLib.SOURCE_CONTINUE;
        });
    }

    disable() {
        if (this._poll) {
            GLib.source_remove(this._poll);
            this._poll = 0;
        }
        if (!this._indicator)
            return;
        // Bypass stays as set across the session lock, like charge limits.
        this._indicator.quickSettingsItems.forEach(i => i.destroy());
        this._indicator.destroy();
        this._indicator = null;
        this._limit.destroy();
        this._limit = null;
    }
}
