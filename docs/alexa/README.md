# Kitchen Echo widget: working baseline and update guide

Saved December 11, 2026 after Charles found the replacement widget on the Echo's second widget page, after three or four old Box Truck copies. Start here for future vehicle or weather-station updates.

## The working resource

| Item                       | Value                                                        |
| -------------------------- | ------------------------------------------------------------ |
| Visible heading            | Vehicle temperatures                                         |
| Widget package ID          | `FleetTemperatureMonitor`                                    |
| Installed baseline version | `1.0.0`                                                      |
| Skill                      | Sasquatch Property Monitor                                   |
| Invocation                 | “Alexa, open sasquatch monitor”                              |
| Skill ID                   | `amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792`       |
| Stage / locale             | Development / en-US                                          |
| Target                     | Alexa (Echo Show 21), the kitchen device                     |
| Legacy resource            | `BoxTruckMonitor`; old single-vehicle copies remain separate |

[Edit the working widget](https://developer.amazon.com/alexa/console/ask/displays/widget/amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792/dashboard?skillLocale=en_US#/resource/FleetTemperatureMonitor). [Hosted backend editor](https://developer.amazon.com/alexa/console/ask/editor/amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792/development/en_US).

The new package's actual installation event was `Alexa.DataStore.PackageManager.UsagesInstalled`, `FleetTemperatureMonitor`, version `1.0.0`, location `FAVORITE`, at `2026-12-12T01:53:04Z` (December 11, 6:53 PM Mountain). Charles subsequently confirmed finding that new widget on the second page. Individual displayed numeric values were not separately dictated back. A real scheduled push after installation reported both probes fresh and device delivery successful.

## Files and backups

The portable, non-secret package is checked into this repository:

```text
docs/alexa/FleetTemperatureMonitor/
  manifest.json
  presentations/default.tpl
  documents/document.json
  datasources/default.json
```

`default.tpl` is an `APL_PRESENTATION` wrapper pointing to the document and datasource files. Do not paste raw APL into that wrapper. `src/lib/echo-show-widget-package.test.ts` checks the paths and both bindings. The neighboring `BoxTruckMonitor` folder is a legacy backup, not the resource to extend.

Private recovery on this Mac:

```text
/Users/chuckdeezil/Documents/Codex/2026-12-11/echo-show-refresh/
  confirmed-working-backup/
  SasquatchPropertyMonitor/       # private Alexa-hosted Git checkout
  automatic-delivery.log          # safe delivery evidence
```

The confirmed backup includes a fresh full skill-package export, hosted Lambda source, a Git bundle, archive checksums, and a recovery note. The Lambda source contains existing credentials: keep this backup private and out of the Sightings repository. Its hosted commit is `60fbf97227ca64f8267923477ffb7e83ad82c440`. The skill is also recoverable from its Amazon-hosted Git repository using the official ASK CLI; use the configured `echo-widget-repair` profile in `~/.ask/cli_config`. Never print that file or tokens. ASK CLI version used here: `2.30.7`.

From a new empty private directory, these are the official recovery commands (export creates `skill-package/`; init creates a separate hosted project directory):

```bash
umask 077
npx --yes --package ask-cli@2.30.7 ask smapi export-package \
  --skill-id amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792 \
  --stage development --profile echo-widget-repair
npx --yes --package ask-cli@2.30.7 ask init \
  --hosted-skill-id amzn1.ask.skill.f1ee2703-38be-4931-bc35-20d592b79792 \
  --profile echo-widget-repair
```

The first exports the package structure and current widget sources; the second retrieves the hosted Lambda repository as well. The authoring tool's **Export Code** download contains only document/datasource JSON, not the complete package or backend. If ASK authorization has expired or been revoked, renew the existing developer profile through Amazon; do not copy credentials into commands or this guide.

## Automatic refresh

Sightings sensor readings → authenticated Vercel cron → Alexa Data Store → home widget. The Echo does not need an open skill session or a tap to refresh.

- Worker: `src/lib/echo-show-temperature.ts`.
- Route: `src/app/api/cron/echo-show-temperature/route.ts`; every minute in `vercel.json`.
- Namespace: `SasquatchPropertyMonitor`.
- `boxTruck` → `DS_BoxTruck`; `van` → `DS_Van`.
- Visible fields: `displayTemperature`, `displayLow`, `displayHigh`, `updatedLabel`, `alarmActive`, `alarmLabel`.
- Missing values remain dashes; readings older than five minutes show last-known status and suppress old alarms.
- Production secret names: `ECHO_SHOW_CLIENT_ID`, `ECHO_SHOW_CLIENT_SECRET`, `ECHO_SHOW_DEVICE_ID`, plus the existing cron authorization. The worker reads approved vehicle fields server-side; no GPS, customer records, jobs, or operators go to the widget.

Ordinary sensor-value changes need only the scheduled Data Store push. Do not rebuild or reinstall to refresh readings. The older interactive/history Lambda still fetches only Box Truck; the cron supplies both vehicles. Preserve the existing Box Truck history action until its replacement is implemented.

## Update the layout without repeating the installation loop

1. Export the current cloud package before editing. Verify the working package ID is **FleetTemperatureMonitor**, not the old BoxTruckMonitor. Back up any changed backend privately.
2. Edit `documents/document.json`, retain both Data Store bindings, and increment `manifest.version` from the currently exported version. Keep the existing package ID for ordinary updates. Save APL and manifest, re-open them, and verify the saved content.
3. Build the skill model, then deploy the hosted skill and wait for success. In the console the relevant controls are **Build Model / Build skill**, then **Code → Deploy**. A backend Git push to hosted `master` also deploys that backend; check the hosted deployment status rather than assuming the push finished it.
4. Check the selected physical target after changing Preview/Install mode. It must say **Alexa (Echo Show 21)**. The older **Living Room Show** entry is a different target.
5. Preview is optional and does not load Data Store values. In this incident previews never appeared on the physical screen. Do not repeatedly send Preview or Install as a substitute for evidence.
6. If a development package update needs installation, send **one** controlled install of the intended package/version. Inspect its real CloudWatch `UsagesInstalled` receipt. Repeated Install sends can create additional home cards.
7. Ask Charles to check the new home card, including other widget pages. Confirm the heading, both vehicle rows and changing readings. An authoring preview, “Installation Simulated Successfully,” or Data Store HTTP 200 alone is insufficient.
8. Check scheduled delivery logs for the matching device's successful result and freshness. Preserve missing/stale/error behavior. Save the exact non-secret package in Git, run the package test and relevant worker tests, then commit/push main and verify the production release for Sightings changes.

The successful recovery sequence here was: save/build a separate blank resource with the two-vehicle document → deploy the skill → install **FleetTemperatureMonitor 1.0.0** once → verify its actual receipt → locate the new card on the second widget page. Merely incrementing the legacy resource to 1.0.5/1.0.6 did not visibly replace old cards. The exact reason those old instances retained their layout is not established; do not describe it as a proven cache bug or assume deployment alone solved it.

## Diagnosis and duplicate cleanup

CloudWatch log group: `/aws/lambda/f1ee2703-38be-4931-bc35-20d592b79792`, us-east-1. Open it from the hosted editor's **CloudWatch Logs** control. Search recent events for the package ID or `Widget package context`; set a recent time range to avoid scanning historical installs first.

The small hosted request interceptor records request type, package IDs/version if provided, and a shortened SHA-256 device fingerprint. Compare that fingerprint locally with the configured target without exposing raw IDs. Physical requests here listed the package ID but omitted `packageVersion`; the installation receipt provided version proof. A tap on an existing home card triggers useful evidence. The user only needs to open it and reply in this chat; there is no text-entry step on the Echo.

Keep the new **Vehicle temperatures** card. The old **Box Truck** cards can be removed from the physical widget panel after confirming the desired card. Do not delete the old skill history backend or remove Data Store objects as duplicate cleanup. No remote home-card cleanup control was established in this session.

## Next: a larger property and weather dashboard

Charles wants substantial further updates to this card, including a much larger view containing the weather-station data. Preserve that requirement. Planned readings include outdoor temperature, humidity, wind, pressure and precipitation, with property/vehicle temperatures retained where useful. See [property monitoring context](../PROPERTY-MONITORING-DISPLAYS.md) for the Pi, greenhouse/shed plans and hardware order; existing weather-station fixture values are not verified sensor data.

Before designing a larger home card, check current device/platform sizing support. Amazon's [APL package reference](https://developer.amazon.com/en-US/docs/alexa/alexa-presentation-language/apl-package-reference.html) currently documents `WIDGET_M` as the accepted publishing viewport; changing the authoring simulator size does not establish a larger native widget slot. Plan an expanded full-screen APL dashboard opened from the card if the desired home-card size is unavailable. Do not promise a larger native card before testing it on this Echo.

Extend the approved read-only server-side producer and explicit Data Store bindings for real weather readings, with timestamps, units and stale/unavailable states. Keep it independent of Sightings' Operations weather card: changes there do not automatically change this native Alexa widget. The console also reports an Alexa-hosted migration deadline of March 2027; retain the source and plan that backend migration before the deadline rather than rebuilding this card from old starter files.

## December 18: combined property monitor (package 1.0.1)

The same FleetTemperatureMonitor resource now combines the property station,
Box Truck, and Van. It adds the `weather` Data Store object / `DS_Weather` binding
while preserving both vehicle keys and the legacy history action. `openDashboard`
opens `docs/alexa/property-dashboard.json`, a full-screen APL view populated by
`datasources.property` (weather, boxTruck, van). Standard full-screen documents do
not use the widget DataStore extension. A thirty-second refresh event reloads the
sanitized feed; the device can still bound its display idle time.

The developer package target remains WIDGET_M. Echo/Alexa+ can resize some native
widgets on the physical device, but that does not establish a custom APL XXL slot.
Use the combined home card as the entry to the full-screen view. Do not describe
simulator Hub/Extra Large device presets as a larger installed widget slot.

Station path: real Ecowitt observations → shed RAK → LoRa → office RAK → Mac
`office_receiver_server.py` / `weather_cloud.py` → authenticated POST
`/api/devices/property-weather` → RLS-protected latest station snapshot. The shared
Sightings weather loader prefers this fresh current temperature and keeps the
NWS overnight forecast. Stale station readings use an explicitly labeled NWS
fallback in Sightings; the Echo station object shows unavailable/last-known state.

Cloud writes use `PROPERTY_WEATHER_INGEST_TOKEN_SHA256`; full-screen reads use the
separate `PROPERTY_DISPLAY_READ_TOKEN_SHA256`. Raw tokens stay in private Mac and
hosted-Lambda configuration, never this repository. The read endpoint
`/api/devices/property-display` returns only approved weather and two vehicle
objects. Fresh accepted station samples also refresh the existing kitchen Data
Store; the minute cron remains a fallback. Observation timestamps do not advance
on retries, and delayed old samples cannot replace newer database snapshots.

Private December 18 backup and Lambda tests live under
`/Users/chuckdeezil/Documents/Codex/2026-12-18/echo-property-backup/`.
Retain actual hosted deployment/build/install receipts there. An updated source
package or successful Data Store push is not proof of the physical home layout.

### December 18 installation evidence and runtime

CloudWatch recorded a real `Alexa.DataStore.PackageManager.UsagesInstalled` event
for `FleetTemperatureMonitor` version `1.0.1`, location `FAVORITE`, at
`2026-12-18T22:43:11Z`. This confirms installation receipt, not the visible
home-card layout: Charles initially still saw the older vehicle card. Preserve
that distinction and avoid repeated installs that can add duplicates.

The hosted display launch now opens the combined full-screen dashboard when
Charles says “Alexa, open Sasquatch Monitor.” Audio-only launch and the explicit
Box Truck temperature/history actions retain their previous behavior.

The Mac USB relay runs as the login LaunchAgent
`com.sasquatch.property-weather`. Active source, private configuration, logs and
history are under `~/Library/Application Support/Sasquatch Property Weather/`;
the hardware source project retains `MAC-SERVICE.md` with recovery details. The
office RAK must remain connected to this Mac by USB.

Mac dashboard/publisher polling is two seconds. Installed shed firmware still
transmits every ten seconds. A compiled two-second firmware is prepared locally
but requires USB installation on the shed RAK; the WS69 measurement schedule
remains independent. Do not report the faster radio firmware as installed.

### Confirmed physical layout after reinstall

Charles initially saw old Vehicle temperatures cards despite the 1.0.1 receipt.
He removed the old home cards and reinstalled the existing **Property Monitor**
from the development gallery. His 3:51 PM December 18 photo confirms the
**Property monitor** heading, outdoor **35.4°F**, Box Truck **38.2°F**, Van
**49.2°F**, live labels, wind/gust/rain and **Open dashboard** action.

Keep `FleetTemperatureMonitor` as the working resource. A fresh
`PropertyWeatherMonitor` package was prepared during troubleshooting, but was
never installed and was removed once the existing package was visibly working.
Do not instruct Charles to add that extra package. If a future version still
renders an older layout, verify the current package/version and reinstall the
existing resource after removing old instances before creating another package.
The exact cause of the earlier layout mismatch remains unproven.

The small home card does not establish a larger native slot. Use **Open dashboard**
for the full-screen view, and confirm any physical Resize option separately.

## Kitchen dashboard: use the original animated web page

Charles clarified that the goal is the original animated dashboard, staying open
in the kitchen. The simplified green full-screen APL was the wrong presentation,
even though its live readings worked. Do not replace the designed web dashboard
with another plain APL grid. The small home widget is a launcher and quick glance.

The shared page is `/property-monitor.html`, with the original CSS/SVG animations
in `public/property-monitor/`, plus Box Truck and Van cards. Its scoped read API is
`/api/devices/property-display?view=dashboard`; `history=0` skips the history query
on frequent current polls. Current values poll every two seconds; real minute
observations refresh every minute. The private history table is fed atomically by
the existing ingest function, with thirty-day retention and one stored real
observation per minute. The original Mac minute observations were carried over;
readings are never interpolated or manufactured.

History offers 1h, 6h, 24h, Week (7 days) and Month (30 days). Dashboard requests
may specify `hours=24|168|720`; other values are rejected. The existing `history`
stays at minute resolution for daily high/low. Separate `chart_history` uses the
latest actual observation in each 15-minute bucket for Week, or hourly bucket for
Month, through the service-only `read_property_weather_chart` function. Those
bounded results stay below the Data API row limit. Longer views show dates and
sample spacing; their unrecorded periods remain empty. Range changes refetch
immediately and ignore chart results for a range that is no longer selected.

The private hosted `property-web-dashboard.js` launches that HTTPS page through
APL RenderDocument plus normal-mode ExecuteCommands/OpenURL with matching tokens.
Both the existing card's `openDashboard` action and display voice launch use it;
no widget reinstall is needed for that backend change. The separate read-only
display credential is provided only to the intended device in the URL fragment,
which is not sent in HTTP requests. The page moves it into sessionStorage when
available, removes the fragment, and uses an Authorization header. Restricted
browsers can retain the fragment instead. No service-role or ingestion secret is
in browser assets, and no third-party scripts or analytics run on this page.

At 1920×1080 the shared design fits the screen with current weather, both vehicle
temperatures, animated sensor cards, history and equipment status. Wake Lock and
full-screen requests are feature-detected. A successful browser opening or Wake
Lock does **not** establish permanent Echo kiosk behavior: test the actual Show21
without interaction and after timer/voice interruptions. Amazon's OpenURL does
not promise Silk specifically, and APL idleTimeout cannot control browser idle.
Keep the original Mac dashboard and the previous APL source as recovery copies.

Amazon's Trending Topics tile is part of its home experience, not our widget.
Charles already tried the Home Content toggle and it did not remove the fixed
tile. Do not repeat that as a verified fix or claim the skill developer console
can remove built-in Amazon cards.

### Physical web display confirmed; wall readability update

Charles's 4:12 PM December 18 photo confirms that **Open dashboard** reached the
original web dashboard in the Show's browser, with vehicle readings and a
**Screen kept awake** indicator. His earlier asynchronous green-grid answer did
not establish a current deployment failure. Backend `cb5459e` remains unchanged;
no speculative browser-command replacement was deployed. Permanent idle behavior
remains a separate physical test.

The wall layout now puts the two vehicle readings beside the outdoor hero,
reserving more space for larger sensor numbers, labels and equipment details.
Compass, direction arrow, anemometer, rain, humidity and sunlight illustrations
fill their cards as backgrounds; foreground text remains legible. The history
SVG uses the actual card dimensions and redraws on resize, with larger axes and
controls, instead of centering a small fixed-aspect plot in a wide card.

### Greenhouse space reserved

Rain, humidity and sunlight share one card with three compact animated icons and
the existing live readings. Wind keeps its large background animation. A wider
card labeled **Greenhouse** is intentionally empty until that project is defined;
it has no sensor integration or sample readings. This is a shared web layout
change: refresh the browser once, with no Alexa widget reinstall.

### Inverter readings in the kitchen web dashboard

The equipment card reads a separate `inverter` object from the existing scoped
`view=dashboard` API. The Mac relay sends validated, atomic observations to
`/api/devices/property-inverter` with the existing weather-ingest credential;
`property_inverter_latest` has service-only reads and an ordered ingest function.
Inverter timestamps advance only for new sensor observations, independently of
weather uploads. Readings older than sixty seconds display **Last known**.

The primary charge value displays **—% · BMS percentage unavailable**, with
battery voltage secondary. Charles checked all four battery displays on December
20: **46%, 46%, 49%, 60%**, while the inverter reported **100%**. Do not use the
inverter SOC as a battery percentage or fill level, and do not turn this manual
snapshot into live telemetry. The raw inverter estimate remains in the scoped API
for diagnosis. `battery_connected` remains false because direct
BMS charge and battery temperatures have not been verified. Inverter and DC-DC
temperatures refer to electronics, not battery cells. When optional signed `battery_power_w` is available and fresh, the selected
inverter map treats negative power as charging, positive as discharging and zero
as idle. Only fresh power drives the live flow animation, labeled inverter
reported; cached or absent power stops flow. The live battery graphic shows a
question mark without a level fill until direct BMS charge is available. Manual
charge/discharge previews remain explicit and return to current live flow after
twelve seconds.
No Alexa package rebuild or reinstallation is needed for this HTML change.

### Long-term UV history

The UV index in the combined conditions card opens a separate chart with Week,
Month, Year and All history ranges. The existing scoped display credential reads
`view=uv-history&range=week|month|year|all`; ordinary two-second dashboard polling
is unchanged. Week and Month show actual hourly peaks, Year actual daily peaks,
and All history actual monthly peaks. Day/month grouping uses Mountain Time.
Bars and tooltips retain the winning reading's actual timestamp; empty periods
are not interpolated or filled with zero.

`property_uv_hourly` permanently retains real hourly peaks, independently of the
weather history's thirty-day pruning. An AFTER INSERT/UPDATE trigger on accepted,
ordered `property_weather_latest` writes records the peak in the same transaction.
Only valid numeric UV values from existing weather history/latest observations
are backfilled; zero is a valid measurement. Earlier unrecorded years have no
invented data. The archive table and read function remain service-only behind the
existing display endpoint. No Alexa widget reinstall is required.


### Direct BMS bank telemetry

The equipment card now displays a separate authenticated ESS host/bank BMS summary
from `/api/devices/property-battery-bank`, stored independently in
`property_battery_bank_latest` and exposed as `battery_bank` in the scoped dashboard
API. Actual BMS SOC drives the primary percentage and battery fill only for samples
at most sixty seconds old. Stale samples clear the fill and show an offline label;
inverter SOC is never a fallback. The BMS temperature is a bank-reported value,
without a claimed individual-pack, maximum-cell, or average-cell attribution.

Current retains its reported signed amperage. Charge/discharge polarity has not
been independently established, so BMS current does not drive a directional flow
animation. Existing explicit animation previews remain labeled. Missing Growatt
power/temperatures remain independently stale, and all weather/UV history, both
vehicle cards, and the Greenhouse placeholder remain in place. No Alexa widget
rebuild is needed for this web dashboard update.

With the monitoring lead moved to the battery, the equipment card shows BMS bank
readings only. Growatt inverter/DC-DC rows and old inverter voltage/power fallbacks
are removed. Missing BMS data cannot be filled from cached inverter observations.
The separate backend inverter records remain diagnostic history.

The connected ESS capture pairs status register0x13=0x0167 (low bits11,
discharging per the protocol) with negative current and falling remaining Ah.
Live battery flow therefore uses negative current for outward discharge and
positive current for inward charge; a 0.05A deadband is idle. Stale observations
stop flow. Actual SOC fill stays fixed to the measured percentage while arrows
and status light animate; cycling fill levels remain explicit previews only.
The bank graphic is enlarged from130×80 to300×150px on the kitchen layout,
with a smaller responsive layout on phones. A positive-current hardware capture
has not yet been observed; the charging branch uses the opposite current polarity.
