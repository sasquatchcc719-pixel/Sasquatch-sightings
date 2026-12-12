-- Carrier IDs link usage to physical vehicles, independently of the assigned driver.
alter table public.fleet_trackers add column hologram_device_id text;
create unique index fleet_tracker_cellular_device on public.fleet_trackers(hologram_device_id) where hologram_device_id is not null;
update public.fleet_trackers set hologram_device_id='6874649' where name='Box Truck';
