# Media identity and artwork

Every title has a globally unique media ID and one kind: `book`, `audiobook`,
`manhwa`, `movie`, or `show`. Two formats of the same work must have distinct IDs.
Titles, authors, and chapter counts are display metadata, never identity keys.
Sharing a relational media table does not share an item's progress or artwork:
child rows reference the media ID, and user state also includes the user ID.

Desktop uses `src/media-contract.js` for classification and artwork selection.
Explicit kind wins. A legacy audiobook with a companion EPUB stays an audiobook;
import that EPUB separately to add it to Books. Chapterless audiobooks stay in
Audio. An ordinary sync cannot convert a cloud media row into another kind.

Collections contain one media kind. On startup, legacy mixed local collections
are split by kind without removing their titles. Unknown legacy members are
retained in Books until their metadata is available; adding members validates
their media kind. Collections remain a local feature in this release.

## Artwork

`sanctum_artwork` has primary key `(user_id, media_id, slot)`:

| Slot | Used by | When no override is set |
| --- | --- | --- |
| `cover` | Cover cards, details, player | Original media cover |
| `list` | List cards | Main cover |
| `shelf` | Book spines | Title fallback; never stretches the main cover |
| `gallery` | Audio and manhwa galleries | Main cover |

Use **Edit artwork** in desktop title details, or right-click a title and choose
**Change cover**. Select the view, choose an image, or reset only that slot.
Manhwa's card menu and gallery context menu also open the editor. Mobile consumes
the same saved artwork; editing currently happens on desktop.

Overrides never write `sanctum_media.cover_path` or legacy catalogue covers.
Each upload uses a new object path below
`{user_id}/{media_id}/artwork/{slot}/{revision}`. Local file paths stay in the
device cache. A reset is a timestamped null row so an older offline edit cannot
restore it. Pending artwork edits are queued independently by user, media, and
slot. If the new cloud table is unavailable, desktop saves locally and keeps the
cloud operation pending.

## Deployment

Run the read-only `supabase/audit_media_isolation.sql` first and review any
returned records. New-write guards do not repair pre-existing invalid rows.
Apply `supabase/sanctum_media_isolation_v2.sql` after
`supabase/sanctum_cross_device_v1.sql`. The v2 migration is additive and repeatable.
It adds artwork and guards media kind, asset role, unit ownership, and EPUB
locations. Existing titles are not deleted or automatically reclassified.

The v1 progress contract and its `schemaVersion: 1` capability remain unchanged.
The new artwork table and RPC are an additive capability. Do not use bootstrap
to repair a mismatched media kind: review the record and its assets, then import
the other format under a separate identity.

As checked on 2026-09-16, the local profile contained 4 books, 5 audiobooks, and
5 manhwa, with no IDs shared across those maps. This is a local audit only. The
saved cloud token returned HTTP 401, and no SQL connection or Supabase management
token was configured. **The v2 migration has not been applied to the live project.**

## Verification

- `npm run test:media-isolation`: real Electron import-independent fixtures,
  same-name formats, empty audio chapters, scoped collections, artwork editing,
  reset, and persistence; also checks sync rejects a reused media identity.
- `npm run test:cross-device`: existing progress conversion/RPC contract.
- `node scripts/smoke-design.js`: existing desktop/reader integration checks.
- `npm run typecheck --prefix mobile`: mobile types.
- `node scripts/smoke-media-isolation-sql.js <temporary package directory>`:
  PostgreSQL tests with `@electric-sql/pglite` installed in that directory. Applies
  v1 and v2, repeats v2, and checks invalid cross-media writes, independent artwork,
  stale edits, reset tombstones, and row-level user isolation.
