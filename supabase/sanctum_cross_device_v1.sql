-- Sanctum cross-device media model, v1
-- Additive and idempotent: legacy Grimoire tables remain intact during rollout.

begin;

create table if not exists public.sanctum_media (
  id                  text primary key,
  owner_id            uuid references auth.users(id) on delete cascade,
  kind                text not null check (kind in ('book', 'audiobook', 'movie', 'show', 'manhwa')),
  title               text not null,
  creator             text not null default '',
  description         text not null default '',
  cover_path          text,
  backdrop_path       text,
  visibility          text not null default 'private' check (visibility in ('private', 'shared')),
  external_ids        jsonb not null default '{}'::jsonb,
  metadata            jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.sanctum_units (
  id                  text primary key,
  media_id            text not null references public.sanctum_media(id) on delete cascade,
  kind                text not null check (kind in ('chapter', 'episode', 'page-set', 'feature')),
  ordinal             integer not null check (ordinal >= 0),
  season_number       integer,
  episode_number      integer,
  title               text not null default '',
  duration_ms         bigint check (duration_ms is null or duration_ms >= 0),
  metadata            jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (media_id, kind, ordinal)
);

create table if not exists public.sanctum_library (
  user_id             uuid not null references auth.users(id) on delete cascade,
  media_id            text not null references public.sanctum_media(id) on delete cascade,
  status              text not null default 'unstarted'
                        check (status in ('unstarted', 'in_progress', 'completed', 'archived')),
  favorite            boolean not null default false,
  rating              double precision check (rating is null or (rating >= 0 and rating <= 5)),
  user_title          text,
  user_cover_path     text,
  metadata            jsonb not null default '{}'::jsonb,
  added_at            timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  deleted_at          timestamptz,
  primary key (user_id, media_id)
);

create table if not exists public.sanctum_progress (
  user_id             uuid not null references auth.users(id) on delete cascade,
  media_id            text not null references public.sanctum_media(id) on delete cascade,
  -- Kept denormalized so progress can sync before a newly discovered unit's
  -- metadata has arrived on this device.
  unit_id             text,
  unit_index          integer not null default 0 check (unit_index >= 0),
  position_ms         bigint not null default 0 check (position_ms >= 0),
  location_cfi        text,
  fraction            double precision check (fraction is null or (fraction >= 0 and fraction <= 1)),
  playback_rate       double precision not null default 1
                        check (playback_rate >= 0.25 and playback_rate <= 4),
  completed           boolean not null default false,
  device_id           uuid,
  client_updated_at   timestamptz not null,
  server_updated_at   timestamptz not null default now(),
  metadata            jsonb not null default '{}'::jsonb,
  primary key (user_id, media_id)
);

create table if not exists public.sanctum_bookmarks (
  id                  text primary key,
  user_id             uuid not null references auth.users(id) on delete cascade,
  media_id            text not null references public.sanctum_media(id) on delete cascade,
  unit_id             text,
  unit_index          integer not null default 0 check (unit_index >= 0),
  position_ms         bigint not null default 0 check (position_ms >= 0),
  location_cfi        text,
  label               text not null default '',
  metadata            jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create table if not exists public.sanctum_preferences (
  user_id             uuid not null references auth.users(id) on delete cascade,
  namespace           text not null,
  value               jsonb not null default '{}'::jsonb,
  updated_at          timestamptz not null default now(),
  primary key (user_id, namespace)
);

create table if not exists public.sanctum_devices (
  id                  uuid primary key,
  user_id             uuid not null references auth.users(id) on delete cascade,
  name                text not null default '',
  platform            text not null default '',
  app_version         text not null default '',
  last_seen_at        timestamptz not null default now(),
  created_at          timestamptz not null default now(),
  unique (user_id, id)
);

create table if not exists public.sanctum_assets (
  id                  uuid primary key default gen_random_uuid(),
  user_id             uuid not null references auth.users(id) on delete cascade,
  media_id            text references public.sanctum_media(id) on delete cascade,
  unit_id             text references public.sanctum_units(id) on delete cascade,
  role                text not null check (role in ('publication', 'audio', 'video', 'chapter', 'cover', 'backdrop', 'subtitle')),
  bucket_id           text not null default 's3:grimoire-library',
  object_path         text not null,
  mime_type           text not null default 'application/octet-stream',
  byte_size           bigint check (byte_size is null or byte_size >= 0),
  checksum_sha256     text,
  version             integer not null default 1 check (version > 0),
  metadata            jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),
  unique (bucket_id, object_path)
);

create index if not exists sanctum_media_owner_idx on public.sanctum_media(owner_id);
create index if not exists sanctum_media_external_ids_gin on public.sanctum_media using gin(external_ids);
create index if not exists sanctum_units_media_idx on public.sanctum_units(media_id, ordinal);
create index if not exists sanctum_library_user_updated_idx
  on public.sanctum_library(user_id, updated_at desc) where deleted_at is null;
create index if not exists sanctum_progress_user_updated_idx
  on public.sanctum_progress(user_id, server_updated_at desc);
create index if not exists sanctum_bookmarks_user_media_idx
  on public.sanctum_bookmarks(user_id, media_id);
create index if not exists sanctum_assets_user_media_idx
  on public.sanctum_assets(user_id, media_id);

create or replace function public.sanctum_touch_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists sanctum_media_touch on public.sanctum_media;
create trigger sanctum_media_touch before update on public.sanctum_media
for each row execute function public.sanctum_touch_updated_at();

drop trigger if exists sanctum_units_touch on public.sanctum_units;
create trigger sanctum_units_touch before update on public.sanctum_units
for each row execute function public.sanctum_touch_updated_at();

drop trigger if exists sanctum_library_touch on public.sanctum_library;
create trigger sanctum_library_touch before update on public.sanctum_library
for each row execute function public.sanctum_touch_updated_at();

drop trigger if exists sanctum_bookmarks_touch on public.sanctum_bookmarks;
create trigger sanctum_bookmarks_touch before update on public.sanctum_bookmarks
for each row execute function public.sanctum_touch_updated_at();

drop trigger if exists sanctum_preferences_touch on public.sanctum_preferences;
create trigger sanctum_preferences_touch before update on public.sanctum_preferences
for each row execute function public.sanctum_touch_updated_at();

drop trigger if exists sanctum_assets_touch on public.sanctum_assets;
create trigger sanctum_assets_touch before update on public.sanctum_assets
for each row execute function public.sanctum_touch_updated_at();

alter table public.sanctum_media enable row level security;
alter table public.sanctum_units enable row level security;
alter table public.sanctum_library enable row level security;
alter table public.sanctum_progress enable row level security;
alter table public.sanctum_bookmarks enable row level security;
alter table public.sanctum_preferences enable row level security;
alter table public.sanctum_devices enable row level security;
alter table public.sanctum_assets enable row level security;

drop policy if exists "sanctum media visible" on public.sanctum_media;
create policy "sanctum media visible" on public.sanctum_media for select to authenticated
using (
  visibility = 'shared'
  or owner_id = (select auth.uid())
  or exists (
    select 1 from public.sanctum_library l
    where l.user_id = (select auth.uid()) and l.media_id = sanctum_media.id and l.deleted_at is null
  )
);
drop policy if exists "sanctum media create" on public.sanctum_media;
create policy "sanctum media create" on public.sanctum_media for insert to authenticated
with check (owner_id = (select auth.uid()) and visibility = 'private');
drop policy if exists "sanctum media update" on public.sanctum_media;
create policy "sanctum media update" on public.sanctum_media for update to authenticated
using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));
drop policy if exists "sanctum media delete" on public.sanctum_media;
create policy "sanctum media delete" on public.sanctum_media for delete to authenticated
using (owner_id = (select auth.uid()));

