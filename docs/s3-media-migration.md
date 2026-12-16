# Move Sanctum media from Supabase Storage to S3

## Intended architecture

- AWS S3 `grimoire-library`: audiobook audio, covers, and other binary media.
- Supabase Auth/Postgres: accounts, library membership, media metadata, progress, bookmarks, preferences, and device presence.
- Supabase Edge Function: validates the signed-in user and returns short-lived S3 URLs to Android.
- Supabase Storage: no longer used for Sanctum media after migration.

## Deploy the pointer schema and signer

1. Run `supabase/sanctum_s3_media_v3.sql` in the Supabase SQL editor.
2. Deploy `supabase/functions/s3-media-url/index.ts` as `s3-media-url` with user authentication required.
3. Configure these Edge Function secrets: `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION`, and `AWS_BUCKET`.
4. Use an AWS IAM identity limited to reading objects from the Sanctum media prefix. The Android application never receives these credentials.

## Inventory before deletion

Create a local `.env` entry named `SUPABASE_SERVICE_ROLE_KEY` using the project's secret/service-role key. Never commit or paste this key into a client application.

```powershell
npm run storage:inventory
```

This is read-only and prints the number of objects and their declared size.

## Copy, verify, repoint, and clear Supabase Storage

```powershell
npm run storage:migrate
```

The migration performs these operations in order:

1. Downloads each object from the private `sanctum-media` bucket.
2. Uploads it to `grimoire-library` using the same object key.
3. verifies the S3 object size.
4. Repoints `sanctum_assets` and `sanctum_artwork` to `s3:grimoire-library`.
5. Deletes the verified source objects through the Supabase Storage API.
6. Confirms that the Supabase bucket is empty.

If copying, verification, or database repointing fails, source deletion is not started.

### Already restricted projects

When Supabase returns `exceed_storage_size_quota`, its Storage API may reject
even read-only administrative requests. If the desktop publishing cache still
exists, recover without reading Supabase Storage:

```powershell
npm run storage:recover-audio
npm run storage:recover-assets
npm run storage:repoint-verified
```

The audio recovery reconstructs the exact previously published object keys from
`%APPDATA%\sanctum\audio-publish-cache`, uploads them to S3, and verifies every
byte count. The asset recovery checksum-matches local EPUB/cover copies against
the read-only Storage metadata. The pointer command refuses to run unless the
audio manifest is complete, and only repoints verified objects. Unmatched
legacy objects remain referenced in Supabase and must not be deleted until they
are downloaded through the Dashboard or Supabase's S3 protocol.

Supabase reports Storage Size as average GB-hours for the billing period. Clearing the bucket stops new usage, but the dashboard number and a fair-use restriction may take time to fall or may require the next billing cycle/support intervention.
