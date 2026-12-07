# Location module

Finds the user's position on-device from BLE beacons (indoors) and GPS (outdoors), steadied by step + compass
tracking (PDR), and emits one smoothed stream of `LocationFix`es for the map UI and routing. Nothing here talks to a server (C02).

The app reaches it through the core module, `app/composables/useNavigation.ts` (`position`, `startLocation`,
`routeTo`, ...). To use the service directly:

```ts
import { createDeviceLocationService, spnVenue } from '~/utils/location/LocationService'

const location = createDeviceLocationService({ gps: false })
const unsubscribe = location.subscribePosition((p) => { /* p.x, p.y (map fractions), p.floor, p.accuracyM */ })
location.subscribe((fix) => { /* raw fused fix: fix.enu, fix.floorId, fix.accuracyM, ... */ })
location.onEvent((event) => { /* floorChanged, buildingEntered, ... */ })
location.onStatus((status) => { /* e.g. { provider: 'ble', state: 'permission-denied' } */ })
await location.start(spnVenue)
// later: unsubscribe(); await location.stop()
```

`LocationService.ts` is the only file the app should import (it re-exports the types and `spnVenue`).
Everything else is internal.

> Nuxt auto-imports only top-level files in `app/utils/`, so nothing in this folder is auto-imported.
> Import it explicitly as above. Don't add an `index.ts` here.

## Coordinate model

| Frame | Units | Used for |
| --- | --- | --- |
| **WGS84** `{ lat, lon, h }` | degrees, meters above the *ellipsoid* | Canonical. Venue origin, building footprints, GPS. |
| **ECEF** `{ x, y, z }` | meters | Only as a step between WGS84 and ENU. |
| **ENU** `{ e, n, u }` | meters east / north / up of the venue origin | The working frame. Beacons, fusion, every emitted fix. |
| **Plan** `{ x, y }` | pixels or grid cells, x right, y **down** | Floor plan images and the pathfinding grid. |

- `VenueConfig.origin` anchors ENU. Pick one point per campus and never move it, or every stored ENU
  coordinate shifts.
- Each floor has a `FloorTransform`: plan point (0, 0) sits at ENU `origin`, plan units are scaled by
  `scale` meters, and the plan is rotated so its "up" points at compass bearing `rotationDeg`
  (0 = north-up). `floorZ` is the floor's ENU height. Use `planToEnu` and `enuToPlan` in `geo/floorTransform.ts`.
- The rest of the repo stores map positions as **fractions (0–1)** of the SVG's width and height
  (see CLAUDE.md). A floor's optional `plan: { width, height }` is the SVG's size in plan units;
  `toMapPosition` (`mapPosition.ts`) divides by it to turn a fused fix into a `MapPosition`
  `{ x, y, floor, accuracyM, timestamp }`. Floors without `plan` produce no `MapPosition`.
- **SPN1** (`venues/spn.ts`): plan units are map widths (the plan is 1 × 0.457867). The level 1 transform
  is fitted (`geo/georef.ts`) from three satellite-surveyed corners: 0.76 m RMS, map ≈ 126 m wide,
  map "up" ≈ east. Level 2 (plan 1 × 0.399778, its own SVG frame) is fitted by image registration
  (`venues/spn.ts`, ~1 m); its floor height (4.27 m) is assumed, which doesn't affect 2D positions.
  The `beacons` list is empty in code: see **Beacon data** below.
- Every fix has `enu` + `floorId` (null outdoors) + `wgs84`. `accuracyM` is roughly a 1-sigma horizontal
  radius. Headings are degrees clockwise from **true** north.

## Beacon data

Beacon positions and path-loss fits live in the on-device SQLite database (`beacons` table, `app/db/schema.ts`),
stored as **WGS84 lat/lon**, never in a survey's local frame. They come from bSLAM survey exports bundled in
`public/data/surveys/` and imported on first launch by `app/db/seed.ts` → `importBeaconSurvey` (`app/db/beacons.ts`).

