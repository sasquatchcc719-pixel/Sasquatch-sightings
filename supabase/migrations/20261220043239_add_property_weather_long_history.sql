-- Longer charts use actual samples, not synthetic timestamps or averages.
-- At most 674 week / 722 month samples fit below the Data API's row cap.
create function public.read_property_weather_chart(p_hours integer, p_now timestamptz)
returns table(observed_at timestamptz, weather jsonb)
language sql stable security invoker set search_path = public, pg_temp as $$
  select sampled.observed_at, sampled.weather
  from (
    select distinct on (
      floor(extract(epoch from h.observed_at) / case when p_hours = 168 then 900 else 3600 end)
    ) h.observed_at, h.weather
    from public.property_weather_history h
    where p_hours in (168, 720)
      and h.observed_at >= p_now - make_interval(hours => p_hours)
      and h.observed_at <= p_now + interval '1 minute'
    order by floor(extract(epoch from h.observed_at) / case when p_hours = 168 then 900 else 3600 end),
      h.observed_at desc
  ) sampled
  order by sampled.observed_at;
$$;
revoke all on function public.read_property_weather_chart(integer, timestamptz)
  from public, anon, authenticated, service_role;
grant execute on function public.read_property_weather_chart(integer, timestamptz) to service_role;
