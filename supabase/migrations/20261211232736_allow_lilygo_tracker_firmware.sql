-- Keep releases private and signed, while permitting the van's distinct board identity.
alter table public.fleet_firmware_releases
  drop constraint fleet_firmware_releases_board_check,
  add constraint fleet_firmware_releases_board_check
    check (board in ('ESP32-S3-SIM7670G-4G-V2', 'LILYGO-T-SIM7670G-S3-H802'));
