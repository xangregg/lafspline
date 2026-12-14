# lafspline: Least Ambitious Fit using P-splines

![Least Ambitious Fits (blue) inside bootstrap bands around first P-spline fits (green), on two data sets](images/laf2.png)
<!-- images/laf2.png: the first row of the gallery at the app's defaults of 2026-12-07 (leveled differences in
     the bootstrap band at a feature scale of 8%, the default region until 2026-12-09), the two charts without
     their heads, at twice the screen's resolution in a window 1155 px wide:
     #view=gallery&region=boot&featureScale=0.08&panes=example:nile-flow,example:auto-mpg-horsepower,ramp,step -->

**Live:** https://xangregg.github.io/lafspline/

lafspline finds the simplest curve the data allow. It works in two phases, both with P-splines (B-splines on
equally spaced knots with a penalty on the differences of their coefficients):

1. **A confidence region** for the regression function, from the data alone: a P-spline band (the default) or a
   bootstrap band around a first P-spline fit, or Aₙ, the multiresolution region of Davies, Kovac & Meise, which
   bounds the residuals' sums over intervals at every scale.
2. **The Least Ambitious Fit**: a second P-spline, penalized severely for leaving the region, slightly for its
   distance from the region's center, and for *ambition*, its departure from a straight line or a constant. The
   ambition can be leveled differences (the default: squared differences with a cost that levels small rises),
   the squared differences alone, the number of bends or steps, shaped bends (that number with costs for
   rounding, extremes and inflections), or the differences' sizes to a power. A prototype replaces the second
   P-spline with straight pieces (flat and sloped pieces: flat ones cheap, sloped ones dear and dearer the longer
   they are, so rises become sharp steps), found by dynamic programming inside the region held as a hard limit.

Every fit reports which region it was checked against, whether it stays inside, and what the region covers under
which assumptions; approximate methods say so. The page's ⓘ tips and its About panel explain each setting.

