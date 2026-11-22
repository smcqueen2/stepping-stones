# More local tide and water-level sources

Research checked 7 November 2026 after the owner asked to replace the home-page Newport tide reference with Ogmore-by-Sea or Porthcawl.

## Findings

| Source | What it supplies | Current finding | Appropriate use |
| --- | --- | --- | --- |
| NRW Ogmore at Penybont, station 4115 / parameter 112 | Actual tidal-river level, metres at the gauge | Online; recent 48-hour series returned 192 readings, latest 7 November 20:00 UTC at 0.483 m | More local water-condition evidence; do not relabel this as a coastal tide height or mAOD |
| Porthcawl tide predictions | High/low tide predictions for the nearby port | Met Office explicitly uses Porthcawl for Ogmore-by-Sea beach, 2.8 miles away | Relevant local tide timetable; an automated reusable feed needs appropriate API access/licensing |
| NRW Mumbles, station 72939 / parameter 10253 | Actual coastal tide height, mAOD | Offline; latest NRW observation remains 7 December 2024 05:00 UTC, -5.431 mAOD; EA measure metadata returned no latest reading | Not a current replacement for Newport |
| Existing Open-Meteo Marine request for the Ogmore coast | Modelled coastal sea-level history/forecast including tides, referenced to mean sea level | Returns hourly model output including the past twelve hours; selected sea cell 51.458336, -3.7083282 | Can provide a geographically local estimated tide curve matching the existing timing guide, explicitly labelled modelled/estimated |
| Existing NRW Newport, station 72839 / parameter 10254 | Actual regional coastal tide height, mAOD | Online, used by the existing model and observed tide mini-graph | Measured regional reference, not an Ogmore/Porthcawl measurement |

No public live coastal tide-gauge feed at Ogmore-by-Sea or Porthcawl was found in the sources checked. This is not proof that no private/local instrument exists. The EA/NTSLF national network list has Mumbles and Newport; NRW's Porthcawl flood-warning page points to the offline Mumbles station. Public Porthcawl tide tables are predictions rather than a substitute live sensor feed.

Penybont's official description calls it a tidal site on the Ogmore at the bridge to the sewage works, downstream of Bridgend and Keepers Lodge on the Ewenny. Its national grid reference is SS8767176568. The inspected 48-hour level range was 0.474–1.772 m. These figures are a dated feed check, not thresholds, crossing depth or a calibration.

## Primary sources

