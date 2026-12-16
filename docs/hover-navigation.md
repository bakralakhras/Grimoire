# Full-window hover header (desktop 1.0.6)

The entire window header is hidden at rest, including the black strip, navigation, minimize, maximize, and close. Moving into the top twelve pixels reveals the complete header as one overlay. It stays open while the pointer is on the header and hides 220 ms after leaving, with a short slide/fade. Clicking a navigation button does not pin the header through retained mouse focus. Window controls occupy their own 28-pixel row above navigation.

Tabbing into the reveal button or header exposes the controls. F6 focuses the first navigation button, and Escape dismisses the header. F6 does not move focus behind an open dialog. The reveal button supports keyboard activation and tapping, and announces its expanded state. Readers and authentication continue to suppress main navigation; window controls remain available by hovering or F6 unless that view already explicitly hides its title bar. Reduced-motion settings remove the transition.

The title bar is no longer part of document layout. Libraries and custom artwork fill the entire window, including the former title-bar area. Revealing the header does not reflow the library, resize a custom wallpaper, or change the background editor's framing. Original image files and saved image positions are preserved.

Run `npm run test:navigation` for full-header visibility, actual maximize/restore/minimize, close IPC, pointer exit after a click, keyboard/F6/Escape, dialog focus, zero reserved space, stable background geometry, reduced motion, and reader window controls. Run GUI smoke scripts sequentially because opening multiple native windows can interrupt focus-dependent pointer holds. The background and Manhwa smoke suites also cover the changed shell. The same tests can target a packaged executable through `SANCTUM_TEST_EXECUTABLE`, using isolated temporary profiles.

Version 1.0.6 retains the stable Windows installer identity and upgrades previous registered Sanctum installations in place while preserving user data.
