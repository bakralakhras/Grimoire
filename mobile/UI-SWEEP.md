# Mobile UI sweep — 28 October 2026

Reviewed the existing `mobile-sanctum-ui` working tree and kept its Nocturne and
Ethereal visual styles, desktop-owned appearance, and Expo SDK 57.

## Changes

- Library headings, account controls, search, and sync notices now scroll with
  the collection. Small screens and an open keyboard retain usable space.
  Cover columns use the measured list width and expand on tablets.
- The mini-player occupies its own row above navigation. Its open and playback
  buttons are separate touch targets, with buffering and retry states. Home's
  resume cards and mini-player open the reader/player directly.
- Library screens subscribe to the stable audio loading action separately from
  the playback clock. Chapter lists in the audio player are virtualized.
- Audio seeking supports dragging, previews the time locally, and performs one
  seek on release. It clamps positions, supports accessibility adjustments,
  cancels interrupted gestures, and ignores input until audio is loaded.
- Player sheets have a visible close control, bounded width, scrollable
  contents, selected states, and safe-area padding. First/last chapter controls
  disable correctly. Player artwork scales down on short screens.
- Buttons share consistent press feedback. Playback controls have larger touch
  targets, clearer labels, visible loading states, and readable skip amounts.
- Home and sign-in backgrounds have stronger text contrast. Artwork keeps an
  intentional fallback during loading and after failure, including detail and
  resume views. Home's wordmark adapts to narrow widths. Detail actions,
  progress, and pending-content copy are clearer.
- Sign-in supports email-to-password keyboard navigation, larger text, and a
  bounded tablet form. Recovery failures release the busy state and remain
  retryable. Switching auth modes is disabled during a request.
- Android Back dismisses focused account/reconnect screens and a panel-reader
  chapter list before leaving. Detail screens have a fallback when opened
  without navigation history. Home's phrase timer stops while unfocused.

## Validation

- TypeScript and ESLint.
- Android production export to `.expo/ui-sweep/android`.
- 48 rendered previews: Home, library, audio detail, book detail, sign-in, and
  audio player at 320, 390, 768, and 1024 pixels in both themes.
- 12 additional previews with simulated 160% text and a 34-pixel bottom inset.
- Browser interactions: search/no results/clear/whitespace, account scrolling,
  mini-player routing and independent playback/retry, chapter bounds, drag
  seeking, speed selection, all four player sheets, sign-in validation,
  password visibility, keyboard focus, and recovery failures. Empty, loading,
  offline, buffering, and audio-error states were also exercised.
- Actual `AudioPlaybackProvider` with mocked native services: ten clock updates
  rendered its clock consumer ten times and its library-action consumer zero
  additional times.
- Existing checks passed: `smoke-mobile-audio`, `smoke-mobile-reader`,
  `smoke-mobile-panels`, `test-mobile-library-presentation`,
  `test-mobile-audio-runtime`, `test-mobile-port-sync`,
  `test-mobile-progress-queue`, and `test-mobile-desktop-authority`.

Local preview harnesses, screenshots, interaction checks, and a snapshot of the
files before this sweep are under `.expo/ui-sweep`. Browser previews use sample
libraries and mocked sessions, media, and cloud services. Physical Android
playback, keyboard resizing, TalkBack, and system navigation still need a device
check; an Android bundle and browser previews do not establish those results.