- [NRW Penybont station](https://rivers-and-seas.naturalresources.wales/Station/4115): station description, status and local river-level graph.
- [Penybont station metadata](https://rivers-and-seas.naturalresources.wales/Station/GetData/4115?includeStationParameters=true): parameter 112 is **River Level**, unit `m`.
- [NRW Mumbles station](https://rivers-and-seas.naturalresources.wales/Station/72939): offline status and reason, with old latest reading. Metadata endpoint is the same pattern, station 72939.
- [NRW Porthcawl flood area](https://flood-warning.naturalresources.wales/detail/102FWC404B?culture=en-GB): associates the area with Mumbles, not a published Porthcawl gauge.
- [Met Office Ogmore-by-Sea beach forecast](https://weather.metoffice.gov.uk/forecast/gcjkv2ck5?new-design=true): labels Porthcawl as the nearby tidal prediction station and distinguishes predicted heights above chart datum.
- [NTSLF UK tide-gauge network](https://ntslf.org/tides/uk-network) and [EA gauge API](https://environment.data.gov.uk/flood-monitoring/doc/tidegauge): observed network, units and available metadata. Checked EA endpoint `https://environment.data.gov.uk/flood-monitoring/id/stations?type=TideGauge&unitName=mAOD&lat=51.461&long=-3.631&dist=100`.
- [ADMIRALTY API FAQ](https://developer.admiralty.co.uk/faqs): free Discovery does not allow data caching; Foundation/Premium permit it. Existing static Pages generation caches public JSON, so switching to a licensed port-prediction API needs a deliberate access/licence choice. No account/key/licence was created and no tide tables were scraped for republication.
- [Open-Meteo Marine documentation](https://open-meteo.com/en/docs/marine-weather-api): coastal tide model approximately 8 km resolution, with limited coastal/estuary accuracy. MSL output is not interchangeable with NRW mAOD. Existing attribution/licensing notes are in [tide-timing.md](tide-timing.md).

## Official Porthcawl predictions: API, annual file or website extraction

The owner subsequently asked about official Porthcawl tide times and scraping. This broadens the decision beyond the initial observed-regional-versus-local-model question. Official port predictions are suitable for future high/low times without needing a continuously operating sensor at the port. The Met Office's [Porthcawl Rest Bay page](https://weather.metoffice.gov.uk/forecast/gcjkgjpqy?new-design=false) explicitly identifies Porthcawl tide information and credits ADMIRALTY tidal data, Crown copyright/database right.

1. **Licensed annual data file.** [UKHO TPS](https://tps.admiralty.co.uk/) supplies yearly predictions for UK primary/secondary stations, current year plus the next two years. Its [pricing page](https://tps.admiralty.co.uk/Home/PricingAndCoverage), checked 7 November 2026, lists one station/year/format as a unit. Standard PDF/ASCII high-low, hourly or ten-minute formats are listed at GBP45 excluding VAT / GBP54 including VAT for one to five units; the separately listed combined high-low/interval category has different pricing. These are supply prices, not a confirmed all-inclusive quote for website republication. Confirm exact Porthcawl product/format, public-web use, redistribution of JSON and any copyright licence fee before purchase. With the appropriate rights, a small preloaded annual timetable fits Pages well and avoids recurrent data requests for astronomical event times. Interval heights are needed for a detailed curve; high/low events alone are insufficient for that curve without interpolation.
2. **Official tidal API.** Foundation/Premium support caching according to the [current API FAQ](https://developer.admiralty.co.uk/faqs). Free Discovery supplies high/low events, but its no-caching rule does not suit publishing generated JSON in Pages. A subscription/access fee and a copyright/publication licence are distinct questions; no total API price or free licence eligibility has been confirmed. Existing GitHub data generation could fetch an appropriately licensed feed and publish validated data; no reporting backend is needed.
3. **Website extraction with permission.** Technically possible in the existing GitHub build: parse the table, validate port/date/event ordering/GMT-BST/coverage and publish the next events, with clear failure states. HTML layout changes and rate limits make it less robust than structured data. The permission to fetch a page and permission to republish its tidal data must both be established. [EasyTide FAQ](https://easytide.admiralty.co.uk/FAQs) explicitly says it cannot be used to place predictions on another website, while links are welcome. Met Office's displayed port data credits ADMIRALTY; scraping its HTML does not bypass the underlying data's reuse requirements. No scraper was implemented or tide table republished.
4. **Existing free local coastal model.** Open-Meteo remains a no-key, approximate option for the Ogmore/Porthcawl coastal area, with its documented coastal limitations. It is not the official port timetable. It can remain a clearly labelled fallback if the owner chooses that tradeoff.

For this single-location hobby site, investigate a licensed annual Porthcawl timetable first; it could deliver authoritative local event times with minimal runtime machinery. Prefer a reusable machine-readable format, and include both events and interval heights if the same source is to supply the graph. Exact supply/publication costs and access still need confirmation; no purchase, account/key creation, permission request or message to the provider has been made.

The existing high/low guide already uses the Ogmore coastal model; the observed mini-graph and legacy risk input use Newport. Penybont remains a separate potential local water-level improvement. Never rename Newport, equate river m/MSL/mAOD/chart datum, or switch model calibration implicitly.

Application code and release remain unchanged at f9c2036. Only this research checkpoint is added locally; implementation follows the selected source/access route.
