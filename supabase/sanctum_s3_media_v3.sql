begin;

-- Binary media lives in S3. Supabase stores only ownership, library state,
-- playback state, and pointers to the S3 objects.
alter table public.sanctum_artwork
  add column if not exists storage_provider text,
  add column if not exists bucket_id text;

update public.sanctum_artwork
set storage_provider = case when object_path is null then null else 's3' end,
    bucket_id = case when object_path is null then null else 's3:grimoire-library' end;

alter table public.sanctum_assets
  alter column bucket_id set default 's3:grimoire-library';
alter table public.sanctum_assets
  drop constraint if exists sanctum_assets_s3_bucket_check;
alter table public.sanctum_assets
  add constraint sanctum_assets_s3_bucket_check
  check (starts_with(bucket_id, 's3:'));

alter table public.sanctum_artwork
  drop constraint if exists sanctum_artwork_storage_provider_check;
alter table public.sanctum_artwork
  add constraint sanctum_artwork_storage_provider_check
  check (
    (object_path is null and storage_provider is null and bucket_id is null)
    or (
      object_path is not null
      and storage_provider = 's3'
      and starts_with(bucket_id, 's3:')
    )
  );

create or replace function public.sanctum_upsert_artwork_v3(
  p_media_id text,
  p_slot text,
  p_object_path text,
  p_client_updated_at timestamptz,
  p_storage_provider text,
  p_bucket_id text
) returns void language plpgsql security invoker set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  if p_object_path is null then
    p_storage_provider := null;
    p_bucket_id := null;
  elsif p_storage_provider <> 's3' or not starts_with(p_bucket_id, 's3:') then
    raise exception 'Audiobook assets must use an S3 bucket';
  end if;
  insert into public.sanctum_artwork(
    user_id, media_id, slot, object_path, client_updated_at, storage_provider, bucket_id
  ) values (
    auth.uid(), p_media_id, p_slot, p_object_path, p_client_updated_at, p_storage_provider, p_bucket_id
  )
  on conflict (user_id, media_id, slot) do update
    set object_path = excluded.object_path,
        client_updated_at = excluded.client_updated_at,
        storage_provider = excluded.storage_provider,
        bucket_id = excluded.bucket_id
    where excluded.client_updated_at > sanctum_artwork.client_updated_at;
end;
$$;

revoke all on function public.sanctum_upsert_artwork_v3(text, text, text, timestamptz, text, text) from public;
grant execute on function public.sanctum_upsert_artwork_v3(text, text, text, timestamptz, text, text) to authenticated;

commit;
