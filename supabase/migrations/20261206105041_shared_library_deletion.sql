-- Keep deletion identities permanently. Only the server can edit cleanup jobs.
create schema if not exists sanctum_private;
revoke all on schema sanctum_private from public, anon, authenticated;
create table public.sanctum_media_deletions (
  user_id uuid not null references auth.users(id) on delete cascade,
  media_id text not null,
  objects jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  last_error text,
  primary key (user_id, media_id)
);
alter table public.sanctum_media_deletions enable row level security;
revoke all on public.sanctum_media_deletions from anon, authenticated;
grant select on public.sanctum_media_deletions to authenticated;
grant all on public.sanctum_media_deletions to service_role;
create policy "read own media deletions" on public.sanctum_media_deletions
  for select to authenticated using (user_id = (select auth.uid()));
create index sanctum_media_deletions_pending on public.sanctum_media_deletions(user_id, created_at)
  where completed_at is null;

create function sanctum_private.guard_library_deletion() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  if old.deleted_at is not null and auth.uid() is not null then
    if tg_op = 'DELETE' or new.deleted_at is null then
      raise exception 'This title has been deleted. Import it with a new identity.' using errcode = 'P0001';
    end if;
  end if;
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;
create trigger sanctum_library_keep_deletion before update or delete on public.sanctum_library
  for each row execute function sanctum_private.guard_library_deletion();

-- A trigger is needed for old desktop clients that still UPDATE deleted_at.
-- Definer access is limited to capturing that row's existing object references.
create function sanctum_private.capture_media_deletion() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.deleted_at is null then return new; end if;
  insert into public.sanctum_media_deletions(user_id,media_id,objects)
  select new.user_id,new.media_id,coalesce(jsonb_agg(distinct jsonb_build_object('bucketId',bucket_id,'objectPath',object_path)), '[]'::jsonb)
  from (
    select bucket_id,object_path from public.sanctum_assets where user_id=new.user_id and media_id=new.media_id
    union select bucket_id,object_path from public.sanctum_artwork where user_id=new.user_id and media_id=new.media_id and object_path is not null
  ) objects
  on conflict (user_id,media_id) do nothing;
  return new;
end;
$$;
revoke all on function sanctum_private.capture_media_deletion() from public, anon, authenticated;
create trigger sanctum_library_capture_deletion after insert or update on public.sanctum_library
  for each row when (new.deleted_at is not null) execute function sanctum_private.capture_media_deletion();

create function public.sanctum_delete_media(p_media_id text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.sanctum_library set deleted_at=coalesce(deleted_at,now())
    where user_id=auth.uid() and media_id=p_media_id;
end;
$$;
revoke all on function public.sanctum_delete_media(text) from public, anon;
grant execute on function public.sanctum_delete_media(text) to authenticated;

-- Serialize late asset/progress writes against deletion. A stale uploader must
-- never recreate file references after the cleanup worker has finished.
create function sanctum_private.require_active_library() returns trigger
language plpgsql security invoker set search_path = '' as $$
begin
  perform 1 from public.sanctum_library where user_id=new.user_id and media_id=new.media_id and deleted_at is null for update;
  if not found then raise exception 'This title has been deleted or is not in your library' using errcode = 'P0001'; end if;
  return new;
end;
$$;
create trigger sanctum_assets_active_library before insert or update on public.sanctum_assets
  for each row execute function sanctum_private.require_active_library();
create trigger sanctum_artwork_active_library before insert or update on public.sanctum_artwork
  for each row execute function sanctum_private.require_active_library();
create trigger sanctum_progress_active_library before insert or update on public.sanctum_progress
  for each row execute function sanctum_private.require_active_library();
create trigger sanctum_bookmarks_active_library before insert or update on public.sanctum_bookmarks
  for each row execute function sanctum_private.require_active_library();

-- Queue legacy deletions too, without discarding their storage references.
update public.sanctum_library set deleted_at=deleted_at where deleted_at is not null;

create or replace function public.sanctum_upsert_progress(
  p_media_id text,p_unit_id text,p_unit_index integer,p_position_ms bigint,
  p_location_cfi text,p_fraction double precision,p_playback_rate double precision,
  p_completed boolean,p_device_id uuid,p_client_updated_at timestamptz,p_metadata jsonb default '{}'::jsonb
) returns public.sanctum_progress language plpgsql security invoker set search_path = '' as $$
declare result public.sanctum_progress;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  perform 1 from public.sanctum_library where user_id=auth.uid() and media_id=p_media_id and deleted_at is null for update;
  if not found then return null; end if;
  if exists (select 1 from public.sanctum_library l where l.user_id=auth.uid() and l.media_id=p_media_id
    and l.metadata->'desktopManifest'->>'contentRevision' is not null
    and l.metadata->'desktopManifest'->>'contentRevision' is distinct from p_metadata->>'contentRevision') then
    select * into result from public.sanctum_progress where user_id=auth.uid() and media_id=p_media_id;
    return result;
  end if;
  insert into public.sanctum_progress(user_id,media_id,unit_id,unit_index,position_ms,location_cfi,fraction,playback_rate,completed,device_id,client_updated_at,server_updated_at,metadata)
    values(auth.uid(),p_media_id,p_unit_id,greatest(coalesce(p_unit_index,0),0),greatest(coalesce(p_position_ms,0),0),
      p_location_cfi,p_fraction,coalesce(p_playback_rate,1),coalesce(p_completed,false),p_device_id,p_client_updated_at,now(),coalesce(p_metadata,'{}'::jsonb))
    on conflict(user_id,media_id) do update set unit_id=excluded.unit_id,unit_index=excluded.unit_index,position_ms=excluded.position_ms,
      location_cfi=excluded.location_cfi,fraction=excluded.fraction,playback_rate=excluded.playback_rate,completed=excluded.completed,
      device_id=excluded.device_id,client_updated_at=excluded.client_updated_at,server_updated_at=now(),metadata=excluded.metadata
    where excluded.client_updated_at >= public.sanctum_progress.client_updated_at returning * into result;
  if result is null then
    select * into result from public.sanctum_progress where user_id=auth.uid() and media_id=p_media_id;
  else
    update public.sanctum_library set status=case when result.completed then 'completed'
      when result.unit_index > 0 or result.position_ms > 0 or coalesce(result.fraction,0) > 0 then 'in_progress' else 'unstarted' end
      where user_id=auth.uid() and media_id=p_media_id and status is distinct from
        case when result.completed then 'completed' when result.unit_index > 0 or result.position_ms > 0 or coalesce(result.fraction,0) > 0 then 'in_progress' else 'unstarted' end;
  end if;
  return result;
end;
$$;
revoke all on function public.sanctum_upsert_progress(text,text,integer,bigint,text,double precision,double precision,boolean,uuid,timestamptz,jsonb) from public,anon;
grant execute on function public.sanctum_upsert_progress(text,text,integer,bigint,text,double precision,double precision,boolean,uuid,timestamptz,jsonb) to authenticated;