- `useNavigation` reads them with `listBeacons(db)` and passes them through `withStoredBeacons(spnVenue, rows)`
  (`beaconRegistry.ts`), which converts lat/lon to ENU and keeps only trusted beacons: `manual`, `good`, `fair`.
  `ambiguous`, `poor` and `insufficient` rows are stored but not used (`BeaconRegistryOptions.statuses`).
- **vBLE:** each Mist AP sends one Eddystone instance per beam of its vBLE array. Surveys exported with
  `group_virtual_beacons` store one row per AP, with the beam digit of the instance replaced by `*`
  (`41021*e40000`). `indexVenue(...).resolveBeaconId` maps every scanned beam onto that row, so an AP's beams feed
  one RSSI filter and count once in trilateration. Don't import an ungrouped export: each beam would be placed as
  its own beacon a few meters from the AP.
- **Static beacons:** an AP can also (or instead) send one fixed Eddystone-UID, configured in Mist. OIT's use the
  same namespace with the AP's MAC as the instance (`d4dc092b8664`). They're surveyed and used like any other
  beacon. On 2026-11-17 OIT turned vBLE off on 7 level 2 east wing APs and gave each a static beacon; the old vBLE
  IDs stay in the data but are no longer heard. Ask OIT to keep vBLE on, and re-survey whenever APs are reconfigured.
- **Ambiguous beacons** (the survey found two mirror-image positions) aren't used, unless `seed.ts` resolves them:
  `resolutions: { <instance>: 'primary' | 'alternate' }` on the survey stores that solution as `manual`.
- Each beacon's `txPower` / `pathLossExponent` are the survey's fitted values. Its mounting height is
  `floorZ + phoneHeightM + height_offset_m`, the beacon-to-phone height the survey's fit assumed.
- **Adding a survey:** copy the export's `*_beacons_*.csv` and `*_floor_*.json` into `public/data/surveys/` as
  `<building>-level<N>-beacons-<stamp>.csv` / `-floor-<stamp>.json`, and append it to `surveys` in `seed.ts`
  (oldest first). Devices import it on next launch. A later survey overwrites a beacon's data, but a survey that
  couldn't place a beacon doesn't erase an earlier position. Each survey also hears APs on the floors above and
  below; an AP in surveys of different floors stays on the floor whose survey heard it strongest (max RSSI). To replace a survey, swap it out of
  `surveys`: on next launch the seed reloads **every** floor's surveys (`seedSurveys`), because an AP heard on two floors
  can only be placed by comparing both. Raise `SURVEY_LOAD_VERSION` to force a reload on every device.
- **Check the export's georeference** before adding it. The level 1 exports (2026-10-21 through 2026-10-30) have it wrong (image-right
  set to east; it's south), and so do the level 2 exports through 2026-11-17, so `seed.ts` overrides it with `geo`, fitted from room labels matched between the
  survey's floorplan image and the map SVG. Level 2's export also has a ~4% scale error, corrected with
  `geo.scale`. `beacons.test.ts` fails if surveyed beacons fall off the map.

## Data flow

