create or replace function public.sanctum_delete_media(p_media_id text) returns void
language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  update public.sanctum_library set deleted_at=now()
    where user_id=auth.uid() and media_id=p_media_id and deleted_at is null;
end;
$$;
revoke all on function public.sanctum_delete_media(text) from public,anon;
grant execute on function public.sanctum_delete_media(text) to authenticated;
