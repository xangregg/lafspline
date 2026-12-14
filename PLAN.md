# PLAN.md — lafspline (Least Ambitious Fit using P-splines)

## 0. Goal

Given data (xᵢ, yᵢ), find a smooth function that is as unambitious (as flat, as straight) as the data allow, in
two phases:

1. **Region.** An ordinary P-spline fit gives a simultaneous confidence region around a center curve.
2. **Fit.** A second P-spline is penalized severely for leaving the region, lightly for distance from the
   region's center, and for ambition (pressure toward flat and straight lines).

lafspline grew out of tautfit (a faithful Davies, Kovac & Meise implementation) and an earlier, related project
(the region as a hard constraint, counted features minimized by a MIP). It keeps their lessons
(regions as data, coverage by simulation, display honesty) but replaces the MIP with penalized least squares on a
smooth basis. What changes:

| | earlier project | lafspline |
|---|---|---|
| basis | linear spline at the data x | B-splines on equally spaced knots (P-splines) |
| region | hard constraint | penalty: severe outside, slight inside |
| simplicity | fewest kinks, extremes, … counted exactly (MIP, proven or with a gap) | difference penalties, optionally L0-like (approximate) |
| speed | seconds to minutes; stops at a time limit for large n | milliseconds (small banded systems) |
| tuning | none beyond the region | an ambition knob: long-term versus short-term patterns |

References: Eilers & Marx (1996), *Flexible smoothing with B-splines and penalties*; Eilers & Marx (2021),
*Practical Smoothing: The Joys of P-splines* (R package JOPS); Bollaerts, Eilers & Van Mechelen (2006), shape
constraints by iterated asymmetric penalties; Frommlet & Nuel (2016), the adaptive ridge for L0 penalties; Rippe,
Meulman & Eilers (2012), segmentation with an L0 penalty; Krivobokova, Kneib & Claeskens (2010), simultaneous
bands for penalized splines.

## 1. Concepts

### 1.1 P-spline core

- **Basis:** B-splines of degree q (default 3) on K equally spaced segments over [min x, max x]. With a penalty the
  number of segments matters little once it is large enough; default to about 40, fewer for small m (distinct x).
- **Penalty:** λ‖D_d α‖², D_d the d-th order difference matrix on the coefficients (default d = 2; d = 3 makes
  the λ → ∞ limit a quadratic).
- **Solve:** (BᵀWB + λD_dᵀD_d) α = BᵀWy. The matrix is banded (bandwidth q + 1), so a banded Cholesky is
  O(K q²) after forming BᵀB in O(n q²).
- **λ for phase 1:** GCV or AIC over a grid of log λ first; REML or Fellner–Schall updates later (open question 7).
- **Effective dimension** ED = trace(H), **σ̂** from RSS/(n − ED); the earlier project's first-difference σ̂ (eq. 10,
  tie-aware) and GSJS remain available as robust alternatives.
- **Covariance:** Bayesian V = σ̂²(BᵀB + λDᵀD)⁻¹ by default (Wahba, Nychka: it allows for the smoothing bias on
  average across x); frequentist sandwich σ̂²(BᵀB + λDᵀD)⁻¹BᵀB(BᵀB + λDᵀD)⁻¹ as an option.
- Ties and unequal spacing need nothing special: the basis is evaluated at each x, and weights handle replicates.

### 1.2 Phase 1: the region

- **Check grid:** the distinct data x plus a fine uniform grid (default 4 points per segment), G points in all.
  Checking only at the knots would miss excursions between them, and the denser grid is cheap (G is a few
  hundred, and every grid row of B has only q + 1 nonzeros).
- **Simultaneous band** on the grid: center c_j = (Bα̂)_j, half-width h_j = q_α·se_j. The critical value q_α comes
  from Monte Carlo of max_j |(B_G z)_j| / se_j with z ~ N(0, V), the same machinery as the earlier project's smoother
  band.
- **What it covers:** the frequentist band covers E f̂ (the smoother's mean), not f. Options: undersmoothing (λ
  divided by a factor; in the earlier project, half the GCV bandwidth raised coverage of f from 0–89% to 92–98%) and the
  Bayesian covariance. A coverage simulation on the signals decides the defaults.
- **Regions as data,** as in the earlier project: center, lower and upper edges on the grid, label, coverage claim
  with its assumptions, `check(g)` (ratios, violations), and how to draw it. Aₙ comes later as a second implementation
  (phase 4).

**Measured (phase 1, `npm run sim:band`):** 400 replications per row, α = 0.95, B = 1000, σ̂ from the residuals
(ν = n − ED), λ by GCV times the factor, coverage of f checked on the whole check grid. "∋ E f̂" is the band's
coverage of f smoothed with the same λ (the sandwich band's own target); half-width in units of the true σ.

| signal | n | ∋ f: bayes 1 | bayes 1/16 | sandwich 1 | sandwich 1/16 | ∋ E f̂, sandwich 1 | half-width/σ, bayes 1 → 1/16 |
|---|---|---|---|---|---|---|---|
| line | 100 | 94.0% | 94.5% | 88.0% | 91.0% | 88.0% | 0.43 → 0.52 |
| line | 500 | 95.5% | 96.8% | 88.8% | 90.5% | 88.8% | 0.19 → 0.23 |
| sine | 100 | 96.3% | 95.3% | 90.5% | 92.0% | 93.3% | 1.11 → 1.49 |
| sine | 500 | 97.8% | 97.8% | 88.0% | 94.8% | 93.8% | 0.54 → 0.73 |
| ramp | 100 | 87.8% | 96.0% | 75.3% | 91.5% | 92.5% | 0.89 → 1.23 |
| ramp | 500 | 91.3% | 98.0% | 77.5% | 93.3% | 93.8% | 0.46 → 0.63 |

- **Decided: Bayesian covariance, λ = GCV choice × 1/16** (about half the equivalent bandwidth for d = 2, like
  the earlier project's 0.5). It covers f at 94.5–98% on the smooth signals, for a band 1.2–1.4 times as wide as at the
  GCV λ, where the ramp drops to 88–91%.
- The sandwich band covers its own target E f̂ at 94–96% at a fixed λ (test), but only 88–94% when λ is chosen
  on the same data (the line: E f̂ = f, 88%); the claim says λ is treated as fixed. The Bayesian band absorbs
  that too.
- **Jumps are not covered:** HeaviSine and Blocks are covered at 0–4% on the grid, and 0–80% even at the data
  x only, by every configuration. More segments do not help (Blocks n = 500: 0–13% with 100 or 250
  segments): one global λ with a second-difference penalty smooths every jump. The earlier project's local linear band
  reached 96–98% on Blocks only by becoming nearly pointwise. The claim says jumps are not covered; Aₙ (phase 4)
  is the region for such data.
- Too many segments for the data (100 for n = 100) lets GCV choose near-interpolation (ED ≈ 99.6), leaving no
  degrees of freedom for σ̂; `bandRegion` refuses with a reason. The default (≤ m/2 segments) avoids it.

**A bootstrap band (added after phase 4, for comparison; `src/core/bootstrap.js`).** Around the same P-spline,
from B = 1000 refits at the same λ with positive fractional weights on the observations that sum to n, so it
can be asymmetric and wider where the noise is. What the coverage simulation (`tools/sim-band.mjs`, now with
`--noise gauss|skew|hetero` and `boot` configurations) found along the way, 100 replications per row:

- Refits spread like the residuals, which a smoother shrinks: on a sine (n = 200, ED 23) the spread was 0.85 times
  f̂'s. The replicates use residuals divided by √(1 − 2h_i + (HHᵀ)_ii), the exact factor (test).
- A width that follows each point's bootstrap spread undercovers badly (60% for 95%; 22% with skewed noise): the
  spread comes from the few residuals near x. Studentizing each replicate by its own local standard error
  (bootstrap-t) gave 78–86%; a locally studentized band would need q ≈ 5.0 where the true standard error needs
  3.3. Widths pooled over the whole grid overcovered (98–100%). What works: replicates studentized by their global
  σ̂* and the constant-noise standard error, each point standardized by its own RMS for the coverage check, and
  the widths averaged over ±10% of the x range.
- The asymmetry is in the tails: with Exp(1) − 1 noise the true 10⁻³ tails of f̂ − E f̂ (sine, n = 400) were
  1.35–1.6 times as long above as below, but semi-deviations of the replicates saw 1.05. The band's shape is the
  replicates' own quantiles, pooled over the window, at the pointwise tail level that holds for a fraction α of
  them at every point. Its ratio is then 1.29 with matched weights and 1.47 with Dirichlet weights.
- Reflected (bootstrap-t) or unreflected (percentile): within 0–5 points of coverage, in no consistent
  direction; reflected, as theory says.
- Weights: Dirichlet (the Bayesian bootstrap: mean 1, variance 1, skewness 2) against weights matched to a
  resampled count's mean, variance and skewness (1, 1, 1: a generalized gamma, positive but a fifth below 0.1).

Coverage of E f̂ at α = 0.95, λ = GCV × 1/16, over line, sine, ramp and HeaviSine at n = 100 and 500:

| noise | sandwich band | bootstrap, matched (default) | bootstrap, Dirichlet |
|---|---|---|---|
| Gaussian | 88–97% | 91–100% | 88–95% |
| skewed (Exp(1) − 1) | 74–91% | 84–100% (line: 84–86%) | 77–95% |
| heteroscedastic (sd 0.25σ → 1.75σ) | 69–79% | 93–100% | 81–95% |

The matched band is the wider of the two at n = 100 (1.7σ against 1.4σ on the sine) and overcovers there. On
HeaviSine at n = 100 its local widths reach the jump, so it holds f at the data x in 89–98% of samples (sandwich
43–64%). It takes 0.1 s at n = 200, 0.3 s at 1000, 1.4 s at 5000 for 1000 replicates (Bayesian band: 12–36 ms).

**Refits to first order in the weights (default since the rounded-bends work).** On Tukey coal (n = 49, ED 25 at λ ×
1/16: two observations per segment, hat 0.93 at the ends) the band was 15 times the sandwich band's half-width at
1920 and 3.5 times near 1950, with critical values 11–13. About 21% of the matched weights fall below 0.1; when
the few points that pin a segment or an end get such weights, the exact refit A_b⁻¹ barely holds those
coefficients at a small λ and swings far, measuring the fragility of a reweighted design, not f̂'s variability (f̂
is linear in y). Chess recall's end showed the same in milder form (above ÷ below 2.6 at x = 80, so the band's
midpoint rose while f̂ leveled off). The replicate is now A⁻¹Bᵀ(W_b − W)r with the fit's own A, a multiplier
bootstrap: covariance the heteroscedasticity-robust sandwich, tails from the weights' skewness times the residuals'.
Coal 0.33–1.76 times the sandwich band (mean 1.05), chess's end 1.24; elsewhere within a few percent. Coverage of
E f̂ (200 replications, the same rows as above, matched weights): at n = 500 alike (linear 88–98%, exact 88.5–100%);
at n = 100 linear 86–94.5%, exact 88–100% with bands up to 1.6 times as wide (HeaviSine 2.12σ against 3.45σ).
The price: under skewed noise the band leans less (mean reach below ÷ above 1.08–1.18 on a skewed sine, n = 400,
against 1.24–1.30 exact). `refit: 'exact'` remains for comparison (`tools/sim-band.mjs` boot-matched-0.1-exact).
Re-measured with it, the replicate study (B) gives about the same: at B = 2000, edges within a median 0.08–0.11 of
the half-width and the ratio's extremes ±0.02–0.07 from seed to seed.

(The default region since 2026-12-09 is the P-spline band with the Bayesian covariance, λ by a feature scale of
6%: the Phase 2 checklist has the change. What follows is as it was decided then.)

**App defaults (after the rounded bends):** the bootstrap band, λ × 1/4, rounded bends at 4 decades below a*. The
core defaults (band.js DEFAULT_UNDERSMOOTH 1/16) are unchanged; the claims name the undersmoothing their
simulations used. Coverage at λ × 1/4 (200 replications; line, sine, ramp, HeaviSine; n = 100, 500): the bootstrap
band contained E f̂ in 84–98% (Gaussian 86–96.5%, skewed 84–97%, heteroscedastic 90.5–98%) and f in 79–95.5% on the
smooth three (0–7% on HeaviSine); the Bayesian P-spline band contained f in 94–98.5% on line, sine and ramp (400
replications; sine half-width 1.30σ at n = 100 against 1.49σ at 1/16).

**Phase 2's target.** The pull ε now aims at a target the region may supply (fit.js `target`, default its center).
The bootstrap band supplies the replicates' median reflected as its edges are (the band at level ½), so a long tail
on one side no longer pulls the fit toward it; its edges, and so the check, are unchanged.

**Replicates (B).** `tools/boot-replicates.mjs`: 20 seeds at each B against a band at B = 8000, on neuroimage (n = 28), dog ages (94), ozone
(1197) and simulated sines (n = 200 Gaussian, 400 skewed). The mean half-width is unbiased from B = 500 and varies
by 1.4–3% between seeds at 1000 (1–2% at 2000). The edges vary more: the largest gap to the reference anywhere on
the grid is a median 0.11–0.17 of the half-width at B = 1000 and 0.08–0.12 at 2000 (90th percentile 0.15–0.34 and
0.11–0.22), shrinking as 1/√B. The above ÷ below range, an extreme over the grid, is widened by noise: neuroimage's
upper end is 1.27 at B = 250, 1.11 at 1000 and 1.06 at 2000 against 1.06; the skewed sine's 0.91 at 1000 against
0.82. **Decided:** B = 2000 for n ≤ 1000 (up to about 0.6 s), 1000 above (up to about 1.5 s at n = 5000); the
ratio's tip says its extremes are Monte Carlo estimates.

**The window (±15% of x since this study; ±10% before) and a window by points.** The widths (τ̄) and the tail
quantiles are pooled over a window along x (`DEFAULT_WINDOW`). The ±10% first chosen was a middle ground between
each point's own spread (60% for 95%) and one width for the whole grid (98–100%), not a tuned value. Checked at 5%,
10%, 15% and 20%, measured along x or as a share of the
observations (`windowBy: 'points'`, the window in ranks, so it widens in x where data are sparse and spans a gap),
with `tools/sim-band.mjs --design even|uneven|gap` (uneven: x = t + 0.8·sin(2πt)/2π, five times the mean density in
the middle; gap: no x in (0.6, 0.8)). Coverage of E f̂ at 95%, matched weights, λ by feature scale 10%, 200
replications, min–max over line, sine, ramp and HeaviSine at n = 100 and 500 (by points equals by x on even x):

| design | noise | x 5% | x 10% | x 15% | x 20% | points 5% | points 10% | points 15% | points 20% |
|---|---|---|---|---|---|---|---|---|---|
| even | Gaussian | 89.5–95 | 94–96 | 93.5–97.5 | 96–98.5 | | | | |
| even | skewed | 71.5–87 | 93–96 | 95.5–97 | 96.5–98 | | | | |
| even | heteroscedastic | 89.5–95 | 95–96.5 | 96.5–97.5 | 96.5–98 | | | | |
| uneven | Gaussian | 76–95.5 | 89.5–96.5 | 93.5–97.5 | 94–98.5 | 84.5–96.5 | 92.5–97.5 | 94.5–99.5 | 97–99.5 |
| uneven | skewed | 67–82.5 | 91–96.5 | 94–97 | 94.5–98.5 | 71.5–88 | 88.5–96 | 91.5–98.5 | 93.5–99.5 |
| uneven | heteroscedastic | 79.5–95.5 | 92–97.5 | 93.5–98 | 96–99 | 87.5–96 | 92.5–98.5 | 94.5–99 | 95.5–99 |
| gap | Gaussian | 89–93 | 93–95 | 96–97.5 | 96.5–98.5 | 89–94 | 95–96.5 | 95.5–97.5 | 96.5–98.5 |
| gap | skewed | 64.5–82 | 85.5–95 | 92.5–97.5 | 94.5–98.5 | 64.5–80.5 | 86.5–94 | 93.5–98.5 | 94.5–98.5 |
| gap | heteroscedastic | 88.5–93.5 | 95–97 | 96.5–98 | 96–98.5 | 88.5–92.5 | 93.5–96.5 | 97.5–98.5 | 98–99 |

