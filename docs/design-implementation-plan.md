# Sanctum design implementation

Direction: refined Nocturne (charcoal, warm ivory, oxblood, restrained brass), with a complete Porcelain/Ethereal alternative. Preserve the botanical identity. Verdigris is a future optional theme, not a third palette in this implementation.

## Work plan

- [x] Shared desktop palette, readable typography, complete light dialogs and Manhwa, visible compact search, consistent modal focus/Escape, reduced motion.
- [x] Direct navigation, appearance/preferences, cross-library search, continue area and optional last-library startup.
- [x] Cover/list/shelf browsing, readable titles, sort/status/favorite/collection filtering, explicit open actions, actionable empty states.
- [x] EPUB metadata preview, drag/drop and multiple-file import.
- [x] Persistent desktop mini-player, explicit resume actions, no forced maximization.
- [x] Desktop EPUB width/spread/progress controls and progressive advanced search.
- [x] Manhwa start/resume, chapter order, download-range panel and clear cleanup labels.
- [x] Clear sync/offline states and recovery actions.
- [x] Android cover/list library, bottom navigation, readable labels, accurate continue history and direct playback.
- [x] Android EPUB appearance, contents, bookmarks, progress and cached reader assets.
- [x] Accurate mobile availability and recoverable empty/error states.
- [x] Account recovery, password visibility and explicit labels on desktop and Android.
- [x] Isolated desktop interaction checks, screenshots, Android typecheck/lint/export, and appropriate existing smoke checks.

## Verification scope

Use isolated desktop profiles and generated sample publications/audio; do not alter the user's library. Validate keyboard navigation, theme persistence, compact layouts, filtering, resume, EPUB controls, and available/unavailable states. Native Android visual verification requires an emulator or device; distinguish build/static checks from device testing.

## Existing workspace

The implementation starts with user changes already present in main.js, preload.js, desktop markup/styles/renderer, several smoke scripts, package files, mobile data and app configuration, and icon assets. Preserve those changes.

## Completed verification

- `node scripts/smoke-design.js`: 72 assertions passed with generated EPUB/audio/Manhwa fixtures in an isolated profile. Covers browsing, search, collections, favorites, keyboard dialogs, themes, compact home rhythm and header, the Panels home state, persisted reader controls, focus-mode progress visibility, consistent Gallery/List audiobook covers, audio continuity, metadata/cover extraction, batch imports and the mobile reader with network requests blocked.
- Home overlap regression: the hero, continue panel and Archive entry now share a scrolling vertical flow. Verified separation and entry-button reachability at 960×640, 1280×820, 1748×1026 and 1920×1080, in both themes with one and three history cards. Reviewed compact and large screenshots. Short windows scroll the content column instead of allowing the sections to overlap.
- `node scripts/smoke-auth-entry.js`: direct library entry without a login, signup, recovery, or sign-out surface passed.
- `node scripts/smoke-gateway-theme.js`: both theme transitions and reload persistence passed.
- Android: `npm run typecheck`, `npm run lint`, and `npm run export:android` passed on Expo SDK 54.
- Syntax and whitespace checks passed for changed code.

## Practical limits and maintenance

Native Android layout, touch targets, playback and screen-reader behavior still need a device/emulator pass. The mobile EPUB engine was exercised in Chromium with networking disabled; this does not replace native WebView testing.

Password recovery uses a separate temporary Supabase session: send a reset email, copy its unopened reset link into the app, and choose a new password. Live delivery and successful account recovery were not tested against a real account. Templates must provide a recovery link containing a token or token_hash. Existing library sessions are not replaced by the recovery flow.

Offline mobile reading progress and bookmarks are retained locally. Bookmarks are device-local; progress upload uses the existing online progress path. Manhwa reading remains desktop-only, and Android now explains that limitation directly.

Regenerate `mobile/src/reader/runtime.ts` with `node scripts/bundle-mobile-reader.js` after updating `src/vendor`. Vendor licenses remain embedded. Existing user edits were preserved; nothing was committed, published or deployed.
