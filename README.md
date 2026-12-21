# Sanctum

Sanctum is a private audiobook library and player. Desktop owns importing and library management; Android is the listening companion.

The desktop app opens directly into the library with no login or account setup. A previously saved cloud session may continue syncing in the background, but it is never required to use the app locally.

Device sync is optional and lives under Settings. Connect the private desktop
sync account once, generate a five-minute phone code, and enter it in Android
Settings. Each device receives its own session; normal launches never show a
login screen.

Audiobook positions sync automatically between connected laptops and the phone.
Play checks the latest cloud checkpoint before resuming. Pause and seek save
immediately; closing an idle player cannot overwrite another device's position.
The latest playback action wins, including a deliberate rewind. Install 1.0.17
on both laptops for the corrected handoff behavior.

Connected devices share one cloud library: S3 stores the media, and Supabase
stores its catalog and reading/listening state. Desktop imports and metadata
edits publish to the shared catalog. Both apps stream cloud audiobook parts
without waiting for a whole chapter to download; opened parts cache locally.
Android also offers Download for offline and Remove download on title details.

Delete everywhere removes a title from the shared library and queues deletion
of its cloud objects and local files on every device. Offline devices apply it
when they reconnect. Deletion identities remain in the catalog so stale uploads
and queued progress cannot restore the title. Failed cleanup stays queued.

Run `npm run test:sync` for isolated regression checks. The explicitly live
`node scripts/verify-live-sync.js` checks authenticated desktop/phone code paths
against S3 and the backend using temporary verification titles. Its report is
written to `dist/live-sync-verification.json`; it does not exercise a physical
phone. Deploy the deletion migrations and both `s3-media-url` and
`s3-media-delete` Edge Functions when setting up another backend.

The complete former multimedia application is preserved on `archive/multimedia-sanctum-2026-09` and tagged `multimedia-sanctum-2026-09`. The initial Android audiobook prototype is preserved separately on `prototype/android-audiobook-initial`.

## Run the desktop app

```powershell
npm ci
npm start
```

## Install on another Windows PC

Download `Sanctum-Setup-1.0.18-x64.exe` from the
[Sanctum 1.0.18 release](https://github.com/bakralakhras/Grimoire/releases/tag/sanctum-v1.0.18)
and run Setup. Existing Sanctum installations can be upgraded without uninstalling.
The installer preserves the local library and settings.

To build from source instead, install Git and Node.js 22, then run:

```powershell
git clone --branch sanctum-pc-install https://github.com/bakralakhras/Grimoire.git
cd Grimoire
npm ci
npm run build -- --x64 --publish never
```

Run the generated `dist\Sanctum-Setup-1.0.18-x64.exe`. Local `.env` files and
credentials are excluded from the repository. Device sync is optional; connect
the same account in Settings to access the shared library on the other PC.

The active desktop profile is `%APPDATA%\sanctum`. Existing book and manhwa records remain untouched but are not shown by the audiobook-first interface.

## Zoom

Hold Ctrl and scroll the mouse wheel to zoom anywhere in the app. Ctrl + plus
and Ctrl + minus also zoom; Ctrl + 0 returns to 100%. Zoom supports the full
25%–500% display range and is remembered separately on each computer. Reader
text-size and reading-width controls remain available for adjusting content.