drop policy if exists "sanctum units visible" on public.sanctum_units;
create policy "sanctum units visible" on public.sanctum_units for select to authenticated
using (exists (select 1 from public.sanctum_media m where m.id = sanctum_units.media_id));
drop policy if exists "sanctum units create" on public.sanctum_units;
create policy "sanctum units create" on public.sanctum_units for insert to authenticated
with check (exists (
  select 1 from public.sanctum_media m
  where m.id = sanctum_units.media_id and m.owner_id = (select auth.uid())
));
drop policy if exists "sanctum units update" on public.sanctum_units;
create policy "sanctum units update" on public.sanctum_units for update to authenticated
using (exists (
  select 1 from public.sanctum_media m
  where m.id = sanctum_units.media_id and m.owner_id = (select auth.uid())
));
drop policy if exists "sanctum units delete" on public.sanctum_units;
create policy "sanctum units delete" on public.sanctum_units for delete to authenticated
using (exists (
  select 1 from public.sanctum_media m
  where m.id = sanctum_units.media_id and m.owner_id = (select auth.uid())
));

drop policy if exists "own sanctum library" on public.sanctum_library;
create policy "own sanctum library" on public.sanctum_library for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sanctum progress" on public.sanctum_progress;
create policy "own sanctum progress" on public.sanctum_progress for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sanctum bookmarks" on public.sanctum_bookmarks;
create policy "own sanctum bookmarks" on public.sanctum_bookmarks for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sanctum preferences" on public.sanctum_preferences;
create policy "own sanctum preferences" on public.sanctum_preferences for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sanctum devices" on public.sanctum_devices;
create policy "own sanctum devices" on public.sanctum_devices for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
drop policy if exists "own sanctum assets" on public.sanctum_assets;
create policy "own sanctum assets" on public.sanctum_assets for all to authenticated
using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));

