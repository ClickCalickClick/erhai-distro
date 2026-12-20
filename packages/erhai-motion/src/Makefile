# SPDX-License-Identifier: GPL-2.0-only
PKG_CONFIG ?= pkg-config
CFLAGS ?= -O2
CFLAGS += -Wall -Wextra -Wno-unused-parameter $(shell $(PKG_CONFIG) --cflags libssc glib-2.0)
LDLIBS += $(shell $(PKG_CONFIG) --libs libssc glib-2.0) -lm

erhai-motion: erhai-motion.c

install: erhai-motion
	install -D -m 0755 erhai-motion $(DESTDIR)/usr/libexec/erhai-motion

clean:
	rm -f erhai-motion

.PHONY: install clean
