# Local NRW readings and official warnings

Implemented 7 November 2026. The GitHub Pages site now reads official flood warnings from the Cloudflare monitoring Worker.

## What changes and what stays calibrated separately

| Input | Use | Measurement |
| --- | --- | --- |
| Ewenny at Keepers Lodge, station **4099**, parameter **64** | Preferred home-page river number and twelve-hour observed graph; also detailed Readings | River level in **m**. The inspected feed supplies no datum; do not assume AOD or depth over the stones. |
| Ogmore at Penybont, station **4115**, parameter **112** | Separate downstream reading/trend/time in Readings | Tidal-influenced **river** level in **m**, datum unspecified by the feed. Not coastal tide height. |
| Ogmore at Bridgend, station **4083**, parameter **110** | Existing environmental model input; explicitly labelled Model river in Readings | Existing river-level scale, unchanged. Not silently substituted into the local Ewenny tile. |
| Regional NRW coastal gauge: Newport **72839** / **10254**, Avonmouth Portbury **72639** / **10245**, Ilfracombe **72439** / **10249** | Existing tide graph and environmental model input, in fallback order | Tide Level in **mAOD**. Local river gauges use their own measurement scales. |
| Existing Open-Meteo Marine coastal model | Existing approximate high/low guide/countdown | Estimated coastal timings; its MSL output does not enter the crossing calculation. |

Live feed checks returned both local stations online, River Level parameters 64/112, unit `m`. Station metadata is validated against the expected station/parameter/type/unit before accepting the series. Null/blank/non-numeric and future observations are excluded. Failure leaves that station unavailable; it does not invent zero, borrow another station's datum or interrupt the other feeds. Each local reading ages independently, using the existing 120-minute gauge expiry. The local river graph uses the same actual-reading sampling, gap handling and per-graph scale as before.

The risk model uses Bridgend, the regional tide gauge and rainfall. It normalises the previous 48 hours of observations and applies weights, trend extrapolation, a rainfall coefficient and classification thresholds. Calibrating with Keepers Lodge or Penybont requires timestamped observations at the crossing, documented station datums and model versions, and separate validation. [Community observations](community-reports.md)

Each model gauge must match its configured NRW station, parameter, measurement type and unit. The model uses at least eight distinct observations with explicit time zones from the 48 hours ending at the captured run time. Tide selection follows the configured order until it finds a gauge with fresh, validated observations. If all eligible tide readings are stale, the most recent is retained for reference. A missing or stale model gauge makes the crossing estimate and forecast unavailable. The site can still show independently available readings, coastal tide times and official warnings.

## Official warning API