grant select, insert, update, delete on
  public.sanctum_media,
  public.sanctum_units,
  public.sanctum_library,
  public.sanctum_progress,
  public.sanctum_bookmarks,
  public.sanctum_preferences,
  public.sanctum_devices,
  public.sanctum_assets
to authenticated;

-- The client sends a durable timestamp with each queued operation. Older queued
-- progress can never replace a newer row.
create or replace function public.sanctum_upsert_progress(
  p_media_id text,
  p_unit_id text,
  p_unit_index integer,
  p_position_ms bigint,
  p_location_cfi text,
  p_fraction double precision,
  p_playback_rate double precision,
  p_completed boolean,
  p_device_id uuid,
  p_client_updated_at timestamptz,
  p_metadata jsonb default '{}'::jsonb
)
returns public.sanctum_progress
language plpgsql
set search_path = ''
as $$
declare
  result public.sanctum_progress;
begin
  if auth.uid() is null then
    raise exception 'Authentication required';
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
$$;

grant execute on function public.sanctum_upsert_progress(
  text, text, integer, bigint, text, double precision, double precision,
  boolean, uuid, timestamptz, jsonb
) to authenticated;

-- Copy legacy cloud rows into the new contract when those tables exist.
do $$
begin
  if to_regclass('public.catalog') is not null then
    insert into public.sanctum_media (
      id, owner_id, kind, title, creator, cover_path, visibility, metadata, created_at, updated_at
    )
    select
      (to_jsonb(c)->>'id'),
      nullif(to_jsonb(c)->>'uploaded_by', '')::uuid,
      case
        when lower(coalesce(to_jsonb(c)->>'media_type', '')) = 'book' then 'book'
        else 'audiobook'
      end,
      coalesce(nullif(to_jsonb(c)->>'title', ''), 'Untitled'),
      coalesce(to_jsonb(c)->>'author', ''),
      coalesce(to_jsonb(c)->>'cover_s3_key', to_jsonb(c)->>'cover_url'),
      'shared',
      to_jsonb(c),
      coalesce(nullif(to_jsonb(c)->>'created_at', '')::timestamptz, now()),
      coalesce(nullif(to_jsonb(c)->>'updated_at', '')::timestamptz, now())
    from public.catalog c
    where to_jsonb(c)->>'id' is not null
    on conflict (id) do nothing;
  end if;

  if to_regclass('public.progress') is not null then
    insert into public.sanctum_media (id, owner_id, kind, title, visibility)
    select distinct
      to_jsonb(p)->>'book_id',
      nullif(to_jsonb(p)->>'user_id', '')::uuid,
      'audiobook',
      coalesce(nullif(to_jsonb(p)->>'book_title', ''), 'Untitled'),
      'private'
    from public.progress p
    where to_jsonb(p)->>'book_id' is not null
    on conflict (id) do nothing;

    insert into public.sanctum_library (user_id, media_id, status, added_at, updated_at)
    select
      (to_jsonb(p)->>'user_id')::uuid,
      to_jsonb(p)->>'book_id',
      case
        when coalesce((to_jsonb(p)->>'chapter_index')::integer, 0) > 0
          or coalesce((to_jsonb(p)->>'position')::double precision, 0) > 0
        then 'in_progress' else 'unstarted'
      end,
      coalesce(nullif(to_jsonb(p)->>'updated_at', '')::timestamptz, now()),
      coalesce(nullif(to_jsonb(p)->>'updated_at', '')::timestamptz, now())
    from public.progress p
    where to_jsonb(p)->>'user_id' is not null and to_jsonb(p)->>'book_id' is not null
    on conflict (user_id, media_id) do nothing;

    insert into public.sanctum_progress (
      user_id, media_id, unit_index, position_ms, playback_rate,
      client_updated_at, server_updated_at, metadata
    )
    select
      (to_jsonb(p)->>'user_id')::uuid,
      to_jsonb(p)->>'book_id',
      coalesce((to_jsonb(p)->>'chapter_index')::integer, 0),
      round(coalesce((to_jsonb(p)->>'position')::double precision, 0) * 1000)::bigint,
      coalesce((to_jsonb(p)->>'speed')::double precision, 1),
      coalesce(nullif(to_jsonb(p)->>'updated_at', '')::timestamptz, now()),
      coalesce(nullif(to_jsonb(p)->>'updated_at', '')::timestamptz, now()),
      jsonb_build_object('migrated_from', 'progress')
    from public.progress p
    where to_jsonb(p)->>'user_id' is not null and to_jsonb(p)->>'book_id' is not null
    on conflict (user_id, media_id) do nothing;
  end if;

  if to_regclass('public.user_library') is not null then
    insert into public.sanctum_library (user_id, media_id, status, added_at, updated_at)
    select
      (to_jsonb(l)->>'user_id')::uuid,
      to_jsonb(l)->>'book_id',
      'unstarted',
      coalesce(nullif(to_jsonb(l)->>'added_at', '')::timestamptz, now()),
      now()
    from public.user_library l
    where to_jsonb(l)->>'user_id' is not null
      and to_jsonb(l)->>'book_id' is not null
      and exists (
        select 1 from public.sanctum_media m where m.id = to_jsonb(l)->>'book_id'
      )
    on conflict (user_id, media_id) do nothing;
  end if;

  if to_regclass('public.bookmarks') is not null then
    insert into public.sanctum_bookmarks (
      id, user_id, media_id, unit_index, position_ms, label, created_at, updated_at, metadata
    )
    select
      to_jsonb(b)->>'id',
      (to_jsonb(b)->>'user_id')::uuid,
      to_jsonb(b)->>'book_id',
      coalesce((to_jsonb(b)->>'chapter_index')::integer, 0),
      round(coalesce((to_jsonb(b)->>'position')::double precision, 0) * 1000)::bigint,
      coalesce(to_jsonb(b)->>'name', ''),
      coalesce(nullif(to_jsonb(b)->>'created_at', '')::timestamptz, now()),
      coalesce(nullif(to_jsonb(b)->>'created_at', '')::timestamptz, now()),
      jsonb_build_object('migrated_from', 'bookmarks')
    from public.bookmarks b
    where to_jsonb(b)->>'id' is not null
      and to_jsonb(b)->>'user_id' is not null
      and to_jsonb(b)->>'book_id' is not null
      and exists (
        select 1 from public.sanctum_media m where m.id = to_jsonb(b)->>'book_id'
      )
    on conflict (id) do nothing;
  end if;
end;
$$;

commit;