It runs entirely in the browser: no server, no build step, and your data never leaves the page (the page counts
visits with [Plausible](https://plausible.io/), without cookies). Choose an example data set or a simulated signal
from a grid of thumbnails, or paste or drop your own CSV. Settings live in the address bar, so a link shares a view; the
Gallery shows several data sets with the same settings; Export saves the data and fits as CSV, the chart as SVG,
PNG or JPEG, and the fit built up step by step as an animated GIF or SVG.

## Details

### The fit and its ambition

The phase-2 fit is a cubic P-spline g = Bβ on a fine check grid. It minimizes

    κ · Σ dist(g, region)² / h²  +  ε · Σ ((g − c) / h)²  +  a · ambition(β)

where c and h are the region's center and half-width at each grid point (for Aₙ, each term is one interval instead:
a box for the fit's mean over it). The first term makes the region nearly
hard (κ = 10^5 in the app); the second is a slight pull toward the center (ε = 0.1 in the app, which takes 0.01
to 1) that also makes the fit unique. All
terms are scaled by the region's median half-width, with x mapped to [0, 1], so they mean the same whatever the
units, the number of segments or the grid density. Inside the region only the ambition weight a and ε trade off.
Under the default penalty, leveled differences, the knob for it is a **feature scale** (below). Under the others
the knob is **a/ε** (default 0.01): with a count of bends, a plain bend is kept only if it brings the fit closer to
the center by more than a/ε in mean squared half-widths. The readout also gives a relative to **a\***, the largest
ambition at which the fit still stays inside the region (to within 1% of its half-width); above a\* the fit gives
up on the region. Advanced has the older knob, decades from a\*, where 0 is the simplest fit inside; its meaning
drifts between data sets, since a\* depends on how tight the region's tightest spot is.

"Ambition" is departure from a straight line (second differences of β) and, with a share toward flat (20% by
default), from a constant (first differences). How it is counted is the choice of penalty.

The app's defaults for the share toward flat, the bend length, the cost of an inflection, κ and ε are where a
search over the settings ended on the reviewed targets, the written-down judgments of what a good fit shows on
each example ([targets/README.md](targets/README.md)); they were 15%, 5%, 1, 10⁴ and 0.1 before. Leveled
differences' feature scale, leveling and span are where a second search ended, for that penalty alone; the
leveling went from 0.25 to 0.2 on 2026-12-12, after a search with the simulated lines at half weight.

### Leveled differences (the default penalty)

Closest to an ordinary P-spline, and one convex problem. The ambition is the squared second differences, a·∫g″²
with x mapped to [0, 1], and its weight is set by a **feature scale** T, a share of the x range (13% by default):
a = ε·(T/2π)⁴, at which a sine of period T keeps about half its amplitude inside a wide region, as the band's λ by
feature scale does. Longer features are kept, shorter ones smoothed away, wherever the region allows it.

Squared differences alone never make a stretch exactly level: a small rise is cheap, so the fit keeps every one
the center has. The **leveling** adds a cost on the rise of every span of x of a given length s (10% of the range
by default) that is not squared: each window [u, u + s] pays √(s·∫g′²) over it, at a weight set by M, a distance
in median half-widths (0.2 by default). Like a lasso on groups, it takes small rises out whole. A steady trend
that rises less than about 12·s·(1 − s)·M across the x range (0.22 half-widths at the defaults) is leveled
entirely; a steeper one keeps its slope and has each end moved toward the other by up to about M. That edge is
sharp with spans of 20% or more; at the defaults the squared differences round the fit and it is soft (measured
on a line: half that rise keeps nothing, just below it a tenth, twice it 40%). The readouts list the stretches
that came out level. With M at 0 the penalty is the squared differences at the feature scale.
The **straightening** (0.15 on windows of 20% by default) is the same idea on the bends: each window pays
√(s³·∫g″²), its turn times its length, so a small turn is taken out whole and a stretch can be exactly straight. A
straight line costs nothing; a curve that bends one way keeps straight sides and gathers its bend between them, and
a bend tighter than a span is widened, unless a tolerance is set: then a window's cost levels off once it is that
far off straight, so a bend that cannot practically be made straight is left alone (0.1 half-widths by default).
The readouts list the stretches that came out straight.
A least-squares term on the observations themselves can be added beside the pull to the region's center (the
data term ω, off by default: the center is already a least-squares fit of the same observations).

It is solved by majorize-minimize (iteratively reweighted squared differences), which approaches the minimizer,
and the readouts say whether the iteration settled. The fit is smooth: no piece is exactly straight unless the
straightening makes it so, and nothing is counted, so the readouts give no bends, extremes or inflections.

What it gives up: a step. A sudden change of level is rounded, where shaped bends keep it sharp. On the reviewed
targets (the repository's 35 data sets, signals at five seeds and at up to three sizes each, their own n and for
most a third and a sixth of it; the mean score plus 0.2 × the share of the first
fit's bending the fit keeps, lower is better; `npm run targets:score -- --seeds 1,2,3,4,5 --reviewed`) leveled
differences read 0.130 at the defaults and shaped bends 0.117 (0.122 and 0.104 at each signal's own n alone,
`--own-n`). They score
worse than shaped bends by more than 0.01 on 18 of the 35 and better on 13, and the largest losses are on data
sets with steps or corners (the Nile's drop, the box, Cleveland's curve, the step: 0.10 to 0.16 worse each); the
largest gains are on smooth curves (the commute by ruralness, dog ages, Chicago's deaths by temperature, ozone by
wind).
Shaped bends were the default until 2026-12-07. (In the bootstrap band, the default region until 2026-12-09, the
two read 0.146 and 0.109; a score is in half-widths of the default region, so those are in another unit, and
they were read with data sets kept on one machine, which the scores no longer count.)

### Shaped bends

The starting point is the **number** of bends: each nonzero second difference of β costs the same, so the fit is
made of exactly straight pieces joined by bends. The count is approximated by the adaptive ridge (Frommlet & Nuel
2016): iteratively reweighted squared differences, weights 1/(d² + δ²), followed by an exact refit with the chosen
differences pinned to zero and backward elimination of joins that do not pay for themselves. That is a local
optimum, not a proven minimum, and the readouts say so.

A plain count has two faults. Since every bend costs the same, the cheapest way to turn is all at once, so the top of
a wave becomes a sharp corner. And it is blind to shape: a fit that rises, peaks and falls back costs the same as
one that rises and levels off, though the second is the less ambitious claim. Shaped bends price each bend, a run of
consecutive nonzero second differences, by its shape:

- **Rounding.** Each bend also pays q·Σd² for its second differences d. A turn T spread over m differences then
  costs about c·m + q·T²/m, least at a constant curvature, so a bend widens with how far it turns while a small turn
  stays short. q is set so that a bend leaves its tangent line by one median half-width of the region over the
  *bend length* (1% of the x range by default, at which bends are hardly rounded; 5% rounds the tops of a wave),
  whatever the number of segments. The rounding cost levels off at
  0.2·(range of the center / median half-width)², so a turn the region forces to be sharp, such as a spike narrower
  than the bend length, costs at most about that much instead of dominating the fit and tilting the straight pieces
  beside it.
- **Extremes.** A bend whose two sides slope in opposite directions (a local maximum or minimum) costs 2 more plain
  bends. A straight piece that rises less than 5% of a half-width counts as level, so rising and leveling off is not
  an extremum.
- **Inflections.** Each change in the direction of bending costs 2 more plain bends by default, which discourages
  wiggles even where the fit keeps rising.

The reweighting cannot trade an extremum or an inflection away, since the refit takes the signs of the differences
from the region. So a shape search reruns the fit with sign constraints, a stretch kept monotone or bending one way,
and keeps any rerun that lowers the whole objective; a candidate is first screened by its fit with no ambition, and
skipped if that already leaves the region or costs more. The search is greedy, so this too is a local optimum.

With a share toward flat, steps (nonzero first differences) are counted as in the plain count, and the corners of a
step no longer than the bend length are not rounded (rounding them would only shorten the step); the bends of longer
slopes are. With all three shape costs at 0 the penalty is exactly the number of bends (a test checks this). The
readouts give the pieces and bends, the widest bend, the extremes and inflections, and how many shape candidates
were tried and kept.

### The other penalties

- **Squared differences**: the usual P-spline penalty, ‖D₂β‖² (and ‖D₁β‖² for the share toward flat). Straighter
  everywhere, smoothly; no piece is exactly straight. Solved by iterated weights on the points outside the region
  (Bollaerts, Eilers & Van Mechelen 2006), the exact minimizer when the iteration settles.
- **Number of bends or steps**: the plain count above, without the shape costs: straight (or flat) pieces joined by
  short bends (or steps).
- **|Second differences|^q**: Σ|D₂β|^q for 0 < q ≤ 2, by majorize-minimize. q = 2 is the squared differences, q = 1
  is ℓ₁ trend filtering (straight pieces and kinks; convex), and toward 0 the count of bends (not convex: a local
  minimum).

### Anchors and bounds

Two kinds of known facts can be added to the fit (PLAN §1.3b):

- **Anchors**: points the fit must pass through, such as (0, 0), imposed exactly in every solve. They are not data:
  the region does not know about them, so an anchor the data disagree with pushes the fit out of the region, and
  the check says so. Beyond the data the fit reaches an anchor by a straight line, the tangent at the nearer end.
  An anchor can also set the fit's slope there (`10, 1, 0`: level at 1), for a curve known to level off.
- **Bounds**: a lower and upper limit on the fit, such as 0 and 1 for a proportion. Each of the band's boxes is
  intersected with them; if f lies within the bounds, the intersection covers it whenever the band does. Bands
  only, since an Aₙ box bounds an interval mean rather than the values.

### The regions

- **P-spline band** (the default, with λ set for features of 6% of the x range): a simultaneous band from the
  P-spline's Bayesian covariance, with its critical value by Monte Carlo. It covers f itself if f is smooth and
  the noise independent Gaussian with one σ; the readouts say when the data doubt that. With the sandwich
  covariance instead, it covers the P-spline's mean, as the bootstrap band does, for independent Gaussian noise.
  It is the default since 2026-12-09: a search over the regions and their settings on the reviewed targets
  (targets/README.md) put it ahead of the bootstrap band at 8%, the default before (0.121 against 0.132, in the
  score above as it was read then, at each signal's own n), and the Bayesian covariance is the usual one for penalized splines.
- **Bootstrap band**: a simultaneous band around a P-spline fit, from B refits with random fractional
  weights on the observations (distributed like resampled counts in mean, variance and skewness, or Dirichlet, the
  Bayesian bootstrap). The replicates are studentized and the band reaches below and above the fit by their lower
  and upper tails, so it can be asymmetric and wider where the noise is. It covers the P-spline's mean, f smoothed
  by the same penalty, at every grid point at once with probability about α; the noise need not be Gaussian.
- **Aₙ** (Davies, Kovac & Meise 2009): every interval I of a family must satisfy |Σ_I (y − g)| ≤ c·√|I|, with
  c = σ̂·√(τ log n), σ̂ from differences of neighboring y and τ calibrated by Monte Carlo for coverage α. The family
  is the paper's dyadic blocks with lengths doubling; by default blocks spanning less than 8% of the x range are
  merged, so Aₙ answers only to features at least that wide. It assumes nothing about the smoothness of f, but more
  than the bands about the noise: skewed or unequal noise lowers its coverage far more.
- For comparison, two simpler regions from the bootstrap band's refits: the **pointwise percentile band** (the
  central α of the refits at each x, which holds at each x separately, not for the whole curve) and the **bootstrap
  band capped at the refits** (each edge pulled in to the lowest or highest refit). Both undercover badly as regions
  for the curve; their claims give the simulated figures.

For both bands, λ comes from a **feature scale**, the shortest features of interest as a share of the x range (6%
by default, 8% until 2026-12-09): λ is set so that a sine of that period keeps half its amplitude through the smoother, so the same scale
means the same on every data set. GCV (undersmoothed), AIC, two rules of thumb and a given λ are the alternatives.
Coverage figures from simulations (`tools/sim-band.mjs`, `tools/sim-an.mjs`) are cited in each region's claim.

## File layout

- `src/core/`: the algorithms, pure JavaScript that runs unchanged in Node and the browser (P-splines, the bands,
  Aₙ, the phase-2 fits, the GIF encoder).
- `src/ui/`: the page (charts with d3, controls, readouts, link state, exports).
- `data/`: the example data sets, CSV with `# label:` and `# source:` lines; see `data/README.md` to add one.
- `test/`: `node:test` tests, some against fixtures computed in R.
- `tools/`: simulations and checks behind the coverage figures the page cites, and a headless-Chrome page check.
- `PLAN.md`: the design, decisions and studies; `VENDORED.md`: code adapted from the earlier project it follows.

## Data

The example data sets are third-party measurements, included for demonstration with their sources cited in each
file and shown with every fit. The simulated signals of the picker are drawn in
the page, with a seed: curves with Gaussian noise added, and the exam pass rates, 1 or 0 by hours of study drawn
with a logistic probability. Most have evenly spaced x and one noise level; six do not, on purpose: a sine with
most of its x near 0, a logistic ramp with no x where it rises, a straight line whose noise grows with x, a
rise to a plateau that is sparse and noisy at high x, a quadratic arch that is sparse and noisy at both edges,
and counts that decline to a level stretch just above zero, none below zero and their variance falling with
their mean. The last five signals are stand-ins, each with the shape and the scale of a data set that cannot be
shared and none of its measurements (`src/core/standins.js`); every draw of one has the same x range. The
measurements are not covered by lafspline's license; their own
terms apply. Two of them
are bundled on non-commercial terms: the xkcd points (CC BY-NC 2.5) and Kyoto's cherry blossom dates (© Yasuyuki
Aono, with no license stated for the file; treated here under CC BY-NC-SA 4.0, the license of the repository they
were taken from).

## Credits

lafspline follows [tautfit](https://github.com/xangregg/tautfit), an implementation of P. L. Davies, A. Kovac and
M. Meise (2009), *Ann. Statist.* 37(5B):2597–2625. P-splines after P. H. C. Eilers and B. D. Marx (1996), *Statist.
Sci.* 11(2):89–121, and their book *Practical Smoothing: The Joys of P-splines* (2021). Further references are in
the About panel and PLAN.md.

## License

[0BSD](LICENSE). The vendored HiGHS build in `vendor/highs/` is under its own MIT license.
