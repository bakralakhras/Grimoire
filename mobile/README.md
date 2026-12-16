# Sanctum for Android

The reading and listening companion to Sanctum desktop. Books, light novels,
manhwa, manga, and audiobooks share Home, Library, Search, and Settings, with a
persistent audio mini-player. Home offers continue reading and listening,
recent additions, favorites, and shelves for each format. Library and Search
start with all formats and offer Books & light novels, Manhwa & manga, and
Audiobooks filters. Status, favorites, sorting, cover and list views work across
the collection. Search matches title and author together.
Importing, uploading, editing library metadata, and changing appearance stay on
desktop. Books and light novels use the EPUB reader; manhwa and manga use the
scrolling CBZ panel reader. Light novels imported or downloaded as EPUBs appear
under Books & light novels, using the same desktop publication and saved CFI.

While reading a book or light novel, pinch the text or use the A− / A+ buttons
to change its size. Aa offers the full 75–400% range and line spacing. Text size
is saved separately for each title and also works in distraction-free reading.
EPUB downloads refresh their private links when needed, show byte progress,
and reject incomplete files. Downloaded EPUBs open directly from private device
storage, including offline and for long novels such as Reverend Insanity.

The app opens without a sign-in gate. Connect the desktop account under
Settings → Device sync to bring its library to the phone. Saved accounts open
their cached library immediately, including when offline. Account connection,
reconnection, sync status, and disconnect controls live in Settings.

## Sync behavior

- Desktop publishes its active Nocturne/Ethereal theme, image palette, and a
  phone-sized background derivative. Original desktop files stay untouched.
- The wallpaper continues behind Home, Library, Search, Settings, audiobook
  details, the full player, and account connection. Home reserves open space for
  the image, library/search fade into a quiet reading surface, and the player
  frames its cover above the controls. Crops use the desktop focal point as their
  base, with a small player offset to reveal more image around the cover.
  A bundled theme background appears while no desktop image is available or if
  the image cannot load.
- Mobile watches account changes through Realtime, refreshes when returning to
  the foreground, and polls the library every 15 seconds while focused as a fallback.
- Reading and listening positions sync both ways with timestamp conflict handling.
  Progress is queued on device before sending, and retried after reconnection.
- Cached libraries and the last desktop appearance remain available offline.
  Changes cannot reach another device until both have connected to the cloud.
- Desktop publishes EPUB books/light novels, downloaded CBZ chapters, and local
  audiobook chapters in streamable parts.
  Missing source files remain pending rather than being reported as synced.
- Library metadata can arrive before media files. Settings shows how many titles
  have content available; signing errors appear in the library instead of
  silently hiding covers. Long audiobook URL requests are batched in groups of 100.

Connect the same account in both apps and keep desktop open for its initial
publication. Audio parts cache as you listen; only saved parts can play offline.
Opened EPUBs and manhwa chapters are saved for offline reading. Undownloaded
desktop chapters and titles still awaiting file publication remain pending.
Title details offer Download for offline, Remove download, and Delete everywhere.
Remove download frees this phone's files while retaining the shared title.
Delete everywhere persists offline, removes downloaded copies and queued
progress, and deletes cloud files through the authenticated s3-media-delete
function. Desktop applies phone deletions on its next sync. A paused player
adopts newer shared listening positions; active playback keeps its current
session until paused or reopened.
Android Expo Go disables background playback and lock-screen controls. These
features require an installed Android build with the configured audio service.

## Run

### Install the standalone Android app

The `preview` profile in `eas.json` produces an installable APK with the public
client configuration included. It runs independently of Expo Go and Metro, with
the configured background playback service and lock-screen controls.

From `mobile`, sign in to your Expo account and build:

```powershell
npx --yes eas-cli@latest login
npx --yes eas-cli@latest build --platform android --profile preview
```

If Git is unavailable, set `$env:EAS_NO_VCS = '1'` before the build command.
On the first build, accept creation/linking of the Sanctum Expo project and let
Expo generate the Android keystore. Keep the same Expo project and signing key
for future updates. After the build finishes, open its install link on Android,
download the APK, and install it. Connect the desktop account under Settings.

