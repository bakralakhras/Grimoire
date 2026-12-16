-- Atomic activation of an uploaded desktop file/chapter revision. Invoker RLS
-- remains in force; neither anonymous callers nor other owners can publish.
create or replace function public.sanctum_commit_desktop_media(
  p_media_id text, p_units jsonb, p_asset_paths jsonb, p_content_revision text
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  perform 1 from public.sanctum_media where id = p_media_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Only the desktop media owner can publish'; end if;
  perform 1 from public.sanctum_library where user_id = auth.uid() and media_id = p_media_id and deleted_at is null for update;
  if not found then raise exception 'This title has been removed'; end if;
  if jsonb_typeof(p_asset_paths) <> 'array' or (p_units is not null and jsonb_typeof(p_units) <> 'array') then
    raise exception 'Invalid desktop manifest';
  end if;
  if exists (select 1 from jsonb_array_elements_text(p_asset_paths) wanted(path)
    where not exists (select 1 from public.sanctum_assets a where a.media_id = p_media_id and a.user_id = auth.uid() and a.object_path = wanted.path)) then
    raise exception 'Files must finish uploading before activation';
  end if;
  if p_units is not null then
    delete from public.sanctum_units u where media_id = p_media_id and not exists (
      select 1 from jsonb_array_elements(p_units) v where v->>'kind' = u.kind and (v->>'ordinal')::int = u.ordinal
    );
    insert into public.sanctum_units(id, media_id, kind, ordinal, title, duration_ms, metadata)
      select coalesce((select u.id from public.sanctum_units u where u.media_id = p_media_id and u.kind = v->>'kind' and u.ordinal = (v->>'ordinal')::int), v->>'id'),
        p_media_id, v->>'kind', (v->>'ordinal')::int, coalesce(v->>'title',''), (v->>'durationMs')::bigint, coalesce(v->'metadata','{}'::jsonb)
      from jsonb_array_elements(p_units) v
      on conflict(id) do update set title = excluded.title, duration_ms = excluded.duration_ms, metadata = excluded.metadata
      where public.sanctum_units.media_id = p_media_id;
  end if;
  update public.sanctum_library set metadata = metadata || jsonb_build_object('desktopManifest',
    jsonb_build_object('version',1,'assetPaths',p_asset_paths,'contentRevision',p_content_revision)), updated_at = now()
    where user_id = auth.uid() and media_id = p_media_id;
  -- Remove obsolete asset references, not the original files in object storage.
  delete from public.sanctum_assets where user_id = auth.uid() and media_id = p_media_id
    and role in ('audio','chapter','publication','cover') and not (object_path in (select jsonb_array_elements_text(p_asset_paths)));
end;
$$;
revoke all on function public.sanctum_commit_desktop_media(text,jsonb,jsonb,text) from public, anon;
grant execute on function public.sanctum_commit_desktop_media(text,jsonb,jsonb,text) to authenticated;

-- Metadata-only edits and chapter changes also notify clients immediately.
do $$ begin
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='sanctum_media') then
    alter publication supabase_realtime add table public.sanctum_media;
  end if;
  if not exists (select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='sanctum_units') then
    alter publication supabase_realtime add table public.sanctum_units;
  end if;
end $$;

CREATE OR REPLACE FUNCTION public.sanctum_upsert_progress(p_media_id text, p_unit_id text, p_unit_index integer, p_position_ms bigint, p_location_cfi text, p_fraction double precision, p_playback_rate double precision, p_completed boolean, p_device_id uuid, p_client_updated_at timestamp with time zone, p_metadata jsonb DEFAULT '{}'::jsonb)
 RETURNS sanctum_progress
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare
  result public.sanctum_progress;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
  end if;


  -- Removed titles and obsolete chapter/file revisions cannot write progress.
  if not exists (select 1 from public.sanctum_library l where l.user_id = auth.uid() and l.media_id = p_media_id and l.deleted_at is null) then
    return null;
  end if;
  if exists (select 1 from public.sanctum_library l where l.user_id = auth.uid() and l.media_id = p_media_id
    and l.metadata->'desktopManifest'->>'contentRevision' is not null
    and (l.metadata->'desktopManifest'->>'contentRevision') is distinct from (p_metadata->>'contentRevision')) then
    select * into result from public.sanctum_progress where user_id = auth.uid() and media_id = p_media_id;
    return result;
  end if;

  insert into public.sanctum_progress (
    user_id, media_id, unit_id, unit_index, position_ms, location_cfi,
    fraction, playback_rate, completed, device_id, client_updated_at,
    server_updated_at, metadata
  ) values (
    auth.uid(), p_media_id, p_unit_id, greatest(coalesce(p_unit_index, 0), 0),
    greatest(coalesce(p_position_ms, 0), 0), p_location_cfi, p_fraction,
    coalesce(p_playback_rate, 1), coalesce(p_completed, false), p_device_id,
    p_client_updated_at, now(), coalesce(p_metadata, '{}'::jsonb)
  )
  on conflict (user_id, media_id) do update set
    unit_id = excluded.unit_id,
    unit_index = excluded.unit_index,
    position_ms = excluded.position_ms,
    location_cfi = excluded.location_cfi,
    fraction = excluded.fraction,
    playback_rate = excluded.playback_rate,
    completed = excluded.completed,
    device_id = excluded.device_id,
    client_updated_at = excluded.client_updated_at,
    server_updated_at = now(),
    metadata = excluded.metadata
  where excluded.client_updated_at >= public.sanctum_progress.client_updated_at
  returning * into result;

  if result is null then
    select * into result from public.sanctum_progress
    where user_id = auth.uid() and media_id = p_media_id;
  end if;
  return result;
end;
$function$;
