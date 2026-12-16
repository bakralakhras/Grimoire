# Sanctum cross-device rollout

Sanctum v1 uses an additive migration. Desktop continues writing the legacy
Grimoire tables while also writing the new media-neutral contract. No local
library files are deleted or moved by this rollout.

## Deployment boundary

1. Back up the Supabase database.
2. Run `supabase/sanctum_cross_device_v1.sql` in the Supabase SQL editor.
3. Restart Sanctum and sign in.
4. In the renderer console, check:

   ```js
   await window.api.sync.getCapabilities()
   ```

   `crossDeviceSchema` must be `true` and `schemaVersion` must be `1`.
5. Play audio briefly, move within an EPUB, and open a manhwa chapter.
6. Confirm matching rows exist in `sanctum_progress`.
7. Confirm the private `sanctum-media` bucket exists and that one user cannot
   list another user's `{user_id}/...` folder.

## Data ownership

- Postgres is authoritative for identity, library membership, progress,
  bookmarks, ratings, favorites, and reader preferences.
- Local JSON remains a compatibility/offline cache during v1.
- On first authenticated launch, desktop bulk-mirrors its local books,
  audiobooks, and manhwa. Existing media kinds must match; sync does not change
  an identity into another format. See [media isolation](media-isolation.md) for
  the additive v2 migration and independent artwork slots.
- A device never deletes cloud-only library items merely because they are not
  downloaded locally. Remove old migrated entries through an explicit library
  action after reviewing them.
- Downloaded file paths and device download state never sync.
- Binary media is private and stored in AWS S3 beneath
  `{user_id}/{media_id}/...`. `sanctum_assets` stores `s3:<bucket>` plus the
  object key; it never stores AWS credentials.

## S3 media delivery

Supabase remains authoritative for authentication, library membership,
progress, bookmarks, preferences, and device presence. Audio and artwork do
not belong in Supabase Storage.

Desktop uploads media to the private S3 bucket. Android invokes the authenticated
`s3-media-url` Edge Function, which checks the requested keys against the
caller's RLS-scoped `sanctum_assets`/`sanctum_artwork` rows before returning
short-lived S3 URLs. AWS credentials are stored only in desktop configuration
and Supabase Edge Function secrets.

Deploy `supabase/sanctum_s3_media_v3.sql`, configure the Edge Function secrets,
and deploy `supabase/functions/s3-media-url`. Existing Supabase Storage objects
can then be copied, verified, repointed, and removed with
`npm run storage:migrate`.

Never ship AWS credentials to the Android client.

## Mobile contract

Mobile should use the same Supabase Auth account and the following tables:

- `sanctum_media`
- `sanctum_units`
- `sanctum_library`
- `sanctum_progress`
- `sanctum_bookmarks`
- `sanctum_preferences`
- `sanctum_devices`
- `sanctum_assets`

Progress writes must call `sanctum_upsert_progress`. Direct last-write-wins
updates are intentionally avoided so a delayed offline operation cannot replace
a newer position.

## Rollback

The migration is additive. If v1 must be disabled, stop using the new tables in
clients. Legacy `progress`, `bookmarks`, `book_settings`, `catalog`, and
`user_library` remain unchanged.