The window hardly changes the mean half-width (within 2% of the 10% window's throughout), yet coverage moves by 20
points: a small window makes the width noisy, too narrow in places, rather than narrower on average. 5% undercovers
(down to 64.5% with skewed noise), 10% falls to 85.5% (skewed noise with a gap, n = 100), 15% never below 92.5%,
and 20% never below 93.5% but overcovers (to 99.5%). By points rescued 5% on the uneven design but was within noise
of by x from 10% up, and equal across the gap. The four signals nearly coincide: f̂ − E f̂ depends on the noise, not
on f, so they differ only through σ̂. On a sparse 52-point example, dog ages and a sine with rising noise, the
bands at 10%, 15% and 20% nearly coincide (mean half-width within 1–2%); the wider windows even out local bumps in
the width (dog ages' narrow stretch near 6 years widens, its bulge near 3 shrinks). **Decided:** ±15% along x, for
about 1% more width; `windowBy: 'points'` stays in the core for comparison (the app does not offer it). The claim's
figures were rerun at 15% (even design, 200 replications): E f̂ at feature scale 10% 93.5–97.5% and f (not HeaviSine)
93.5–97%; at 20% 91.5–98.5%, f as rarely as 14.5% for a sine; GCV × 1/4 86.5–98.5%, × 1/16 90–98.5%, least often
for lines.

A tie found along the way: on evenly spaced x at window 0.1, check-grid points lay exactly on window edges and
rounding put them in or out, moving the half-width by up to 10% at an end (n = 80). The edges now reach 10⁻⁹ of the
span past ±h (`EDGE_SLACK`), so such points are always in (regression test). Rerun after the fix, the even rows at
10% give 93–96.5% as before (every row within 1 point), so the claim's figures stand.

**The refits drawn (Display → bootstrap refits).** A sample of 100 refits f̂ + d_b, not reflected, with their range
at x in the tooltip, and a rug of the data's x on the main chart, to show where the band is wide for want of data.
By construction a fraction 1 − α of the refits leave the band somewhere (fewer where it is conservative: 1.7% on a
sparse 52-point example at ED 9, about 5% when a large λ leaves ED 2). Across a gap they fan out, but less relative
to the standard error than in dense data (0.68 against 1.57 on a sine with x in (0.6, 0.8) removed): reweighting
moves only the points beside a gap, so it sees less of the uncertainty there than the standard error does, and the
bootstrap band is narrower in a gap than the Bayesian band.

**Two simpler constructions, for comparison (region menu; bootstrap.js `construction`).** From the same refits:
the *pointwise percentile band*, each grid point's central α of the refits f̂ + d_b (the usual quick bootstrap
band), and the *bootstrap band capped at the refits*, each edge pulled in to the lowest or highest refit at that
point (proposed to remove the stretches where the band reaches past every refit; it holds every refit the band
holds). Coverage of E f̂ at 95%, λ by feature scale 10%, 200 replications (scratch scripts; B = 1000 for the
percentile rows, 2000 for the capped):

| | band | percentile, whole curve | percentile, share of grid points | envelope of the central 95% of refits | capped | capped at reflected refits |
|---|---|---|---|---|---|---|
| n = 100, Gaussian | 96–97.5% | 0.5–1% | 87.8–89.3% | 14.5–17% | 25.5–26% | 45–45.5% |
| n = 100, skewed | 96.5–98% | 0–0.5% | 84.1–86.2% | 4.5–9% | 5% | 8–9% |
| n = 500, Gaussian | 93.5–96.5% | 10–11.5% | 93.4–94.3% | 64.5–69% | 76% | 84.5–85% |
| n = 500, skewed | 95.5–97% | 3.5–4% | 91.9–93.2% | 37–45.5% | 54.5% | 45% |
| gap, n = 100–500 | 92.5–97.5% | | | | 16.5–85% | 20.5–90% |

(Percentile rows over a line, sine, ramp and HeaviSine, even x; capped over a line and a sine, even x and a gap.)
Half-widths at n = 100: band 1.56σ, percentile 0.77σ, envelope 1.14σ, capped 1.12–1.32σ. The cap bound over
65–89% of the grid, not only in dead zones: the refits' raw spread understates f̂ − E f̂, which the band corrects by
studentizing each refit by its own σ̂* (a bootstrap-t), and a gap in x widens the shortfall. The envelope (the 95%
of refits nearest f̂ in max |d|/sd) fails for the reason of the 60% finding above: a local spread that is sometimes
too small. Both are offered in the region menu, marked for comparison, with these figures in their claims.

**Noise check** (`noisecheck.js`, the "σ̂ check" readout of both bands). The band fit's σ̂ against σ̂ from
neighboring observations (sigma.js GSJS: local linear pseudo-residuals, pure error at tied x), which does not depend
on λ, and the lag-1 autocorrelation r₁ of the residuals' means at successive distinct x (judged from 10 distinct x).
Limits from `tools/noise-check-null.mjs` (smooth curves, independent Gaussian noise, λ by GCV × 1 and × 1/4,
n = 25–1000): |log ratio|·√n ≤ 4.0, −5.0 ≤ r₁·√m ≤ 3.0, about the 0.1% points. On the examples at their default
segments: Tukey coal at 80 segments (GCV interpolates, ratio 0.01) reads "follows the noise"; Blocks, Bumps and
Doppler at 40 segments, and HeaviSine at σ = 0.2, "runs" (r₁ 0.58–0.84); ozone "between" (pure error 7.8 against 14.4,
r₁ −0.75: each year adds its own deviation); dog ages "spread" (ratio 1.59, r₁ 0.04); nostalgia "alternates"
(r₁ −0.60, ratio 0.72); the others pass. Nile passes: GCV absorbs its serially correlated noise, which fools the
differences alike. A simpler λ (a rule of thumb from σ̂ and a pilot polynomial) was considered instead of GCV and
not taken: GCV takes 1–8 ms, the pilot fails on the shapes this app is for, and the claims' coverage was simulated
with GCV.

**Rules of thumb for λ** (`thumb.js`, for comparison only; the λ menu's "Silverman's rule" and "Fan & Gijbels' rule
of thumb"). Each gives a Gaussian kernel width h: Silverman's normal reference 0.9·min(sd, IQR/1.34)·n^(−1/5) of x
(1986, eq. 3.31), which ignores y; Fan & Gijbels' (1996, §4.2; Ruppert, Sheather & Wand 1995) local linear AMISE
width with σ̃² and m̃'' from a pilot quartic. λ is then the one whose P-spline has the same effective dimension as the
local linear smoother of width h on these x (its hat trace, computed exactly), by bisection on log λ; the
undersmoothing factor applies as for GCV. The band claims say their coverage was simulated with λ by GCV. ED before
undersmoothing on the examples (default segments; * the target is out of reach):

| example | n | GCV | AIC | Silverman | Fan & Gijbels |
|---|---|---|---|---|---|
| ozone (annual) | 46 | 5.2 | 5.4 | 4.6 | 7.9 |
| neuroimage | 28 | 3.1 | 3.1 | 4.0 | 4.7 |
| chess recall | 50 | 3.6 | 3.7 | 5.0 | 5.4 |
| Cleveland curve | 150 | 17.5 | 18.2 | 5.5 | 7.7 |
| dog ages | 94 | 3.8 | 31.7 | 5.5 | 5.8 |
| fibers (5 distinct x) | 45 | 4.8 | 4.8 | 3.8 | 5.0* |
| Nile | 100 | 18.9 | 31.2 | 5.2 | 7.8 |
| ozone (daily; since removed) | 1197 | 26.6 | 26.6 | 7.6 | 13.7 |
| nostalgia | 106 | 11.1 | 11.4 | 5.3 | 11.8 |
| Tukey coal | 49 | 18.4 | 26.9 | 4.7 | 8.6 |
| xkcd | 31 | 2.7 | 7.1 | 4.2 | 6.6 |

Silverman's always lands at ED 4–8 whatever y does. Fan & Gijbels' follows more detail than GCV on the small sets
(ozone annual, neuroimage, chess, xkcd) and much less on the ones with structure a quartic cannot follow
(Cleveland, Nile, ozone, coal).

### 1.3 Phase 2: the fit

A second P-spline g = B̃β (the same or a denser basis), with β minimizing

    S(β) = κ·Σ_j [ (g_j − u_j)₊² + (l_j − g_j)₊² ] / h_j²     outside the region: severe
         + ε·Σ_j ((g_j − c_j) / h_j)²                          inside: a slight pull to the center
         + λ₁‖D₁β‖² + λ₂‖D₂β‖²                                 ambition: toward flat, toward straight

over the check grid j, with l = c − h and u = c + h. Dividing by h_j makes the region terms unitless, so the pull
is stronger where the band is narrow. The data enter phase 2 only through the region (c, h); a data term
‖y − g‖² is not needed while the center pull plays its part (open question 3).

Two ways to solve it:

- **Iteration** (Bollaerts, Eilers & Van Mechelen): fix the indicator weights v_j = [g_j > u_j] and
  w_j = [g_j < l_j], solve the resulting penalized least squares (banded, size K̃), update the weights, and repeat
  until they stop changing (usually a few iterations). Pure JavaScript, no solver.
- **Quadratic programming** (Eilers & Marx later handled some constraints this way instead of by iteration): the same
  objective with slack variables, l − s ≤ g ≤ u + s and κ·Σs², or a hard region with s = 0. HiGHS (vendored in the
  earlier project) solves convex QPs: highs-js accepts a Hessian in ModelData (active-set QP). Exact, no iteration
  count to worry about, and the hard-region variant comes for free. In that variant, λ → ∞ gives the least rough
  function inside the region, the QP analogue of tautfit's `regularize.js` (min TV in Aₙ by LP).

Phase 0 compares the two on the same problems and picks the default.

**Decision (phase 0): iterated weights,** made a semismooth Newton method with an exact line search
(`src/core/fit.js`; `npm run bench:qp`, and `tools/bench-qp.html` for the browser worker). On 72 cases (sine,
HeaviSine, Blocks, line × K̃ = 43, 103, 203 with G = 200, 800, 2000 × six ambitions), all converged, in at most 96
Newton solves and 17 ms. The full steps of Bollaerts et al. cycled on Blocks at low ambition; with the line search,
S decreases strictly and the sets settle. Once they settle, the fit is the exact minimizer (S is convex and C¹).
HiGHS's QP (highs-js 1.15.4, HiGHS 1.15.1) agrees with it to about 1e-4·h, which is its own tolerance, but this
build has only the active-set QP solver (`ipm` falls back to it, `hipo` is not compiled in): median 12 ms at K̃ =
43, 0.6 s at K̃ = 103 and 6.6 s (up to 20 s) at K̃ = 203, in Node and the worker alike. The hard-region QP is fast
when it works, but 40 of the 72 runs failed, 22 of them on provably feasible problems (the soft fit lay inside): it
reports "non-convex", fails on degeneracy or hits the time limit; presolve off, dropping tiny matrix values and
rescaling the objective do not help. So the QP stays out of the app; it remains a test oracle. A hard region, if
wanted, is κ → ∞ in the iteration (violations shrink like 1/κ).

**User knobs:**
- **ambition:** one multiplier on (λ₁, λ₂), on a log scale: a slider from detail (short-term patterns) to
  simplicity (long-term patterns). Advanced: the balance between flat and straight, or λ₁ and λ₂ separately.
  *Done (phase 2):* the slider is log₁₀(a/a*), from −8 to +4, default 0, and a share θ of a goes toward flat
  (open question 1 has the normalization). *Since (2026-11-21, trying):* the default knob is a/ε (log slider,
  default 0.01), with decades from a* kept in Advanced (open question 1).
- **region:** coverage α, undersmoothing, and the phase-1 λ (GCV or manual), the region's own long-term versus
  short-term choice. *Since:* λ by feature scale is the default (open question 7). *Defaults since 2026-11-21:*
  α = 0.9 (was 0.95), feature scale 8% (was 10%), Aₙ's shortest interval 8% (was 5%). *Default region since
  2026-12-09:* the P-spline band with the Bayesian covariance at a feature scale of 6% (the bootstrap band at 8%
  before), from a search over the regions and their settings on the reviewed targets (targets/README.md, "A
  search with the region's method" and "The P-spline band is the default region"). The band claims f itself
  under Gaussian noise with one σ, where the bootstrap band claimed the smoother's mean under any independent
  noise; the readouts' σ̂ check says where the data doubt it.
- **advanced:** κ (how hard the region is), ε (center pull), the check-grid density.

### 1.3b Anchors and bounds

Known facts about f that the data do not supply: a curve that must start at (0, 0) (dog ages: a newborn dog is a
newborn human), or a proportion that must stay within 0 and 1 (pass rates, a logistic rise). P-splines suit both,
because each is linear in β:

- **Value bounds** lo ≤ g ≤ hi (`src/core/anchors.js` `boundBand`) are applied to the region, not to the fit: each
  of a band's boxes is intersected with [lo, hi], and phase 2 runs unchanged on the result. If f lies within the
  bounds, the intersection covers f whenever the band does, so the band's claim carries over. The fit is held to
  them at the check grid only, so between grid points it can cross a bound slightly. A box the bounds leave less
  than 1% of is a conflict: the data disagree with the bounds there, and the app says so and fits nothing. Bands
  only: an Aₙ box bounds an interval mean, not the values.
- **Anchors** (x_a, y_a) are exact equalities Cβ = d in every phase-2 solve (`src/core/fit.js` `solveAnchored`).
  Every penalty's fits go through the one banded Newton system Aβ = r, so the equalities enter there by the
  bordered (Lagrange) solve: β₀ = A⁻¹r, Z = A⁻¹Cᵀ, (CZ)λ = Cβ₀ − d, β = β₀ − Zλ, k + 1 banded solves and a k × k
  system. Both ends of the line search's segment satisfy the equalities, so the iteration is unchanged. The HiGHS
  QP takes them as equality rows (the test oracle agrees to its tolerance). Each anchor spends one effective
  dimension: ED = (K − k) − tr(A⁻¹P) + tr(S⁻¹ZᵀPZ), S = CZ; a line through one anchor has ED 1.
- **Anchors beyond the data:** the fit continues past its knots as the tangent line at the nearer end
  (`pointRows`), so an anchor there is g(e) + (x_a − e)·g′(e) = y_a, a row on the end's p + 1 coefficients. A
  basis widened by whole segments to reach the anchor was tried first and dropped: the added segments have no
  region rows, so with little ambition (the a* scan's low end, the counting penalties' unpenalized first solve) the
  Newton system lost positive definiteness, and the anchor system became singular for an anchor half the data's x
  range away. The straight bridge is also the least ambitious way to reach the point.
- **Phase 1 is not anchored (decided).** Phase 1 says what the data support, and the region's claim is about the
  data alone; an anchored region would cover the true curve only if the anchors are true, and its coverage would
  need new simulations (every bootstrap refit constrained, and a studentization dividing by an se(x) that reaches
  0). Kept unanchored, the region also checks the anchors: one the data disagree with pushes the fit out of the
  region, and the check reports it (with no ambition at all: no a*). Bounds differ because they only cut the
  region's boxes, which keeps its claim; cutting a box to the anchor's point adds nothing the phase-2 equality
  does not already do. An anchored region would be narrower only near the anchors, where the fit is pinned anyway.
- **Slopes:** an anchor may also set the fit's slope, g′(x_a) = s_a (0: it levels off), one more equality, from
  the derivative formula Σ_k (β_{k+1} − β_k)/δ · M_k with M the degree-(p − 1) basis (`slopeRows`); beyond the
  knots it is the tangent line's slope, the end's. It spends one more effective dimension (a level anchor with
  great ambition toward straight gives a constant, ED 0). Typed as a third number, `10, 1, 0`, and drawn as a
  short ink tick through the anchor's diamond.

Decision: phase 2 only; anchors as exact equalities with tangent lines beyond the data; bounds as an intersection
with the band. The readouts list the anchors (and the largest miss, a rounding error), the bounds and how many boxes
they narrowed, and the chart marks the anchors with diamonds.

### 1.4 Sparse ambition (optional)

Quadratic difference penalties make the fit straighter everywhere but give no exactly flat or straight pieces. The
adaptive ridge reweights them each iteration, w_r = 1 / ((Dβ)_r² + δ²), which approximates counting the nonzero
differences (an L0 penalty). On cubic B-splines with equal knots, coefficients linear in their index give a spline
that is linear there, so a sparse D₂β gives straight pieces joined by short smooth bends: few kinks, with the earlier
project's "smooth joins" built in. A sparse D₁β gives flat pieces with smooth transitions (few jumps or steps). It is
an approximation, with no proof of optimality like the earlier project's MIP; report it as such.

**Done (phase 3)** (`fit.js` `fitSparse`, `sparseLambdas`, `sparseMaxAmbition`; `leavingAmbition(spec, {sparse})`):
- λ_d = a·θ_d·G with θ₁ = θ, θ₂ = 1 − θ, so S/G is the region functional plus a per free difference. A join's count
  does not grow with the segments, so there is no nseg factor. δ = 1e-4·nseg^(1−d) of the median half-width.
- Each reweighting is one `fitIterated`, warm-started from the previous fit's sides (5–9 times fewer Newton
  solves). The support (which differences exceed δ) settles within about 10 reweightings, but the nonzero
  differences drift only linearly after that (1e-5 h per step after 100 steps). So the reweighting stops once the
  support is unchanged for 3 steps, and a final refit pins the zeros and frees the rest: the exact minimizer of
  the region terms plus λ·(free differences) for that support.
- The weights are capped as the quadratic penalty is (1e10 times the center pull per coefficient), so a
  difference counts as zero below δ_eff = max(δ, 1/√cap). With δ alone, under κ's pull no difference fell below
  δ at large a, all counted as free, and a* came back as the center.
- Backward elimination: drop each join in turn and keep the drop when the L0 objective falls (up to 3 passes). On
  a ramp the reweighting settled on four straight pieces where three fit.
- The knob is the same as for the quadratic penalty: decades from a*, found the same way. Its top is
  10·S_poly/(G·θ_d), where S_poly is the region term of the polynomial (every difference pinned): above S_poly/G one
  free difference costs more than the polynomial's whole region term, so the polynomial is the L0 optimum, and "capped"
  means a line (or constant) fits.
- Measured: synthetic kinks at 0.3 and 0.7 come back as bends at 0.300 and 0.700 (ED 4 = 2 + 2), smooth steps as
  three flat pieces. Examples at a*: Nile 2 straight pieces (bend ≈ 1913), Tukey coal 3, ozone 7; chess, fibers and
  neuroimage a line. a* takes 4–40 ms on the examples, 250–360 ms on Blocks and Bumps (n = 1024) and 1.9 s on a
  sine with n = 5000 (main thread).
- The count is not monotone in a (non-convexity): a smaller ambition can give fewer joins. The readout calls it
  an approximation, a local optimum.

### 1.4b Rounded bends (a third ambition penalty)

The plain count charges λ per free second difference, so a turn costs least in one difference: at a*, the four tops
of sin(4πt) (n = 500) were one difference each, a triangle wave. `fitShaped` (fit.js) is the same search (the
shared `adaptiveRidge`; `fitSparse` is bit-for-bit unchanged on 30 cases) with each bend, a run of free second
differences, also paying q·Σt². A turn T over m differences then costs about λ(m + qT²/m), least at a constant
curvature √(1/q): a bend widens with its turn, and a small turn stays in one difference, costing about λ as before.
The knob is a length L (fraction of the x range): q = (L·nseg)⁴/4 makes a bend leave its tangent by one median
half-width over L, whatever the segments. Measured at a*: L = 0.05 rounds the sine's tops (largest |D₂β| 2.48 →
0.97 median half-widths at n = 200), turns Tukey coal's sharp hump into one gentle bend and removes Nile's slight
extremum; ozone, whose region forces its shape, barely changes; L ≤ 0.02 changes nothing on these. *App default
since 2026-12-06: L = 0.01,* with flat 0.2, an inflection at 2, log₁₀ κ 3.5 and ε 0.01: where a search over the
settings ended on the reviewed targets (targets/README.md, Searching the settings), which ask for sharper bends
than L = 0.05 gives on several data sets. `SHAPE_DEFAULTS` in fit.js, the fitter's own, stays at 0.05 and 1.

**Costs by a bend's shape**, judged by the straight pieces it joins (so a symmetric peak costs the same read from
either end): extra for an extremum (sides sloping in opposite directions; a straight piece that rises less than 5%
of the median half-width over its length is level, so a slight tilt after leveling off is no extremum) and per
inflection (change of bending direction, the wiggle penalty), in units of a plain bend. In the reweighting alone
these only moved a*, never the fit (sine, ozone, Tukey coal, Nile, dog ages, at a* and two decades below): the
refit sets the signs of the free differences from the region, so nothing trades a sign-dependent cost.

*Done:* a shape search on top. Each candidate removes two sign changes of the slopes (a maximum and a minimum) or
of the free second differences (two inflections), or one at an end, as sign constraints on the coefficients'
differences over a stretch (asymmetric penalties with a growing active set, after Bollaerts, Eilers & Van Mechelen
2006); the whole search reruns under them, and the first rerun that lowers the objective is kept (greedy, up to 6).
A candidate is screened by its constrained fit with no ambition: if that leaves the region, or its region terms
already reach the objective, the rerun cannot win. The screen does not depend on the ambition, so the a* search
shares it. Defaults: extremum 2, inflection 1.

- Synthetic: a rise that sags by 0.18 in a region of half-width 0.1 becomes a rise that levels off (1 bend, no
  extremum); a rising line with wiggles of 0.06 at h = 0.05 keeps its forced wiggles (7 inflections) but no
  longer falls between them (extremes 6 → 0).
- Examples: no change at a* on sine, ozone, Nile, dog ages; Tukey coal loses an inflection only with bend length 0
  (0.05 already removes it). At these regions (λ × 1/16) their extremes and inflections are forced.
- Cost of the a* search with the default costs: 40–200 ms on the examples and the sine (2–5 times without), 2.7 s
  on Blocks (n = 1024). Without the screen's early stop and bound it was 0.5 s on Nile and 5.6 s on Blocks.
- The leveling-off discount (cheaper per difference when one side of a bend is level) acts only in the
  reweighting, where it never changed a fit; it stays in fit.js, neutral, and is not in the UI.

**Rounding limit** (default 0.2). On the narrow box (n = 500 and 2000) the default fit's tails were far from flat:
at −4 decades the fit followed the band's wiggles (9 bends, |g| up to 0.11 more than 0.1 from the box; the band's
λ is nearly 0, ED 40 of 43, since GCV chases the box), and at a* it tilted its straight tails (|g| up to 0.25). The
cause was the rounding term: the box's spike is narrower than the bend length, so the region forces it sharp and
its q·Σt² grew without bound. It alone set a* (4.8e-3 against 11 for the plain count at n = 500), so −4 decades
meant almost no ambition, and at a* the fit shrank the turn by tilting the tails. Plain counting (L = 0) kept the
tails within 0.045 at both.

Now each bend's rounding cost R = q·Σt² levels off: C·(1 − e^(−R/C)), majorize-minimize weights q·e^(−R/C) in the
reweighting and in the pinned refit (passes until they settle). R is in median half-widths, which shrink as n grows:
the sine's tops cost 14–16 plain bends at n = 500 and 43–51 at n = 2000, and 0.04–0.05 of the center's range squared
at both. So C is given in range units, C = 0.2·(range/s)² plain bends. Measured (bootstrap band, GCV × 1/4):

| | −4 decades | a* |
|---|---|---|
| narrow box n = 500, tails | 0.108 → 0.042 (1 join) | 0.251 → 0.045 |
| narrow box n = 2000, tails | 0.116 → 0.041 | 0.139 → 0.092 |
| sine, ramp, Cleveland | unchanged bends | unchanged bends (Cleveland moves ≤ 0.12 h) |

The other examples move by less than 0.02 h, except at −4 where the low-ambition fit is one long bend whose rounding
acted as a smoothness penalty: ozone (one bend of 25 differences) relaxes from the band's edge to its center (1.0 h),
Nile moves 0.27 h. Compared, on the box, sine, Cleveland, ramp and HeaviSine:
- **Limit in plain bends** (half-width units): no single value worked, since the box's R (37–2700) and the sine's
  (14–51) both move with n. 1–2 fixed the box but collapsed the sine's and Cleveland's bends to single differences;
  32–64 kept them but fixed the box only at n = 2000.
- **Curves:** a hard cap and exp behave alike (exp changed Cleveland and HeaviSine less); √ and log grow without
  bound, so the forced turn still set a*, and helped least.
- **Per difference** instead of per bend: 0.2 fixed the box at −4 only; 0.1 fixed it at a* too but collapsed
  Cleveland's bends.

The limit does not help **Step** (three flat spans, 0, 1, ½): rounded bends are toward straight, so at a* the
spans tilt to the band's edges either way (0.27–0.28 from their levels), and the limit lowers a* 5-fold, so at −4
the fit follows the band's center. The plain count with a flat share of ½ or 1 fits it: two steps, ED 3, within
0.039 of the levels at −4 and a*.

**Flat share for rounded bends.** The share θ toward flat adds the plain count of steps, a·θ·G per free first
difference, to the rounded bends at a·(1 − θ)·G (fitShaped with both orders; the shape search's sign constraints
take each order's own pinning weight). A step's two corners are bends and pay the rounding cost, which grows with the
square of the turn, so the fit shortens its steps as far as the region lets it, and the levels move toward each
other. Step (n = 500, B = 500), largest distance from the level in each span's middle 80% (0, 1, ½):

| θ | rounded, −4 | rounded, a* | count, −4 and a* |
|---|---|---|---|
| 25% | 0.124, 0.047, 0.003 | 0.077, 0.127, 0.071 | 0.028, 0.045, 0.003 |
| 50% | 0.129, 0.048, 0.036 (6 bends, ED 6.7) | 0.129, 0.128, 0.071 | the same |
| 75% | the count's | 0.113, 0.147, 0.071 | the same |
| 100% | the count's (no bends: fitSparse with D₁, test) | the count's | the same |

At 50% and a* the second drop is 0.36 instead of 0.5, each step two differences wide. A small share leaves smooth
fits alone: at 10% the sine's bends are unchanged (6, 6, 8, 6 differences at −4) and HeaviSine's fit differs little.
**A step's corners are not rounded** (since the table above). With θ > 0 every sloped stretch is a run of free
first differences, so a step is told from a slope by its length: a run no longer than the bend length (L·nseg
differences, 2 by default) is a step, and the bends touching it pay no rounding cost. That alone changed nothing: all
variants (rounding ×1, ×0.25, ×0.1, ×0, steps up to 0.05 or 0.1) settled on the same steps two differences wide,
whose region terms were twice the count's (5.1 against 2.5 at a = 10⁻³, where the ambition hardly counts). The
reweighting's rounding term spreads each step before the steps are known, and backward elimination only drops joins.
So the search also starts from the plain count's support and keeps the lower objective. Step, same measure:

| θ | corners ×1 + count start, −4 / a* | ×0.25 + count start, −4 / a* | ×0 (exempt) + count start |
|---|---|---|---|
| 25% | the count's / 0.111, 0.120, 0.071 | 0.037, 0.052, 0.004 (ED 4.6) / as ×1 | the count's, −4 and a* |
| 50% | the count's / as above | 0.031, 0.053, 0.004 (ED 3.9) / as ×1 | the count's (test) |
| 75% | the count's / as above | the count's / as ×1 | the count's |

Reduced rounding does not stop a* from shortening the steps; only exemption does, and then a* is the count's (the
top of the range: the fit never leaves the region). Elsewhere, at 10% and 50%: the sine and ramp are unchanged
(their slopes are long runs); the box at 50% gets the count's flat tails (rms from the box 0.117 → 0.089 at −4);
HeaviSine at −4 takes the count's start (its objective is lower), up to 0.25 h from before, ED 29 instead of 24–27,
the same distance from f; a* unchanged. The second start costs one plain count and one refit, 30–100% more time.

