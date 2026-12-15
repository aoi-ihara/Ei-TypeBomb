ALTER TABLE public.ei_typebomb_ai_usage RENAME TO ai_usage;
ALTER TABLE public.ei_typebomb_ip_search_usage RENAME TO ip_search_usage;
ALTER TABLE public.ei_typebomb_item_memory RENAME TO item_memory;
ALTER TABLE public.ei_typebomb_items RENAME TO items;
ALTER TABLE public.ei_typebomb_room_play_events RENAME TO room_play_events;
ALTER TABLE public.ei_typebomb_rooms RENAME TO rooms;
ALTER TABLE public.ei_typebomb_saved_rooms RENAME TO saved_rooms;
ALTER TABLE public.ei_typebomb_search_requests RENAME TO search_requests;
ALTER TABLE public.ei_typebomb_settings RENAME TO settings;
ALTER TABLE public.ei_typebomb_tags RENAME TO tags;
ALTER TABLE public.ei_typebomb_user_profiles RENAME TO user_profiles;

DO $rename_refs$
DECLARE
  f record;
  j record;
  updated_functions integer := 0;
  updated_jobs integer := 0;
  pattern constant text := $pattern$\mei_typebomb_(ai_usage|ip_search_usage|item_memory|items|room_play_events|rooms|saved_rooms|search_requests|settings|tags|user_profiles)\M$pattern$;
BEGIN
  FOR f IN
    SELECT p.oid, pg_get_functiondef(p.oid) AS definition
    FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname IN ('public','etb_private')
      AND p.prokind IN ('f','p') AND p.prosrc ~ pattern
  LOOP
    EXECUTE regexp_replace(f.definition, pattern, '\1', 'g');
    updated_functions := updated_functions + 1;
  END LOOP;
  IF updated_functions <> 10 THEN
    RAISE EXCEPTION 'Expected 10 function updates, got %', updated_functions;
  END IF;
  FOR j IN SELECT jobid, command FROM cron.job WHERE command ~ pattern
  LOOP
    PERFORM cron.alter_job(j.jobid, command := regexp_replace(j.command, pattern, '\1', 'g'));
    updated_jobs := updated_jobs + 1;
  END LOOP;
  IF updated_jobs <> 1 THEN
    RAISE EXCEPTION 'Expected 1 cron update, got %', updated_jobs;
  END IF;
END
$rename_refs$;
NOTIFY pgrst, 'reload schema';