```
CapacitorBleScanner ─ BeaconAdvert ─► BleProvider
                                        ApRssiBank (per AP: strongest beam each second, mean over 3 s)
                                        voteFloor (strongest beacons vote) ◄── floor ── BarometerProvider
                                                                            BarometerFloorTracker ◄─ CapacitorPressureSource
                                        device offset (this phone vs the survey phone, tracked slowly)
                                        estimator: rssiFit | leastSquares | weightedCentroid
                                        └─► LocationFix (source 'ble') ─┐
CapacitorGpsSource ─ GpsReading ─► GpsProvider ─► LocationFix ('gps') ─┤
CapacitorMotionSource ─ accel + compass ─► PdrProvider                  │
                                             StepDetector (|a| bumps, Weinberg step length)
                                             HeadingSmoother (+ magnetic declination → true north)
                                             └─► PdrStep + MotionState ─┤
                                                                       ▼
                                        FusionEngine
                                          IndoorOutdoorDetector (footprint + BLE heard + GPS quality,
                                                                 2-of-3 vote, 3 s hysteresis)
                                          indoors: BLE drives position (GPS only if no beacons heard)
                                          outdoors: GPS drives position
                                          motion sensors running: ParticleFilter on floors with a route grid
                                                                  (steps move, walls prune, BLE corrects),
                                                                  StepKalman elsewhere
                                          otherwise:              ConstantVelocityKalman (accuracy-weighted)
                                          └─► LocationFix ('fused') + LocationEvents
                                                                       ▼
                                        LocationService ─► app (subscribe / currentFix / status)
```

| Folder | Contents | Capacitor imports? |
| --- | --- | --- |
| `types.ts`, `emitter.ts`, `venue.ts` | Shared types, a tiny event emitter, venue lookup tables | no |
| `beaconRegistry.ts` | Stored (WGS84) beacons → `BeaconRegistryEntry` (ENU) | no |
| `floorRegistry.ts` | Stored floor heights (`floors.elevation_m`) → each floor's `transform.floorZ` | no |
| `geo/` | WGS84/ECEF/ENU, floor plan ↔ ENU, point-in-polygon | no |
| `providers/ble/` | Scanner interface + mock, Eddystone parsing, RSSI filter, path loss, estimators, floor vote, `BleProvider` | only `capacitorScanner.ts` |
| `providers/gps/` | GPS source interface + mock, `GpsProvider` | only `capacitorGpsSource.ts` |
| `providers/pdr/` | Motion source interface + mock, step detector, compass heading, `PdrProvider` | only `capacitorMotionSource.ts` |
| `providers/barometer/` | Pressure source interface + mock, `BarometerFloorTracker`, `BarometerProvider` | only `capacitorPressureSource.ts` |
| `fusion/` | Kalman filter, indoor/outdoor detector, `FusionEngine` | no |
| `sim/` | Synthetic RSSI/GPS generator, pipeline runner, error report | no |
| `fixtures/` | **Placeholder** sample venue (1 building, 2 floors, 12 beacons) and walk | no |

## Configuration you'll tune

- `BleProvider` options: `estimator`, `updateIntervalMs` (1 s), `floorVoteTopN`, `phoneHeightM`, `rssi`
  (`sliceMs`, `windowMs`), `extraSigmaDb` / `defaultSigmaDb` (how much readings are trusted) and `deviceOffset`.
- Per beacon: `txPower` (RSSI at 1 m) and `pathLossExponent` come from the survey fit (see **Beacon data**).
  Re-survey to recalibrate; beacons without a fit use `DEFAULT_BEACON_REGISTRY_OPTIONS`.