**Flat ends (tried, not kept).** At the defaults (15% toward flat, −3.4 decades) two fits carry a slope to an edge
where the data level off: fuel economy at low horsepower (mean mpg 35, 33, 34 for 40–69 hp; the band's P-spline
33.9 at 46 hp and 32.3 at 68 hp, the band widest there, 25.6–41.9; the fit 37.5 and 31.1), and life expectancy at
the highest incomes (Gapminder 2007, against log GDP). A level stretch costs a bend, and saves only the flat share
per difference. The two cases differ:
- Gapminder's band does not allow leveling. GCV gives its P-spline ED 3.1, nearly straight (slope over the top 15%
  of x 0.85 of its overall slope), and holding it level there takes it 3.2 half-widths out. No ambition penalty can
  help. Without the six lowest life expectancies (a stand-in for a robust band) the band's ED is 8.0 and the fit is
  still the line. Penalty order 1 flattens the band's P-spline at the right to 0.48 of its slope (band ED 16) and
  the fit to 0.70; against GDP rather than log GDP both level off fully (edge slope about 0).
- Fuel economy's band does allow it. A flat share of 50% everywhere levels the fit's left end (32.2 and 31.1 mpg).

The prototype raised the flat share near each end of x, linearly over the outer 5–20% of the range, in two forms:
the shares still adding to one (bends cheaper at the ends), or the slope's share alone raised (the ends costlier).
Both behaved alike (slope over the outer 10% relative to the overall slope; Δg from the default, in half-widths):

| | default | ends at 50% | ends at 100% (slope's share alone) |
|---|---|---|---|
| fuel economy, left | 2.23 | unchanged | 0.12, Δg 0.78 h |
| Gapminder, right | 1.00 | unchanged | unchanged |
| GISTEMP | 9 straight pieces, ED 7.4 | 4 pieces, ED 3.0, Δg 0.62 h; a* × 11 | the same |
| bike rentals, left (a real rise) | 1.60 | unchanged | flattened, Δg 1.07 h; a* ÷ 13 |
| sine | 5 straight pieces | unchanged | bends moved, Δg 0.29 h |

Nile, ozone, dog ages, Step and the ramp moved by 0.25 h or less. Not kept: flat ends are a prior that suits a
response that saturates (fuel economy) and bends a real slope at an edge (GISTEMP's recent rise, rentals rising from
cold days), and the band, widest at the edges, cannot tell them apart. And since the knob is in decades from a*, a
change to the penalty's form moves a* (here by 11× or more), which changes the fit everywhere: GISTEMP's simpler fit
came from its new a*, not from its ends. The existing knobs cover the cases it fixed: a larger flat share for fuel
economy, penalty order 1 for Gapminder.

### 1.4c Power penalty (a fourth ambition penalty, prototype)

λ₂·Σ|D₂β|^q with 0 < q ≤ 2, toward straight (fit.js fitPower): the bridge penalty on the second differences.
q = 2 is the squared differences, q = 1 is ℓ₁ trend filtering (Kim, Koh, Boyd & Gorinevsky 2009; Tibshirani 2014),
and q → 0 approaches the count. Seen as the distribution of the turning along x, smaller q concentrates it into
fewer bends (lower Rényi entropy); the count is order 0, the squares order 2. It is the established family that the
rounded bends approximate by hand.

- Scaling λ₂ = a·G·nseg^(2q−1) makes the penalty a·∫|g''|^q, so q = 2 is the quadratic penalty exactly: the same
  fits (to 1e-8 of h) and the same a* on sine, Cleveland, Nile and ozone. For q < 1 the integral favors ever sharper
  bends and the discrete penalty keeps a dependence on nseg, which a* absorbs.
- Majorize-minimize (Hunter & Li 2005): weights (q/2)(t² + δ²)^((q−2)/2), one fitIterated each, from the fit
  without ambition. Convex for q ≥ 1 (the minimizer); a local minimum below. q = 1 needs 160–550 reweightings
  (100 left the fit 0.1 h from its limit), so a* takes 0.1–0.5 s; q ≤ 0.5 needs 10–40.
- The top of the range (powerMaxAmbition) is maxAmbition's rule, the ambition at which the free fit's sharpest
  bend's weight reaches the cap; a first heuristic from the line's region cost was 30 times too low on Nile.
- On a piecewise-linear center (bends at 0.3, 0.7, h = 0.05), q = 1, 0.5 and 0.25 at a* all give exactly three
  straight pieces, ED 4; q = 1.5 one long join of 30 differences, ED 7; q = 2 ED 8.
- Bends in the readouts are second differences of at least 1e-3 h across the range (POWER_BEND); for q > 1 every
  difference is nonzero and the pieces are only nearly straight.
- Toward flat, optional: the "toward flat" share θ also applies, λ₁·Σ|D₁β|^q with the same q and
  λ₁ = a·θ·G·nseg^(q−1) (the penalty a·(θ·∫|g'|^q + (1 − θ)·∫|g''|^q), ambitionLambdas' at q = 2). θ = 0, the
  default, is the penalty above unchanged. q = 1 on first differences is total variation (the fused lasso):
  on a smooth rise between two levels (0.3 to 0.7) at θ = 1 it gives two flat pieces and one rise, ED 2.06. At
  θ = 0.5, q = 0.5 both ends stay level with straight pieces between; on the sine, θ = 1, q = 0.5 levels the peaks.
  The top of the range is the smaller of the two orders' tops. q = 2 with θ = 0.5 matches the quadratic penalty's
  fits and a*.
- Open: no extremum or inflection costs; whether it replaces the rounded bends.

### 1.4d Leveled differences, with a data term (a fifth ambition penalty; the taper tried and taken out)

**Renamed** (2026-12-07): the penalty of §1.4d to §1.4g was **tapered differences** until its taper was taken
out, and is leveled differences, for §1.4f's leveling, since. These sections call it by the new name, the
fitter's functions and the three knobs that stay by theirs, and what was taken out (the taper, its knobs, the
prototypes) by the names it had. The names before, which the commits, the dated commands below and the tables
in `localdata/` have: in the app "tapered differences, with the data"; `penalty=tapered` in a link and the
tools, with `taperInner`, `taperSpan` and `taperSpanTo` for `leveling`, `levelSpan` and `levelSpanTo`; in
`fit.js` `fitTapered`, `taperedMaxAmbition`, `taperedObjective` and `TAPER_DEFAULTS` (its `taper.inner` is
`leveling.amount`) for `fitLeveled`, `leveledMaxAmbition`, `leveledObjective` and `LEVELING_DEFAULTS`. The app
reads a link under the old names as today's and writes the new ones; the tools refuse a setting or a design's
column under an old name, and the log of a design scored under them does not go on.

**The taper is taken out** (2026-12-07). The weights that grow toward the two ends of x and the cost on slopes
there (the reach, E and F below, `taperedLambdas`) are no longer in the fitter, the app or the tools: on the
reviewed targets a reach gained nothing beyond the score's noise (0.142 at 5% against 0.143 at none, and worse
from 15% up; §1.4f). What the penalty still is:
the squared second differences at a feature scale, the data term, and §1.4f's spans. This
section is kept as the study it was; commit 716c68c has the code and its tests (the weights by hand, the
segments' regression of the outermost weights, the slopes at the ends). What is given up: a firmer hold on
slope changes where a band flares at its ends, which the scores did not reward.

Closest to an ordinary P-spline: squared differences throughout, so one convex problem that `fitIterated` solves
exactly, with no counting, no reweighting and no search (`fit.js` `taperedLambdas`, `leveledMaxAmbition`,
`scaleAmbition`, and the data term in the solver). With x on [0, 1], g in median half-widths and
ρ(x) = (1 − e(x)/reach)₊, e the distance to the nearer end of x, S/G is

    κ∫dist²/h² + ε∫((g − c)/h)²                 the region, as before
      + ω·mean_i (y_i − g(x_i))²                 the data's least squares
      + a·∫(1 + (E − 1)·ρ)·g''²                  slope changes: a in the middle, E·a at an end
      + a·F/reach²·∫ρ·g'²                        slopes, within reach of an end only

- **Data term** (`spec.data`, open question 3). ω·(G/n)·Σ((y_i − g(x_i))/s)², per grid point and in median
  half-widths, so ω compares with ε: ω = ε pulls toward the observations as hard as ε pulls toward the center
  where the half-width is the median. It adds a constant matrix to the Newton system, a linear term to the line
  search's derivative and the same to the QP, which stays an oracle. Far inside a wide region with ε negligible
  the fit is `fitPSpline` at λ = λ₂·n/(G·ω), to 1e-8 (test). With little ambition the fit now goes toward the
  observations' own B-spline regression, held by the region, not toward the region's center. The counting
  penalties and the power penalty compare supports by the region's terms alone and refuse a data term.
- **Ends.** A penalty for each span that starts at an end, Σ_m φ·‖D₁β over the first m coefficients‖², charges a
  first difference once per span that holds it; with equal φ the weights fall linearly from the end, which is ρ.
  So the spans are one weighted first-difference penalty. Squared, they shrink the slope toward an end and make
  no end exactly level. F is divided by reach² so that it compares with E whatever the reach.
- **Weights at the outermost differences** are ρ averaged over the difference's B-spline within the x range
  (degree 2 for first differences, hats for second; midpoint rule). ρ at each difference's middle charged the
  outermost ones in full though they act mostly beyond the ends: a line's fit moved 0.22 h from 20 to 80 segments
  and a sine's 0.16 h; now 0.025 h and 0.067 h (test).
- **Knob: a feature scale** T, a share of the x range, in place of a/ε: a = (ε + ω)·(T/2π)⁴, at which a sine of
  period T is halved inside a wide region (measured 0.43–0.53 for T = 0.125 to 0.5; test), as the band's λ by
  feature scale. The a/ε slider did not reach the useful range: this penalty's best a/ε is near 3e-6, where a
  count of bends uses 0.01. a* is found as for the other penalties and stays a readout.
- **In the app:** penalty "tapered differences, with the data" ("leveled differences" since the rename), with the fit's feature scale (default 25%; 13% since 2026-12-07, §1.4f), ω
  (0.01; off, 0, since 2026-12-07, §1.4f), the reach and the two costs at the ends (15%, E = 10, F = 1 when the table below was measured; 40%,
  E = 3, F = 0 since §1.4e, with its level knob; no reach since 2026-12-07, and then no knobs for the ends at all, §1.4f); a/ε, decades from a* and the share toward flat are hidden. In
  the tools' knobs since 2026-12-07 (targets/README.md, The knobs): `targets:score`, the search and the designs
  fit it, and give the scores of these tables' script to the digits shown.

Measured on the 39 reviewed targets (the six local ones among them) at seeds 1 to 5, as they stood on 2026-12-07
(score + 0.2 × bending; shaped bends at the app's defaults 0.0579 + 0.2 × 0.2557 = 0.1091), one knob moved at a
time from T 0.25, ω 0.01, reach 0.15, E 10, F 1 (0.2081 + 0.2 × 0.2871 = 0.2655, one run of 195 leaving its
region), by a script of the study's, not the tools:

| knob | values: score + 0.2 × bending |
|---|---|
| T | 0.1: 0.475 · 0.15: 0.337 · 0.2: 0.296 · **0.25: 0.266** · 0.3: 0.256 · 0.4: 0.289 · 0.6: 0.366 |
| ω | 0: 0.260 · 0.001: 0.260 · **0.01: 0.266** · 0.1: 0.300 · 1: 0.385 |
| reach | 0: 0.277 · 0.05: 0.272 · 0.1: 0.269 · **0.15: 0.266** · 0.25: 0.259 · 0.4: 0.256 |
| E | 1: 0.275 · 3: 0.269 · **10: 0.266** · 30: 0.266 · 100: 0.297 |
| F | 0: 0.267 · 0.1: 0.267 · **1: 0.266** · 10: 0.257 · 100: 0.283 |

- More than twice shaped bends' score, as the plain squared differences were in the targets' search (0.294 at
  their best a/ε, on the targets as they stood then): the targets ask for level and straight stretches to 0.05
  of a half-width, which no squared penalty gives. The taper gains 0.01 over none (0.277 to 0.266), less than
  neighboring settings differ by.
- The data term changes little: the center is already a P-spline of the same observations. At the same T, ω = ε
  moves the fit by at most 0.09 h (fuel economy, GISTEMP, Gapminder, bike sharing, the ramp), ω = 1 by up to
  0.35 h (Gapminder), and no weight scores better than none.
- The cases of §1.4b's "Flat ends", slope over the outer 10% of x relative to the overall slope, at T = 0.25:

  | | no taper | E 10, F 0 | E 10, F 1 | E 10, F 10 | E 10, F 100 |
  |---|---|---|---|---|---|
  | fuel economy, left (levels off) | 1.19 | 1.74 | 1.69 | 1.38 | 0.52 |
  | bike sharing, left (a real rise) | 0.69 | 0.84 | 0.79 | 0.50 | 0.10 |
  | GISTEMP, right (a real rise) | 3.21 | 2.96 | 2.91 | 2.52 | 1.81 |
  | ramp, left (level in truth) | 0.54 | 0.53 | 0.51 | 0.43 | 0.17 |

  F shrinks an end's slope steadily, and by F = 100 has moved the fit 0.4 to 0.7 h on the three examples and
  0.19 h on the ramp (inside the region still). It
  does not tell fuel economy's leveling from bike sharing's or GISTEMP's rise, as §1.4b found for a larger flat
  share at the ends: the band, widest there, allows both. E alone works against it where the data level off:
  straighter ends carry the slope of the fall out to the end (fuel economy 1.19 to 1.74, and 2.07 at E = 100).
- Open: the weights by the region's width instead of by position (wide where the data say little, also at gaps
  in the middle); whether a data term is wanted under the other penalties (their support
  comparisons would need its terms). Unsquared span norms: §1.4e.

### 1.4e Unsquared spans: level ends for leveled differences (tried and taken out)

**Taken out** (2026-12-07) with §1.4d's taper: the spans from an end (the taper's `level`, the result's
`levelEnds`) are no longer in the fitter. §1.4f's spans, which grew out of them, stay, and level an end where
its rise is small. This section is kept as the study it was; commit 716c68c has the code and its tests (the
cost by hand, a small rise at an end made level). What is given up: an end made level over a set reach
whatever the spans inside do, which the scores did not reward (L acted on nothing at the defaults the search
found, with no reach).

