begin;

-- Trigger-only helpers must not be exposed through PostgREST RPC.
revoke all on function public.sanctum_guard_media_child() from public, anon, authenticated;

drop policy if exists "own sanctum artwork" on public.sanctum_artwork;
create policy "own sanctum artwork" on public.sanctum_artwork for all to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);

create index if not exists sanctum_assets_media_fk_idx
  on public.sanctum_assets(media_id);
create index if not exists sanctum_assets_unit_fk_idx
  on public.sanctum_assets(unit_id);
create index if not exists sanctum_bookmarks_media_fk_idx
  on public.sanctum_bookmarks(media_id);
create index if not exists sanctum_library_media_fk_idx
  on public.sanctum_library(media_id);
create index if not exists sanctum_progress_media_fk_idx
  on public.sanctum_progress(media_id);

commit;
