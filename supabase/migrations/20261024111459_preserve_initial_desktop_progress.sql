create or replace function public.sanctum_commit_desktop_media(
  p_media_id text, p_units jsonb, p_asset_paths jsonb, p_content_revision text
) returns void language plpgsql security invoker set search_path = '' as $$
declare previous_revision text;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  perform 1 from public.sanctum_media where id = p_media_id and owner_id = auth.uid() for update;
  if not found then raise exception 'Only the desktop media owner can publish'; end if;
  perform 1 from public.sanctum_library where user_id = auth.uid() and media_id = p_media_id and deleted_at is null for update;
  if not found then raise exception 'This title has been removed'; end if;
  select metadata->'desktopManifest'->>'contentRevision' into previous_revision from public.sanctum_library where user_id = auth.uid() and media_id = p_media_id;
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
  -- Initial adoption of manifests keeps legacy positions. Later revisions
  -- deliberately do not relabel progress belonging to replaced content.
  if previous_revision is null then
    update public.sanctum_progress set metadata = metadata || jsonb_build_object('contentRevision',p_content_revision)
      where user_id = auth.uid() and media_id = p_media_id and metadata->>'contentRevision' is null;
  end if;
  -- Remove obsolete asset references, not the original files in object storage.
  delete from public.sanctum_assets where user_id = auth.uid() and media_id = p_media_id
    and role in ('audio','chapter','publication','cover') and not (object_path in (select jsonb_array_elements_text(p_asset_paths)));
end;
$$;
