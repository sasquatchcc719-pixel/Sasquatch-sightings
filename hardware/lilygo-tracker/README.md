# LILYGO van tracker

T-SIM7670G-S3 Standard H802: 16 MB QIO flash and **2 MB QSPI PSRAM**. Reuses the Waveshare tracking/queue/HTTPS/OTA implementation with a build-time board profile. ESP32 Arduino core 3.3.4, ArduinoJson 7.4.2 and OneWire 2.3.8 are required.

```sh
arduino-cli compile --fqbn 'esp32:esp32:esp32s3:FlashSize=16M,FlashMode=qio,PSRAM=enabled,CDCOnBoot=cdc,PartitionScheme=app3M_fat9M_16MB' \
  --build-property 'compiler.cpp.extra_flags=-DSASQUATCH_LILYGO_SIM7670G_S3' \
  --build-path /tmp/sasquatch-lilygo-build hardware/waveshare-tracker/tracker
```

UART TX4/RX5; DTR7 LOW; supply capability42 HIGH. Startup tests AT and exits stale CMUX before using a 100 ms HIGH pulse on PWRKEY46. GNSS antenna bias uses **modem GPIO1**, controlled by `AT+CGDRT=1,1` and `AT+CGSETV=1,1`; it is not ESP32 GPIO1. Attach LTE and GNSS antennas to their respective connectors. USB programming uses ESP-USB. The ADC battery divider is GPIO8 ×2; measurements under USB may reflect charging, rather than battery state.

Firmware **0.1.1** enables one externally powered DS18B20 temperature probe: adapter **DAT to GPIO14**, **VCC to 3V3**, and **GND to GND**. On the component side, with the ESP32 shield left, modem right, and USB ports on the upper edge, these are the fifth, first, and second pins from the left on the bottom header. The adapter must provide the data pull-up to 3V3; do not power it from VBUS/5V. GPIO14 is available because this tracker does not use the camera. CRC-checked readings appear in USB status and regular telemetry, with a sample saved every five minutes even without a GPS fix. Missing/unreadable probes report null rather than a fabricated temperature.

The Waveshare RGB LED and camera pin map are not driven on H802. Camera requests return a clear unsupported error. Firmware identity and signed OTA board identity are distinct, so a Waveshare release cannot be installed on H802.

Firmware **0.1.2 / sequence 10** requires NTP or a valid GPS UTC fix before recording temperature history or uploading. The modem clock is only a TLS bootstrap: it was observed seven hours ahead on startup, which poisoned an entire upload batch with a future temperature timestamp. After verified time is available, future-dated legacy temperature records are preserved in `/temperature-future-v1.bin` and removed from the active upload queue. Valid GPS and temperature records remain queued until acknowledged. USB status exposes `clockVerified` and `temperatureTimeRejected` for verification; do not loosen the server's future-timestamp validation.

Customer arrival tracking uses the normal job **On My Way** text and the technician's current vehicle assignment. CGPSINFO does not provide a satellite count: the customer-arrival database functions accept a missing count with a valid fresh fix, while rejecting an explicitly reported count below four. Preserve trip expiry, assignment checks, GPS freshness and automatic link closure at arrival. Run `node scripts/test-customer-arrival-postgres.mjs` for the isolated PostgreSQL regression; it never sends customer messages. The Van's saved cold limit is **33°F**, checked every minute and sent through Telegram, with recovery at 35°F.

Firmware **0.1.3 / sequence 11** shortens a previously scheduled parked upload when motion resumes, preserving the 30-second moving interval and failed-upload backoff. The installed road test exposed an exact five-minute gap after a stop/start despite resumed movement; waiting for the old parked deadline made customer ETA stale. This release can be installed through signed cellular OTA after a parked restart, then must be verified from the device's reported version and fresh moving uploads.

For cellular-only provisioning, `configure` accepts empty `ssid` and `password` strings with the normal HTTPS endpoint and unique device token. Supplying real Wi-Fi settings enables the existing fallback. Hologram APN remains `hologram`. Device credentials, original flash backup, SIM information and base coordinates stay outside Git. Never clone another vehicle's token.

`modemDiagnostic` reports model, SIM readiness, registration, signal and GNSS power without identifiers or locations. Normal status includes board identity and detected PSRAM. `initializeStorage` explicitly initializes an unformatted queue; it never silently formats a failed mounted queue.

For signed releases, use `hardware/waveshare-tracker/tools/firmware-release.mjs --board lilygo-h802 --version sasquatch-lilygo-h802/X.Y.Z` with the existing key, tracker and sequence arguments. Initial USB firmware uses sequence 5; future releases must use a higher sequence. Default publishing and builds remain Waveshare V2.

Release sequences are unique across both board types. The database migration `20261211232811_allow_lilygo_tracker_firmware.sql` permits the H802 board identity without changing firmware storage access or device authorization.

Run the sensor tests for both board profiles before release:

```sh
c++ -std=c++17 -Wall -Wextra -Werror -DSASQUATCH_LILYGO_SIM7670G_S3 -Ihardware/waveshare-tracker/tests/stubs hardware/waveshare-tracker/tests/temperature_probe_test.cpp -o /tmp/lilygo-probe-test
/tmp/lilygo-probe-test
c++ -std=c++17 -Wall -Wextra -Werror -Ihardware/waveshare-tracker/tests/stubs hardware/waveshare-tracker/tests/temperature_probe_test.cpp -o /tmp/waveshare-probe-test
/tmp/waveshare-probe-test
```

Hardware source: [LILYGO H802 documentation](https://github.com/Xinyuan-LILYGO/LilyGo-Modem-Series/blob/main/docs/en/esp32s3/sim7670g-s3-standard/README.MD) and [official startup example](https://github.com/Xinyuan-LILYGO/LilyGo-Modem-Series/blob/main/examples/ATdebug/ATdebug.ino).