§1.4d's spans with the square taken off each (`fit.js` `fitLeveled`, `leveledObjective`; the taper's `level`).
With x from an end as a share of the range and g in median half-widths, S/G gains from each end

    μ·(1/reach)·∫₀^reach √(t·∫₀ᵗ g'²) dt,        μ = (ε + ω)·L·reach/3

- **What it is.** A cost on the rise of every span that starts at an end and is no longer than the reach, the
  rise being the span's root-mean-square slope times its length (|g(t) − g(0)| where the slope is constant). It
  is a group lasso with nested groups (Yuan & Lin 2006; Zhao, Rocha & Yu 2009): convex, and at its minimum
  spans can rise by exactly zero. A level span makes every shorter one level, so what it gives is a level
  stretch from the end inward, of at most the reach, and beyond it shrunk slopes within the reach. Squared, the
  spans shrink every end slope by a share and level none; unsquared, a small rise is taken out whole and a
  large one kept with a bias.
- **The knob L is a rise**, in median half-widths over the reach, and μ is in units of the pull ε + ω, not of
  the ambition, so L means the same at every feature scale. Measured on a line in a region of constant width
  (L = 1, reach 0.15; rise of the center over the reach: level share of x, the fit's rise): 0.1: 0.12, 0.00 ·
  0.25: 0.07, 0.03 · 0.5: 0.02, 0.14 · 1: none, 0.49 · 6: none, 5.24. So a rise of L is about halved, one of
  L/10 is level over four fifths of the reach, and one of several L loses less than L. A first constant, from
  leveling a rise at its mean, read twice too large (a fit cannot step to the mean); 3 is the measured one.
- **Each span's weights** are, as §1.4d's, the share of every first difference's B-spline inside the span
  (lumped ∫₀ᵗ g'²), four span lengths per segment of the reach. A line's cost is exact and a parabola's within
  0.5% at 20 segments and 0.03% at 80 (test); the ramp's fit moves 0.045 h from 20 to 80 segments at L = 2
  (0.026 h without the term).
- **Solver: majorize-minimize**, as the power penalty's: √Q ≤ Q/(2√Q₀) + √Q₀/2, so each step is one
  `fitIterated` with weights on the first differences, and the data term stays allowed. Each rise is smoothed to
  √(Q + δ²), δ = 1e-4 half-widths: the steps descend to the minimum of that convex S, so a level span rises by
  about δ and not by zero, and the readout says level for a rise under 1e-3. A tenth of δ moves the fit by at
  most 0.0002 h (test). 10 to 90 reweightings, 4 to 35 ms a fit on the examples; a*, 17 to 19 such fits, takes
  0.06 to 0.16 s (0.005 to 0.02 s without the term), again at every change of the knob. No QP
  states the term, so the tests check the minimum by steps from the fit, none of which lowers S by more than
  the smoothing accounts for.
- **In the app:** "ends: level a rise of" (default 1; 0 is §1.4d's fit, exact), `taperLevel` in a link. The Fit
  panel has a row "level ends" with the x each end is level to, and says that level is to within 0.001
  half-widths; the ED is that of the last reweighted system. The defaults of the taper moved with it: reach 40%
  (15%), E 3 (10), F 0 (1). (The knob went with the other three of the ends on 2026-12-07, §1.4f, and the
  term then went from the fitter.)

Measured as §1.4d's table (39 reviewed targets, seeds 1 to 5, score + 0.2 × bending; shaped bends 0.1091), one
knob moved at a time from T 0.25, ω 0.01, reach 0.4, E 3, F 0, L 1 (0.1515 + 0.2 × 0.2330 = 0.1981, one run of
195 leaving its region):

| knob | values: score + 0.2 × bending |
|---|---|
| L | 0: 0.261 · 0.25: 0.212 · 0.5: 0.200 · **1: 0.198** · 2: 0.209 · 4: 0.228 |
| reach | 0.15: 0.231 · 0.25: 0.218 · **0.4: 0.198** · 0.5: 0.197 |
| E | 1: 0.198 · **3: 0.198** · 10: 0.202 · 30: 0.227 |
| F | **0: 0.198** · 1: 0.198 · 10: 0.198 |
| T | 0.2: 0.204 · **0.25: 0.198** · 0.3: 0.198 |
| ω | 0: 0.202 · **0.01: 0.198** · 0.1: 0.218 |

- The level term takes leveled differences from 0.261 to 0.198, six times what the taper gained, and most of it
  by L = 0.5. At §1.4d's reach of 0.15 it is 0.266 to 0.231 (L 0.25: 0.247, 0.5: 0.237, 1: 0.231, 2: 0.231,
  4: 0.233, 8: 0.235), where 29 of the 39 data sets score better and 6 worse, none by more than 0.015: the xkcd
  curve 0.163 to 0.031, Chicago deaths 0.120 to 0.014, the ramp 0.391 to 0.294, fuel economy 0.171 to 0.075,
  dog ages 0.200 to 0.105, exam pass rates 0.154 to 0.072; Colorado 0.093 to 0.108 and the Cleveland curve
  0.182 to 0.196. Still nearly twice shaped bends' 0.109: straight and level stretches in the middle of the
  range are beyond it.
- A longer reach gains as much again in the mean (0.1737 + 0.2 × 0.2839 = 0.231 at 0.15, 0.198 at 0.4, a third
  of it the bending share), and it is a trade, not a gain throughout: 22 data sets score better, 13 worse.
  Better where a long level stretch is asked for: ozone and wind 0.190 to 0.048, noise 0.200 to 0.062, the ramp
  0.298 to 0.176, exam pass rates 0.076 to 0.016, fuel economy 0.055 to 0.009. Worse where a slope runs to an
  end: the line 0.130 to 0.237, Nile 0.296 to 0.400, methane 0.000 to 0.077, GISTEMP 0.102 to 0.156, Gapminder
  0.010 to 0.056. With the reach at 0.4 "the ends" are most of the range. Decided (2026-12-07): the default
  stays at 0.4, for the better mean.
- Spans that take in a real rise squeeze it. A span from the left end costs less the later the rise starts, one
  from the right the earlier it ends, so a larger L or a longer reach makes the rise shorter and steeper: the
  ramp's steepest slope is 5.1 without the term and at a reach of 0.15 for every L, 5.4 at the defaults, 5.8
  and 6.2 at L = 4 and 8, and 7.6 at a reach of 0.5 with L = 8, where the fit is at the region's edge. That is
  where the scores turn up again past L = 1.
- With the level term in, the squared cost on slopes (F) changes nothing to 10, and the heavier cost on slope
  changes at the ends (E) gains nothing: 1 and 3 score alike, 10 slightly worse, 30 clearly. The bend where a
  level end meets the rise lies within the reach, where E charges it.
- The cases of §1.4b's "Flat ends" (slope over the outer 10% of x relative to the overall slope; T 0.25,
  reach 0.15, E 10, F 0; in brackets the level share of x where there is one):

  | | L 0 | L 0.5 | L 1 | L 2 | L 4 | L 8 |
  |---|---|---|---|---|---|---|
  | fuel economy, left (levels off) | 1.74 | 1.36 | 1.04 | 0.56 | 0.21 | 0.05 (4%) |
  | fuel economy, right | −0.56 | −0.11 | 0.00 (8%) | 0.00 (13%) | 0.00 (13%) | 0.00 (15%) |
  | bike sharing, left (a real rise) | 0.84 | 0.05 (3%) | 0.01 (6%) | 0.00 (8%) | 0.00 (10%) | 0.00 (11%) |
  | GISTEMP, right (a real rise) | 2.96 | 2.72 | 2.49 | 2.12 | 1.86 | 1.77 |
  | GISTEMP, left | −0.43 | −0.21 | −0.08 | −0.02 (3%) | 0.00 (8%) | 0.00 (10%) |
  | ramp, left (level in truth) | 0.53 | 0.22 | 0.07 (1%) | 0.01 (5%) | 0.00 (10%) | 0.00 (13%) |

  A threshold does tell GISTEMP's rise, of many half-widths, from the rest: it is never leveled, and loses a
  sixth of its slope at L = 1. It does not tell bike sharing's rise at the left end, small against a region
  that is wide there, from the ramp's level end: at L = 1 bike sharing's is level over 6% of x and the ramp's
  over 1%, with 0.07 of the overall slope left. Fuel economy's left end, which levels
  off in the data but under a fall that E carries out to the end, needs L = 4 (1.04 at L = 1 with E = 10, 0.53
  with E = 1).
- Open: the same spans in the middle of the range (level and straight stretches anywhere, which is what the
  targets still ask for, and what a count of bends gives); the rise against the region's local half-width
  instead of its median; span weights that fall with the span's length, so that long spans squeeze a real rise
  less; a reach for the level term apart from the taper's, or no taper (E = 1) and one knob fewer, and dropping
  F.

### 1.4f Unsquared spans inside the range

§1.4e's cost on a span's rise, for every window of a given length wherever it lies (`fitLeveled`, the leveling's
`amount`, `span`, `spanTo`), in the same reweighting loop. With x a share of the range, S/G gains

    ν·mean_u √(s·∫ᵤ^(u+s) g'²)  over the windows [u, u + s] in [0, 1],        ν = 2·(ε + ω)·M·(1 − span)

and with `spanTo` above the span, the mean over the lengths from the span to it as well. The span is a share
of x (default 20%), not a number of knots, and each window counts a difference by the share of its B-spline
inside it, so the fit does not depend on the segments. Squared, the windows would add up to one constant weight
on first differences, the share toward flat.

- **What the windows charge.** The groups overlap and are not nested: a level stretch is made of whole windows,
  so none is shorter than a span, which keeps short steps out. But the cost of a rise is not what was hoped for.
  Where the slope keeps its sign the costs telescope: ν·mean_u (g(u + s) − g(u)) is ν·s/(1 − s) times the mean
  of g over the last span less its mean over the first. A steady trend is therefore charged at its two ends and
  not along its way: it keeps its slope in the middle, and its ends move toward each other until the pull to
  the center balances. Inside, the term acts on a slope that changes sign (each turn costs its height) and on
  a rise that is uneven within a window, since a window's root-mean-square slope is least when the rise is
  spread evenly.
- **So it levels wiggles and slow drifts, and it smears.** A wave of ±0.25 h on a level center is leveled whole.
  Between two sharp rises the wave goes too (range of the fit over the stretch 0.42, 0.010 at M = 0.05), but
  the stretch tilts, more with a larger M (0.021 at 0.1, 0.091 at 0.25), and the rises are widened where the
  region leaves room (10% to 90% of a rise of 5 h over 0.100 of x without the term, 0.115, 0.128 and 0.167 at
  M = 0.05, 0.1 and 0.25, the last with the fit at the region's edge; a rise the region holds to 0.053 keeps
  that at every M): a level stretch between two rises is what the term works against. No terrace in a steady
  rise, no level stretch made inside one.
- **The knob M is a distance**, in median half-widths: how far a steady trend's two ends move toward each other
  (measured on a line with no region to stop it: 1.1 to 1.2·M at the very ends), so at M = 1 they are at the
  region's edge. A trend that rises less than 12·span²·(1 − span)·M over a span (0.38·M at 20%) is leveled
  whole. A first unit, a rise over the span, put every useful value below 0.1 and pressed most fits to the
  region's edge at 1.
- **In the app:** "inside: level spans, by" (default 0.1), "inside: span" (20%) and "inside: longest span" (at
  or below the span: one length); `taperInner`, `taperSpan`, `taperSpanTo` in a link (since 2026-12-07
  "leveling, by", "leveling span" and "longest span", below, and `leveling`, `levelSpan`, `levelSpanTo`). The Fit panel's row is now
  "level stretches", one list for the ends and the inside. A fit takes 4 to 13 ms and a* 0.06 to 0.17 s on the
  examples. The lengths from span to longest span are at most 8, evenly spaced (`SPAN_SIZES_MAX`): four a
  segment, as first built, took 0.2 s a fit and 3 s for a* at 80 segments with lengths from 2% to 50%, the
  sliders' widest; with 8 it is 26 ms and 0.3 s, and the scores with lengths from 20% to 40% are the same to
  three digits. These costs do not shrink with the feature scale, so a large M or L holds the fit outside the
  region at every ambition; the panel's warning then names them (the fit without them at the smallest ambition
  searched is inside) and not the basis.

Measured as §1.4e's table, from its defaults (L 1, reach 0.4, E 3, F 0, T 0.25) with spans of 20%:

| | values: score + 0.2 × bending |
|---|---|
| M | 0: 0.1515 + 0.2 × 0.2330 = 0.198 · 0.05: 0.1474 + 0.2 × 0.2101 = 0.189 · **0.1: 0.1506 + 0.2 × 0.1966 = 0.190** · 0.15: 0.191 · 0.25: 0.198 · 0.5: 0.206 · 1: 0.207 |
| M with L = 0 | 0: 0.261 · 0.1: 0.200 · 0.25: 0.196 · 0.5: 0.211 |
| span, M 0.15 | 10%: 0.189 · 20%: 0.191 · 30%: 0.197 |
| lengths 20% to 40% | M 0.1: 0.192 (0.190 with one length) · M 0.25: 0.210 (0.198) |

- The gain is small and is the bending share: 0.198 to 0.190 for M from 0.05 to 0.15, with the targets' own
  score where it was (0.151, 0.147 to 0.153). At M = 0.1, 11 data sets score better, 15 worse and 13 the same.
  Better: noise 0.062 to 0.019, ozone and wind 0.048 to 0.026, Central England 0.035 to 0.014, Nile 0.400 to
  0.379. Worse, where a trend's ends are moved or a rise is widened: Tukey's coal 0.044 to 0.101, chess recall
  0.093 to 0.143, Montana's death rate 0.070 to 0.115, exam pass rates 0.016 to 0.042. Decided (2026-12-07):
  the default stays on, at M = 0.1 with spans of 20%, for the bending share.
- Alone (L = 0) the windows do about what the spans from the ends do alone (0.196 to 0.200 against 0.198):
  moving a trend's ends in is the same work.
- Nile, the case it was for: the overshoot after the drop goes (total variation over net change 1.30 without,
  1.02 at M = 0.05, 1.00 from 0.1) and the fit is level from 54% of x on (1924) where it was from 68% (1938).
  The drop itself is no sharper (10% to 90% of it over 0.14 of x without, 0.16 at M = 0.1, 0.19 at 0.5), and
  before it the fit is level over 7% of x only. Dog ages: the small wiggle after its rise goes (1.03 to 1.00),
  its score 0.128 to 0.137. The ramp's level left end shortens (30% of x, 28% at M = 0.1, 11% at 0.5).
- Several lengths (20% to 40%) score no better than one, and longer or shorter spans no better than 20%.
- The feature scale with M in, by the tools' search (2026-12-07, `--set penalty=tapered --knobs fitScale`, the penalty's name then): 0.08,
  0.1 and 0.13: 0.161 (0.117 + 0.2 × 0.217 at 0.13) · 0.16: 0.186 · 0.2: 0.188 · **0.25: 0.190** · 0.3: 0.193 ·
  0.4: 0.227 · 0.6: 0.311. The step between 0.13 and 0.16 is one data set: Oklahoma's fit is outside its region
  by more than 1% from 0.16 up (largest ratio 1.007 at 0.13, 1.013 at 0.16, 1.032 at 0.25) and scores 1 there,
  0.119 below, which is 0.023 of the mean. Apart from it the scale hardly matters below 0.3: with the unsquared
  terms in, the fits of Nile and dog ages move by at most 0.04 half-widths in all from a scale of 0.25 to 0.04
  (the sine's by up to 0.5). The default of 25% was set before M and has not been moved.
- **Defaults by a design** (2026-12-07; targets/README.md, "So are leveled differences' defaults"): a covering
  array of strength 3 held at this penalty (859 settings of thirteen knobs, the fit's feature scale from 0.04 to
  1, the data term from 0, the region at three feature scales and three coverages), then coordinate searches
  from its best rows, from the defaults and from a setting picked by eye. They end at 0.136 to 0.145 with
  neighborhoods within 0.01 of that; the four best have a scale of 0.08 or 0.13, M of 0.15 to 0.25 on spans of
  10% to 15% of one length and a reach of at most 15%, and the two at 0.145 kept the reach of 40%. The app's
  and the tools' defaults are now T 13%, a reach of 0, M 0.25 and spans of 10% (one length and the region as
  they were): with ω 0.01, 0.093 + 0.2 × 0.250 = 0.143, from 0.190, and 0.141 from 0.163 without Oklahoma, whose
  fit is inside its region again (half of the gain). The data term reads best at 0.01 (0.146 at 0, 0.149 at
  0.03, 0.177 at 0.1), by less than neighboring settings differ by, and is **off by default** since (ω 0, one
  moving part fewer): 0.102 + 0.2 × 0.224 = 0.146, the fit bending a tenth less and 0.02 of a half-width away
  on average. With it off every cost is in units of ε, which then acts through κ/ε alone, where a fit reaches
  its region's edge. With no reach E, F and L act on nothing at the defaults: the level ends of
  §1.4e are off, and the fit's ends are leveled by the spans inside alone. The fitter's `LEVELING_DEFAULTS` are as
  they were. Shaped bends read 0.109, and the steps stay this penalty's weak place (the box 0.416, the step
  0.273, heavisine 0.366, the Nile 0.158). The tuned plain knobs score a little better than §1.4g's two
  prototypes did at the one setting tried for them (0.147), which was not searched and is better on the Nile
  (0.07); the two were then taken out (§1.4g).
