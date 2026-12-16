-- Read-only audit. Run against the live project before v2 deployment.
-- No rows means these structural checks found no existing violations.
select 'unit_kind' as issue, u.media_id, u.id::text as record_id
from public.sanctum_units u join public.sanctum_media m on m.id = u.media_id
where not ((m.kind = 'book' and u.kind = 'chapter')
  or (m.kind = 'audiobook' and u.kind in ('chapter', 'episode'))
  or (m.kind = 'manhwa' and u.kind in ('chapter', 'page-set'))
  or (m.kind = 'movie' and u.kind = 'feature')
  or (m.kind = 'show' and u.kind = 'episode'))
union all
select 'asset_role', a.media_id, a.id::text
from public.sanctum_assets a join public.sanctum_media m on m.id = a.media_id
where not (a.role in ('cover', 'backdrop')
  or (m.kind = 'book' and a.role = 'publication')
  or (m.kind = 'audiobook' and a.role in ('audio', 'chapter'))
  or (m.kind = 'manhwa' and a.role = 'chapter')
  or (m.kind in ('movie', 'show') and a.role in ('video', 'subtitle')))
union all
select 'asset_unit_parent', a.media_id, a.id::text
from public.sanctum_assets a join public.sanctum_units u on u.id = a.unit_id
where a.media_id is distinct from u.media_id
union all
select 'asset_missing_media', a.media_id, a.id::text
from public.sanctum_assets a where a.media_id is null
union all
select 'progress_unit_parent', p.media_id, p.user_id::text
from public.sanctum_progress p join public.sanctum_units u on u.id = p.unit_id
where p.media_id <> u.media_id
union all
select 'bookmark_unit_parent', b.media_id, b.id
from public.sanctum_bookmarks b join public.sanctum_units u on u.id = b.unit_id
where b.media_id <> u.media_id
union all
select 'progress_epub_format', p.media_id, p.user_id::text
from public.sanctum_progress p join public.sanctum_media m on m.id = p.media_id
where p.location_cfi is not null and m.kind <> 'book'
union all
select 'bookmark_epub_format', b.media_id, b.id
from public.sanctum_bookmarks b join public.sanctum_media m on m.id = b.media_id
where b.location_cfi is not null and m.kind <> 'book'
order by issue, media_id, record_id;
