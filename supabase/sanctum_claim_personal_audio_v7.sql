begin;

-- The first audiobook catalog was imported before the fresh account existed,
-- so those private rows had no owner. In this single-user personal project,
-- attach them to the only account so normal RLS protects them and permits
-- chapter/progress synchronization. The guard makes this a no-op if the
-- project ever has more than one account.
update public.sanctum_media
set owner_id = (select id from auth.users limit 1),
    updated_at = now()
where owner_id is null
  and kind = 'audiobook'
  and (select count(*) from auth.users) = 1;

commit;
