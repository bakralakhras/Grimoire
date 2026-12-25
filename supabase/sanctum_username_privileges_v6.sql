begin;

drop policy if exists "anonymous usernames visible" on public.user_profiles;
create policy "anonymous usernames visible"
  on public.user_profiles for select to anon
  using (true);

grant select(username) on public.user_profiles to anon;

create or replace function public.sanctum_username_available(p_username text)
returns boolean
language sql
stable
security invoker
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

commit;
