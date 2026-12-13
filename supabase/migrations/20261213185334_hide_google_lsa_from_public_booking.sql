-- Keep Google Local Services available for staff and automatic attribution.
update public.lead_source_options
  set is_public = false
  where source_key = 'google_lsa' and is_public;
