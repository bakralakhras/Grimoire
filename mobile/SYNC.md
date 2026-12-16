# Desktop is authoritative

Desktop owns library membership, title, creator, description, artwork slots,
publications and chapter structure. Phone controls remain limited to consuming
content and saving reading/listening progress and bookmarks.

Desktop observes saved edits and file changes in a persistent, account-scoped
`desktop-mirror.json` journal. Edits retry after connection failures and app
restarts. Changes made during an upload stay pending. Explicit removal and
metadata operations are ordered per title, so an older add cannot overtake a
removal. Progress and stale queued operations cannot restore removed titles.

Files publish to content-hashed object paths. A complete set of files and units
activates through `sanctum_commit_desktop_media` in one database transaction.
Phone uses that manifest, ignores staged/obsolete assets and invalidates cached
content when its revision changes. Missing desktop source files leave sync
pending rather than activating a partial replacement. Superseded asset database
references are pruned; original object-storage files are retained.

Desktop deletes previously observed IDs, not every cloud ID absent from a local
installation. This protects existing libraries when opening a partial desktop
profile. Historical removals made before this journal existed cannot be inferred
from a different machine's files.

Phone listens for library, media, unit, artwork, asset and progress changes.
It also refreshes on foreground/navigation, pull-to-refresh, reconnect and a
15-second foreground fallback. Large collections use bounded ID batches and
paginated reads. Concurrent screen requests share one pull. A second membership
check rejects mixed snapshots when desktop edits arrive during a fetch.

Successful snapshots update open details and the mini-player too. Deleting an
active title stops its player/reader. Replacing its files or chapter structure
exits the old reading session; metadata-only refreshes preserve playback/pause
and the open EPUB. Progress carries a content revision, so an old phone session
cannot overwrite positions for newly split or replaced content. Progress remains
timestamp-based between devices for the same content revision. First adoption
of the manifest protocol preserves legacy saved positions; explicit desktop
chapter splits reset their position only once after the new structure activates.

## Deployment and verification

Applied `supabase/migrations/20261024105218_desktop_authoritative_sync.sql` to
the Sanctum project, followed by
`supabase/migrations/20261024111459_preserve_initial_desktop_progress.sql`. The new RPC uses invoker permissions and existing RLS;
anonymous execution is revoked. Media and unit tables join the existing Realtime
publication. No production library was reconciled from this environment's
partial desktop profile.

