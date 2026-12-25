-- Apply after sanctum_cross_device_v1.sql. Additive, repeatable, no media deleted.
begin;

create or replace function public.sanctum_guard_media_identity()
returns trigger language plpgsql set search_path = '' as $$
begin
  if new.id is distinct from old.id or new.kind is distinct from old.kind then
    raise exception 'A media identity cannot change format. Import the other format separately.' using errcode = '23514';
  end if;
  return new;
end;
$$;
drop trigger if exists sanctum_media_identity_guard on public.sanctum_media;
create trigger sanctum_media_identity_guard before update on public.sanctum_media
for each row execute function public.sanctum_guard_media_identity();

create or replace function public.sanctum_guard_media_child()
returns trigger language plpgsql security definer set search_path = '' as $$
declare media_kind text; unit_media_id text;
begin
  if tg_op = 'UPDATE' and new.media_id is distinct from old.media_id then
    raise exception 'Media child records cannot be reassigned to another title.' using errcode = '23514';
  end if;
  select kind into media_kind from public.sanctum_media where id = new.media_id;
  if media_kind is null then
    raise exception 'A valid parent media identity is required.' using errcode = '23503';
  end if;
  if tg_table_name = 'sanctum_units' then
    if not ((media_kind = 'book' and new.kind = 'chapter')
      or (media_kind = 'audiobook' and new.kind in ('chapter', 'episode'))
      or (media_kind = 'manhwa' and new.kind in ('chapter', 'page-set'))
      or (media_kind = 'movie' and new.kind = 'feature')
      or (media_kind = 'show' and new.kind = 'episode')) then
      raise exception 'Unit kind does not belong to this media format.' using errcode = '23514';
    end if;
  else
    if new.unit_id is not null then
      select media_id into unit_media_id from public.sanctum_units where id = new.unit_id;
      -- Progress can precede a newly discovered unit, but never borrow another title's unit.
      if unit_media_id is not null and unit_media_id <> new.media_id then
        raise exception 'Unit belongs to another media identity.' using errcode = '23514';
      end if;
    end if;
    if tg_table_name = 'sanctum_assets' then
      if not (new.role in ('cover', 'backdrop')
        or (media_kind = 'book' and new.role = 'publication')
        or (media_kind = 'audiobook' and new.role in ('audio', 'chapter'))
        or (media_kind = 'manhwa' and new.role = 'chapter')
        or (media_kind in ('movie', 'show') and new.role in ('video', 'subtitle'))) then
        raise exception 'Asset role does not belong to this media format.' using errcode = '23514';
      end if;
    elsif new.location_cfi is not null and media_kind <> 'book' then
      raise exception 'EPUB locations belong only to books.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists sanctum_units_media_guard on public.sanctum_units;
create trigger sanctum_units_media_guard before insert or update on public.sanctum_units
for each row execute function public.sanctum_guard_media_child();
drop trigger if exists sanctum_assets_media_guard on public.sanctum_assets;
create trigger sanctum_assets_media_guard before insert or update on public.sanctum_assets
for each row execute function public.sanctum_guard_media_child();
drop trigger if exists sanctum_progress_media_guard on public.sanctum_progress;
create trigger sanctum_progress_media_guard before insert or update on public.sanctum_progress
for each row execute function public.sanctum_guard_media_child();
drop trigger if exists sanctum_bookmarks_media_guard on public.sanctum_bookmarks;
create trigger sanctum_bookmarks_media_guard before insert or update on public.sanctum_bookmarks
for each row execute function public.sanctum_guard_media_child();

-- Presentation choices belong to the user, never the shared catalogue cover.
-- A null object_path is a timestamped reset, so stale offline edits cannot revive it.
create table if not exists public.sanctum_artwork (
  user_id uuid not null,
  media_id text not null,
  slot text not null check (slot in ('cover', 'list', 'shelf', 'gallery')),
  object_path text,
  client_updated_at timestamptz not null,
  primary key (user_id, media_id, slot),
  foreign key (user_id, media_id) references public.sanctum_library(user_id, media_id) on delete cascade,
  check (object_path is null or starts_with(object_path, user_id::text || '/' || media_id || '/artwork/'))
);
alter table public.sanctum_artwork enable row level security;
drop policy if exists "own sanctum artwork" on public.sanctum_artwork;
create policy "own sanctum artwork" on public.sanctum_artwork for all to authenticated
using (auth.uid() = user_id) with check (auth.uid() = user_id);
grant select, insert, update, delete on public.sanctum_artwork to authenticated;

create or replace function public.sanctum_upsert_artwork(
  p_media_id text, p_slot text, p_object_path text, p_client_updated_at timestamptz
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  insert into public.sanctum_artwork(user_id, media_id, slot, object_path, client_updated_at)
  values (auth.uid(), p_media_id, p_slot, p_object_path, p_client_updated_at)
  on conflict (user_id, media_id, slot) do update
    set object_path = excluded.object_path, client_updated_at = excluded.client_updated_at
    where excluded.client_updated_at > sanctum_artwork.client_updated_at;
end;
$$;
revoke all on function public.sanctum_upsert_artwork(text, text, text, timestamptz) from public;
grant execute on function public.sanctum_upsert_artwork(text, text, text, timestamptz) to authenticated;

create index if not exists sanctum_media_kind_id_idx on public.sanctum_media(kind, id);
commit;