- `FusionEngine` options: Kalman `accelerationNoise`, indoor/outdoor `switchAfterMs`, `gpsGoodAccuracyM`,
  `maxDeadReckoningMs` (15 s: how long positions from steps/compass alone are shown after the last BLE fix; after
  that nothing is emitted, so the map's 10 s stale check can clear the dot, but the filter keeps following steps so
  the next fix doesn't make the dot jump) and `restartAfterGapMs` (30 s: after a longer gap, restart from BLE).
- `StepKalman` (`fusion/stepKalman.ts`): `stationaryMeasurementScale` and `stationaryNoise` (how hard the dot holds
  still while you stand), `movingNoise`, `gateChi2` / `relocalizeAfter` (outlier rejection).
- `PdrProvider` options: step `thresholdMs2` / `weinbergK`, `headingSmoothingMs`, `defaultHeadingAccuracyDeg`.
- `BarometerFloorTracker` options (`providers/barometer/floorTracker.ts`): `switchFraction` (0.6 of the way to the
  next floor) and `dwellMs` (1.5 s) for switching, `minVoteShare` (0.8) and `anchorAfterMs` (3 s) for trusting BLE,
  `reanchorAfterMs` (20 s), `driftTimeConstantMs` (30 s). Floor heights are `floors.elevation_m` in the database.

## From packets to a BLE fix

Three things here have to match how bSLAM surveyed the beacons, or the survey's fits don't describe what the phone hears:

- **RSSI per AP = its strongest beam** (`providers/ble/apRssi.ts`). The survey averaged each beam's packets over a
  second and kept the strongest beam of that second. The app does the same, then averages 3 s of those. Mixing all
  beams into one filter reads several dB low (every range too long) and jumps as different beams arrive.
- **Fit in dB, not meters** (`rssiFit` in `estimators.ts`, a port of bSLAM's `Positioner`). A beacon's readings
  scatter ~4 dB around its fit at any distance. As a range that's lopsided and grows with distance (5 dB is 1 m at
  2 m but 8 m at 15 m), so range trilateration is dragged around by its far beacons. `rssiFit` grid-searches for the
  spot whose predicted RSSIs best match the strongest 8 beacons, weighting each by its fit's `fit_rmse_db` and its
  position uncertainty (`sigma_major_m`), and capping residuals at 3 sigma so one blocked beacon can't move the fix.
- **An honest error ellipse.** The fix carries a `covariance` from the beacon geometry (long across a line of
  hallway APs, tight where APs surround you), widened when the readings disagree with each other, and widened again
  because fixes a second apart share most of their 3 s of packets. `StepKalman` uses the ellipse, so BLE pulls the
  dot hard only in directions it actually knows.

**Device offset.** Phones differ by several dB (model, case, hand), and the fits come from one survey phone. The
average miss of each fix (heard minus predicted) shows this phone's offset; it's tracked with a 20 s time constant,
limited to +/- 10 dB, and removed before the fit (`BleProviderOptions.deviceOffset`).

The first fix waits for one second of packets, so the dot doesn't first appear on top of whichever AP was heard first.

## Smoothing with steps and compass (PDR)

While the accelerometer and compass run, `FusionEngine` switches from the constant-velocity filter to `StepKalman`:

- **Steps move the dot.** Each detected step moves the estimate by its length along the compass heading, so the dot
  advances step by step between BLE fixes instead of waiting for (and lagging behind) them.
- **BLE corrects, it doesn't drive.** Between steps the estimate barely drifts, so a noisy BLE fix only nudges it.
  Each step adds uncertainty mostly *across* the walking direction (heading error), so BLE fixes pull hardest
  sideways, where PDR is weakest.
- **Standing still averages.** With no steps, BLE fixes are down-weighted (`stationaryMeasurementScale`) and the
  random walk is tiny, so the estimate becomes a running average of every fix since you stopped. In the simulator
  this takes standing jitter from ~2.4 m to ~0.2 m per second.
- **Corrections slide in.** With StepKalman, the dot slides to each BLE correction (`correctionBlendMs`, 2 s time
  constant, about 5 s for 90%) while steps still show at once. Off with the particle filter, where it could put the
  dot in a wall.
- **Outliers are dropped.** A BLE fix far outside the filter's uncertainty is ignored. If `relocalizeAfter` fixes
  in a row disagree, the filter assumes it's lost (missed steps, bad compass) and restarts at their average.
- The heading arrow follows the compass (a few updates a second), not the velocity. Indoors the compass can be off
  by tens of degrees near steel; it's treated as a soft signal (`defaultHeadingAccuracyDeg`, 20°), and BLE pulls
  the track back when it drifts.
- If the sensors are unavailable or go quiet for 2 s, fusion falls back to the BLE-only filter.

PDR assumes the phone is held in front, roughly pointing the way you walk. A phone in a pocket still counts steps,
but its compass heading is wrong; the gate + relocalize logic limits the damage. The sensors are read natively
(`providers/pdr/capacitorMotionSource.ts`: `@capgo/capacitor-accelerometer` and `@capawesome/capacitor-compass`), so
nothing asks for permission and steps start with location. (Until 2026-12-07 they came from the WebView's motion
events, whose iOS permission prompt only works during a tap; the map starts location when it opens, so step
tracking was off at the start of almost every recorded walk.) The compass only reports changes of 1 degree or more,
so the last heading is repeated every 0.5 s while it's steady.

## Keeping the dot out of walls (particle filter)

On a floor with a route grid (`Floor.walkGrid`, attached by `withFloorGrids`; `useNavigation` loads
`public/data/SPN*.txt` with `GRID_BOUNDS`), `FusionEngine` uses `ParticleFilter` (`fusion/particleFilter.ts`)
instead of `StepKalman`. Same inputs, same error model; it just also knows the walls (`fusion/walkableMap.ts`):

- **800 guesses of where you are.** Each step moves every guess along the compass with its own heading and length
  error. A guess whose step crosses a wall keeps 5% of its weight (`wallCrossWeight`), so the cloud stays on the
  side of a wall your steps could reach. BLE fixes reweight the guesses by their error ellipse.
- **The dot is the cloud's mean**, or the nearest open-floor guess if the mean lands in a wall.
- **Not zero, on purpose.** If the grid is missing a door, the guesses that walk through it carry on, and BLE decides.
  Fixes far from the cloud are dropped, and after 4 in a row the cloud restarts around them (e.g. it was walled
  into the wrong room).
- **Two details matter** (found by replaying the same inputs into both filters): random heading error shortens the
  cloud's average step by `cos`, so steps are stretched by `exp(sigma^2 / 2)`, or the dot lags; and resampled copies
  are nudged apart by 0.3 m (`resampleJitterM`), or walls shrink the cloud until it ignores BLE.
- `FusionOptions.stepFilterKind` forces `'kalman'` or `'particle'`. Floors without a grid (and outdoors) use
  StepKalman.
- **Open-plan rooms are cleared** (`fusion/openAreas.ts`). The level 2 grid draws desks and cubicles as walls, which
  chopped the cloud up: on a recorded level 2 walk (2026-11-17, replayed from its debug log) the dot jumped over 1 m
  51 times and its mean landed in a wall 156 times. `useNavigation` clears the inside of every room named in
  `OPEN_AREA_NAMES` (default `OPEN OFFICE`) using its CAD `outline`, keeping a 3-cell band along the outline (the
  room's walls); corridors and other rooms keep every wall. Same walk: 31 jumps, 62 wall snaps. Routing still uses
  the full grid. Level 2 open offices 2.120 and 2.203 have no outline in the rooms JSON, so they keep their
  furniture until the CAD pipeline finds their outlines.

Simulator, 4 A* routes on SPN1 level 1 with the surveyed APs (`sim/spnWalk.ts`), 8 seeds, after the first 15 s:

| | StepKalman | ParticleFilter |
| --- | --- | --- |
| Mean error | 2.85 m | 2.68 m |
| p90 error | 5.3 m | 5.8 m |
| Jitter per second | 0.75 m | 0.95 m |
| Times the dot crosses a wall, per ~70 s walk | 108 | 22 |
| Fixes inside a wall | 21% | 0% |

Cost: ~3× the CPU of StepKalman (about 0.1 s per minute of walking in Node), fine on a phone.

## Test branch: switchable accuracy fixes

`tuning.ts` lists them; the map's **Diagnostics** button shows live numbers and a switch for each (remembered, and
written to the debug log as `tuning`). Simulated SPN1 level 1 (4 routes, 6 seeds, 4 dB shadowing), StepKalman:

| | All off | All on |
| --- | --- | --- |
| Mean / p90 error, compass 5 degrees off | 2.84 / 4.88 m | 2.54 / 5.63 m |
| Mean / p90 error, compass 20 degrees off | 5.87 / 9.44 m | 3.41 / 7.31 m |
| Wall crossings per walk (5 / 20 degrees) | 83 / 100 | 37 / 43 |
| Dot moves over 1 m per walk (5 / 20 degrees) | 0.0 / 0.0 | 0.4 / 0.5 |
| Jitter per second (5 / 20 degrees) | 0.98 / 1.03 m | 1.14 / 1.17 m |

`bleOutliers` cost ~0.2 m here: the simulator has no blocked beacons, which is what it's for. With the particle filter
all-on was less accurate (2.78 -> 3.37 m mean at 5 degrees), so compare them on recorded walks. `learnErrors` only
works with StepKalman. `glide` and `stickyRoute` are map-only and aren't in these numbers.

**Floors and the atrium (2026-12-06).** Three more switches, replayed on the recorded walks
(`REPLAY=all pnpm exec vitest run app/utils/location/sim/replay.test.ts --disableConsoleIntercept`, logs in
`location-logs/`, never committed):

- `floorLock`: SPN1 level 1 under level 2's two openings (the atrium part of 1.1 marked OPEN TO BELOW, and the 1.1A
  lobby) is level 1 only (`Floor.floorOnlyAreas`, `fusion/floorOnlyAreas.ts`). A fused position at least 2 m inside
  one puts BLE fixes on level 1 and re-anchors the barometer there. The dot's wall grid also treats these areas as
  open floor (the route grid draws furniture there: ~15% of the atrium opening was walls), and the hallway hint is
  off there.
