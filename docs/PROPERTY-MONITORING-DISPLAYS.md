# Property monitoring and kitchen display

Recovered December 11, 2026 from the Codex chats **Set up Pi monitoring foundation** and **Access Existing Pie Chat**. This document separates verified setup history from future hardware plans. Never put API keys, display bearer tokens, or Alexa client secrets here.

## Kitchen Echo Show

Start with the [working widget and update guide](alexa/README.md). It records the confirmed replacement, private recovery backup, update procedure, duplicate-card issue and larger weather dashboard requirement.

The kitchen uses the native private **Sasquatch Property Monitor** Alexa skill and a widget originally labeled **Box Truck Temperature**, on the device named **Alexa (Echo Show 21)**. It is not a duplicate of the Sightings Operations weather card or a Pi dashboard web page. The older offline **Living Room Show** was the wrong device entry.

- Skill invocation: “open sasquatch monitor”.
- Skill ID: `amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792`.
- Development-stage, Alexa-hosted Node.js, `ask-sdk-core`.
- Authoritative backend is **lambda/index.js in Amazon’s hosted editor**. Do not paste backend code into package.json.
- [Backend editor](https://developer.amazon.com/alexa/console/ask/editor/amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792/development/en_US).
- Two-vehicle replacement resource/package: `FleetTemperatureMonitor` **1.0.0**, installed December 11, 2026 at 6:53 PM Mountain. The old `BoxTruckMonitor` cards remain separate legacy instances; a deployment or Data Store refresh does not prove their layout changed.
- [Two-vehicle widget editor](https://developer.amazon.com/alexa/console/ask/displays/widget/amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792/dashboard?skillLocale=en_US#/resource/FleetTemperatureMonitor).
- CloudWatch log group `/aws/lambda/f1ee2703-38be-4931-bc35-20d592b79792`, region `us-east-1`.
- Features: 24-hour, 7-day, 30-day temperature charts, 31°F line, red below-threshold segments, FREEZE ALARM. Existing historical Telegram rule: alarm ≤31°F, recovery33°F; the newer Van sensor has its own33°F limit in Sightings.
- Backend changes: select index.js, Save, Deploy. Widget layout changes: increment version, Save Widget, Build Skill, **Deploy the hosted skill**, then select the actual Echo Show21 and test Preview before Install/Send to Device. Wait for the hosted deployment to succeed; building alone is insufficient. Previous cache mismatch: old “Tap for history” versus corrected “History ↗”. Ordinary data refresh must not require reinstalling.

The widget reads the Alexa Data Store namespace `SasquatchPropertyMonitor`, key `boxTruck`. Fields include temperatureF, lowF, highF, fresh, alarm, receivedAt, history, displayTemperature, displayLow, displayHigh, updatedLabel, alarmActive, alarmLabel.

### Home-card refresh issue

The recovered backend calls refreshBoxTruck only on install, launch/temperature intent, or widget tap. It fetches Sightings and sends a PUT_OBJECT to the current skill user ID. There is no recovered background producer, explaining why opening the card refreshes its home-screen value. `updateStateChanges: AUTOMATIC` updates the package, not sensor data.

The fix requires regular server-side Data Store pushes, independent of skill sessions, using the existing `alexa::datastore` authorization and a registered skill user/device target. Persist the authenticated installation target; bound offline delivery retries and surface stale/error status. Guard null readings explicitly—Number(null) must never produce a false 0°F reading.

[Amazon Data Store API](https://developer.amazon.com/en-US/docs/alexa/alexa-presentation-language/data-store-rest-api-reference.html) supports out-of-session USER/DEVICES targets. [Widget data guidance](https://developer.amazon.com/en-US/docs/alexa/alexa-presentation-language/about-widgets-and-apl.html) describes regular updates. No Alexa notification permission is needed just to refresh widget data; the user chose existing Telegram alerts.

### Background refresh (December 11, 2026)

Sightings now runs `/api/cron/echo-show-temperature` every minute through Vercel Cron. The route requires `CRON_SECRET`; `src/lib/echo-show-temperature.ts` reads only enabled **Box Truck** and **Van** probe temperatures, timestamps and alarm limits through the existing server-side database client. It sends two `PUT_OBJECT` commands in namespace `SasquatchPropertyMonitor`, keys `boxTruck` and `van`. No GPS, jobs, customer data or operator assignments are sent.

The target device was discovered through an authenticated skill invocation and a successful Data Store dispatch; Charles confirmed the kitchen home card changed to 43.1°F without opening it. Production Secrets `ECHO_SHOW_CLIENT_ID`, `ECHO_SHOW_CLIENT_SECRET`, `ECHO_SHOW_DEVICE_ID` persist the existing skill credential and that one compatible Echo target. The worker targets `DEVICES`, not every device on the household account. Device/account IDs and credentials stay out of Git and normal logs.

Data Store HTTP 200 alone is not delivery: inspect the matching device's result. The worker reports delivered, pending or failed separately. Offline commands expire after 30 seconds; later cron runs fetch fresh readings. Probe readings older than 5 minutes show Last known and suppress old alarms. Source failures show an unavailable status; missing values stay dashes, never false 0°F.

The legacy widget package `BoxTruckMonitor` was authored as **Vehicle Temperatures**. Version1.0.6 binds `DS_BoxTruck` and `DS_Van` directly to the two Data Store objects. It has separate temperatures, freshness labels and alarm limits, plus the existing **Box truck history** action. That history still uses the original Alexa-hosted backend. Current non-secret widget source is checked in under `docs/alexa/BoxTruckMonitor/`; do not replace the backend with a starter ZIP. Ordinary sensor refresh requires neither opening the skill nor rebuilding the widget. The first two-vehicle rollout reported Data Store delivery but the physical card still displayed the old Box Truck heading, even after an installation event reported package1.0.5. Reissued as1.0.6 after re-opening the saved APL and manifest to verify both bindings before rebuilding. A full ASK export subsequently verified both package documents and their manifest → presentation → document references. The hosted skill had still been deployed from November 17: the authoring tool explicitly requires Build Model **and Deploy Skill** before installation. The hosted deployment succeeded December 11 at 6:44 PM Mountain. Charles confirmed that even after that deployment the temporary preview did not appear and the old Box Truck card remained. Deployment alone did not resolve the display problem.

The replacement resource, `FleetTemperatureMonitor` 1.0.0, was created from a blank document during diagnosis. A tap on the physical old card reached the diagnostic Lambda and confirmed that it was the same kitchen device receiving scheduled updates; the request listed only `BoxTruckMonitor` and omitted a package version. A single install of the separate replacement was then sent. CloudWatch recorded a real `Alexa.DataStore.PackageManager.UsagesInstalled` event for **FleetTemperatureMonitor 1.0.0** at **2026-12-12T01:53:04Z (December 11, 6:53 PM Mountain)**, FAVORITE location. Charles confirmed finding the new replacement widget on the second widget page, after three or four old Box Truck copies. Individual numeric readings were not separately dictated back; a subsequent scheduled push confirmed fresh Box Truck and Van data delivered to the same Echo. Do not mistake old Box Truck duplicates for the new card. Its non-secret package backup is under `docs/alexa/FleetTemperatureMonitor/`. Both backups use `presentations/default.tpl` as an `APL_PRESENTATION` wrapper referencing `documents/document.json` and `datasources/default.json`; the package contract test verifies those paths and both Data Store bindings. Do not add more home cards while diagnosing a failed preview. After the new card is physically verified, remove obsolete Box Truck duplicates from the device; do not delete the legacy backend history handler.

The Alexa-hosted repository contains a small request interceptor (commit `60fbf97`) that logs request type, installed package IDs/versions when supplied, and a 12-character SHA-256 device fingerprint. It does not log raw device/account IDs or temperatures. The physical device omitted `packageVersion` in its context, so use the actual installation lifecycle event for version proof.

The Alexa console banner reports the hosted-skill migration deadline as March 2027; migrating the remaining history/voice Lambda is a separate follow-up.

### Narrow cloud feed

`https://sightings.sasquatchcarpet.com/api/devices/box-truck/temperature` uses a dedicated bearer read token, authorized by its hash in fleet_temperature_display_tokens. Supports days1/7/30/90. It exposes Box Truck temperature/history only. It does not expose Van, GPS, jobs, customers, shed or greenhouse data. Adding those requires an explicit scoped feed and widget update; Operations-card changes do not automatically propagate.

## Separate Raspberry Pi property dashboard

- Pi5 hostname `afterhours`, user `clsewell970`.
- Dashboard: `http://afterhours.local:8780/`; historical LAN address `http://10.0.0.137:8780/`.
- Verified USB gadget path November25: `http://10.12.194.1:8780/`; Mac interface10.12.194.2/28.
- Deployed source `/home/clsewell970/property-monitor`; user service `property-monitor`.
- Python standard-library HTTP server; recovered app version0.2.0; SQLite `data/property-monitor.db`; default retention90days.
- Samples Pi status and polls narrow Sightings Box Truck feed once/minute.
- Telemetry POST `/api/v1/telemetry` with X-Property-Token; read endpoints `/api/v1/health`, `/api/v1/status`, `/api/v1/history`, `/api/v1/box-truck-history`.
- Tokens remain in Pi config/api-token and config/sightings-temperature-token. Existing Mac Ed25519 SSH access is documented in recovery files.
- Telemetry/display only; no control endpoint. ESP32 controllers remain autonomous.

Source/recovery on Charles’s Mac:

- `/Users/chuckdeezil/Documents/Codex/2026-11-17/referenced-chatgpt-conversation-this-is-an/work/property-monitor`: README.md, app.py, static/index.html, tests/test_app.py, systemd/property-monitor.service.
- `/Users/chuckdeezil/Documents/Codex/2026-11-25/property-monitor-recovery`: README.md, baseline, Connect to Property Pi.command, Connect to Pi over USB.command.
- November17 outputs contain source ZIPs/backups. The Alexa starter there is version1.0.0 and is **not** the current1.0.4 cloud source. Never overwrite the working skill with that starter.

## Weather station next

The property dashboard has separate battery_shed, weather_station, greenhouse, Box Truck and Pi-health subsystems. Planned weather readings: wind, temperature, humidity, pressure, precipitation. `weather-roof`, weather_station, wind_mph12.5 is a test fixture, not verified live station data.

Recovered hardware order: three RAK19007+RAK3312 US915 kits and two RAK1901 SHTC3 temperature/humidity modules. The November25 recovery found no radio receiver or USB serial device attached. No verified final anemometer/rain-gauge/pressure-sensor bill of materials was found. Confirm the arriving parts before selecting firmware or wiring.

The intended Echo integration is a small approved read-only copy of property readings. Keep property controls and private customer/job systems separate. Meshtastic was shelved as an independent emergency system.