The supported **Open Data - Live Flood Warnings and Alerts API - Version 3** was inspected in the [NRW developer portal](https://api-portal.naturalresources.wales/api-details#api=open-data-live-flood-warnings-and-alerts-api-version-3). The documented complete-feed operation is:

```http
GET https://api.naturalresources.wales/floodwarnings/v3/all
Ocp-Apim-Subscription-Key: <NRW subscription key>
Accept: application/geo+json, application/json
```

A keyless request was tested and returned **401 / missing subscription key**. The portal advertises free open-data access and OGL reuse with attribution. No account/key was created, purchased, entered into chat or placed in frontend assets.

The v3 contract is a GeoJSON FeatureCollection. Relevant feature properties are `FWACODE`, `DESCRIPTION`, `TIDAL`, `SEVERITY`, `SEVERITYVALUE`, `TIMERAISED`, `SEVERITY_CHANGED`, `RIM_CHANGED`, `RIM_ENGLISH` and `RIM_WELSH`. Numeric severity is 1 Severe Flood Warning, 2 Flood Warning, 3 Flood Alert, 4 Warning no Longer in Force. The implementation normalises English text, identity, severity and message/issue/severity-change times; it derives official links from a curated area ID, never from arbitrary response HTML/URLs. Commentary is rendered as text.

The live feed checked on 1 December 2026 used Unix millisecond dates and `null` for `TIDAL`. Dates in that format and ISO timestamps with an explicit time zone are normalised to UTC ISO strings. The website retains `null` as an unknown tidal classification and presents the alert using NRW's reported severity.

The all-areas feed is filtered by exact IDs from `data/nrw-warning-areas.json`, not nearest point or station. No public warning webpage is scraped during generation.

| Area | Reason for monitoring |
| --- | --- |
| [102FWB402A — Tidal area at Ogmore Castle](https://flood-warning.naturalresources.wales/Detail/102FWB402A) | Explicitly covers properties near the public house and castle. |
| [102FWB108A — River Ewenny at Ewenny Village](https://flood-warning.naturalresources.wales/Detail/102FWB108A) | Its official description also explicitly includes the public-house vicinity at Ogmore Castle, as well as the B4265 bridge. |
| [102WABF20 — Rivers Llynfi and Ogmore](https://flood-warning.naturalresources.wales/Detail/102WABF20) | Wider river-catchment alert context, connected to the downstream Ogmore system; labelled wider area, not a claim of flooding at the stones. |
| [102WABF21 — River Ewenny and Vale of Glamorgan west](https://flood-warning.naturalresources.wales/Detail/102WABF21) | Wider Ewenny catchment alert, including the river monitored at Keepers Lodge upstream of the crossing. |
| [102WABT04 — Swansea Bay and the Gower coast](https://flood-warning.naturalresources.wales/Detail/102WABT04) | Official description spans Llangennith to Llantwit Major, including the Ogmore coast. Labelled wider coastal context. |

The five area IDs are listed in Readings. Wider catchment and coastal alerts give regional context. Warning-area boundaries and definitions can change.

## Status and precautionary advice

- Fresh Flood Warning / Severe Flood Warning: main advice becomes **Do not cross**, with distinct severe-warning styling/text. This works even if the environmental model is missing.
- Flood Alert: advice is at least **Caution**; it never lowers an existing higher-risk model result.
- A successful, valid, recent complete feed with no active relevant features: Readings and Forecast show **No active NRW warnings** for the monitored areas. The homepage hides its notice once any recent clearance expires.
- A verified withdrawal (severity 4) ends the escalation. The site shows the clearance and its timestamp for up to 24 hours from NRW’s severity-change time, including if a later check fails. A new check does not restart the display window.
- A reviewed NRW area history can also retire a cached warning when the area, severity and start minute match and NRW cleared it after the cache check. The notice shows the recorded clearance time and keeps any live feed outage visible. A newer warning takes priority. The rolling graph history cannot supply a clearance because its end times can also represent the last successful check.
- Missing key, authentication/rate-limit/server errors, timeout, malformed/partial feed, unknown relevant severity or unverifiable dates: **status unavailable**, never “no warnings”.
- During an outage, a last-known active warning is named for up to 24 hours from the last successful check. The site then shows **NRW warning status unavailable** and keeps the precautionary advice until a newer valid response clears it. An older deployment or cached response cannot erase a newer warning already seen by the tab.

The forecast shows the current NRW notice above the plot, including its time and source. During an alert or warning the model line becomes neutral, and the selected forecast hour uses the same warning advice as the landing page. When the warning status is unavailable, the chart labels low scores as lower model risk. Treat current advice as applicable while the alert or warning is in force and check NRW for updates.

NRW's [public data catalogue](https://api-portal.naturalresources.wales/apis) lists recent and historical gauge readings and a separate [five-day area-level risk outlook](https://5-day-flood-risk.naturalresources.wales/). The river line in this project is a projection of the recent Bridgend trend plus modelled rainfall. Keepers Lodge provides observed Ewenny levels in Readings.

Warning **check time** is separate from issue/message time. An old message can still be active in a fresh feed. Only successful parsing sets `checkedAt`; failed attempts use `attemptedAt` and retain the original successful time under `lastKnown`. The browser expires verification after **45 minutes**: an operational allowance for source publication, scheduled build and client refresh, not a physical safety threshold or guaranteed delivery time. Re-rendering an open tab never resets that clock. A failed browser JSON refresh also removes verification immediately.

NRW requests have a 15-second timeout; browser data requests have the existing 10-second timeout. Demonstrably old intermediary cache responses are rejected. Dates must include an explicit zone/offset; the integration deliberately does not guess the meaning of unqualified provider times. All display times use Europe/London with GMT/BST.

## Refresh, caching and failure isolation

The monitoring Worker refreshes the local station measurements and NRW warnings independently of the environmental model. The public snapshot contains normalised measurements and statuses.

Each Worker keeps its own timestamps in KV. If a job fails to publish, its previous snapshot ages normally while the other job can still publish. If the NRW request fails, the monitoring payload marks warnings unavailable and carries forward any last successful status with its original check time.

The Workers refresh every 15 minutes. The browser requests the snapshot every 15 visible minutes and ages statuses every minute. Historical readings expire using their own observation times.

## Alert periods on the river charts

All five Keepers Lodge chart ranges shade recorded NRW Flood Alert, Flood Warning and Severe Flood Warning periods for Ogmore Castle, Ewenny Village, the Ewenny catchment and the Llynfi/Ogmore catchment. The chart inspector shows matching areas and severities with the observed reading. The month and year ranges compare against the full six-hour or daily reading interval. The regional Newport tide graph and crossing model are independent of these annotations.

The chart starts with [verified pairs of issue and clearance times](../data/nrw-warning-history.json) from the public area histories checked on 3 December 2026. The area links are in the table above. NRW limits those histories to ten status updates per area. October timestamps were converted from British Summer Time where applicable. The backfill is partial. Contains Natural Resources Wales information © Natural Resources Wales and Database Right. See [NRW's historical dataset listing](https://datamap.gov.wales/documents/2644).

The monitoring Worker saves further confirmed periods with its existing KV write and publishes them as optional `monitoring.warningPeriods` entries in the snapshot. Periods are kept for 366 days, up to the latest 512. When a check fails or a warning disappears without a confirmed matching transition, the archived band stops at the last verified check. A later report of the same phase can confirm a longer period. The displayed bands are a partial historical record and areas with no shading may still have had alerts. The separate 24-hour rule applies only to the current warning banner.

## NRW key setup and rotation

1. Sign up at the [NRW API portal](https://api-portal.naturalresources.wales/) and subscribe to **Open Data - Live Flood Warnings & Alerts API Data**. Use a subscription key authorised for the v3 product.
2. In Cloudflare, open **Workers & Pages → stepping-stones-monitoring → Settings → Variables and Secrets**. Save or replace the encrypted secret named **`NRW_API_KEY`** and deploy the change.
3. After the next scheduled refresh, check `monitoring.floodWarnings` in the [public snapshot](https://stepping-stones-data.mcqueen-4.workers.dev/data/snapshot.json). Confirm `status` is `available` and `checkedAt` is newer than the secret deployment.
4. If the status is unavailable, use the reported reason to guide the check. `authentication` points to the key or subscription. `invalid-response` calls for checking the authenticated v3 response format. Keep the key and raw request headers private.

The Pages workflow uses the public snapshot URL. A local frontend preview uses the hosted snapshot through Vite. When running a separate local monitoring Worker, use its ignored `.dev.vars` file for the key.

## Validation limits

The local gauge metadata/series and keyless 401 response were verified live. On 11 November 2026, the owner's Active v3 subscription and configured secrets were verified by successful authenticated generation in both GitHub Actions (16:10 UTC) and the Cloudflare monitoring Worker (16:30 UTC). Both returned a valid empty list for the monitored areas; the frontend accepted that live result. Parsing, active severities, withdrawals, empty/invalid feeds, stale/future data, failures, last-known retention and warning/model separation are covered by clearly labelled fixtures. No live active-warning event was simulated or claimed. Unexpected schema or timestamp differences still fail to unavailable, rather than inventing a clean status. No model calibration is claimed. See [the frontend cutover and rollback guide](cloudflare-worker.md#website-connection-and-rollback).