- `strictFloor`: beacons that the surveys heard within 6 dB as loudly from the other floor don't vote on the floor
  (`beacons.floor_margin_db`, `floorVote.ts`), and after the first 2 minutes BLE alone can't move a floor the
  barometer didn't climb to (`bleReanchorWindowMs`). The walk of 2026-12-06 18:18: 4 false floor changes and 2
  wrong-floor checkpoints, now none.
- `catchUp`: when the last 8 s of BLE fixes agree on an offset the filter can't explain, it loosens so the dot moves
  over (`fusion/disagreement.ts`). Same walk: a minute 13-15 m off now recovers within ~20 s; over all 33 recorded
  checkpoints the 90th percentile error drops from ~13 m to ~7.5 m.

**Outside the building is a wall (2026-12-06).** The dot's grid walls off the open cells outside the building
(`wallOffOutside` in `fusion/openAreas.ts`: flood fill from the grid's border with walls thickened by 3 cells, so it
can't get in through doors), and beyond the grid counts as wall. On the walk of 2026-12-06 22:49 the dot drifted
17 m north off level 1 where only 1-2 beacons were heard; replayed with this, 48 of 50 checkpoints are within 4 m
(was 45 in the same replay), mean 2.2 -> 1.7 m.

**Hallway bias (2026-12-07, `hallwayBias`).** While walking, a BLE fix with a wall between it and the dot is moved to
the nearest hallway spot (within 5 m) that the dot can walk to in a straight line, and the move is added to its
uncertainty (`FusionEngine.biasedToHallway`, `nearestHallway` in `fusion/hallway.ts`). Replayed on the 5 walks with
checkpoints (114 checkpoints, 2 seeds): within 4 m 96/114 either way, mean 2.5 vs 2.5 m, shown-dot wall crossings
482-503 vs 510-609 without. Small and within run-to-run noise: check it on real walks.

**Checkpoints.** On arriving at a known spot, stop and tap **Mark checkpoint** at once, drag the map until the marker
is where you stand, and save. Stay still throughout: the error is the dot's when you tapped, and the log's
`ble.readings` between `arrivedAt` and `placedAt` become fingerprint data for that spot (wait 5-10 s before saving).
The panel shows how many were under 4 m. Saving to a file needs a debug-log build. **Reset counts** clears them.

## Floor detection with the barometer

Near stairs, beacons from the floor above or below can win the BLE floor vote, so the floor used to flip back and
forth. Where the phone has a barometer, it picks the floor instead (`BleProvider.setFloorSelector`):

- **Pressure → height.** About 0.12 hPa per meter, so a floor (~4.3 m in SPN1) is ~0.5 hPa. Heights are smoothed
  (Android's sensor is raw and noisy) and compared with each floor's height from `floors.elevation_m`.
- **BLE anchors it.** The barometer only knows *changes* in height. Once BLE has confidently voted for the same floor
  (≥ 80% of the vote) for 3 s while the height is steady, the tracker decides "this height is that floor". Until
  then, and whenever the barometer is silent for 5 s, the BLE vote picks the floor as before.
- **Then the barometer decides.** The floor switches once the height is 60% of the way to another floor and stays
  there for 1.5 s, whatever BLE says, so stair bleed can't flip it, and an elevator ride (no beacons in the car)
  arrives on the right floor. Only that floor's beacons are used for the 2D position.
- **BLE keeps it honest.** Weather moves pressure by ~1 hPa per hour (two floors' worth). While BLE agrees, the
  height is pulled back onto the floor (30 s time constant). If BLE confidently disagrees for 20 s while the height
  is steady, the tracker re-anchors to BLE (it anchored to the wrong floor, or drifted too far).
- **No barometer** (some Android phones), or iOS Motion & Fitness permission declined: the BLE vote alone, as before.

A new building needs only its floors' `elevation_m` rows: the tracker reads the floors of whichever building the
vote is in.

## Adding a provider (e.g. the Mist SDK)

1. Put platform calls behind a small interface with a mock, like `BleScanner` / `MockBleScanner`.
   Only the Capacitor implementation file may import a plugin.
2. Write a class implementing `LocationProvider` (`providers/LocationProvider.ts`). It converts readings
   to `LocationFix`es in ENU with the right `source` and emits status (`starting`, `running`,
   `permission-denied`, ...) instead of throwing.
3. Add its id to `ProviderId` in `types.ts` and pass it to `new LocationService({ providers: [...] })`
   (or to `createDeviceLocationService`).
4. Decide how `FusionEngine.ingest` should use it. `'mist'` fixes are already treated like BLE.
   Relative inputs (like PDR) go through their own methods (`ingestStep`, `ingestMotion`), which drive a
   `StepFilter` (`fusion/stepKalman.ts`: StepKalman, or ParticleFilter with walls).
5. Add tests using the mock and, if relevant, extend `sim/` to generate its readings.

## Running the simulator

- **Tests (Node):** `pnpm test` runs every `*.test.ts` under `app/`, including an end-to-end walk
  (outside → Level 1 → stairs → Level 2) for both estimators. `ppnpm test:watch` re-runs on save.
- **Browser:** `pnpm dev`, then open <http://localhost:3000/dev/location-sim>. It plots the truth,
  raw BLE fixes and fused fixes, and shows the mean / p50 / p90 error table. You can change the estimator,
  RSSI noise and seed.
- **In code:**
  ```ts
  const { report, bleReport, events } = await runSimulation({ venue, path, sim: { rssiNoiseDb: 6 }, ble: { estimator: 'weightedCentroid' } })
  ```

The simulator uses the same path-loss model as the estimator (plus a small exponent mismatch, floor and
wall losses, and Gaussian noise), so it's **optimistic**. Real walls, bodies and multipath make things worse.
Use it to catch regressions and compare settings, not to predict real accuracy. That needs walking tests
in SPN1 (see the CSV/checkpoint success criterion in CLAUDE.md).

## Debug log (recording a walk on a phone)

To see why the dot misbehaves on a real walk, build with the debug log on. The app then records every sensor input
and filter decision to a JSON-lines file **on the phone** (it's never uploaded; C02):

```bash
NUXT_PUBLIC_LOCATION_DEBUG_LOG=true pnpm cap:run:ios      # or cap:run:android / cap:ios
```

The flag is baked in when the web bundle is built (`runtimeConfig.public.locationDebugLog` in `nuxt.config.ts`),
so run plain `pnpm cap:sync` again before any build you hand to other people. The map's Diagnostics button (live
numbers, a switch per accuracy fix, checkpoint marking) works the same way: `NUXT_PUBLIC_LOCATION_DIAGNOSTICS=true`. While it records, the map shows
"Logging location" and the file name at the top left. A new file starts each time location starts.

What's in it (one JSON object per line, `{ at, kind, ... }`; full list in `debug/debugLog.ts`):

- **Inputs, as the filters got them:** `fix` (BLE position, accuracy, error ellipse), `step` (length, heading,
  heading accuracy), `motion` (moving, heading), `baro`, plus `ble.readings` (per-AP RSSI and floor vote each BLE
  fix came from). Enough to replay a walk into the filters on a desktop.
- **Decisions:** `fusion.*` (seeding, dropping the step filter), `pf.step` (heading stretch, cloud spread, wall
  crossings, resampling), `pf.update` / `kf.update` (gate distance, gated or not), `pf.relocalize`, `pf.snap`
  (dot moved off a wall).
- **Output:** `out`, the position the map was given and which filter made it (`particle`, `kalman`, or `cv`).

Getting the file off the phone (`location-logs/location-<time>.jsonl`):

- **iOS:** Xcode → Window → Devices and Simulators → the app → ⋯ → Download Container, then
  `AppData/Documents/location-logs/`. Or:
  `xcrun devicectl device copy from --device <id> --domain-type appDataContainer --domain-identifier edu.utdallas.epics.indoornav --source Documents/location-logs --destination ./location-logs`
- **Android:** `adb pull /sdcard/Android/data/edu.utdallas.epics.indoornav/files/location-logs`

Logs hold your walk's positions: don't commit them or share them outside the team.

## Known limits / things to verify

- **iOS BLE:** scanning only works in the foreground with the Eddystone service UUID filter. iOS hides
  iBeacon frames from CoreBluetooth, so we rely on the APs' **Eddystone-UID** frames. In the background,
  iOS coalesces duplicate adverts, so updates become slow. Not tested on a device yet.
- **Beacon IDs:** we key beacons by Eddystone namespace + instance. We need OIT/Mist to confirm these IDs
  are stable per AP (not rotated or re-provisioned), and to give us each AP's position.
- **GPS altitude:** iOS reports height above sea level, Android above the ellipsoid. That's a ~25 m
  difference here, so fused fixes ignore GPS height (u = floorZ indoors, 0 outdoors).
- **Heading** comes from the compass while the motion sensors run, otherwise from the GPS course or the fused
  velocity. Not yet checked on a device: compass accuracy inside SPN1, Android `deviceorientationabsolute` in the
  WebView, and step detection thresholds for different phones/gaits.
- **Barometer:** not tested on a device yet. SPN1's floor-to-floor height (4.27 m) is a guess: measure it (pressure
  at the bottom and top of the stairs, ~0.12 hPa per meter) and update `elevation_m` in `app/db/seed.ts`. Opening
  doors and the building's air handling may cause small pressure jumps; check they stay well under 60% of a floor.
- **BLE fix model:** the strongest-beam reading, `rssiFit` and the device offset are only checked in the simulator,
  whose beam pattern (9 beams, 12 dB spread) is a guess. Check on a device that standing under a `good` AP reads
  about 5 dB under its `tx_power_dbm` (1.5 m below it, n ~2.7), and log the offset on an iPhone and an Android.
- **Walls:** the particle filter is only checked in the simulator, on routes the same grid produced. The real grids
  have gaps: on level 1 the interior is one connected area, but only 5 rooms connect to vestibule 1.001; level 2's
  grid has furniture in rooms. Watch for the dot hanging at a doorway on a device.
