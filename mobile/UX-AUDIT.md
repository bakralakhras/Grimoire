# Mobile UX review — 24 October 2026

## Changes

- Simplified the library header, increased search text and small control targets, and centered tablet cover grids.
- Unified reading/listening progress and availability labels across covers, rows, and Home. Unopened titles no longer show artificial progress. Books show reading percentage instead of an unreliable chapter number.
- Added intentional fallbacks for missing or failed artwork. Reduced cover shading and oversized cover rounding.
- Moved the reading action above the description. Unpublished audio cannot launch an empty player and explains how to finish desktop sync.
- Added Home loading/empty states and immediate account-scoped cached library hydration during sync. Refresh retains existing titles.
- Fixed audio detail safe-area layout and mini-player offsets. Android Back now closes reader surfaces; audio sheets close before their player.
- Made sign-in content scroll with the keyboard, increased input text, guarded duplicate submissions, and handled connection failures.
- Added screen-reader labels and adjustable seek actions. Signing out from the library returns to sign-in.

## Verification

- Rendered the actual Home, authentication, library, book detail and audio detail components using isolated sample data: 320, 390 and 768 pixel widths, both themes (30 previews). No horizontal overflow; no browser exceptions in the initial screen pass.
- Exercised title search, no matches, clearing search, list view, audio search without an unrelated continue card, empty collection, account panel, offline warning, password visibility, recovery mode, create-account mode and empty sign-in validation.
- EPUB browser test: publication rendering, progress, contents, reader settings and bookmarks.
- CBZ browser test: numeric page order, saved-position resume, scrolling progress, non-image exclusion and invalid archives.
- Audio contract test; progress queue tests for offline retention, reconnect and account isolation; signed media batching/error tests; desktop appearance and queue regression tests.
- TypeScript, ESLint and Android production export.

## Limits and remaining device checks

Browser UI previews use mocked session/library/playback services. They do not establish live sign-in, cloud media access or native playback correctness. The complete Expo web export is not configured for SQLite WASM; previews use an isolated harness rather than altering Android dependencies.

No Android emulator/device was connected. Still check Expo Go on a physical phone: keyboard resizing, system Back, gesture navigation insets, TalkBack, Bluetooth/lock-screen audio, interruption by calls, large real publications, expired media URLs, airplane-mode playback and live desktop-to-phone updates. No cloud records were changed during this review.

Preview artifacts and harness are under `.expo/ux-preview` and `.expo/review-ui.cjs`; Android export is under `.expo/ux-audit-android`.
