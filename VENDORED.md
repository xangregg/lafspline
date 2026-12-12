# Copied code

Source: an earlier, related project (the region as a hard constraint, fewest kinks by MIP) at its commit **0f5d4bb**
(2026-11-02). Some of these files came to it from tautfit (https://github.com/xangregg/tautfit); its own VENDORED.md
records their history and its changes to them. Copied, not shared: record any change here, with the reason, so the
projects can be compared later.

## src/core (pure; each has its test from the earlier project in test/)

| file | what it gives lafspline |
|---|---|
| `rng.js` | seeded PRNG and normals |
| `prefix.js` | prefix sums, window means |
| `data.js` | CSV/TSV parsing, column choice, sorting, ties |
| `datasets.js` | example data sets: `# key:` metadata lines, validation, index entries |
| `signals.js` | built-in test signals (Blocks, Bumps, sine, line, logistic ramp, …) and `simulate` |
| `sigma.js` | σ̂: first differences (eq. 10) and trend-robust GSJS, both tie-aware |
| `derivatives.js` | tie groups, divided-difference rows (any spacing), TV and sup norms |
| `lp-solve.js` | `solveLP` (LP text), `solveModel` (ModelData; returns a failed run's status instead of throwing) |
| `extremes.js` | runs, local extremes, step signs (to count extremes and flat runs of a fit) |

| `region.js` | Aₙ's threshold c = σ√(τ log n), residual check, constraint boxes (phase 4) |
| `intervals.js` | interval families: the paper's blocks, overlapping windows, all; ties never split (phase 4) |
| `calibrate.js` | Monte Carlo calibration of τ (phase 4) |
| `regions.js` | Aₙ as a region: `anRegion`, claim, `checkFit`, `calibrateTau`, `nullSample` (phase 4; trimmed) |

`region.js` and `calibrate.js` are unchanged, with their tests; `intervals.js` has one addition (below). `an.js` (Aₙ
as boxes for phase 2) is lafspline's own.

## src/ui

`theme.js`, `tooltip.js`: unchanged.
`chart.js`, `layout.js`: changed (see below).
`export.js` (+ test): `toCsv` and `exportColumns` unchanged; `atObservations` and `fitTables` added (see below).
`lp.js`: trimmed (see below).
`urlstate.js` (+ test): copied in phase 2 with the field table rewritten (see below).
`main.js` and `controls.js` are lafspline's own, patterned on the earlier project's (the data source, paste/drop and
example loading code, and the URL hash and Copy link wiring, are the earlier project's). `format.js` and `info.js`
(the ⓘ explanations) are lafspline's own. So is `picker.js`, the grid of thumbnails a data set is chosen from,
which took the place of the earlier project's menu of sources (`controls.js` `sourceSelect`, a `<select>` with a
group for the examples, the local data sets and the signals) in the control panel and above each gallery pane.
Not copied: `residual.js` (Aₙ's residual view). Phase 4 draws the boxes of the tightest level on the main chart
instead.

## Other

`src/lp-worker.js` (trimmed), `vendor/highs/` (highs-js 1.15.4, MIT; SHA-256 of highs.wasm f13134e3…cd, the same build
as the earlier project's), `tools/check-page.mjs`, `tools/data-index.mjs`, `data/` (CSVs, `index.json`, README),
`styles.css` (the earlier project's, including its section at the end; unused rules are harmless; lafspline's own
rules are appended at the end), `LICENSE` (0BSD), `.gitignore`, `.nojekyll`.

## Changes since copying

- `src/lp-worker.js`: trimmed to the plain LP request (`{id, lp, options}`) and a new generic `model` task (`{id,
  task: 'model', model, options}` → `solveModel`, for QPs given as ModelData with a Hessian). The earlier project's
  tasks (regularize, exact bounds, MIP, kinks, ladder, smooth joins, band region, calibration) are dropped because
  their modules were not copied.
- `src/ui/lp.js`: the matching trim; `solveModelInWorker(model, options)` added; `solveLP` and `cancelAll`
  unchanged.
- `test/lp.test.js`: rewritten, since the earlier project's used `smokeLP` from `lp-build.js` (not copied): the same
  smoke LP inline, the infeasibility test unchanged, and a new test of `solveModel` on the smoke LP as ModelData.
- `src/core/lp-solve.js`: `solveModel(highs, model, options, infoNames)` takes an optional list of HiGHS info
  items (e.g. `qp_iteration_count`) and returns them as `info`; an item the run did not produce is NaN. Additive.
  `src/lp-worker.js` and `src/ui/lp.js` (`solveModelInWorker`) pass it through.
- `src/ui/chart.js`: a band and a fit may carry their own sorted abscissae `x` (lafspline's check grid, which
  includes every data x): the band ribbon and the fit line are drawn there, such a band also sets the y scale,
  and the tooltip looks their values up at the hovered data x. Without `x`, unchanged.
- `src/core/signals.js`: `signalFunction(name, n)`, a signal as a function of t with the rescaling
  `signalValues` applies for n (true f on the check grid). Additive; `test/signals.test.js` has a test for it.
  Blocks, Bumps and Doppler move from `SIGNALS` (the app's menu) to `TEST_SIGNALS`, which `simulate`,
  `signalValues` and `signalFunction` still accept, for the tests and tools that use them; a `step` signal (three
  equal flat spans at 0, 1 and ½) is added. The narrow box starts at n = 500, not 2000, so its fit stays responsive.
  A `cleveland-curve` signal (Cleveland's three pieces on thirds of t, n = 150, σ = 0.2) replaces the example data
  set of that name, which was one draw of it: a signal has seeds, so a target's score can be averaged over draws.
- `src/ui/chart.js`: axis tick labels have no thousands separator when every value is below 10,000 in magnitude
  (years read 1880, not 1,880); larger values keep d3's default grouping. The earlier project still shows 1,880.
- `src/ui/urlstate.js`: the field table is lafspline's state (band settings, ambition, flat share, κ, ε); the
  constraint codec (`encodeConstraints`, `decodeConstraints`, which import the earlier project's `constraints.js`) and
  the old-link rule for τ are dropped; `MAX_N` is 5,000 and a signal starts at its own n up to that (the earlier
  project caps it at 200 for the MIP); `nseg` may be `auto` (null); `penalty` (phase 3: `quadratic` or `sparse`);
  `region`, `family`, `calibrate` and `tau` as the earlier project's, and `boxes` (phase 4: which Aₙ boxes are drawn);
  `region` also takes `boot` (the bootstrap band), with `bootWeights` for its weights. `penalty` also takes `shaped`
  (rounded bends), with `bendLength`, `extremumCost` and `inflectionCost`. `source` also takes `local:<id>`, a data
  set in `localdata/` (main.js lists them when the app runs from this machine). `lambdaMode` also takes `scale`,
  with `featureScale` (a share of the x range), and `anShare` is Aₙ's shortest interval (a share of the x range,
  0 for every interval). `view` (`single` or `gallery`) and
  `panes` (the gallery's sources, comma-separated, 4, 6 or 8 of them, never pasted data; written only in the gallery,
  with the seed and true-f toggle for its simulated panes) are added; a setting is compared with its default as
  written, so a list equal to its default is left out. `view` and `panes` are last in the field table, so a link
  writes them after every other setting (before only the pasted data) and the rest are easier to edit by hand. The
  hash and data packing code is unchanged. `test/urlstate.test.js` is the earlier project's with the lafspline fields.
- `styles.css`: slider and Advanced-panel rules appended.
- `src/core/regions.js`: trimmed to Aₙ. The earlier project's smoother band (`bandRegion`, `bandClaim`, which need its
  `smoother.js`) and LP framing (`standardRows`, for its `lp-build.js`) are removed, since lafspline's band is
  `band.js` and phase 2 takes the constraints in box form (`an.js`). `scaleStatistic` and `nullSample` lost their
  band branches. `test/regions.test.js` is the earlier project's without the band, LP and kink tests. The claim
  takes the family's shortest interval (`minShare`): it says which features are not checked and cites lafspline's
  simulations (`tools/sim-an.mjs`) of a calibrated τ under Gaussian, skewed and heteroscedastic noise; τ = 3's
  measured coverage is claimed only for every one of the paper's blocks.
- `src/core/intervals.js`: an interval family may have a shortest span, `minShare` (a share of the x range):
  no interval spans (`intervalSpan`: from midway to the previous distinct x to midway to the next) less. In a level
  of blocks, `familyLevels` keeps each block that spans enough, merges each run of shorter blocks into parts about
  equally wide (`mergeShort`), and widens a run too short even as one part over its neighbors (`widen`); overlapping
  windows and all intervals are widened; duplicates within a level are removed. `familyText` names it. So Aₙ
  answers only to features at least that wide, every stretch of x keeps intervals at every level, and on uneven x a
  short interval passes unchanged where x is sparse. Tests added.
- `src/ui/chart.js`: a `hidden` set in the model leaves layers undrawn ('data', 'truth', 'band', a fit's key) and
  out of the legend, while they still set the scales and stay in the tooltip. The Aₙ box shapes are listed once
  (`boxShapes`) and drawn on the canvas or exported. `toSvg({title})` returns the chart as drawn as a standalone SVG
  document: title, legend (laid out as the page's, long labels wrapped), points and boxes as vector shapes, and the
  SVG layers with their computed styles written in as SVG 1.1 attributes (rgba split into color and opacity).
- `src/ui/export.js`: `atObservations` (grid values at the observations, ties sharing their x's value) and
  `fitTables` (lafspline's per-observation and per-grid-point tables) added; `test/export.test.js` has tests for
  both.
- `src/ui/chart.js`: `createMainChart(container, {compact})` draws a gallery pane: shorter (215 px), no axes, grid
  lines or legend of its own, small margins; the tooltip is unchanged. The legend is drawn by `drawLegend`, exported
  so the gallery draws one legend for all its panes from each chart's `legendItems()`.
- `src/ui/layout.js`: `xScale(edges, width, margin)` takes the margins (the compact chart's), `MARGIN` by default.
- `src/core/datasets.js`: two optional metadata keys, `intro` and `outro`, the first and last steps' text in the
  animated export (src/ui/story.js); they are not in the index.
- `src/ui/chart.js`: `createMainChart(container, {height})` sets the plot's height (the animated export's 16:9
  frames); the box spec's `ticks: false` draws Aₙ's boxes alone, with no ticks and no violations marked; a fit's
  `afterBand` puts its legend item after the band's.
- `src/ui/chart.js`: the grid lines are in an SVG layer of their own under the canvases, and first in the exported
  SVG, so they are behind the points and boxes (they were drawn over the points).
- `src/core/sigma.js`: when the median of the absolute pseudo-residuals is 0 but not all of them are (y with few
  distinct values, such as 0/1 outcomes, whose neighbors are often equal), σ̂ is their root mean square instead
  (Rice 1984), for eq. 10, GSJS and the tie-aware forms alike; it was 0, so Aₙ refused such data and the noise check
  divided by 0. Otherwise unchanged (the plain median without weights, as before).
- `src/ui/chart.js`: a chart narrower than its margins draws its clip and hover rects with width 0, not a negative
  width (an SVG error).
- `src/ui/chart.js`: `createMainChart(container, {interactive})` (the page's main chart) pans and zooms: drag pans
  (on an axis, that axis alone), a wheel over an axis zooms it, a pinch or ctrl/⌘-wheel over the plot zooms both,
  shift-drag zooms to a box, double-click or a Reset axes button resets; the view is kept while the data's x and y
  are unchanged. A grip below the plot sets its height (kept in localStorage). `render` sets the model and `draw`
  draws it. The points, plateau marks and hover highlight are clipped to the plot, also in `toSvg`.
- `src/ui/chart.js`: the model's `replicates` (a sample of a bootstrap band's refits) are drawn as thin translucent
  lines, a layer that `hidden` can leave out ('replicates'), with a legend item and their range at x in the tooltip;
  an interactive chart draws a rug of the data's x along the bottom of the plot.
- `src/ui/urlstate.js`: `showReplicates`, the bootstrap refits layer.
- `src/ui/urlstate.js`: `region` also takes `bootPct` and `bootCap`, the bootstrap band's two comparison
  constructions (`BOOT_REGIONS` maps each bootstrap region to its construction).
- `src/ui/urlstate.js`: `penalty` also takes `leveled`, with its knobs `fitScale`, `dataWeight`, `leveling`,
  `levelSpan` and `levelSpanTo` (PLAN §1.4d to §1.4f); a link written before 2026-12-07 has them as `tapered`,
  `taperInner`, `taperSpan` and `taperSpanTo`, which are read as today's.
- `src/ui/chart.js`: the model's `anchors` (points the fit passes through) are drawn as diamonds in the primary
  fit's color, with a legend item; they and the fits' own x widen the x axis past the data, and their y the y axis.
- `src/ui/urlstate.js`: `anchors` (x_y pairs joined by `*`, checked as `core/anchors.js` `makeAnchors` checks them),
  `lower` and `upper` (the fit's bounds).
- `src/ui/chart.js`: an anchor's set slope (`anchors.slope`, NaN where free) is drawn as a short ink tick through
  its diamond.
- `src/ui/urlstate.js`: an anchor may carry a slope as a third value (`x_y_slope`).
- `src/ui/urlstate.js`: ε is written as itself (`epsilon`, 0.01 to 1), not as `logEpsilon`; a link's `logEpsilon` is
  still read (a small table of legacy keys in `hashToState`), dropped when 10^v falls outside today's range.
- `src/ui/urlstate.js`: the ambition knob's measure, `ambitionFrom` (`ratio` or `star`), and `logRatio` (log₁₀ a/ε);
  only the knob in use is written (an `INACTIVE` table in `stateToHash`), and a link that sets `ambition` without
  `ambitionFrom` is read as decades from a*, the only measure before. `AN_SHARE_START` 0.08 (was 0.05) and
  `FEATURE_SCALE_START` 0.08 (was 0.1).
- `src/ui/urlstate.js`: `FEATURE_SCALE_START` 0.06 (was 0.08), with the P-spline band as the app's default region
  (2026-12-09): a link without `region` or `featureScale` shows that band at 6%, and the bootstrap band at 8%
  is written with both fields.
- `src/ui/urlstate.js`: links write the settings first and the data source after them (`source`, then the
  simulation's `n`, `sigma`, `seed`, `showTruth` and the columns), then `view`, `panes` and pasted `data`.
- `src/ui/chart.js`: axis titles (the model's `xLabel` and `yLabel`) below the x axis and up the left of the y axis on
  full charts, in 14 px more margin on those two sides (`TITLED_MARGIN`); compact (gallery) charts have none.
- `src/ui/chart.js`: `setTargets(spec)` draws a target's features for lafspline's target editor: a bar per stretch
  under the plot, the chosen one's stretch shaded, and knobs to drag (its ends on the x axis, a band's limits on the
  y axis, a max or min's area along the top). A chosen feature with `arcs` (a bow) also gets the chord of the fit
  over its stretch, a parabolic arc per limit with the range between them shaded, a dashed arc for the fit's own
  reading, and a knob at each limit arc's middle. One with `turns` (a sharpest bend) gets the piece of the fit it
  is read on marked, and from the piece's end a line per direction (straight on, each limit, the fit's own,
  dashed), the turns allowed shaded as a fan, and a knob at each limit line's end; the caller gives the geometry
  as functions (`end`, `value`), since it is that of the frame the turn is read in, not the view's. Such a
  knob's `toValue` turns the pointer's x and y into the limit, in the feature's units, before `onMove` gets it.
- `src/ui/chart.js`: a band sets the y scale only as far as a fifth of the range of everything else beyond it on
  each side (`src/ui/yrange.js`, lafspline's own; the earlier project's chart covered the band whole). The chart says
  under the plot when its axis leaves part of the band out, with a button that zooms out to all of it; the widest
  view is measured from the range with the whole band, and `bandBeyond()` gives a gallery pane the band's range
  where its axis cuts it. Tests added.
- `src/ui/chart.js`: a chart draws itself again when its container's width changes (a `ResizeObserver`), not only
  when the page calls `render` on a window resize. In the gallery, 12 panes are three across and 8 two across, and
  the panes whose fit was kept were not drawn again, so they kept the old width. A hidden container (width 0), a
  change of height alone and a width already drawn do nothing. UI check 11 covers it.
- `src/core/datasets.js`: an optional metadata key, `short`, a label of at most `SHORT_LABEL_MAX` (16)
  characters for where the label does not fit (above a thumbnail in the example picker); it is in the index
  entry when given, and a longer or empty one is an error. `src/core/signals.js`: each of `SIGNALS` has a
  `short` label too. Additive; a page that holds an older `datasets.js` in its cache reports the new key as
  unknown for every example until the module is fetched again.
- `src/core/signals.js`: a signal may have an x range of its own (`x: [xl, xr]`, its design points being xl + (xr −
  xl)·i/n; `signalX(name, n)` gives them, `simulate` returns them as x, and `signalFunction` is then a function of
  that x), axis titles (`axes`) and Bernoulli noise (`noise: 'bernoulli'`: y is 1 with probability f and else 0, and
  σ is not read). `exam-pass` has all three and is after the signals there before it in `SIGNALS`. A signal without
  them simulates as before, draw for draw. `src/ui/urlstate.js` leaves σ out of a link for such a signal;
  `src/ui/story.js` has its intro and outro and words its first step for 0/1 draws. `EXAM_MIDPOINT` and `EXAM_SLOPE`
  are exported, and the outro's formula is written from them, so that it follows the signal.
- `src/core/signals.js`: a signal may have x drawn by the seed (`place`, the quantile function of the density of
  x: tᵢ = place(Uᵢ), sorted, in place of i/n) and noise whose sd changes along x (`spread`, a multiple of σ at t),
  with both as formulas for the data's note (`says`). Eight signals have them and are after `exam-pass` in
  `SIGNALS`: `sine-skewed`, `ramp-gap`, `line-fan`, `plateau-sparse`, `arch-edges`, `decline-flat`, and the
  straight line twice more (2026-12-11), `line-noisy` (uniform x, σ = 1) and `line-thin-middle` (a tenth of the
  x on [0.3, 0.7], `thinMiddle`). The x are
  the first n uniforms of the seed's generator and the noise comes after them, so `signalX(name, n, seed)` takes a
  seed for such a signal (and throws without one), `signalValues` takes the positions to evaluate at as a fourth
  argument, and one function (`positions`) gives a signal's t to all three. A signal with neither simulates as
  before, draw for draw. Not with `sd`, whose rescaling is over the even design points. `src/ui/main.js` writes
  the data's note from `says`. A third kind of noise, `noise: 'negbin'` with a whole `size`: y is a count,
  negative binomial with mean f and variance f + f²/size (`negativeBinomial`, a sum of `size` geometric counts by
  inversion), which `decline-flat` has. `readsSigma(name)` says whether a signal's noise has a σ; the controls,
  the link (`src/ui/urlstate.js`) and the animated export's first step (`src/ui/story.js`) go by it and by the
  kind of noise, where they asked for Bernoulli noise by name.
- `src/core/standins.js` (new, lafspline's own) and `src/core/signals.js`: a signal may give its whole draw
  (`draw(n, rng)`, x increasing and in its own units) and its truth in x (`truth`), with `noise: 'own'`, its
  recipe in words for the data's note (`says.recipe`) and its intro and outro for the animated export (`story`);
  `simulate`, `signalFunction` and `signalX` go by them, and `signalValues` refuses such a signal. The four
  stand-ins are such signals, last in `SIGNALS`: `yield-plateau`, `age-groups`, `level-fall` and `share-rise`, in
  place of the four files `data/*-simulated.csv`, their script `tools/make-stand-ins.mjs` and its `STAND_INS`.
  Every draw of one has the same x range (the lowest and highest x placed at its ends), since a target's stretches
  may not reach outside the data.
- `src/core/standins.js`: a fifth stand-in, `crowded-top` (2026-12-11), with `crowdTruth` and its draw: most units
  crowded at the top of the shares, the rate flat and then rising there, lognormal noise growing with the rate.
- `src/core/signals.js` `designPoints`: tᵢ = i/(n − 1), i = 0..n − 1, from 0 to 1 with both ends, where the
  earlier project and the paper (§1) have tᵢ = i/n, i = 1..n; a signal with drawn x has its lowest x placed at 0
  and its highest at 1. So a signal's x range is the same at every n and seed, which a target scored at several n
  needs. `paperPoints` and `simulate`'s `opts.paper` keep the paper's design for the tests whose data are pinned
  to it (three regressions in `test/fit.test.js`, and the draws pinned in `test/signals.test.js`). `SIZE_FACTORS`,
  `LARGER_SIZES`, a signal's `sizes` and `signalSizes(name)`: the sizes a signal is scored at.
  `tools/screen-knobs.mjs` `loadDataSets` takes `sizes` and names a draw `step#2@83` (seed 2 at n = 83); the
  targets' three tools score with the sizes unless `--own-n`; the screen itself does not use them. `drawOf` reads
  a draw's seed and n back for the tables' `seed` and `n` columns (`search-settings.mjs` `RUN_COLUMNS` has `n`),
  and the score's list of a data set's runs is headed `draws`.
- `src/core/signals.js` `drawSeed(name, n, seed)` (2026-12-11): `simulate` and `signalX` start the generator from
  the signal's name, n and seed hashed (FNV-1a), where the earlier project starts it from the seed. With the seed
  as given, every signal on the even design had the same Z at a seed and a smaller n the first of a larger n's Z,
  so the targets' suite at seeds 1 to 5 was 5 draws of noise. `opts.sharedSeed` (and `opts.paper`) keep the seed
  as given, for the tests pinned to a draw (`test/fit.test.js`'s `makeSpec` and `makeRegion` and two more,
  `test/band.test.js`, the line and fanning line in `test/signals.test.js`) and `tools/bench-qp-cases.js`. The
  ramp's Aₙ readout in `test/screen-knobs.test.js` is read again from its new draw (ED 3.768, as the app shows),
  and the UI check of leveled differences reads the ramp at seed 2, whose fit levels both ends.
- `tools/check-page.mjs`: `--eval` runs only once `--until` is met, and an exception in it is listed with the other
  problems instead of ending the run, so a page that never started (modules reset by an overloaded server) reports
  why rather than an expression's TypeError. The dev server is now `tools/serve.py` (lafspline's own).