- **The ends' knobs taken out** (2026-12-07): with no reach at the defaults and nothing gained by one (the
  reach's profile reads 0.143 at none, 0.142 at 5%, 0.167 at 50%), the reach, E, F and L are no longer settings
  of the app, fields of a link or knobs of the tools, and §1.4d's taper and §1.4e's level ends are then taken
  out of the fitter too: `taperedLambdas`, the spans from an end and the result's `levelEnds` go, with their
  tests (commit 716c68c has them), `LEVELING_DEFAULTS` keeps the spans' three values, and `fitLeveled` is
  `fitIterated` toward straight plus the spans. No fit moved, at either step: five settings scored before any
  of it, after the knobs went and after the fitter's change agree in every number of their 450 runs (the
  defaults 0.146). For the fitter's change, which also touches what a score does not read, the fits, their a*,
  the top of the ambition's range and the objective of sixteen cases (four data sets; the defaults, a data term
  with several lengths, a leveling that holds the fit outside, none) are the same to the last bit before and
  after it. What the penalty now is: the squared second differences at a feature scale, the cost on the
  rise of spans, and a data term that is off. Its name, tapered differences, then referred to nothing in the
  code, and it is renamed for what it adds to squared differences: **leveled differences**, `penalty=leveled`,
  with `leveling`, `levelSpan` and `levelSpanTo` (§1.4d's note has the old names and what reads them). The
  three knobs of the spans are worded for what they do:
  "leveling, by" (M: each end of a steady trend moves toward the other by at most about M, and a trend rising
  less than 12·span·(1 − span)·M across the x range is leveled whole, which a line under the knob and the Fit
  panel's row give for the settings at hand: 0.27 half-widths at the defaults), "leveling span" (the length
  compared over: no level stretch is shorter, a rise narrower than it is widened, and it trades off with M)
  and "longest span" (several lengths; the rise leveled whole is then 12·(1 − span)·M times their mean
  length). That rise is a sharp edge with spans of 20% or of several lengths (a line just below it keeps 1%
  of its rise, one just above 6% to 8%) and a soft one at the default span of 10% and a scale of 13%, where
  the squared bends round the fit: half of it keeps nothing, just below it a tenth, twice it 40%, six times it
  68%, the ends moved in by 0.3·M to 0.65·M and by 1.0·M at six times. A level stretch that reaches the right
  end of x read "0.763 to 1" in the panel, its last span ending at 1 only to rounding; it now reads
  "x ≥ 0.763".
- **The default penalty** (decided 2026-12-07): leveled differences, in the app (`main.js` `penalty`) and the
  tools (`KNOB_DEFAULTS`); shaped bends were the default before. On the 39 reviewed targets at seeds 1 to 5 the
  defaults now read 0.102 + 0.2 × 0.224 = 0.146, against shaped bends' 0.058 + 0.2 × 0.256 = 0.109: worse on 25
  of the 39 (the steps most: the box, heavisine, the Nile 0.037 to 0.208, the step), better on 11 (smooth
  curves: Chicago's deaths by temperature, methane, Arctic sea ice, chess recall). Besides the score the two
  differ in kind: leveled differences are one convex problem whose reweighting approaches the minimizer, and
  the fit is smooth, with nothing counted; shaped bends are a count, searched greedily to a local optimum, with
  exactly straight pieces. No fit moved; what follows from "the defaults" meaning another penalty:
  - A link that names no penalty, written for shaped bends until now, shows leveled differences, and its
    `logRatio`, `flat` and shape costs do nothing there. So does a `--set` or an `--add`, and the tools now print
    which named knobs do not act (`inertNote`).
  - The sensitivity screen stays on shaped bends (`SCREEN_BASE`), whose bends its signatures count; drafts of
    targets are still made from their fit (`DRAFT_KNOBS`), which a draft's bend count needs.
  - A covering array of knobs without `penalty` among them is of leveled differences; shaped bends' knobs alone
    are refused there (they would never act).
  - The README has a section on leveled differences as the default, with the scores; the About text names them.
- Open: the same windows on second differences (straight stretches, which do not telescope into a pull on the
  ends); a window norm that does not favor an even rise (the sum of |slope| is total variation: no smearing, but
  short steps come back).

### 1.4g Steps and tight bends under leveled differences (two prototypes, tried and taken out)

Leveled differences round a step that shaped bends keep sharp (Nile's drop, the step, the box). A study of
2026-12-07, with the settings of a link that reads well by eye as the base (T 0.16, ω 0.1, reach 0.15, E 2, F 1,
spans of 15% to 25%; 0.184 on the 39 reviewed targets at seeds 1 to 5, score + 0.2 × bending, where the defaults
give 0.190 and shaped bends 0.109), found three terms that each hold a step wide:

- the windows of §1.4f, which charge a window its root-mean-square slope, so a rise of a given height costs more
  the narrower it is. With the bend charge next to nothing (T 0.02) Nile's drop is still 0.106 of x wide, 10%
  to 90% (shaped bends: 0.047); even M = 0.05 on windows of 25% to 40% keeps it there;
- the spans from the ends (§1.4e) where the reach covers the step: with a reach of 40% Nile stays at 0.36
  whatever else changes;
- the squared second differences: a smaller feature scale lowers them everywhere and kinks come in everywhere
  (bending share 0.55 against 0.26 with the windows off at T 0.08).

So a discount on sharp bends alone does not sharpen a step, and shorter windows with a smaller scale trade the
step against noise, the line and a kink where a target limits the bend. Two terms were built as prototypes in
`fitLeveled`, both convex and both off by default, and taken out again the same day (the last point below; the
code and its tests are in commit 7f85f07):

- **Travel** (`taper.travel` = M_t, in the app "inside: level by travel, by", `taperTravel` in a link): every
  window of the span's length is charged ∫|g'| over it, the distance the fit travels up and down, at
  ν_t = 2·(ε + ω)·M_t·(1 − span) as §1.4f's ν. Summed it is a total-variation cost on g that fades within a span
  of each end. A rise costs its height whatever its width; where the slope keeps its sign the windows telescope
  exactly, so M_t reads as M does (a trend rising less than 0.38·M_t over a span of 20% leveled whole, a steep
  one's ends moved in by 1.08·M_t; just above the threshold the ends are exactly level over a third of the range
  each). It makes exactly level stretches inside the range, which §1.4f's windows did on no measured fit: the
  stretch between two rises, flat tops and bottoms (5 of the 39 reviewed targets at the setting below; none
  inside the ramp's rise or on the line at five seeds).
- **Bend** (`taper.bend` = A, "bends: linear above", `taperBend`): Huber's function on the second differences,
  a·∫ρ(g''), squared up to |g''| = c and 2·c·|g''| − c² beyond, with c = A·√((ε + ω)/a) = A·(2π/T)², the
  curvature at the crest of a wave of amplitude A (median half-widths) whose period is the feature scale. A bend
  past the threshold costs 2·A·√((ε + ω)·a) per unit of slope it turns, however sharp. The study gave the
  threshold as a curvature; at T = 0.4 its 30 is A = 0.12.

Measured, same targets and seeds (in brackets without Oklahoma, whose fit leaves its region at the base and
scores 1):

| Setting | Mean | Nile | step | box | heavisine | noise | line |
|---|---|---|---|---|---|---|---|
| shaped bends | 0.109 (0.108) | 0.04 | 0.13 | 0.22 | 0.14 | 0.00 | 0.04 |
| the base | 0.184 (0.157) | 0.26 | 0.31 | 0.47 | 0.37 | 0.03 | 0.12 |
| base, A = 0.19 | 0.159 (0.155) | 0.26 | 0.28 | 0.40 | 0.35 | 0.03 | 0.12 |
| base, T 0.4, M = 0, M_t = 0.25 on spans of 20%, A = 0.12 | 0.147 (0.143) | 0.07 | 0.21 | 0.39 | 0.36 | 0.00 | 0.16 |

- The bend alone keeps Oklahoma inside its region and leaves Nile as it was. The two together need each other
  and a feature scale of 0.25 to 0.4: without the bend 20 of the 195 fits leave their regions at 0.4, and at
  0.6 with it 10 do.
- The evidence is Nile, not the mean: of 0.184 to 0.147, 0.027 is Oklahoma, and without it the gain of 0.014
  is about what neighboring settings differ by (0.143 to 0.149 for T 0.25, 0.3 and 0.4 and A 0.08, 0.12 and 0.2,
  Nile from 0.05 to 0.07 but 0.22 at A = 0.2; in the study's scratch version 0.135 to 0.155 for M_t 0.125 to 0.5
  and spans of 30%), all picked on these targets. Nile at seed 1: the drop 0.111 of x wide at the base, 0.067
  here, 0.047 under shaped bends; its two bends turn 24° and −39°, 57° and −62°, 72° and −73° (65° wanted).
- Not better: the step's own width (0.068 to 0.056), the box and heavisine; worse: the line (its ends are bent
  level), the sine (0.00 to 0.08), dog ages (0.04 to 0.07), and one local data set where a bend the target
  limits to 21° sharpens with the one it wants sharp (33° to 39°; windows of 30% gave 0.04 there, one setting).
- With a linear charge a bend can sit at one knot, so the fit at its sharp bends follows the number of segments:
  the ramp's moves by 0.12 to 0.14 half-widths from 20 to 80 segments with A = 0.12 and by 0.16 to 0.19 with
  M_t as well (0.02 to 0.03 without either; M_t alone 0.02).
- The reweighting is slow with either term (82 steps a fit, 6 of 195 at the cap of 500), so with them every
  third step is a squared extrapolation (SQUAREM) kept only where it lowers S: 21 steps, none at the cap, the
  same scores, about 10 ms a fit against 5. a* takes 0.7 s a data set against 0.12, 3.3 s at worst.
- Tried and left out: windows charged only their net rise |g(u + s) − g(u)| (a step as sharp as with no windows,
  but a narrow wiggle is charged by its area and stays); windows charged their travel less their net rise, free
  when monotone (not convex, a linear term in the solver, and no better: 0.152 against 0.147, the same on Nile);
  a discount for a pair of opposite bends at neighboring knots (in today's fit of the step the second
  differences are a run of about four one way and four the other, so the pair is not there to find).
- **Taken out** (2026-12-07). The search for leveled differences' defaults (§1.4f, "Defaults by a design") put
  the plain knobs at 0.143, a little better than the 0.147 the two reached at the one setting tried for them,
  and that did not pay for two more knobs, a slower reweighting that needed an extrapolation to settle (about
  10 ms a fit against 5), an a* that the app waited 1.2 to 3.4 s for, and fits that follow the number of
  segments at their sharp bends. What goes with them: the Nile at 0.07 (0.158 at the new defaults, 0.037 under shaped bends), at
  a setting that was never searched, and stretches that are exactly level inside the range. `fitLeveled` is as
  it was before them (no `taper.travel`, `taper.bend`, `linearBends` or `opts.accelerate`; `fitAt` takes no
  `proto.taper`), and a link with `taperTravel` or `taperBend` is reported as an invalid setting and read
  without it. Left open should steps under this penalty be taken up again: the spans from the ends in the
  travel's form (they hold a step within the reach), and both terms searched with the other knobs.

### 1.4h Straightening under leveled differences

The leveling's windows on the curvature in place of the slope (2026-12-12, at Xan's question, now that straight is
read as a share of a rise): every window [u, u + s] of a length s pays √(s³·∫ᵤ^(u+s) g''²), its turn times its
length, at ν = (ε + ω)·M/(45·s²), and so is free only where the fit is straight on the whole of it (`fit.js`
`straightTerm`, `spec.straightening` = { amount, span, spanTo }, `STRAIGHTENING_DEFAULTS` with amount 0). It is
reweighted in fitLeveled's loop as weights on the second differences beside λ₂; a line costs nothing, so unlike the
leveling it moves no steady trend. Where the curvature keeps its sign the costs telescope to the turn, so a fit
keeps straight sides and gathers its bend between them; a wiggle of 0.3 h on a line comes out straight whole at
M = 0.2 on spans of 0.1, in straight pieces at 0.1. The study's tables are in
`localdata/search-results/2026-12-12-straightening` (this machine only).

- **In the app** (since the study): "straightening, by" (M, 0 by default: off) and "straightening span" (5%)
  under leveled differences, `straightening` and `straightSpan` in a link and in the tools' knobs (grids 0 to 0.1
  and 3% to 30%), and a Fit panel row of the straight stretches, the union of the windows that turn less than 0.001
  of a median half-width.
- **A climb with it** (the fit's knobs and the band's feature scale, from the defaults, seeds 1 to 5;
  `localdata/search-results/2026-12-12-climb-straightening`) moved the straightening 0 → 0.005, the leveling
  0.2 → 0.15 and the straightening → 0.01, for 0.183 → 0.176, where the study had found it; 0.178 at seeds 6 to
  10. At the result the fit's feature scale at 0.1 and the straightening span at 0.03 read 0.175, inside the
  search's gain; the straightening reads 0.186, 0.181, 0.178, [0.176], 0.180, 0.202 and 0.217 from 0 to 0.1.
- **A tolerance, so that a bend that cannot be made straight is not widened** (at Xan's request, the softer of
  two forms he was offered): a window off straight by d (its turn × length over 8, which on an even curvature is its
  distance off its chord) costs τ·(1 − e^(−d/τ)) in place of d, the same below τ and leveling off beyond it
  (`straightening.tolerance`, the knob `straightTolerance`, 0 by default: none). Not convex: majorize-minimize by
  the tangent of the exponential and the quadratic of the norm, from the fit without the spans, so it still
  never raises S and stops at a minimum near that start. On a step of 6 h (spans of 0.1) the straightening widened
  the 10%-to-90% rise from 0.183 of x to 0.225 and 0.268 at M 0.1 and 0.2; with a tolerance of 0.05 to 0.5 it is
  0.183 to 0.185, and a wiggle of 0.3 h on a line is still straightened whole at M 0.2.
  Measured on the reviewed targets at seeds 1 to 5 / 6 to 10 (`localdata/search-results/2026-12-12-straight-tolerance`),
  the leveling at 0.15 and 0.2, spans of 0.05 and 0.1, M 0.01 to 0.2 and τ 0.05 to 0.5 (80 settings): the best is the
  leveling at 0.15 with M 0.05 on spans of 0.1 and τ 0.1, 0.128 + 0.2 × 0.204 = 0.168 and 0.130 + 0.2 × 0.205 =
  0.170, against 0.183 / 0.184 at the defaults and 0.176 / 0.178 for the best without a tolerance. Its neighbors
  lie along M·τ about constant: M 0.1 with τ 0.05 0.170 / 0.173, M 0.02 with τ 0.2 0.174 / 0.176, M 0.05 with τ
  0.05 0.174 / 0.177 (with τ 0.2 0.177 / 0.179). Per data set at the best, both seed sets: better by 0.10 to 0.24
  on the line, the sparse middle, the share rise, CO2 growth, the skewed sine and the fanning line, by 0.02 to 0.10
  on the very noisy line, bike sharing, the annual ozone, dog ages, Cleveland's curve, decline-flat, Tukey's coal,
  the sine, the Kyoto blossoms and methane; the Nile and the step within 0.01; worse on gapminder (0.009 to 0.171),
  Lees Ferry (0.044 to 0.141), the sea ice, ozone and wind, GISTEMP, the commute, the age groups, Montana's monthly
  deaths and by 0.01 to 0.03 several more. 40 of the 9,800 runs did not settle, most at M 0.2 with τ 0.05; at the
  best one in 245 (the age groups).
- **Two searches, and the defaults** (2026-12-12): every knob of the fit and the region's feature scale
  (`localdata/search-results/2026-12-12-climb-tolerance-best` and `-xan`). From the study's best no move lowers
  the score (0.168): it is a best on every grid, the leveling's span at the low end of its (0.1). From Xan's
  setting (the region's feature scale 0.1, the leveling's span 0.13, M 0.05 on spans of 0.05, τ 0.1; 0.215 /
  0.217, its fits the simplest, bending 0.154, but the bus rides, the Nile, Oklahoma and methane far worse) the
  search moved the straightening's span to 0.2, the feature scale back to 0.06, the leveling to 0.15 and M to
  0.1, at the top of its grid: 0.169 / 0.172. By Xan the study's best is the default of the app and the tools:
  the leveling 0.15, M 0.05 on spans of 0.1, τ 0.1 (the fitter's own straightening stays off).

Measured on the 49 reviewed targets, score + 0.2 × bending, at seeds 1 to 5 / 6 to 10, the rest at the defaults
(0.183 / 0.184 without it):

| span \ M | 0.0025 | 0.005 | 0.01 | 0.02 | 0.05 | 0.1 | 0.2 |
|---|---|---|---|---|---|---|---|
| 0.05 | 0.182 / 0.182 | 0.181 / 0.181 | 0.180 / 0.181 | 0.189 / 0.190 | 0.202 / 0.204 | 0.219 / 0.220 | 0.242 / 0.244 |
| 0.1 | 0.182 / 0.183 | 0.182 / 0.182 | 0.182 / 0.182 | 0.185 / 0.186 | 0.201 / 0.203 | 0.220 / 0.221 | 0.245 / 0.245 |
| 0.2 | 0.183 / 0.183 | 0.183 / 0.184 | 0.184 / 0.185 | 0.188 / 0.189 | 0.193 / 0.194 | 0.217 / 0.217 | 0.241 / 0.241 |
| 0.3 | 0.183 / 0.184 | 0.184 / 0.185 | 0.186 / 0.187 | 0.189 / 0.191 | 0.194 / 0.194 | 0.219 / 0.218 | 0.242 / 0.241 |

- **It straightens the lines and widens tight bends.** At M = 0.05 on spans of 0.1 (seeds 1 to 5): the line 0.464
  to 0.212, the sparse middle 0.368 to 0.173, CO2 growth 0.389 to 0.226, the share rise, the fanning line and the
  very noisy line by 0.11 to 0.18; and the Nile 0.141 to 0.647, Lees Ferry 0.044 to 0.401, xkcd's curve fitting
  0.001 to 0.160, a dozen more by 0.03 to 0.15. The mean score is never lower than without it; the small gains
  at M 0.005 to 0.01 are the bending's.
- **With the leveling lower it gains.** The leveling at 0.15 with the straightening at 0.01 on spans of 0.05:
  0.133 + 0.2 × 0.214 = 0.176 at seeds 1 to 5 and 0.135 + 0.2 × 0.215 = 0.178 at 6 to 10, both mean scores below the
  defaults' (0.138); neighbors 0.175 to 0.184 (M 0.005 to 0.02, spans of 0.05 and 0.1, the leveling 0.125, the fit's
  feature scale 0.1 and 0.16). Better by more than 0.01 at both seed sets on the skewed sine (0.13 to 0.17), three
  of the four lines (not the very noisy one), the share rise, the annual ozone, decline-flat, dog ages, Tukey's
  coal, the commute, Cleveland's curve and methane; worse by 0.01 to 0.04 on the step, the two ramps, the sparse
  plateau, the age groups, the noise, CO2 growth, the sea ice, gapminder and a few others. The leveling at 0.15
  alone reads 0.1860 / 0.1885.
- **Cost:** the scoring of 245 runs took 1.9 to 3.0 s against 1.7 to 1.9 s without it; in all 100 scorings every
  fit settled and none left its region.

### 1.4i Flat and sloped pieces (a sixth ambition penalty, prototype)

Asked for on 2026-12-13: a fit that is piecewise linear rather than smooth, held to the phase-1 region like the
others, that favors flat pieces and fewer pieces. A flat piece has a small cost, smaller the longer it is; a sloped
piece a larger one, larger the longer it is, so a rise is preferably a sharp step. `src/core/pieces.js`
`fitPieces`, penalty `pieces` in the app ("flat and sloped pieces").

    S/G = ε·mean_j ((g_j − c_j)/h_j)²  +  a·Σ_pieces cost,    l_j ≤ g_j ≤ u_j on the check grid
    cost(flat, L) = φ·ℓ/(ℓ + L),    cost(sloped, L) = 1 + L/ℓ      (L: the piece's length, share of the x range)

- **Not a spline.** g is continuous and piecewise linear with knots at check-grid points; it carries its knots and
  is read between them by linear interpolation (`piecesValues`; main.js `fitValues` picks it over `splineValues`).
  A step can be as narrow as one grid interval, not one basis segment.
- **Exact, by dynamic programming**, not the adaptive ridge: the flat cost falls with a piece's length, which no
  difference penalty expresses, and with costs per piece the optimum is a shortest path over (knot, level). From a
  knot at (x_i, y_a) the slopes that keep a straight piece inside every box up to x_k form an interval, narrowed one
  grid point at a time (a sweep stops when it is empty), and the pull of the piece is a quadratic in its slope,
  accumulated alongside, so each (start, end) pair costs O(1). Knots: every grid point up to 300, else 300 spread
  over x. Levels: one ladder y₀ + kΔ for every knot, Δ = 0.05 median half-widths, so two knots on the same rung
  are exactly level (a box holding more than 200 rungs takes every 2nd, 4th, … of them; widening Δ for the whole
  ladder instead, the first version, put crowded-top at S = 0.148 against 0.040); and three levels of each knot's
  own, its box's edges and center (a box narrower than Δ, a slope edge to edge). The fit is the exact minimizer
  over those knots and levels (a test checks it against brute force on small bands), not over all levels.
- **Sensitivity to the ladder**, measured on the 49 examples and signals (seed 1) at the defaults by shifting the
  band by ¼, ½ and ¾ of Δ: the pieces changed on 1 (GISTEMP, 5 or 6 flat pieces, S 0.53 to 0.64, and as much at
  Δ = 0.01), S by more than 10% on 3 more with the same pieces at other levels (ozone and wind 38%, Cleveland's
  curve 14%), by under 2% on the rest. A flat piece that must fit a window narrower than Δ exists only where a
  rung falls in it. Left open: levels taken from the boxes' edges between knots, or a continuous refit of the
  values once the pieces are chosen.
- **Speed and safety**, at the first defaults on the 96 examples and signals at seeds 1 to 3, and a sine with n = 5000:
  none throws, every fit inside, 1 to 304 ms in Node (59 ms for the sine), against a few ms for the splines'
  fits.
- **The region is hard** (κ → ∞): no piece leaves a box, so the check reads at most 1 and there is no a*. The
  ambition is a/ε on its own slider (`pieceRatio`, default 10^−1.6 since 2026-12-13, 1 before): a sloped piece
  costs at least a against ε times a mean squared distance that is at most 1 inside the region, so from about 1 up
  the pieces decide and the pull breaks ties. At the a/ε knob's −2 the pull wins and the fit is a busy polyline
  (9 pieces on the step, 13 on the line), so the shared knob was not reused. Both costs are subadditive in L, so
  the optimum never splits a straight stretch into collinear pieces.
- **Knobs:** φ, a flat piece's cost at length 0 in sloped pieces' fixed costs (0.25 since 2026-12-13, 0.2 before),
  and ℓ (0.1 of the x range): a flat piece that long costs φ/2, a sloped one 2, and a slope across all of x 1 + 1/ℓ.
- **Measured** at the first defaults (a/ε = 1, φ = 0.2): the Nile is one step at 1898 between two flat pieces, at
  ℓ = 0.1, 0.3 and 1 alike; the step signal two sharp steps; the ramp flat, a rise over 7% of x, flat. The line is
  where ℓ decides: a staircase of two sharp steps at ℓ = 0.1, flat–slope–flat at 0.3 and at 1 (the cheap flats
  still trim the slope's ends at 1; only a much longer ℓ gives one slope). The sine at ℓ = 0.1 is slopes with flat
  tops and bottoms; at ℓ = 1 five sloped pieces, no flats.
- **Not yet:** Aₙ (its boxes bound interval means, not values) and anchors are refused with a message. Bounds
  work, since they cut the band's boxes: the exam pass rates with 0 ≤ y ≤ 1 at seeds 1, 2, 3 and 11 fit inside.
- **Scored** (2026-12-13): the tools know the penalty (`penalty=pieces`, with `pieceRatio`, `pieceFlat` and
  `pieceLength`; screen-knobs.mjs `fitAt` counts a fit's joins as bends; neither ε nor κ acts under it, and a setting
  in Aₙ fails and scores 1). On the 49 reviewed targets at seeds 1 to 5 (score + 0.2 × bending): at the app's defaults
  (a/ε 1, φ 0.2, ℓ 0.1) 0.494 + 0.2 × 1.374 = 0.769, against 0.180 + 0.2 × 0.196 = 0.219 for leveled differences. Two
  searches over the three knobs (the first ended at the ends of the a/ε and ℓ grids, which were widened) ended at a/ε
  10^−1.5, φ 0.2, ℓ 10: 0.212 + 0.2 × 0.234 = 0.258. Better than leveled differences by more than 0.001 on 19 data
  sets (Cleveland's curve 0.406 against 0.755, the box, the step, share-rise, the line, one straight piece on 14 of
  its 15 draws, the sine, Montana's monthly deaths, corn), worse on 27 (the exam pass rates, arch-edges, ramp-gap, the
  smooth climbs of methane and ozone, auto mpg, commutes), within 0.001 on 3. No fit failed in any of the scorings. ℓ
  ran to the end of its grid gaining less each step (0.286 at 1, 0.266 at 2, 0.260 at 5, 0.258 at 10): the targets
  want a sloped piece's cost not to grow with its length, so at the result a sloped piece costs about 1 whatever its
  length and a flat one about φ, and the fit is "fewest pieces, flat ones at a fifth the price". The app's defaults
  are left as they were.
- **The pull can add a step** (2026-12-13): at a/ε = 1 it never could. Inside the region the whole pull is at most ε
  and a step costs about a, so every piece was one the region forced, and the noisy line, whose region holds a flat
  line on 12 of its 15 draws, was flat there. On its first draw (n 500) one step saves 0.145 ε of pull. A sloped
  piece's cost by steepness instead of length, 1 + 1/(ℓ·|slope|), was tried in a scratch copy and not kept: it
  scored better (0.434 against 0.630 at a/ε 10^−1.5, ℓ 0.1) only by trading steps for ramps (the line at n 500 one
  straight piece, methane two ramps over 83% of x, the step's and the box's jumps short ramps on several draws).
  The defaults are now a/ε 10^−1.6 and φ 0.25, where Xan found the gallery's fits good (by eye, not on the targets;
  his link also had a feature scale of 10%, ε 0.5 and log₁₀ κ 4, the last two of which do not act on pieces). There
  the noisy line has one step on 12 of its 15 draws, two on 2 and none on 1; the line a staircase of 2 to 4 sharp
  steps; the Nile its one drop, from 1897.61 to 1899. Sloped pieces longer than 3% of x cover at most 15% of x on
  the line, the noisy line, the ramp, methane, the exam pass rates, the Nile, the step and the box. On the reviewed
  targets (seeds 1 to 5): 0.375 + 0.2 × 1.154 = 0.606, and 0.384 + 0.2 × 1.054 = 0.595 at a feature scale of 10%;
  no fit failed. The grids have −1.6 in place of −1.5 and 0.25 in place of 0.2.

### 1.5 Reporting (display honesty)

- Every phase-2 fit is re-checked against the region on the check grid and at the data x: largest ratio
  |g − c|/h and the number of violations. A soft region can be violated, and the readout must say so.
- The region's claim: what it covers (f or E f̂), at what level, under which assumptions (independent noise,
  constant σ, the band's λ).
- The knob values, the phase-2 effective dimension, and the solver's status (iterations and whether the weights
  converged, or the QP status).

### 1.6 The ladder

Ideally not needed: as the ambition grows, a D₂ penalty drives the fit toward a straight line and a D₁ penalty
toward a constant, so if one of those fits inside the region, high ambition should find it. Keep it in view as a
report: "a constant (or a straight line) fits inside the region" is one QP each, and tells the user when simpler
is enough. Revisit after phase 2.

**Done (phase 3)** (`src/core/ladder.js`): no QP is needed. The weighted minimax constant and line on the check
grid (smallest r with |g − c| ≤ r·h everywhere) are found by bisection on r and a golden-section search on the
slope (the best ratio for a given slope is convex in it). This is exact to about 1e-12 and agrees with a HiGHS LP to
its tolerance, in 3–12 ms for G up to 5,000. It depends only on the region, not on κ, ε or the ambition, so it says
when a simpler shape than any phase-2 fit is enough. On chess recall a constant fits (0.695 of the half-width), though
the default fit, toward straight, is a line.

## 2. Open questions

1. **Normalizing λ₁, λ₂** so the ambition knob means the same across data sets: relative to the phase-1 λ, to an
   effective dimension, or to the λ at which the fit first leaves the region.
   *Decided (phase 2), in two steps* (`fit.js` `ambitionLambdas`, `leavingAmbition`):
   - λ_d = a·G·nseg^(2d−1) with x mapped to [0, 1] and y in units of the median half-width. This makes S/G a
     functional (κ∫dist²/h² + ε∫((g − c)/h)² + aθ∫g'² + a(1 − θ)∫g''²) that does not depend on the units, the
     number of segments or the check-grid density. Measured on a sine: 20 to 80 segments moves the fit by
     ≤ 0.05h, and a 4× denser grid by ≤ 0.01h.
   - That alone is not enough across data sets. The ambition at which the fit first leaves the region by more
     than 1% of h (a*) ranges from 1e-7 (Blocks) to never (chess, fibers, neuroimage, where a line fits inside).
     So the knob is log₁₀(a/a*). At 0 the fit is the simplest inside the region; below 0 it moves toward the
     center (about 8 decades down, it is c); above 0 it leaves the region, and the readout says where.
   - a* is found by scanning up a decade at a time to the first fit that leaves, then bisecting to 0.02 decades:
     15–25 fits, 1–50 ms on the examples and signals.
   - The ratio is not proven monotone in a; a* is the first crossing found.
   - *Revisited (2026-11-21, trying a/ε):* decades from a* drift between data sets. a* is set by the region's
     tightest spot, which has nothing to do with the trade-off inside the region, where the only terms are ε and
     the ambition. With Aₙ (α = 0.9, shaped bends) a*/ε runs from 0.5 (gapminder: 12 countries at 71–76 years
     beside the HIV outliers) to 600 (exam passes), so −3 decades gave gapminder a/ε = 5e-4 and 10 bends, 9
     inflections, while most examples stayed simple. a/ε is unitless and means the same everywhere: with a count
     of bends, a plain bend must lower the mean of ((g − c)/h)² by a/ε·(1 − θ). Gapminder turns noisy between
     a/ε = 0.02 (3 bends) and 0.005 (7). The knob is now log₁₀(a/ε), default 0.01, capped at the top of the range;
     a* stays as a readout (decades below or above it) and as the old knob, which links that set `ambition`
     without `ambitionFrom` keep.
   - a is capped where λ_d·nb/(ε·G) = 1e10. Above about 1e12 the Newton system lost enough digits that a line
     inside the region came back outside it, with no Cholesky failure. When no ambition up to the cap leaves the
     region, a* is the cap and the fit is the limiting polynomial: the weighted least-squares line of c, to
     2.5e-5 h.
2. **Default κ:** large enough that violations are negligible, small enough to keep the iterated system well
   conditioned. (The hard-region QP would have sidestepped this, but HiGHS's active-set QP fails on it; see §1.3.)
   *For now (phase 2):* κ = 1e4, ε = 1e-2, both per grid point, and both advanced settings. With the knob at a*,
   violations are below 1% of h by construction. A larger κ moves a* up: ozone's a* is 1.9e-6 at κ = 1e4 and 1.9e-3
   at κ = 1e7, with the same ED of 16.5.
3. **A data term in phase 2?** As specified, the data enter only through the region. Revisit if fits drift from
   the data in ways the center pull does not prevent.
   *Tried (2026-12-07, §1.4d):* the solver takes one (`spec.data`), offered with leveled differences. At a weight
   of ε it moves the fit by at most 0.09 h on the examples tried and does not change the reviewed targets' mean
   score; larger weights score worse. The center is already a P-spline of the same observations.
4. **Band type and coverage:** decided in phase 1 (§1.2): Bayesian covariance, λ undersmoothed by 1/16. Open:
   whether to offer the sandwich band at all (it covers E f̂, a weaker claim), and a local λ for jumps.
5. **Check-grid density** (default 4 per segment) and whether to include the data x always (yes for now).
6. **Aₙ in penalty form:** each Aₙ constraint |Σ_I (y − g)| ≤ c√|I| is linear in β, so it becomes the same kind
   of penalty on the excess; σ̂, interval families and calibrated τ come from the earlier project.
   *Done (phase 4)* (`src/core/an.js`; `fit.js` rows): divided by |I|, each constraint is a box for the mean of g
   over I, |mean_I(g) − mean_I(y)| ≤ c/√|I|, and mean_I(g) = r_I·β is linear. So Aₙ is a region of boxes exactly like
   the band, one per interval instead of one per grid point. Its ratio is Aₙ's own |w(I)|/c (tested against
   `regions.checkFit` at the data), and phase 2 (the objective, a*, the sparse ambition, the ladder) takes it
   unchanged. The ε pull is toward mean_I(y) in every box, a multiscale data term. Findings:
   - Long intervals make the Newton system dense (nb × nb). On the examples a* takes 1–11 ms (quadratic) and 4–60 ms
     (sparse); on simulated data up to 0.5 s (HeaviSine n = 1024, every-position windows, quadratic) and 2 s (sine
     n = 5000, sparse). At 400 segments the sparse a* took 44 s, so Aₙ's basis is capped at 100 segments.
   - A cubic spline on equal knots cannot always get inside Aₙ. On Blocks n = 1024 the largest |w(I)|/c with no
     ambition is 5.4 at 40 segments, 2.1 at 100 and 1.2 at 400: Aₙ's singletons ask for jumps sharper than the basis
     can make. Blocks n = 256 fits at 100 segments (seed 7: 10 flat pieces at a*, against 12 true; with seed 1 even
     that is out). Ozone (47 distinct x, 1,197 observations) cannot get inside either. `leavingAmbition` reports
     `unreachable`, and the readout says why instead of giving an a*.
   - Aₙ looks only at the observations, so a coefficient whose support holds none was free: the system was singular
     (chess recall, fibers). A second-difference floor of 1e-12 of the strongest penalty present fixes it.
   - At steps of Blocks the flat sparse fit overshoots (a free run of differences allows a bump): Aₙ does not
     forbid it, and the count of steps does not see it.
   - *Shortest interval (2026-11-07, default 5%):* Aₙ has no λ, so the feature scale does not apply; its analog is
     a shortest interval, a share of the x range (intervals.js `minShare`), where an interval spans from midway to
     the previous x to midway to the next. With every interval the fit on dog ages was energetic (4 bends,
     5 inflections, ED 8.3, a dip from 69 to 22 near dog age 1.4): seven points at human ages 1.7–3 among points
     at 20–85 (dog ages 1.6–4.2, apparently a second series in the scraped figure) are each held by a
     single-observation interval.
     First the shorter intervals were dropped. τ, calibrated for the smaller family, fell (n = 100: 3.4 → 2.3;
     n = 500: 2.8 → 1.5) and c from about 4.0σ to 3.2σ. Dog ages at 5%: 3 bends, 2 inflections, ED 2.9; at 10% a
     line up to about 67 at dog age 6, then flat, near the 10% bootstrap fit, but starting at 20 instead of
     following the dozen points near 3 below dog age 0.4. From 5% to 10% every example tried (dog ages, ozone,
     blood levels) dropped toward one bend; ozone kept its step up around 2012 with every interval but lost it at
     10%. But dropping left stretches of dense x with no interval at a level (no boxes there at the tightest level).
     Merging each short block into its neighbor, which keeps a level a partition, swallowed neighbors that were
     long enough: on dog ages the block where x turns from dense to sparse (0.6–1.4) joined the dense run before
     it, and the fit lost the steep start (a line from 18, as at 10%).
     Widening each short interval one distinct x at a time on the nearer side until it spans enough (duplicates
     removed) keeps every interval that spans enough and every stretch of x covered, but where every block is short
     it makes about one interval per observation per level: 489 at n = 500 on an even design (dog ages at 5%:
     τ 2.73, 63 intervals, the steep start kept, then flats near 35 and 70). τ fell less (n = 100: 3.4 → 2.9;
     n = 500: 2.8 → 2.2).
     *Kept (2026-11-07): merged runs.* In a level of blocks, each block that spans enough stays; each run of
     consecutive shorter blocks is cut, at block boundaries, into ⌊T/shortest⌋ parts about equally wide (T the
     run's span); a run too short even as one part (a short block between two long ones) is widened over its
     neighbors. Overlapping windows and all intervals are widened. So a level is a partition except where such a
     run overlaps, and a long-enough block is never swallowed. On an even design the finest level becomes about
     20 parts: Step (n = 500) has 84 intervals, against 999 with every interval, and at its tightest level parts of
     28–52 observations that tile x (3 bends, ED 3.0, the two steps found). τ: n = 100 3.4 → 2.7, n = 500
     2.8 → 1.8; c about 3.35–3.6σ. Dog ages: τ 2.63, 55 intervals, flats near 40 and 70 after a rise from 17
     (3 bends, ED 3.0; the first part merges the dozen points below dog age 0.5, so the fit no longer reaches 3).
     Ozone: τ 3.34, 48 intervals, the decline to a flat (1 bend). Blood levels: a line and a flat, as before.
     Blocks in x (the range cut into 1, 2, 4, … bins of equal width, so a level means one width everywhere) were
     tried and removed: on dog ages alone they removed the dip (ED 4.9) but kept a bump; on ozone (even x) they gave
     6 bends against 3; in simulation they matched the paper's blocks within about 6 points, uneven design
     included. A shortest span in x already compensates for uneven x.
     *Coverage* (`tools/sim-an.mjs`: τ calibrated at α = 0.95 with B = 1000, σ estimated; line, sine, ramp,
     HeaviSine at n = 100 and 500, designs i/n and (i/n)², 400 replications per row):

     | noise | every interval | 5%, dropped | 5%, widened | 5%, merged runs (kept) |
     |---|---|---|---|---|
     | Gaussian | 96–99.8% | 93.5–97.5% | 95.5–99.5% | 92.8–99.3% |
     | skewed or heteroscedastic, n = 100 | 11–85% | 45–97% | 33–93% | 44.5–94.3% |
     | skewed or heteroscedastic, n = 500 | 0–2.5% | 28–66% | 13–51% | 16–56% |
     | intervals, n = 100 / 500, even design | 199 / 999 | 24 / 30 | 105 / 489 | 60 / 84 |

     Under Gaussian noise the least-squares line was rejected for the ramp at n = 100 in 84.5–90.3% of samples with
     every interval, 98.5–99.3% dropped, 95.3–97.5% widened and 95.8–98.5% with merged runs; for the line signal (a
     false alarm) in 1–4.3% in every case. With every interval, single observations are held to the Gaussian tail,
     and one skewed or high-variance point at n = 500 excludes f. The other families fall short under such noise
     roughly with their number of intervals of a few dozen observations, each a sum of skewed or uneven terms. The
     rest of the shortfall is σ̂: the median of absolute differences underestimates σ by about 26% for the skewed
     noise (c/σ 2.41 against 3.26 with short ones dropped) and 15% for the heteroscedastic, and τ is calibrated for
     Gaussian noise. The bootstrap band at 10% held 92.5–95.5% under the same noise (open question 7), which remains
     its advantage. The claim cites the merged-runs rows; a σ̂ or calibration robust to such noise would be a
     separate change. Gaussian coverage with merged runs is a little below 95% at n = 500 on the even design (line
     92.8%, ramp 93.0%), within about two standard errors of 400 replications and τ's Monte Carlo error.
7. **Phase-1 λ:** GCV versus REML or Fellner–Schall; whether to offer it as the long-term/short-term knob instead
   of (or as well as) the ambition multiplier. GCV can be bimodal (a noisy line: a shallow local minimum at
   ED ≈ 6 and the global one at the line, ED → 2), so the grid stays ahead of any local refinement; and it
   undersmooths serially correlated data (Nile: ED ≈ 15).
   *Possible future enhancement: λ from a timescale.* GCV follows any real, recurring feature: on the monthly
   Montana traffic deaths it follows the seasons (log λ −6.2, −7.6 after the default undersmoothing), and a
   long-term fit needed a given λ (log λ 0.8, with ambition −3.8). Whether a feature is noise depends on the reader's
   interest, so it would be an input: a λ choice "features longer than T" (T in x units or as a share of the
   range), with λ set by bisection so that a sine of period T keeps half its amplitude. It depends on x only, so it
   means the same on every data set. On the monthly x the half-amplitude period is 0.9 years at log λ −7.6, 1.35 at
   −2, 2.4 at 0.8 (a yearly cycle keeps 0.9%) and 4 at 3. A variant: GCV with that λ as a floor, so it chooses
   unless it would follow features shorter than T. Either way the band covers f smoothed at that scale, as the
   claim already says, and the readout gives T and the λ it implies. Not done for now: a given λ does the same,
   if less readably.
   *Prototype (λ "by feature scale", thumb.js scaleLambda):* T as a share of the x range, so it is unitless; the
   gain is measured over the middle half of x, averaged over sine and cosine; no undersmoothing. Every band's
   readouts also give the feature scale its λ amounts to (lambdaScale). GCV × 1/4 amounts to very different scales:
   5% (monthly Montana, narrow box, Step, HeaviSine), 8–9% (GISTEMP, Nile), 13–18% (sine, fuel economy, bike
   rentals), 38% (ozone), 52% (dog ages), 81% (Gapminder: band ED 3.1). At a fixed scale the band's ED is about the
   same on every data set (about 22 at 10% and 12 at 20% with 40 segments). At 10% the two flat-ends cases level
   off: Gapminder's right slope (over the outer 10% of x, relative to the overall slope) 1.00 → 0.00, fuel
   economy's left 2.23 → 0.19; monthly Montana gives the long-term fit (2 flat, 3 straight pieces). At 20%
   Gapminder still levels (0.05), fuel economy does not (2.15). GISTEMP and HeaviSine simplify at 10% (9 straight
   pieces → 4). A scale below about three knot spacings cannot be followed by the basis (5% often took the
   smallest λ at 40 segments), and Step's jumps fall outside a 10% band (true f outside at 31 points). Open: a
   default (GCV with the scale as a floor, or the scale alone), and the coverage of a band at a fixed scale, which
   was simulated only with GCV.
   *Floor by n (kept):* a fixed scale ignores n, and on small data sets a 10% period is a few points long, so the
   band follows the noise and widens and the fit is free to do almost anything. Antarctic ozone (n = 46) at 10%:
   band ED 21.2, half-width 42 DU against 17.5 with GCV ÷ 4, and the fit dropped 15 DU a year to a flat at 123 by
   1987, against the data's 9 a year to about 1991 (the flat share makes the drop as short as the band allows; with
   no flat share it is gradual). Blood levels by age (n = 28): half-width 1.10 against 0.11. So the scale is raised
   to span at least 10 observations (10/n of the range; scaleLambda's minPoints); the slider keeps the scale asked
   for, and a hint under it, the λ note and the band's claim give the one used. At 10%: ozone 21.7% (ED 10.9, a fit
   close to GCV's), blood levels 35.7% (half-width 0.18), methane growth (n = 42) 23.8%, the Montana annual rate
   (44) 22.7%, chess recall (50) 20%; dog ages (94) 10.6% still has a wide band (ED 17.5, half-width 25 against
   9.6), as its x is uneven: points per period is an average. From n = 100 up, 10% is not raised.
   *Default (2026-11-06): λ by feature scale, 10%,* in place of GCV × 1/4, so that the band (and with it the fit)
   follows features of the same relative length on every data set. GCV × 1/4, AIC, the rules and a given λ remain.
   A cost seen at the default: fuel economy's fit ticks up at the high-horsepower end, as its data do (a few light
   sports cars).
   *Coverage at a fixed scale* (`tools/sim-band.mjs` configs `boot-matched:s0.1` etc.; the rows of §1.2's app
   defaults: line, sine, ramp, HeaviSine at n = 100 and 500; the bootstrap band 200 replications per row under
   Gaussian, skewed and heteroscedastic noise, the Bayesian band 400 under Gaussian; GCV × 1/4 on the same seeds):

   | band, λ | ∋ E f̂ | ∋ f (line, sine, ramp) | half-width/σ, line · sine · ramp, n = 100 / 500 |
   |---|---|---|---|
   | bootstrap, GCV × 1/4 | 84–98% | 79–95.5% | 0.47/0.20 · 1.27/0.58 · 0.98/0.49 |
   | bootstrap, 10% | 93–96.5% | 92.5–95.5% | 1.55/0.64 · 1.55/0.64 · 1.55/0.64 |
   | bootstrap, 20% | 85–97.5% | 84–95%; sine 80–90.5% at n = 100, 7.5–71.5% at 500 | 1.01/0.43 alike |
   | Bayesian, GCV × 1/4 | 94–98.8% | 94–98.5% | 0.47/0.20 · 1.30/0.63 · 1.05/0.54 |
   | Bayesian, 6% (2026-12-09) | 97–97.5% | 96.5–97.5% | 1.51/0.89 alike |
   | Bayesian, 10% | 97–99.8% | 96.5–98% | 1.51/0.68 alike |
   | Bayesian, 20% | 98.3–100% | 97.5–99%; sine 90.8% at n = 500 | 1.07/0.49 alike |

   (Half-widths are from the Gaussian rows.) At 10% the bootstrap band holds E f̂ close to 95% in every row, HeaviSine
   and skewed noise included, where GCV's data-chosen λ undercovered (a line at n = 500: 86% against 94.5%): λ from
   x alone is fixed given x, as the calibration assumes. The price is width where GCV smooths more, up to 3 times on
   a line, and alike on the sine (n = 500: 0.64σ against 0.58σ); on HeaviSine the band is narrower (0.70σ against
   1.01σ). f itself is held as well as E f̂ wherever the scale is short against f's features. At 20% the test sine,
   period 50% (2.5 times the scale), is smoothed by more than the narrow band at n = 500 allows: the band holds E f̂
   (92.5–95%) but f in only 7.5–71.5% (the Bayesian band's bias allowance keeps 90.8%). HeaviSine's jumps are never
   held at any setting (f at the data x: 17–35% at 10%, n = 100). The claims now cite these rows at 10% and 20%,
   and the 84–98% range otherwise; for λ by feature scale they no longer say λ is treated as fixed.
8. **Local σ:** a band from a constant-σ smoother is too wide where the noise is small and too narrow where it is
   large (the earlier project's dog-ages example). A variance model (P-spline on log squared residuals) would give a
   heteroscedastic band.

## 3. Phases

### Phase 0 — Scaffold and risk checks
- [x] Repository, LICENSE (0BSD), `.gitignore`, `.nojekyll`; copy the reusable modules from the earlier project (list
      below) and record them in VENDORED.md; their tests pass; scaffold page loads without console errors.
- [x] P-spline core (`src/core/pspline.js`): B-spline basis (equally spaced knots, any degree), difference
      matrices, banded penalized solve, hat-matrix diagonal and ED, GCV/AIC over log λ, σ̂, Bayesian and sandwich
      covariance. Tests: partition of unity, polynomial reproduction (λ → ∞ gives the degree-(d − 1) least-squares
      polynomial), agreement with a dense solve, and fixtures from JOPS or mgcv (R) for a few data sets.
- [x] QP risk check: the phase-2 objective as a HiGHS QP in Node and in the worker, for K̃ up to ~200 and G up to
      ~2000; compare with the iterated weights (same fit within tolerance, time, iterations). Decide the default.

### Phase 1 — The region
- [x] Simultaneous band on the check grid (`src/core/band.js`), Monte Carlo critical value, undersmoothing;
      coverage simulation over signals × n × noise (as the earlier project's `tools/sim-band.mjs`).
- [x] UI: data input, the phase-1 fit and band, readouts with the claim (from the earlier project's main.js and
      controls.js).

### Phase 2 — The second-phase fit
- [x] Objective and solver (`src/core/fit.js`); re-check against the region. Tests: a fit stays inside when κ is
      large; ambition → ∞ gives the least-squares line (D₂) or constant (D₁) toward the center, when they fit;
      ambition → 0 gives the center c; iteration and QP agree.
- [x] Knobs in the UI (ambition slider, flat/straight balance, advanced κ and ε); URL state.
- [ ] Diagnostics on the examples, side by side with the earlier project's fits. (lafspline's side is done: every
      example fits in milliseconds and stays within 1% of h at a*. The earlier project's side is still to do.)

- [x] Leveled differences with a data term (§1.4d): the data's least squares in the solver and the QP, weights
      toward the ends of x, a feature scale as the knob; in the app with its own knobs and links. Tests: the
      ordinary P-spline as a limit, the minimum and the QP with points outside, units, the weights by hand, the
      segments (regression), a*, the end slopes, the half-amplitude scale.
- [x] Unsquared spans (§1.4e): level ends for leveled differences by a nested group lasso, solved by
      majorize-minimize (`fitLeveled`); the level knob in the app and in links, and the taper's defaults moved to
      the best measured. Tests: the cost by hand on a line and a parabola, no level as before, the threshold
      (leveled, halved, kept), the minimum by steps from the fit with points outside and a data term, descent,
      δ, the segments, units, a*; a UI check of where level ends are placed under Aₙ (regression).
- [x] Unsquared spans inside the range (§1.4f): windows of a given length, or of every length between two,
      in `fitLeveled`'s reweighting; three knobs in the app and in links, and one "level stretches" row. Tests:
      the cost by hand on a line (one length and several), a slow trend leveled whole and a steep one's ends
      moved in by M, a wave leveled, the stretch between two rises tilted and the rises wider, the minimum
      with both terms, mirrored data, at most 8 window lengths. Default on at M = 0.1 (decided 2026-12-07; 0.25 on spans of 10% since the design, below).
- [x] Leveled differences in the tools (`screen-knobs.mjs` knobs and `fitAt`), so that targets, searches and
      designs score them: `penalty` takes `tapered`, with nine knobs under the app's link names (`fitScale`,
      `dataWeight`, `taperReach`, `taperStraight`, `taperFlat`, `taperLevel`, `taperInner`, `taperSpan`,
      `taperSpanTo`; five since the ends' four were taken out, and under new names since the rename, below),
      which act under that penalty alone, as
      `logRatio` and `flat` act under every other. The
      scoring hands the fit each run's observations for the data term. The search links `fitScale` to the
      penalty, as `logRatio` is. Checked against the app (Nile's largest ratio and ED at the defaults and at
      another setting) and against the study's script (0.151 + 0.2 × 0.197 = 0.190 at the defaults). Grids and
      what changes for designs made before: targets/README.md (The knobs, Making a covering array).
- [x] Prototypes for steps and tight bends (§1.4g), both off by default: the travel charged to every span
      inside and a linear charge on bends beyond a curvature, in `fitLeveled`'s reweighting, which takes a
      squared extrapolation every third step when either is on; two knobs in the app and in links, a "sharp
      bends" row, and `fitAt`'s `proto.taper` for studies. Tests: the travel's cost by hand on a line and a
      zigzag, the bend's on a parabola below and above the threshold, an amplitude nothing reaches as the plain
      fit, the minimum with each and both, plain steps and a tenth of the smoothing giving the same fit, a slow
      trend leveled whole and a steep one's ends moved in by M_t, a rise kept narrow and the stretch between two
      rises level, mirrored data, the segments, units, a*; a UI check of the two knobs by a link.
- [x] Leveled differences' defaults from a covering array and coordinate searches on the reviewed targets
      (§1.4f, targets/README.md): `fitScale` 0.13, `taperReach` 0, `leveling` 0.25, `levelSpan` 0.1 in the app
      and the tools, 0.143 from 0.190; the fitter's own defaults, the region's, `epsilon` and `logKappa` stay.
      The data term is then off by default (`dataWeight` 0): 0.146.
- [x] §1.4g's prototypes decided (2026-12-07): neither stays. The travel and the bend are taken out of
      `fitLeveled`, the app, the links and `fitAt`, with their tests and UI check; §1.4g keeps the study and
      what the removal gives up, and commit 7f85f07 the code.
- [x] The knobs of the taper's ends taken out of the app, the links and the tools (2026-12-07, §1.4f):
      `taperReach`, `taperStraight`, `taperFlat` and `taperLevel`; no fit moved. The three knobs of the spans
      are reworded ("leveling, by", "leveling span", "longest span"), with the rise that is leveled whole under
      the knob and in the Fit panel.
- [x] The taper's ends taken out of the fitter (2026-12-07, §1.4d, §1.4e): `taperedLambdas`, the spans from an
      end and `levelEnds` go from `fit.js`, with the tests that were theirs alone (the weights by hand, the
      outermost weights' segments, slopes at the ends, the ends' spans' cost by hand, a small rise at an end
      made level); the tests of what stays are ported to the spans (no spans as `fitIterated`'s fit, a* with a
      data term and with spans, the minimum with a data term and with points outside, the segments and the
      units of y). The fits, a* and the objective are the same to the last bit.
- [x] Leveled differences are the default penalty (2026-12-07, §1.4f): the app's state and `KNOB_DEFAULTS`; the
      screen and the drafts held at shaped bends (`SCREEN_BASE`, `DRAFT_KNOBS`); a note from the tools when a
      named knob does not act; README, About text and targets/README.md. Tests: the default in both places, the
      screen's knobs acting at its base and six of them not at the defaults, a draft made from a fit that counts
      its bends, a design without the penalty refusing shaped bends' knobs, a search from the defaults trying
      shaped bends at every a/ε, the note; the tests of shaped bends that leaned on the default name them. UI
      check 7 swaps the knobs both ways and reads the default from a link with no penalty.
- [x] Tapered differences renamed leveled differences (2026-12-07, §1.4d's note): `penalty=leveled` with
      `leveling`, `levelSpan` and `levelSpanTo` in links and the tools, `fitLeveled`, `leveledMaxAmbition`,
      `leveledObjective` and `LEVELING_DEFAULTS` (`amount`, `span`, `spanTo`) in `fit.js`, "leveled differences"
      in the app. A link under the old names is read as today's; the tools refuse them. Tests: an old link
      read and written back under the new names, its values out of range dropped under the names it had; a
      `--set` under an old name refused; a number for the fitter's `leveling` refused. No fit moved (the
      sixteen cases to the last bit, and the five settings' 450 runs in every number).
- [x] The region's method and its own settings as knobs of the targets' tools (2026-12-09): `region` (the
      bootstrap band, the P-spline band, Aₙ with τ calibrated), `bootWeights`, `covariance`, `diff`, `family` and
      `anShare` in `KNOB_DEFAULTS`, each acting in its region alone and the choice of λ in the two bands. A fit
      in Aₙ is read as a curve on the default band's check grid. `targets:design` takes values of its own for a
      knob (`--grid`) and leaves these six out unless named. No score moved (five settings' 450 runs in every
      number); the Nile and the ramp in the two new regions read as in the app. A covering array of strength 3
      over the regions with the fit near its defaults, and climbs from it, are in targets/README.md ("A search
      with the region's method"): the P-spline band at a feature scale of 0.06 reads 0.129 against the defaults'
      0.146, the bootstrap band 0.136 (in the bootstrap band's half-widths at 8%, the yardstick that day).
- [x] The P-spline band, with the Bayesian covariance, at a feature scale of 6% is the default region
      (2026-12-09; the bootstrap band at 8% before): `region` and `FEATURE_SCALE_START` in the app,
      `KNOB_DEFAULTS` and `REGION_DEFAULTS` in the tools. The Bayesian covariance is kept as the convention
      (the sandwich scored 0.002 to 0.006 better and claims less). The yardstick of the targets' tools moved
      with it: the defaults read 0.078 + 0.2 × 0.186 = 0.116 in the new half-widths (0.135 in the old), the
      defaults before 0.125 (0.146). No fit moved (both settings' 75 runs score the same in their own region
      before and after). The band's claim cites coverage simulated at 6% (§1.2's table: 96.5–97.5% at the 95%
      level). Tests: the default in the app and the tools, the Nile at the new defaults against the app's
      readouts (largest ratio 0.8951, effective dimension 2.527; 0.6746 and 1.999 under shaped bends), a link
      with no region read as the P-spline band at 6% and the bootstrap band at 8% written with both fields,
      the claim at 6%; the tests whose numbers were read in the bootstrap band name it and keep them. UI
      check 8 reads the default region and the bootstrap band from a link. Open: the reviewed targets have
      not been looked over in the new half-widths, and the README's lead image shows bootstrap bands.
- [x] Two of the six local data sets are bundled, with their reviewed targets (2026-12-09), after a reading of
      each source's terms: `fibers-distance` (Bailles et al. 2025, PNAS, CC BY 4.0; 45 points digitized from
      its Fig. 1D, whose statistics they match: 3.41 ± 0.15 μm against the paper's 3.42 ± 0.15) and
      `kyoto-cherry-blossom` (© Yasuyuki Aono; the same 838 rows as the repository it came from, which is
      CC BY-NC-SA 4.0 and gives the file no license of its own; Aono's own page did not answer, so his terms
      were not read). Each `source` line has the citation and the terms. No score moved: the defaults' 75 runs
      read the same line for line. The four that stay local are not cleared: a source whose terms forbid the
      use, two that are silent or release no data, and one that cannot be named. Open: what stands in for
      them in a suite others can run. A simulated stand-in with its script, as the exam pass rates are, would
      share what such a data set is here for; a jittered copy without its labels would not (it drops the
      credit and keeps the data).
- [x] Simulated stand-ins for the four data sets that stay local (2026-12-09): `tools/make-stand-ins.mjs` writes
      `yield-plateau-simulated` (a fast rise to a plateau, most x low, the spread narrowing), `age-groups-simulated`
      (three groups with gaps, the first high and loose), `level-fall-simulated` (a few scores a period: a level,
      a fall that eases out, a lower level, with skewed noise) and `share-rise-simulated` (flat, then a steady
      rise, most x low). Each curve, noise and spread of x is set by hand, in round numbers read off a summary
      of the original in bins of x, so a stand-in is on its original's scale; nothing is fitted or optimized, no
      measurement is copied, and nothing was changed after scoring, with one exception. The third, whose
      original's terms bar anything derived from it, was on its original's years and scale at first and was
      moved once to an axis and a scale of its own (periods 1 to 50, scores near 100 falling toward 40, four
      to six a period), for distance from it and not for a score; its target's stretches and band went along
      by a straight-line map.
      The labels claim nothing of the world (a yield, a marker, a score, a rate). Each target is its original's,
      carried over to the stand-in's x range and not reviewed; every feature holds of the truth (score 0, by
      test). Original against stand-in at the defaults: 0.000 and 0.000, 0.073 and 0.060, 0.120 and 0.091,
      0.040 and 0.031 (targets/README.md has eight more settings). Open: the four targets want a review, after
      which the suite a clone can run has 39 reviewed targets again; the originals stay in localdata/.
- [x] The local data sets do not count in the scores (2026-12-09): `targets:score`, `targets:search` and
      `targets:explore` leave what is in localdata/ out unless asked (`--with-local`, or a `local:<id>` in
      `--data`), and then say that their numbers cannot be made again from the repository; `--no-local` is still
      read; drafting takes them as before. So the mean a search minimizes is the repository's: 0.081 + 0.2 ×
      0.193 = 0.119 on its 35 reviewed targets at the defaults (0.116 with the four local ones, the number
      written until now, which `--with-local` still gives line for line). localdata/ stays, for checks by hand
      and for staging a data set before its terms are read.

### Phase 3 — Sparse ambition and the ladder report
- [x] Adaptive-ridge option for D₁ and D₂; count the resulting flat and straight pieces and bends (§1.4).
- [x] "A constant / a straight line fits inside the region" report (§1.6).

### Phase 4 — Aₙ as a region
- [x] Aₙ in penalty form (open question 6), with the earlier project's interval families and calibrated τ.

### Phase 4b — Anchors and bounds (§1.3b)
- [x] Value bounds on a band (`boundBand`), with the conflict reported; anchors as exact equalities in the phase-2
      solve, the QP and the effective dimension; tangent lines beyond the data. Tests: exact passage, iteration vs
      QP, ED per anchor, the line through one anchor, anchors far outside under shaped bends (regression), bounds held
      on a logistic rise.
- [x] UI: anchors (x, y; …) and bounds in the Fit section and the link; diamonds on the chart; readout rows; "No
      fit" when the bounds and the band disagree (UI check 3, a regression) or the basis cannot take the anchors.
- [x] Slope conditions at an anchor (`x, y, slope`; 0 levels off): equality rows from the derivative, in the
      solve, the QP and the effective dimension; a tick on the chart. Tests: the slope rows against finite
      differences, exact slopes, iteration vs QP, one more ED per slope, a level anchor giving a constant.
- [x] Anchoring phase 1: decided against; the region stays a summary of the data alone (see §1.3b).

### Phase 5 — Polish and deploy
- [x] About panel; export of the data and fits (CSV at the observations and on the check grid) and of the chart
      (SVG, PNG and JPEG at 2×, as drawn).
- [x] Gallery view: several data sets at once with the same settings, two per row (4, 6 or 8 panes; 12 three per
      row in four rows), each chosen above its compact chart (no axes; the tooltip has the values), one legend, a
      line per pane saying whether its fit stays inside its region, ↗ to open a pane in the single view; in the
      link as `view` and `panes`.
- [x] Animated export (Export → Steps as animated GIF or SVG; `src/ui/story.js`): the fit built up step by step,
      each step the chart with only its layers under a banner (a headline, and a detail line that a menu checkbox
      leaves out, as for social media). Bands: the data, the P-spline, its band, the fit inside the band, the fit
      alone. Aₙ: the data, the paper's blocks at a fine level (at most 64 boxes) before the shortest interval merges
      them, the region's merged finest level (or every level, with no shortest interval), the fit with the boxes and
      ticks of its tightest level, the fit alone. The banner text follows the claims (what the region covers, under
      which assumptions; a fit that leaves the region says so). A data file's `intro` replaces the label as the first
      headline and its `outro` is the last detail, kept even without detail lines (ozone: the Montreal Protocol;
      Montana: the speed limits). Frames are 16:9, 800 × 450 (the GIF 1280 × 720), the plot as tall as the banner
      and legend leave; a checkbox chooses looping or playing once. The GIF encoder (`src/core/gif.js`, no
      dependency: an exact palette up to 256 colors, else median cut; LZW) is tested against an independent decoder,
      and Chrome decodes the exports frame by frame; the animated SVG is CSS keyframes, no script, and shows the
      last step where SVG does not animate. The frames follow the page's theme, light or dark, by choice.
- [x] A picker for the examples in place of the menu, which 30 examples and 9 signals have outgrown: a grid of
      thumbnails that drops down, a short label above each, the full label shown on hover or focus, a section
      starting a new row; used in the control panel and above each gallery pane.
  - [x] Its data (2026-12-09). Short labels: a `# short:` line in every example's file (16 characters at most,
        in the index) and a `short` in each signal. A simulated example's started with "Sim: " for a day and
        does not: the stand-ins' labels claim nothing of the world, the full label says "(simulated)" and the
        examples stay in one section, simulated or not (decided 2026-12-09). Thumbnails:
        `data/thumbnails.json`, written by `npm run data:thumbnails`, has each of the 39 as 96 × 72 px, the
        pixels that hold an observation (every one drawn, none sampled; density not shown) and the fit at the
        app's defaults as a polyline simplified to within a quarter pixel (`src/core/thumbnail.js`); 77 KB, 27 KB
        compressed. Written ahead so that the picker asks for one file; the fits are quick (0.5 s for all 39),
        so this is a choice, not a need. A test fails when the file is stale (pixels exactly, curves within half
        a pixel). The local data sets' thumbnails are in localdata/, ignored by git.
  - [x] The exam pass rates are a simulated signal, not an example (2026-12-09): `exam-pass` in SIGNALS, 1 or
        0 by hours of study with a logistic probability, 200 evenly spaced hours from 0.5 to 6.5, drawn by seed,
        with its truth on the chart. For it a signal may have an x range and axis titles of its own and
        Bernoulli noise, with no σ (the field is hidden and the link leaves it out). The file, its script and
        its index entry are gone (29 examples, 10 signals); a link to the example shows the default with a
        note. The target keeps its features: on the signal the default fit scores 0.119 over seeds 1 to 5 where
        the one draw scored 0.009, and the true curve 0.08 to 0.10, missing the two level stretches and the
        band at the start (at the slope of 1.5; the next item). The suite's defaults read 0.123, from 0.119.
  - [x] A tighter transition for it (2026-12-09): the slope of the log odds is 3 an hour, from 1.5 (10% to 90%
        within 1.46 hours). The true curve then shows its target but for the first level stretch, by a little
        (0.013 to 0.018, from 0.08 to 0.10), and the target stands as reviewed; the default fit scores 0.042
        over seeds 1 to 5 and the suite 0.121. A slope of 5 was tried first, at which the truth scores 0, and
        not kept: the bootstrap band then has no width over a stretch of all 0 or all 1, where no fit can be
        made (4 of 10 seeds at 8%; 1 of 10 at a slope of 3, none of seeds 1 to 5). Open, and shown by the
        truth on the chart: the default band misses the true curve somewhere on 9 of 10 seeds; see
        targets/README.md.
  - [x] The picker itself (2026-12-09, `src/ui/picker.js`): a button with the chosen data set's label, and one
        popup for every picker of the page, its thumbnails built once. Up to 8 cells to a row, fewer where the
        viewport is narrower, the popup scrolling inside where it is shorter. Keys: the arrows, Home and End
        move through the grid (up and down keep the column across sections), Enter or space chooses, Escape
        closes, Tab goes between the filter and the grid; typing on a cell goes to the filter, which keeps the cells with every word typed in their
        short or full label. The popup says what a thumbnail is (the fit at the defaults, a signal at seed 1,
        not the settings now) and counts the cells without a curve. A data set without a written thumbnail has
        its points drawn from its data; a local one's written thumbnail is used only while its points are the
        data's. No UI check drove the menu (they set the link), so none was rewritten: a ninth drives the
        picker. A bug found on the way, by hand: from a link to the user's own data, Example showed the first
        example with a button that named none; the controls now set the button from the state (not in the
        ninth check, which cannot open a page anew). Not done: a thumbnail on the button itself, and the fit
        drawn for a data set without a written one.
- [x] A band far taller than the data does not set the y axis the chart starts from (2026-12-09). Where x is
      sparse the band can be several times the data's range (the ozone readings by wind speed: −577 to 560 over
      data from 1 to 168, 6.8 times), and an axis that covered it whole left the data and the fit in a strip.
      The axis now covers the observations, the true f, the fits and the anchors whole, and the band as far as a
      fifth of their range beyond them on each side (`src/ui/yrange.js` REGION_REACH = 0.2, by decision; half
      was tried first), so they fill at least 71% of that range, and somewhat less of the axis once it is
      rounded out to its ticks (the ozone readings: 64% of −40 to 220, where they had 15%; 42% of −100 to 300 at
      a half); each side is limited by itself, so the axis moves steadily as a band widens. At the defaults that
      cuts the band of 11 of the 39, read in the gallery's panes: the ozone readings, life expectancy by income,
      the share rise, dog ages, the yield plateau, the xkcd points, the Colorado's peaks, bike rentals, chess
      recall, fuel economy and the exam pass rates (4 at a half; the ozone readings alone at one range a side).
      The band itself is not changed. The single view says under the plot when the axis leaves part of the band
      out, with the band's range and a button that zooms out to all of it; zooming out is measured from the
      range with the whole band (ten times it at most), and Reset axes or a double-click comes back to the
      limited one. The gallery's panes, the chart exports and the animated export follow the same axis; a pane,
      which cannot zoom, says in its tooltip that the band reaches beyond it. An exported chart clips the band
      at its plot, as the page does, and has no note (read in the exported SVG and the animated SVG of the ozone
      readings). The band's center, a fit line, still counts whole (it leaves the data's range by 8% of it at
      most on the 39). A hidden band still sets the axis, as before, within the limit.
- [x] Simulated signals with uneven x and changing noise (2026-12-09). Even spacing was never a constraint of
      the fitter, which the examples show; it was what `simulate` did, x = i/n for every signal. A signal may
      now have x drawn by the seed (`place`: tᵢ = place(Uᵢ), sorted) and noise whose sd changes along x
      (`spread`, a multiple of σ). Four signals have them, after the exam pass rates, three with the curve of an
      even signal so that the two can be set side by side: `sine-skewed` (sin(4πt) at x = U², half of them below
      0.25), `ramp-gap` (the logistic ramp with no x from 0.35 to 0.65, where it goes from 2% to 98%),
      `line-fan` (the straight line at even x, the noise's sd σ·(0.2 + 1.6t)) and `plateau-sparse` (1 − e^(−5t)
      at x = U², n = 300, the noise's sd σ·(0.5 + 2t), σ = 0.1). The constants are round numbers set by hand and
      not adjusted toward a score. The x are drawn, not a fixed uneven grid, so a new seed gives new x as it
      gives new noise; the other choice, a fixed grid such as (i/n)², would keep `signalX` free of the seed and
      was not taken. The signals before simulate as they did, draw for draw: the thumbnails' check complained of
      the list of sources alone, and the suite of 35 reviewed targets reads 0.121 as before. The data's note
      gives the formulas ("t = U^2 for U uniform, drawn by the seed and sorted; y = f(t) + σ·(0.5 + 2·t)·Z with
      σ = 0.1, seed 1"), and σ in the controls is then the sd where the multiplier is 1. What the truth on the
      chart shows at the defaults, seeds 1 to 10: the default region, a 90% band that assumes one σ, misses the
      true curve somewhere on 7 seeds for `plateau-sparse` (by up to 1.66 half-widths), 3 for `sine-skewed` (up
      to 1.07), 2 for `line-fan` (up to 1.24) and 1 for `ramp-gap` (1.18), and on none for the even sine, ramp
      and line; the fit at the defaults was made on every one. The readouts say so in red and nothing was
      changed in the region for it. In the gap of `ramp-gap` the band is 4 to 5 high over data of range 1.5, so
      the y axis leaves part of it out, with the note. None of the four has a target, and the targets' tools
      list them as such. The four stand-ins stay examples: the reason given when the exam pass rates moved, that
      uneven x and changing noise were more than a signal carries, no longer holds, and whether they move is not
      decided here.
- [x] Gallery panes drawn at the width they had (2026-12-10). Going from 8 panes to 12 or back moves the grid
      between two and three across, and the panes whose fit was kept were not drawn again: at 1440 px, 8 → 12
      left eight charts drawn 543 px wide where their pane had room for 352, and 12 → 8 left them 352 px wide
      in room for 543. A chart now draws itself again when its container's width changes (`ResizeObserver` in
      `chart.js`). UI check 11 narrows the gallery's grid and switches 8 → 12 → 8, and fails without the fix.
- [x] Two more such signals, with curves of their own (2026-12-10). `arch-edges`: the quadratic 4t(1 − t) with x
      from the triangular density (the mean of two uniforms: 2% of them below 0.1 and 2% above 0.9), n = 300,
      the noise's sd σ·(0.5 + 6(t − ½)²), so 2σ at the edges and σ/2 at the middle, σ = 0.15. `decline-flat`: in
      the manner of the ozone readings by wind speed, counts, n = 200, whose mean is 2 + 60(1 − t/0.7)² up to t
      = 0.7 and level at 2 from there, met with no corner; x from the arch's triangular density, sparse at both
      edges as those readings are (even x at first, and level from 0.6: the level stretch was cut by a quarter
      and the edges thinned by request; it has 18% of the x). The draws are negative binomial (`noise:
      'negbin'`, size 8: variance μ + μ²/8 at mean μ), so every value is a whole number from 0 up and the
      variance falls with the mean by itself: sd 23 at the start (mean 62), 8.9 at t = 0.3 (mean 22), 1.6 on the
      level stretch. It was first written with Gaussian noise of sd σ·(0.15 + 1.85·h) at a level of 0.05, which
      went below zero and had less spread at the start and the middle (30% of the mean, now 38% and 41%); the
      counts are by request. A draw is a sum of 8 geometric counts by inversion, exact and 8 uniforms whatever
      the mean. It has no σ: the field is hidden and a link leaves σ out, as for the exam pass rates
      (`readsSigma`). Round numbers set by hand, not adjusted toward a score. The signals before draw as they
      did. At the defaults over seeds 1 to 10 the default band, which assumes one σ, misses the true curve
      somewhere on 6 seeds for the arch (by up to 1.48 half-widths) and on 7 for the decline (up to 2.22), and
      the fit was made on every one; the readouts say so in red and nothing was changed in the region. On the
      decline's level stretch that band has a half-width of 5 or more about a mean of 2 (5.4 to 28 from 0.7 to
      0.9), so it reaches below zero where no count can be; a lower bound of 0 on the fit is the user's to set.
      Neither has a target.
- [x] The four stand-ins are signals (2026-12-10), so that the next search scores their targets on several draws
      and not on one draw's noise: `yield-plateau`, `age-groups`, `level-fall` and `share-rise`
      (`src/core/standins.js`), last among the simulated signals, in place of the examples `*-simulated`, their
      files and `tools/make-stand-ins.mjs`. A signal may give its whole draw and its truth in x, which these
      need: an exponential cut at a limit and yields cut at 0, three groups with gaps, several scores at each
      whole period with lognormal noise, the second smallest of five uniforms. The recipes are the files' but
      for what a target needs: its stretches may not reach outside the data's x range, so every draw has one
      range, whatever the seed and the n (by decision): nutrient levels 5 to 95 (cut at 95, where it was 100),
      ages 22 to 72, periods 1 to 50, shares 1 to 90 (drawn again outside), with the lowest and the highest x
      drawn placed at the ends. For the scores by period n is shared out over the fifty periods, one score each
      and the rest by the periods' weights of 4, 5 or 6, so a larger n is more scores a period; under 50, one
      score in each of n periods from the first to the last. The files' rounding is gone and the draws are not
      the files'. The targets are the files', renamed, still not reviewed, so the suite of 35 reads 0.121 as
      before. Each truth scores 0 against its target at seeds 1 to 5; the fit at the defaults reads 0.000, 0.095
      (0.000 to 0.232 by seed), 0.042 and 0.040. They have no σ to set, their labels no longer say
      "(simulated)", which their section does, and the data's note gives the recipe in words. A link to one of
      the old examples shows the default with its note. 25 examples and 20 signals. Scoring stays at each
      signal's own n: a target says what a good fit shows there, and at a much smaller n some of it cannot be
      seen. The six signals with drawn x from before have no targets; one drafted for them must keep its
      stretches inside what every seed's x cover, or they need their ends placed as these are.
- [x] Signals are scored at several sizes, and their x range does not depend on n or the seed (2026-12-10). The
      sizes: a signal's own n and, by default, a third and a sixth of it; three and six times it for the two
      that are small already (`age-groups`, `level-fall`); the box without its sixth and exp(5t) at its own n
      alone, where the target cannot be seen (`signals.js` `signalSizes`). A signal's score is the mean over its
      sizes and seeds, so each data set counts once; `--own-n` is the scoring before. The rule for a size, in a
      test: the true curve scores there no worse than at the signal's own n by more than 0.02, at seeds 1 to 5.
      The range: scoring at a smaller n failed on seven signals, the paper's design starting at 1/n and a
      target's first stretch then reaching outside the data. The even design is now i/(n − 1) from 0 to 1, and
      the six signals with drawn x have their lowest x at 0 and highest at 1 (by decision for the even design;
      done for the drawn ones too, which have no targets yet and would have met the same wall). The paper's
      design stays as an option for the tests pinned to its data. The suite of 35 reads 0.122 at own n (0.121
      before the design moved) and 0.130 with the sizes; shaped bends 0.104 and 0.117. Not done: the app shows
      one n at a time and has no view of the sizes; the knobs' screen does not use them; no search has been run
      with them.
- [x] A new example, `chapel-hill-bus-rides` (2026-12-10): rides per day on Chapel Hill's transit by month of
      the year, 291 months from January 2002 to March 2026, from the Federal Transit Administration's National
      Transit Database (US government data, public domain). Staged by hand as rides per day; the file here has
      the year and the month's rides beside them, and its totals were checked against the source at 17 months
      (the first six, three of 2011, four of 2020, the last four): they are all the agency's services, the buses
      and about 1% demand response. Its target is a draft, not reviewed, so the suite does not count it. 26
      examples.
- [x] A fifth stand-in, `crowded-top` (2026-12-11): sparse and flat at low shares, crowded, rising and spread
      out at the top, set by hand in round numbers off a summary in bins of x of a data set that cannot be
      shared; every draw from 10 to 100. Its target is a draft (its level stretch cut back by hand to where the
      truth is level), not reviewed, so the suite does not count it. 21 signals.
- [x] A sharpest bend's violation is 0.1 a degree outside its range (`SHARP_COST`, 2026-12-11), so 10° off is a
      miss; it was a share of the limit, about 0.01 a degree at the limits written. `SCORING` is 4, so a
      design's log does not go on. The 35 reviewed targets as committed read 0.148 at the defaults, from 0.130:
      the Nile 0.200 to 0.428, bike rentals, the Colorado's peaks, ozone, the commute and Cleveland's curve 0.05
      to 0.10 worse each. Measured for every kind at the defaults: when violated, a bow's median violation was
      0.049 half-widths, against 0.11 to 0.21 for band, flat, straight and sharpest; so a bow's violation is now
      a share of its range, hi − lo (with one end open, the other limit's size; at least `BOW_SPAN_FLOOR`, 0.1).
- [x] On this machine the target editor is always open where the data set has a target (Edit target and Done are
      gone), and leaving a data set saves its target if it was changed (2026-12-11, for reviewing every target).
      A failed automatic save keeps the changes in the page, says so and downloads nothing. A twelfth UI check,
      auto-save, answers the save itself with a failure, so nothing is written; with the save switched off it
      fails.
- [x] A sharpest bend costs 0.05 a degree outside its range (2026-12-11), so 20° off is a miss, where the item
      above made it 0.1: at 0.1, 45% of the sharpest bends missed at the defaults counted in full; at 0.05, 23%,
      with a median of 0.34 (was 0.83), both on the targets as edited in the working tree. `SCORING` is 5. The
      suite of 35 reviewed targets at seeds 1 to 5 reads 0.140 at the defaults as committed (0.144 at 0.1), and
      0.116 with the targets as edited in the working tree (0.135).
- [x] A target's score is the root mean square of its features' violations by weight, √(Σ w·v² / Σ w), not their
      mean (2026-12-11), so that a miss among many features that are met is not diluted by their number (one in
      six read 0.167, now 0.41). `SCORING` is 6. The suite at the defaults: 0.099 + 0.2 × 0.204 = 0.140 as
      committed becomes 0.180 + 0.2 × 0.204 = 0.221; 0.076 → 0.122 on the targets as edited. The bending weight
      of 0.2 was chosen beside scores by the mean, and now counts for less beside them. The truth's two bounds
      in the tests went from 0.02 to 0.045.
- [x] Two kinds of feature, `convex` and `concave` (2026-12-11): the fit bends one way only on the stretch, or
      not at all, at any amount of bend. The violation is the fit's largest distance from its convex or concave
      hull (`offHull`), in local half-widths, beyond `FLAT_TOL`, as for `straight`; not the share of the stretch
      with curvature of the wrong sign, which on the one-way bows of the reviewed targets read 35% to 70% where
      the fit was within 0.04 of its hull. `SCORING` is 7. No target uses them yet: which bows to replace is for
      the targets' review.
- [x] The target editor's hint says what the selected feature's kind asks and how it is read, one kind at a time
      (KIND_HINTS, every kind, eight of which had no text before), or with none selected how to select one, in
      place of a paragraph on every kind at once (2026-12-11). No feature is selected when a data set is opened
      or a target reverted, and a second click on the selected row or bar leaves it. The targets UI check reads
      the hint with none selected, on selecting a row, for a max, and on leaving the row.
- [x] A target knob takes a press within 12 px of its center (`TARGET_KNOB_HIT`), not only on its 7 px dot, and
      shows an open hand (closed while dragged) with its dot filled, where its resize arrows were the same as the
      axis strip's under it (2026-12-11). A press just off the dot used to land on a feature's bar, which selected
      another feature or left this one, or on the axis strip, which panned the axis. The knobs are a group kept
      above the bars, which a feature added later was drawn over. A knob's drag also starts from a mousedown
      alone: in Safari, a native menu (a feature's kind) keeps its press's pointerup, so Safari takes the button
      for still down and sends the next press, on a knob, as a mousedown with no pointerdown, which was lost
      (seen in an event log from Safari). The same holds for panning the plot or an axis, zooming to a box and
      the height grip, which start from a mousedown alone too (`followMouse`). The targets UI check drags a knob
      with mouse events alone, and a new check pans the plot and drags the grip with them.
- [x] Two more simulated straight lines, where a fit at the defaults does poorly (2026-12-11): `line-noisy`,
      uniform x drawn by the seed and σ = 1, four times the line's, so that its whole rise is one sd of the noise;
      and `line-thin-middle`, σ = 0.25 as the line's, with a tenth of its x on [0.3, 0.7], a sixth of the edges'
      density, and no gap. Their targets, drafts written from the true curve (not from the fit at the defaults):
      up over the whole range, and straight over all but the ends (by Xan, [0.12, 0.85] and [0.15, 0.82]), as it
      is still open whether a fit that flattens at the ends counts as less ambitious. At the defaults, seeds 1 to
      5 at n, a third and a sixth, the fit scores 0.169 on the thin middle (bent 0.09 to 0.49 local half-widths
      off a straight line) and 0.081 on the noisy line (0.09 to 0.28), beside 0.175 on the line: in the noisy
      line's wide band the same wiggle is fewer half-widths.
- [x] Straight is read as a share of the fit's rise over its stretch, not in local half-widths (2026-12-11, by
      Xan's choice; SCORING 8): its largest distance from its chord, beyond 2% of the rise (STRAIGHT_TOL), with
      22% a miss (STRAIGHT_MISS 0.2 beyond it). Where the fit rises less than one local half-width (STRAIGHT_FLOOR),
      a level or short stretch, the share is of that half-width, as it would divide by about 0 (the fanning
      line's last 8% of x: 244% of a rise of nearly none). A share of the rise is what the eye judges a line by,
      whatever the noise. A straight line fit inside the region on every run of every straight stretch, so a gate
      on whether one can was left out. At the defaults, seeds 1 to 5 with sizes: the reviewed mean 0.119 → 0.140
      (worst still Cleveland's curve, 0.638), the line 0.175 → 0.479, CO2 growth 0.092 → 0.383, the exam pass
      rates 0.112 → 0.153 and bike sharing 0.081 → 0.144; the drafts 0.132 → 0.213, the noisy line 0.081 → 0.484
      (now the worst draft), the sparse middle 0.169 → 0.359, the fanning line 0.117 → 0.341 and the share rise
      0.112 → 0.394. The defaults were searched under the old reading.
- [x] Noise of its own for each simulated signal and size at a seed (2026-12-11, at Xan's suggestion): the
      generator starts from the name, n and seed hashed (signals.js drawSeed), not from the seed. With the seed
      as given, the line, ramp, step, box, sine and noise had the same Z at a seed (correlation 1.000, the
      fanning line 0.90), and n = 167 and 83 had the first of n = 500's Z, so the suite at seeds 1 to 5 was 5
      draws of noise. sharedSeed keeps the old draws for the tests pinned to one. At the defaults, seeds 1 to 5
      with sizes: 0.160 + 0.2 × 0.210 = 0.202 (0.203 before); λ by GCV, the climb's one move, 0.132 + 0.2 × 0.242
      = 0.180 (0.171 before): its gain shrinks from 0.032 to 0.022 (0.020 at seeds 6 to 10, 0.203 → 0.183).
      On the new draws the skewed sine's true curve turned 100° to 107° at its sharpest at n = 167 and 83, over
      its target's 100° (0.113 and 0.098 against 0.000 at n = 500), so its four sharpest bends ask for 75° to
      105°, as the sine's do (by Xan): the truth then scores 0.000, 0.000 and 0.009 at seeds 1 to 10.
- [x] The simulated lines count half, and the leveling is 0.2 (2026-12-12, by Xan): `line`, `line-fan`,
      `line-noisy` and `line-thin-middle` have a target weight of 0.5, as λ by GCV does very well on them. A
      climb with λ by the feature scale held (GCV adds a third smoothing) moved the leveling to 0.15 and the
      fit's feature scale to 0.16 (0.193 → 0.184); scored off the grid, the leveling at 0.2 reads 0.183 at
      seeds 1 to 5 and 0.184 at seeds 6 to 10 (0.193 and 0.193 at 0.25), with the feature scale at 0.13 or 0.16
      alike, level with λ by GCV (0.181, 0.185). 0.2 is the default in the app and the tools and on the
      leveling's grid; the readouts pinned in the tests at 0.25 are kept with it named, beside the app's at 0.2
      (the Nile ED 2.999, largest ratio 0.8613; the ramp in Aₙ ED 3.95). targets/README.md has the table.
- [x] Straightening under leveled differences (§1.4h, 2026-12-12): the leveling's windows on the curvature, off
      by default. Alone it trades the lines against tight bends; with the leveling at 0.15 and the straightening
      at 0.01 on spans of 0.05 it reads 0.176 / 0.178 at seeds 1 to 5 / 6 to 10, against the defaults' 0.183 /
      0.184. A setting of the app, a link and the tools' knobs (`straightening`, `straightSpan`), with a Fit panel
      row of the straight stretches.
- [x] A tolerance for the straightening, and new defaults (§1.4h, 2026-12-12, by Xan): a window's cost levels
      off past τ (`straightTolerance`), so a bend that cannot be made straight is not widened. The defaults are
      the leveling at 0.15 and the straightening at 0.05 on spans of 0.1 with τ 0.1: 0.168 / 0.170, against
      0.183 / 0.184. The readouts pinned in the tests at the old defaults are kept with their settings named,
      beside the app's at the new ones (the Nile ED 2.710, largest ratio 0.8332; the ramp in Aₙ ED 3.845).
      Thumbnails regenerated.
- [x] A feature's scale (2026-12-12, by Xan): `"scale"` on a feature of a target (1 when left out) multiplies
      its violation before the cap of 1, for a feature the region's half-width judges too leniently (Montana's
      monthly deaths, half-widths of 8, scored 0.077 at the defaults while missing its spike). A weight could not
      lift a score above its largest violation. In the scoring, the target files, the app's target editor (a
      column beside the weight) and the search's feature table (`scale`). No feature has one yet, so no score
      moves.
- [x] Flat's and straight's tolerances halved, and a scale read before a tolerance (2026-12-12, by Xan): Montana's
      monthly fit rises 0.04 half-widths over its last 10% of x, which the eye calls not flat and flat's
      tolerance (0.05) passed, and a scale multiplied after the tolerance could not reach. FLAT_TOL is 0.025 and
      STRAIGHT_TOL 1% of the rise; convex and concave keep 0.05 (HULL_TOL). Where a kind is read in half-widths
      against a tolerance (flat, convex, concave, turning back), its scale multiplies the reading before the
      tolerance comes off; elsewhere it multiplies the violation. Scoring version 9. At the defaults the reviewed
      suite reads 0.136 + 0.2 × 0.204 = 0.176 at seeds 1 to 5 and 0.137 + 0.2 × 0.205 = 0.178 at 6 to 10 (0.168
      and 0.170 before); every target that moved scores worse by 0.005 to 0.036, most the lines, CO2 growth and the
      share rise. Two stand-ins' truths now miss a level stretch by a little (the yield plateau's, level-fall's;
      at most 0.022), listed in the test of their truths.
- [x] Previous and next data set beside the target editor's Save and Revert (2026-12-12, by Xan): arrows to the
      data sets before and after in the picker's order (picker.js pickerNeighbors), disabled at the ends, also
      where a data set has no target; leaving saves a changed target as the picker does. A UI check (item 5).
- [x] A fixed yardstick for the targets' scores (2026-12-12, by Xan): every fit is read in the half-widths of one
      region, the P-spline band (Bayesian) at 90% with λ by a feature scale of 6% (core/targets.js YARDSTICK), in
      the tools and now in the app, whatever region it was made in; a fit still stays inside its own. The app read
      the region on show, and the bootstrap band nearly closes on some level stretches (under 0.16 of this band's
      half-width on a tenth of the reviewed flat stretches), which magnified their drift (the crowded top's fit in
      the bootstrap band at 8%: 0.44 in its own half-widths, 0.17 in these). Fixed at today's default region, so
      no score in the tools moves (0.184 + 0.2 × 0.200 = 0.224); it no longer follows the defaults. The panel says
      when the region on show is another. A UI check (12, yardstick).
- [x] A fit in Aₙ scored in the app (2026-12-12, by Xan): read from its coefficients on the yardstick's grid, as
      the tools read it, whether it leaves being Aₙ's own; the same score as the tools' (the Nile 0.658, the
      crowded top 0.168 at seed 1). UI check 12 has it.
- [x] A broad scan and new defaults (2026-12-12, by Xan): a covering array of 868 settings over the regions, three
      penalties and the fit's knobs, climbs from its best rows, and midpoints beside the end. The defaults are ε
      0.1, log₁₀ κ 5, ω 0.01, the fit's feature scale 0.16, the leveling 0.2 and the straightening 0.15 on spans
      of 0.2: 0.218 / 0.219 at seeds 1 to 5 / 6 to 10, against 0.224 / 0.225; the lines, CO2 growth and the noise
      better, the curved data sets worse. The readouts pinned in the tests at the old defaults are kept with
      their settings named (`BEFORE_SCAN`), beside the app's at the new ones (the Nile ED 2.262, largest ratio
      0.8756; the ramp in Aₙ ED 3.712). The straightening's grid goes to 0.2. targets/README.md has the scan.
      Thumbnails regenerated.
- [x] A starting seed of its own for the exam pass rates (2026-12-12, by Xan): at seed 1 their thumbnail and first
      view showed the most unlucky of seeds 1 to 12 (the true curve 1.77 half-widths off the band's center, the
      others 0.76 to 1.47). They start at seed 11, the median by that measure, chosen by it and not by a fit
      (signals.js `startSeed`): choosing the signal, its link without a seed and its thumbnail all use it, the
      picker's note says so, and choosing a signal now brings its seed as it brings its n and noise. The scores
      and tests read their seeds as before. A UI check (9, picker) has it.
- [x] Spinner steps that follow the value (2026-12-12, by Xan): the leveling at 0.15 stepped up to 1.15, as a box
      with step 'any' steps by 1. σ, the data term, the leveling, the straightening and its tolerance, and the
      target editor's scale and weight step by 0.01 below 1, by 0.1 to 10 and by 1 above (src/ui/stepping.js,
      ε's way of stepping made general; ε keeps its own steps, 0.01 below 0.1 and 0.1 above); an empty scale or
      weight steps from 1. Tested by the rule (test/stepping.test.js); a synthetic event moves no spinner, so the
      boxes were checked by hand in the app (keys both ways, the mouse up).
- [x] The data term off again (2026-12-13, by Xan): ω 0.01 gained 0.0015 over none (0.218 against 0.220 at seeds
      1 to 5), less than neighboring settings differ by, and the center ε pulls toward is already a least-squares
      fit of the same observations; ω is 0 in the app and the tools, and ε then acts through κ/ε alone. A climb
      with ω held at 0 moved no other default. A smoother center for the pull (2 or 3 times the band's feature
      scale, its edges held) was tried first and read worse (0.244, 0.290): it rounds the features the targets ask
      for. targets/README.md has both; the tests pin the Nile (ED 2.259, largest ratio 0.8770) and the ramp in
      Aₙ (ED 3.666) at the new defaults, beside the readouts with the data term on.
- [x] Less scrolling in the Fit section (2026-12-13, by Xan): the data term, the longest span, the anchors and the
      bounds, rarely changed from their defaults, are in the Fit section's Advanced; it opens by itself when one of
      them comes into use (from a link, say) and is otherwise left as the user set it.
- [x] Shorter still (2026-12-13, by Xan): the P-spline band's covariance is in the Region section's Advanced, and the
      lines under knobs are in their tips: the feature scale raised for small n (the scale in use, "→ 10%", then stays
      in view at the right of the label line, where its width moves nothing), the ambition in decades from a* (the
      fit's feature scale, a/ε) or as a/ε (decades from a*), and the rise the leveling takes out whole. UI check 7
      reads that rise from the leveling's tip and finds the data term and the longest span in Advanced, open or
      closed.
- [x] Flat and sloped pieces (2026-12-13, by Xan; §1.4i): a sixth ambition penalty, a continuous piecewise-linear
      fit whose flat pieces cost little and less the longer they are and whose sloped pieces cost more and more the
      longer they are, found exactly by dynamic programming inside a hard region (src/core/pieces.js, its own a/ε,
      φ and ℓ in the Fit section, the pieces listed in the readouts). Bands only, no anchors.
- [x] Flat and sloped pieces scored (2026-12-13, by Xan; §1.4i): the targets' tools know the penalty and its three
      knobs (screen-knobs.mjs, search-settings.mjs's links). On the reviewed targets 0.769 at the app's defaults,
      0.258 after two searches (a/ε 10^−1.5, φ 0.2, ℓ 10), against 0.219 for leveled differences.
- [x] Pieces' defaults moved (2026-12-13, by Xan; §1.4i): a/ε 10^−1.6 (from 1) and φ 0.25 (from 0.2), chosen by eye
      in the gallery, so the pull can add steps the region does not force. 0.606 on the reviewed targets.
- [ ] GitHub Pages, live-site check (waiting for the repository).

## 4. What to copy from the earlier project

- `src/core`: `rng.js`, `prefix.js`, `data.js`, `datasets.js`, `signals.js`, `sigma.js`, `derivatives.js`
  (tie groups), `lp-solve.js` (`solveModel`, which returns a failed run's status instead of throwing),
  `extremes.js` (to count extremes and flat runs of a fit); for phase 4, `region.js`, `regions.js`,
  `intervals.js`, `calibrate.js`.
- `src/ui`: `chart.js`, `layout.js`, `theme.js`, `tooltip.js`, `export.js`, `urlstate.js`, `lp.js`; `src/lp-worker.js`
  trimmed to the tasks used.
- `tools/check-page.mjs`, `tools/data-index.mjs`; `data/` (the example CSVs, `index.json`, and the README with its
  license section); `styles.css`; `vendor/highs/`.

## 5. Lessons from tautfit and the earlier project worth keeping

- Coverage is measured, not assumed: simulate it for each region and say which applies. τ = 3 under-covers at
  small n; calibrating by Monte Carlo fixes the claim.
- A smoother band covers the smoother's mean; undersmoothing (half the GCV bandwidth) helps it cover f.
- σ̂ from first differences inflates on small, steep data; GSJS is trend-robust; both are tie-aware. A single σ̂
  misfits data whose noise varies (dog-ages).
- Ties: one value per distinct x; intervals and checks never split tied observations.
- HiGHS: ranged rows need ModelData (the LP reader aborts on them); a failed run can throw, so read the model
  status; time limits must be shared across stages.
- Display honesty: every fit says which region it is checked against and how well it fits; approximate methods
  say so.
- Example data: third-party measurements, cited, not under the repository's license; keep files LF.
