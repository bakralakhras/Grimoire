begin;

create table if not exists public.user_profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  username text not null,
  approved boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(username) between 3 and 32),
  check (username ~ '^[A-Za-z0-9._-]+$')
);

create unique index if not exists user_profiles_username_lower_key
  on public.user_profiles(lower(username));

alter table public.user_profiles enable row level security;

drop policy if exists "authenticated profiles visible" on public.user_profiles;
create policy "authenticated profiles visible"
  on public.user_profiles for select to authenticated
  using (true);

drop policy if exists "own profile insert" on public.user_profiles;
create policy "own profile insert"
  on public.user_profiles for insert to authenticated
  with check ((select auth.uid()) = id);

drop policy if exists "own profile update" on public.user_profiles;
create policy "own profile update"
  on public.user_profiles for update to authenticated
  using ((select auth.uid()) = id)
  with check ((select auth.uid()) = id);

grant select, insert, update on public.user_profiles to authenticated;

create or replace function public.sanctum_username_available(p_username text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select not exists (
    select 1
    from public.user_profiles
    where lower(username) = lower(trim(p_username))
  );
$$;

revoke all on function public.sanctum_username_available(text) from public;
grant execute on function public.sanctum_username_available(text) to anon, authenticated;

create or replace function public.sanctum_create_user_profile()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  requested_username text;
begin
  requested_username := nullif(trim(new.raw_user_meta_data ->> 'username'), '');
  if requested_username is null then
    requested_username := left(regexp_replace(split_part(coalesce(new.email, 'user'), '@', 1), '[^A-Za-z0-9._-]', '', 'g'), 32);
  end if;

  insert into public.user_profiles(id, email, username)
  values (new.id, coalesce(new.email, ''), requested_username);
  return new;
end;
$$;

revoke all on function public.sanctum_create_user_profile() from public, anon, authenticated;

drop trigger if exists sanctum_auth_user_profile on auth.users;
create trigger sanctum_auth_user_profile
  after insert on auth.users
  for each row execute function public.sanctum_create_user_profile();

commit;
