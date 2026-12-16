do $$
declare
  sync_table text;
begin
  foreach sync_table in array array['sanctum_preferences','sanctum_library','sanctum_progress','sanctum_assets','sanctum_artwork']
  loop
    if not exists (
      select 1 from pg_publication_tables
      where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = sync_table
    ) then
      execute format('alter publication supabase_realtime add table public.%I', sync_table);
    end if;
  end loop;
end $$;