### Build an APK locally on Windows

This computer has Java 21 and the Android SDK installed at `C:\Android\Sdk`.
The existing Expo Android keystore is downloaded locally, so signing matches
EAS builds. Credentials and keystores are excluded from Git and EAS uploads.
The local helper selects CMake 3.31.6 with Ninja 1.12.1; Windows long-path
support is enabled on this computer.

From `mobile`, run `npm run apk:local`. The helper regenerates native config,
embeds the app bundle, signs with the existing credentials, and writes
`dist/Sanctum-Android-<version>.apk`. It builds ARM64 and ARMv7 for phones and
does not use the EAS build queue. Local sideload builds skip shrinking.

Prefer a short Windows checkout path such as `C:\sa` for native compilation. This
machine's first build hit Ninja's path limit under the user-profile directory;
the verified local build is staged at `C:\sa`. When using a staged copy, set
`SANCTUM_CREDENTIALS_FILE` to the original private `credentials.json` path.
See [Expo's Windows path troubleshooting](https://docs.expo.dev/troubleshooting/windows-long-paths/)
for details of the CMake/Ninja setup.

On another Windows computer, install Java and the matching Android SDK first,
set `ANDROID_HOME`, and download the same signing credentials using
`eas credentials -p android` → `credentials.json` → Download credentials.
Keep the private credentials and keystore for future updates.

For transfer over the same Wi-Fi, `npm run apk:share` prints a private-address
download URL and serves only that APK for one hour. Its temporary Windows
firewall rule allows the local subnet and is removed when sharing ends.

### Preview with Expo Go

The project uses Expo SDK 58. Use Node.js 22.13+, 24.3+, or 26+ and
[Expo Go compatible with SDK 58](https://expo.dev/go?sdkVersion=58&platform=android&device=true),
or rebuild your Android development client after upgrading.

From the mobile directory, after configuring .env from .env.example:

    npm install
    npm start

Scan the Expo QR code on your phone. For LAN development, both devices need the
same network; account sync itself uses the internet.

After an SDK upgrade, restart Metro with `npm start -- --clear`. SDK 57 clients
cannot run this SDK 58 project; update Expo Go using the link above or rebuild
your Android development client. Regenerate an existing native project with
`npx expo prebuild --clean --platform android` before building it.

SDK 58's default tunnel requires an Expo account. To use the previous ngrok
tunnel instead, run `npx expo start --go --tunnel ngrok`.

## Backend

The existing Sanctum schema and s3-media-url Edge Function are required. Deploy
the updated function to authorize the private background objects referenced by
your account's desktop-appearance preference. S3 credentials stay on desktop
and in the Edge Function, never in the mobile bundle.

Configure `AWS_BUCKET`, `AWS_REGION`, `AWS_ACCESS_KEY_ID`, and
`AWS_SECRET_ACCESS_KEY` on the active project's Edge Function. Deploying source
alone does not configure storage; verify the bucket before testing media URLs.

    npx supabase functions deploy s3-media-url --project-ref kqkqfmnerhdabxrmccyp --use-api

The active project is Sanctum (`kqkqfmnerhdabxrmccyp`), matching both app clients.
The old Grimoire project is not the target for this mobile port. Apply
`supabase/sanctum_mobile_realtime_v8.sql` to enable Realtime for the library,
progress, assets, artwork, and appearance preferences. Existing row access rules
continue to apply.

Desktop uses its existing offline sync queue if publication fails. The mobile
Account screen reports when appearance cannot be reached.

## Validate

    npm run typecheck
    npm run lint
    npm run export:android

From the repository root:

    node scripts/test-mobile-port-sync.js
    node scripts/test-mobile-audiobook-library.js
    node scripts/test-mobile-full-library.js
    node scripts/test-mobile-audio-runtime.js
    node scripts/test-mobile-offline-login.js
    node scripts/smoke-mobile-panels.js
    node scripts/smoke-mobile-reader.js
    node scripts/smoke-mobile-audio.js

Android export validates the bundle; physical-device playback and rendering
still require a phone check.
