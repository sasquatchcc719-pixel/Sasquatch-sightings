-- Keep existing line items, estimates, agreements and appointment windows as saved.
-- The two gap-offer functions still qualify promotions using real service dollars.
-- Only the minimum time check uses the pre-change service values.
do $migration$
declare
  affected integer;
  fn record;
  definition text;
  original_check constant text := 'case when service_total<=300 then 120 when service_total<=600 then 180 else 240 end';
  new_check constant text := 'case when scheduling_total<=300 then 120 when scheduling_total<=600 then 180 else 240 end';
  schedule_query text;
  -- These IDs are the live service_catalog_items identities used by service-pricing.ts.
  rate_rows constant text := $rates$values
    ('20aa0522-7ce9-4030-88ed-8c895a8f119b'::uuid, 4, 5), -- step-carpet-cleaning-per-step-charge
    ('8a5740a1-2681-438e-9248-0309fe92bc15'::uuid, 30, 35), -- small-area-walk-in-closet-up-to-100-sqft
    ('a6994150-dfb5-4bf9-822b-40b0511a0539'::uuid, 46, 50), -- regular-size-room-100-to-200-sqft
    ('4c35e246-9936-4c90-a71c-8d94695f372e'::uuid, 90, 100), -- sasquatch-size-room-200-to-400-sqft
    ('950f6dc8-a317-4ebe-b176-ad6524c0d4d8'::uuid, 138, 155), -- monster-size-room-400-to-600-sqft
    ('8e62585b-bfe2-4354-824e-6305cd789054'::uuid, 175, 200), -- jumbo-humungous-room-600-to800-sqft
    ('1f2f1f21-95b1-49ac-a25c-043211deedfc'::uuid, 0.25, 0.29), -- oversized-room-carpet-cleaning-800-plus-sqft
    ('bdd5b3a0-46a6-4c22-b38c-c38949345066'::uuid, 6, 7), -- legendary-step
    ('4b3fa0d1-63b9-47f2-a56f-43281cde770f'::uuid, 50, 55), -- legendary-hall
    ('39a8357e-5c08-4769-ac63-eaeda737d3c7'::uuid, 75, 85), -- legendary-regular
    ('99b1b5d0-51b1-49d6-af3f-eb9e93468b3f'::uuid, 145, 165), -- legendary-sasquatch
    ('aed93843-b3a3-4526-8908-d1e033a3f493'::uuid, 210, 240), -- legendary-monster
    ('c557a835-5e6a-4ae6-8141-90204e114457'::uuid, 265, 305), -- legendary-jumbo
    ('a1cdceae-8f5d-4fc1-87fd-85d898d2c15b'::uuid, 2, 3) -- strip-and-wax-vct
  $rates$;
begin
  execute format($update$
    update public.service_catalog_items c
    set base_price = r.new_price,
        description = case when c.slug='oversized-room-carpet-cleaning-800-plus-sqft'
          then 'Residential carpet over 800 sq ft. Enter measured square feet. The room total at $0.29 per sq ft rounds to the nearest dollar.'
          else c.description end,
        updated_at = now()
    from (%s) r(id, prior_price, new_price)
    where c.id = r.id and c.is_active and c.base_price in (r.prior_price, r.new_price)
  $update$, rate_rows);
  get diagnostics affected = row_count;
  if affected <> 14 then raise exception 'Expected 14 verified active catalog rates, got %', affected; end if;

  insert into public.service_catalog_items
    (name, slug, description, category, base_price, pricing_unit, buffer_minutes, is_active, online_booking_enabled, sort_order)
  values ('Scrub and Wax VCT', 'scrub-and-wax-vct', 'Scrub the existing VCT finish and recoat without full stripping. Quote only.',
    'Hard Surface', 2, 'per_sq_ft', 0, true, false, 506)
  on conflict (slug) do nothing;
  if not exists(select 1 from public.service_catalog_items where slug='scrub-and-wax-vct'
    and name='Scrub and Wax VCT' and category='Hard Surface' and base_price=2 and pricing_unit='per_sq_ft'
    and is_active and online_booking_enabled is false) then raise exception 'Unexpected scrub and wax item'; end if;

  -- Preserve the installed authorization, validation and write logic of each RPC.
  affected := 0;
  for fn in select p.proname,pg_get_functiondef(p.oid) as source from pg_proc p
    where p.pronamespace='public'::regnamespace and p.proname in ('mcp_create_gap_appointment','mcp_convert_gap_estimate')
  loop
    affected := affected + 1;
    if strpos(fn.source, new_check)>0 then continue; end if;
    if strpos(fn.source,original_check)=0 or strpos(fn.source,'service_total numeric;')=0
       or strpos(fn.source,' if extract(epoch from')=0 then raise exception 'Review changed guard in %', fn.proname; end if;
    schedule_query := format($query$
 select service_total - coalesce(sum(l.line_total - l.quantity * r.prior_price),0)
 into scheduling_total
 from %s l
 join (%s) r(id,prior_price,new_price) on r.id=l.service_catalog_item_id and r.new_price=l.unit_price
 where %s coalesce(l.name_snapshot,'') !~* '^(mileage[ /-]*travel|travel fee|tax|fees?|google lsa.*)$';
$query$,
     case when fn.proname='mcp_create_gap_appointment' then
       $rows$(select nullif(x->>'service_catalog_item_id','')::uuid as service_catalog_item_id, x->>'name_snapshot' as name_snapshot, (x->>'unit_price')::numeric as unit_price, (x->>'quantity')::numeric as quantity, (x->>'line_total')::numeric as line_total from jsonb_array_elements(p_plan->'line_items') x)$rows$
     else 'public.ops_appointment_line_items' end, rate_rows,
     case when fn.proname='mcp_convert_gap_estimate' then 'l.appointment_id=p_estimate_id and' else '' end);
    definition := replace(fn.source,'service_total numeric;', 'service_total numeric; scheduling_total numeric;');
    definition := replace(definition,' if extract(epoch from', schedule_query || ' if extract(epoch from');
    execute replace(definition, original_check, new_check);
  end loop;
  if affected <> 2 then raise exception 'Expected both calendar guards'; end if;
end
$migration$;
