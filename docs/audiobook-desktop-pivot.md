# Audiobook-first desktop pivot

Sanctum is being developed and approved on Windows first. Android work resumes only after the desktop experience is accepted.

## Preservation points

- Former multimedia application: branch `archive/multimedia-sanctum-2026-09`, tag `multimedia-sanctum-2026-09`, commit `9ec46b3`.
- Initial Android audiobook prototype: branch `prototype/android-audiobook-initial`, commit `afb34f2`.
- Active desktop work: branch `audiobook-desktop`.

No book, EPUB, manhwa, cover, progress, account, or cloud-storage records should be deleted during the pivot. The desktop interface filters the active product to audiobooks while the historical application remains recoverable through Git.

## Desktop acceptance sequence

1. Audiobook-only Home, Library, Search, Settings, mini-player, and full player.
2. Verify folder import, metadata, chapter ordering, cover editing, resume, speed, sleep timer, markers, and offline playback.
3. Refine the Audible-inspired layout and interactions in both Nocturne and Ethereal themes.
4. Add missing desktop capabilities such as listening history, end-of-chapter timer, and storage management.
5. After approval, port the accepted information architecture and behavior to Android.
