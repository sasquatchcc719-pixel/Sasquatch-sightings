insert into public.lead_source_options (
  source_key, customer_label, internal_label, reporting_category,
  display_order, is_active, is_public, requires_detail, detail_label
) values (
  'youtube', 'YouTube', 'YouTube', 'social', 55, true, true, false, null
)
on conflict (source_key) do nothing;