Live rollback-only database assertions verified atomic chapter replacement,
obsolete asset removal, rejection of stale revision progress, and deletion
protection. Test rows were rolled back and their absence verified. Security
advisors report no new findings; the pre-existing Auth setting for
[leaked password protection](https://supabase.com/docs/guides/auth/password-security#password-strength-and-leaked-password-protection)
is still disabled.

Local regressions:

- `node scripts/test-desktop-mirror.js`
- `node scripts/test-desktop-asset-revisions.js`
- `node scripts/test-mobile-desktop-authority.js` — includes 1,201 audio parts and 151 titles
- `node scripts/smoke-cross-device-sync.js`
- `node scripts/test-mobile-progress-queue.js`
- `node scripts/test-mobile-asset-urls.js`
- `node scripts/smoke-library-options.js`
- `node scripts/smoke-media-isolation.js`
- EPUB/CBZ/audio smoke tests, mobile typecheck/lint and Android export

Restart desktop and reload Expo Go to activate the updated clients. Keep desktop
open while its pending source files publish. Offline phones retain their last
successful snapshot until they reconnect. Physical-phone end-to-end verification
with the user's actual desktop library is still required.

## Final sync validation — 2 December 2026

`npm run test:sync` runs 15 combined desktop/mobile regressions, including native
Electron IPC and on-disk persistence in an isolated profile. The round-trip
check executes the actual mobile retry queue and the desktop `sync:pull` handler,
including streamed-part/chapter position conversion, bookmarks, playback speed,
offline retry, timestamp conflicts, revision rejection and 1,201-row pagination.

Audio publication now measures part durations and publishes chapter offsets.
Timing metadata keeps the existing content revision stable. Older fifteen-minute
publications retain their original nominal offsets until republished; newly
published timing uses measured durations. Both clients must be reloaded to use
the updated resume conversion.

The authenticated live check loaded 15 active library entries, merged five
audiobook progress records into an isolated desktop copy, and signed all 241
audio parts across five phone audiobooks. Audio and desktop wallpaper byte-range
requests returned HTTP 206. Rollback-only hosted checks passed authenticated
progress writes, stale-timestamp and revision rejection, atomic manifest changes,
account isolation and removed-title protection. No test media remained; library,
progress and asset counts were unchanged. Physical-device playback is a separate
check from these application/data tests.

The older `smoke-audiobook-desktop.js` expects carousel elements absent from this
branch. Its full UI assertions require an update; sync acceptance uses the
targeted native `smoke-desktop-pull.js` plus the live checks above.

## Full phone collection — 2 December 2026

Phone 1.0.3 restores the whole reading/listening collection to Home, Library,
Search and Settings. All formats is the default. Books & light novels (EPUB),
Manhwa & manga (CBZ chapters), and Audiobooks have dedicated filters and shelves.
Books and panel series open their existing readers; both have resume actions and
save their positions through the shared progress queue. EPUB CFI-only positions
also count as started. Pending titles stay visible with a disabled reading action.
Unchanged cached CBZ chapter URLs survive a signing outage; replacement revisions
cannot reuse the previous chapter URLs.

The live account loaded all 15 titles: four books, six manhwa and five audiobooks.
Three published EPUB files, the audio sample and wallpaper returned HTTP 206;
all 241 audio parts were signed. The six manhwa entries currently have no
published chapter files, so their phone entries wait for downloaded chapters to
be published from desktop. No user library content was changed by validation.

Validation: 14/14 sync checks, the real EPUB and CBZ reader-document tests,
mobile typecheck/lint, Android export, and 48 mocked responsive phone/tablet
previews passed. Interactive previews covered cross-format visibility, combined
format/status filters, search, reader launch/resume, progress callbacks, pending
content, optional sign-in and wallpaper. Cloud and native reader bridges were
mocked in UI previews; live file checks and reader-document tests were separate.
Install a new 1.0.3 APK, or reload the current Expo Go development session, to use
the restored collection. A physical-phone playback/reading check remains separate.

## Local Android APK — 2 December 2026

Built the standalone 1.0.3 APK (Android version code 4) on Windows, without
the EAS build queue. The successful build used Java 21, the Android SDK, CMake
3.31.6/Ninja 1.12.1, Windows long-path support, and the verified short-path source
copy at `C:\sa`. The helper selects the newer CMake for local Windows builds.

Verified `com.sanctum.archive`, ARM64/ARMv7 libraries, release/non-debuggable
manifest, embedded full-library JS and public client config, background audio
service, existing EAS signing certificate, and 16 KB native-library ZIP alignment.
The APK is 64,587,489 bytes. Signing files and passwords are absent from its
payload. An HTTP download and resumed range request passed; the complete
download's SHA-256 matched the built APK. Physical-phone installation remains
a separate check.

## Desktop collection restore — 2 December 2026

Desktop 1.0.8 adds the missing normalized-library pull. Earlier desktop builds
merged positions/artwork into records already on that computer, leaving a fresh
desktop empty even while Android displayed the cloud collection. Pull now loads
the bounded, paginated asset/unit manifests, restores books/light novels, audio
and manhwa, and checks that membership/revisions did not change during the pull.
The active SDK account must match the desktop account; expired/anonymous sessions
cannot replace the cached collection with an empty result.

Remote restorations are adopted as already published in the desktop mirror.
Their cached files cannot publish an empty manifest over the account's active
media. New downloads in a restored manhwa series preserve existing published
chapters. Account-scoped EPUB/CBZ files cache on open; streamed audio parts are
joined into the original logical chapter, preserving its desktop resume timeline.
Desktop refreshes while visible every 15 seconds and on focus/reconnection.
Refreshed sign-in tokens are persisted for subsequent app launches.

Desktop 1.0.9 also resolves equal-timestamp legacy progress in favor of the
normalized chapter timeline. A cached part-relative position from an older phone
save can therefore be corrected without inventing a newer save time. Genuinely
newer desktop progress still wins. Both the roundtrip and native IPC regressions
cover a legacy value and normalized chapter value for the same save.

Validation: 15/15 regressions, including native Electron IPC hydration and
expired-session cache preservation, plus a read-only production snapshot restore
with exactly the same 15 IDs (four books, five audiobooks, six manhwa), 241 audio
parts and three EPUBs. The cache regression uses actual FFmpeg output to verify
joined audio. A fresh user sign-in restored all 15 titles in the installed app.
The real Empire of Silence EPUB opened in the reader, and a signed Psychology
of Money audio part downloaded and decoded as 625.78 seconds of AAC. Live checks
compare exact account membership, saved CFI/chapter positions, and mirror state.
After installing 1.0.9 and reopening with the retained session, the production
check matched all 15 IDs and all seven available progress records exactly, with
no pending mirror operations. The previously stale Way of Kings save corrected
from 7.185 to 907.185 seconds on the original chapter timeline. Installed source
hashes match the packaged and tested code. The app reports Library synced.
Titles without published source files remain listed; a synced catalog entry does
not imply that its EPUB, audio or manhwa chapters have already been uploaded.

## Offline startup and sign-in

The last successfully signed-in account has a separate, project-scoped local
cache pointer containing only its ID and email. Opening the app restores this
pointer immediately; it never waits for a token refresh or saves a password.
Existing SDK sessions migrate their cache pointer before SDK initialization.

Expired or rejected cloud credentials keep local reading available and offer
**Account → Sign in again**. Actual cloud queries still require an authenticated
SDK session for the matching account. Anonymous or account-mismatched empty
responses cannot erase the cached library or desktop appearance. Cloud sign-in
and token refresh trigger another library/appearance refresh.

Explicit sign-out immediately persists a signed-out marker. A late token refresh
or offline restart cannot undo it. First-time sign-in, creating an account, and
signing back in after explicit sign-out require internet. Successfully downloaded
files remain usable while reconnecting; content not yet downloaded needs internet.

Requests have cancellation/deadline handling and library refresh stops showing
an endless spinner while the saved collection remains accessible. Regression:
`node scripts/test-mobile-offline-login.js` covers offline startup with a hanging
SDK request, expiry, failed reauthentication, logout/restart, late refresh,
account switching, malformed storage and request cancellation. The mobile
desktop-authority regression also covers anonymous empty responses and a
temporary file-signing outage.
