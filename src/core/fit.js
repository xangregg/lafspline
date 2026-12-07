// Phase 2 (PLAN §1.3): a P-spline g = Bβ on a check grid, penalized severely for leaving the region [c − h, c + h],
// slightly for distance from its center, and for ambition:
//
//     S(β) = κ·Σ_j dist(g_j, [l_j, u_j])² / h_j²  +  ε·Σ_j ((g_j − c_j) / h_j)²  +  λ₁‖D₁β‖²/s²  +  λ₂‖D₂β‖²/s²
//
// with s = median h. Dividing the penalties by s² makes every term unitless, so κ, ε and λ mean the same whatever
// the units of y. Internally everything is in units of s: c' = c/s, h' = h/s, β' = β/s. The ambition knob is
// normalized further (PLAN open question 1): ambitionLambdas makes it independent of x units, segments and grid
// density, and leavingAmbition finds a*, the largest ambition before the fit leaves the region, which the UI's
// knob is measured from.
//
// Two solvers for the same convex objective:
// - fitIterated: fix which grid points are outside (above u or below l), solve the resulting banded penalized least
//   squares, update, repeat until the sets stop changing (Bollaerts, Eilers & Van Mechelen 2006). S is convex and
//   continuously differentiable, so when the sets stop changing the gradient is zero and the fit is the exact
//   minimizer. The iteration is not guaranteed to stop; it is capped and reports whether it converged.
// - fitQP: the same objective as a convex QP for HiGHS, with one free slack t_j per grid point and ranged rows
//   l'_j ≤ g'_j + t_j ≤ u'_j (cost κ t_j²/h'_j², so the optimal |t_j| is the distance outside). With hard: true the
//   slacks are dropped (the region as a constraint) and the problem can be infeasible.
//
// ε > 0 is required: with the dense check grid it makes S strictly convex and the iterated system positive definite
// (with rows only at the observations, PENALTY_FLOOR does).
//
// The region need not be a band on a grid (PLAN phase 4): each of its G constraints is a box for one linear
// functional of β, |r_kβ − c_k| ≤ h_k. For a band r_k is the basis at grid point k (deg + 1 nonzeros). For Aₙ it is
// the mean of the basis rows over the observations in an interval I, with c_k = mean_I(y) and h_k = c/√|I| (an.js),
// whose support grows with I; the Newton system is then banded only as far as the widest row reaches (dense for
// I = everything), still nb × nb. Specs carry such rows in `rows`; without them the rows are the basis at `grid`.
//
// A data term (spec.data, PLAN §1.4d) adds ω·(G/n)·Σ_i ((y_i − g(x_i))/s)², the least squares of an ordinary
// P-spline: per grid point and in median half-widths, so that ω compares with ε (ω = ε pulls the fit toward the
// observations as hard as ε pulls it toward the center where the half-width is the median). It is quadratic in β, so
// S stays convex and C¹ and both solvers take it unchanged: it adds a constant matrix to the Newton system.
//
// Anchors (anchors.js, PLAN §1.3b) are points the fit must pass through: k linear equalities Cβ = d, C the basis
// at the anchors' x, and below it the derivative's rows for the anchors that also set the slope. Every phase-2
// solve goes through one banded system Aβ = r (fitIterated's Newton steps, which the adaptive-ridge fits repeat),
// so the equalities enter there, exactly, by the bordered (Lagrange) solve β = β₀ − Zλ with β₀ = A⁻¹r,
// Z = A⁻¹Cᵀ and (CZ)λ = Cβ₀ − d: k + 1 banded solves and a k × k system. Both β₀
// and the anchored β satisfy the equalities along the line search's segment, so the iteration is unchanged.

import {
    bsplineBasis, addDifferencePenalty, differenceCoefficients, choleskyBanded, solveCholesky, bandedInverse,
} from './pspline.js';

const MAX_ITERATIONS = 200; // iterated weights: cap on Newton solves
const ANCHOR_PIVOT = 1e-12; // anchors: a pivot of CA⁻¹Cᵀ below this share of its largest diagonal is singular
const CHECK_TOL = 1e-9; // a grid point counts as outside when |g − c|/h > 1 + CHECK_TOL
export const DEFAULT_KAPPA = 1e4; // weight on the squared distance outside the region, per grid point
export const DEFAULT_EPSILON = 1e-2; // weight on the squared distance from the center, per grid point
// Largest penalty relative to the center pull per coefficient, λ_d·nb/(ε·G). Beyond about 1e12 the Newton system
// loses too many digits: a straight line inside the region came back outside it, without a Cholesky failure.
const MAX_PENALTY_RATIO = 1e10;
// A second-difference penalty always present, relative to the strongest penalty in the system (the center pull per
// coefficient, or the largest λ_d·w_r). Aₙ's rows sit only at the observations, so a coefficient whose support holds
// none is free without ambition, or in a sparse fit's start and its pinned refits: the system was singular
// (Cholesky failed on chess recall). Relative to the center pull alone, the floor was still swamped by pinned
// differences 1e22 times stronger (fibers, 5 distinct x for 8 coefficients). This keeps the condition number
// near 1/PENALTY_FLOOR whatever the rows cover, and carries the fit straight across such gaps. Elsewhere it is
// negligible: 1e-12 of a penalty already present (the effective dimension without ambition is K − 9e-9).
const PENALTY_FLOOR = 1e-12;
export const LEAVE_TOL = 0.01; // the fit has left the region when its largest |g − c|/h exceeds 1 + LEAVE_TOL
const SCAN_DECADES = 16; // a* search: ambitions from the cap down this many decades
const SCAN_STEP = 1; // decades between scanned ambitions
const BISECT_TOL = 0.02; // decades: a* search stops when the bracket is this narrow
const MAX_REWEIGHTS = 100; // adaptive ridge: cap on reweightings
const MAX_PRUNE_PASSES = 3; // adaptive ridge: backward-elimination passes over the joins
const SUPPORT_STABLE = 3; // adaptive ridge stops after this many reweightings without a change of support
const MAX_SIGN_REFITS = 20; // shape search: refits of one support while differences still break their sign
const MAX_SHAPE_PASSES = 6; // shape search: accepted removals of extremes or inflections, at most
const SHAPE_GAIN = 1e-9; // shape search: a candidate must lower the objective by this much, relative
const MAX_LOCAL_PASSES = 30; // local moves (fitShaped's localMoves): accepted moves, at most
const LOCAL_GAIN = 1e-9; // local moves: a move must lower the objective by this much, relative
const SPARSE_TOP_FACTOR = 10; // sparse ambition: top of the range, relative to where the polynomial is optimal
const SPARSE_MIN_TOP = 1e-12; // sparse ambition: top when the polynomial matches the center (S_poly = 0)
const SPARSE_DELTA = 1e-4; // adaptive ridge: a step smaller than this (units of median h) counts as zero
const LEVEL_RISE = 0.05; // shaped bends: a straight piece rising less than this (median h) over its length is level
const POWER_TOL = 1e-7; // power penalty: reweighting stops when S falls by less than this, relative
// power penalty: cap on reweightings. ℓ₁ (q = 1) by reweighting is slow near zero differences: 160–520 on the
// examples, 100 left the fit up to 0.1 h from its limit; q ≤ 0.5 took 10–40.
const MAX_POWER_REWEIGHTS = 1000;
// power penalty: a bend θ (second difference of β') changes the fit by about θ·nseg across [xl, xr]; it counts as a
// bend in the readouts when that is at least this (units of median h)
const POWER_BEND = 1e-3;
// Shaped bends' rounding cost R = q·Σt² per bend levels off (fitShaped, shape.roundingLimit): C·(1 − e^(−R/C)) is R
// for the turns rounding is for and at most C for a turn the region forces to be sharp (a spike narrower than the bend
// length), which otherwise set a* alone and tilted the straight pieces beside it (PLAN §1.4b). It is concave in R, so
// majorize-minimize gives each of the bend's differences the weight q·e^(−R/C).
const ROUNDING_PASSES = 20; // a support's pinned refit with rounding limited: majorize-minimize passes, at most
const ROUNDING_TOL = 1e-6; // and they stop when no difference's weight moves by more than this times q
const TAPER_QUADRATURE = 32; // tapered differences: midpoint-rule points per segment for the weights' averages
const SPAN_STEPS = 4; // unsquared spans (fitTapered): span lengths per segment of the reach, from each end
// Window lengths from taper.span to taper.spanTo, at most: without a limit they are SPAN_STEPS a segment, and at 80
// segments with lengths from 2% to 50% the fit took 0.2 s and a* 3 s (26 ms and 0.3 s with 8). Several lengths
// scored no better than one on the targets (PLAN §1.4f), so a finer mean over the lengths buys nothing.
const SPAN_SIZES_MAX = 8;
const SPAN_DELTA = 1e-4; // and a span's rise is smoothed below this (units of median h)
const TRAVEL_DELTA = 1e-4; // a window's travel (fitTapered) is smoothed below this slope (median h per x range)
const SPAN_LEVEL = 1e-3; // a span that rises less than this (median h) is reported level
const SPAN_TOL = 1e-10; // reweighting stops when the smoothed S falls by less than this, relative
const MAX_SPAN_REWEIGHTS = 500;
// A span's weight on a first difference is at most this many times the pull per coefficient toward the center.
// Lower than MAX_PENALTY_RATIO: the solver's ridge on second differences is PENALTY_FLOOR times its strongest
// weight (addAmbition), and at 1e10 that ridge reached λ₂ of a feature scale of 5% of the range.
const SPAN_WEIGHT_RATIO = 1e8;
// The level knob's unit, μ = pull·L·reach/SPAN_RISE_FACTOR: a straight rise of Δ (median h) over the reach, leveled
// at its mean, moves from the center by pull·Δ²·reach/12 per unit of G, and left alone its spans cost μ·Δ/2, which
// meet at Δ = 6·μ/(pull·reach). A fit cannot step to the mean, and measured on a line in a region of constant
// width a rise of 3·μ/(pull·reach) over the reach keeps 0.48 to 0.49 of itself at a feature scale of 25% and 0.42
// to 0.43 at 10% (L from 0.5 to 2), so 3 makes L the rise that is about halved.
const SPAN_RISE_FACTOR = 3;
// Tapered differences (taperedLambdas): defaults of the taper.
export const TAPER_DEFAULTS = Object.freeze({
    // share of the x range from each end over which the weights fall to the middle's, and the longest span from an
    // end that the unsquared term counts
    reach: 0.4,
    straight: 3, // the cost of a slope change at an end, in units of its cost in the middle
    // the squared cost of a slope at an end, in units that compare with straight's whatever the reach; off: the
    // unsquared spans do its work and it gained nothing beside them (PLAN §1.4e)
    flat: 0,
    // unsquared spans (fitTapered), off at 0: the rise over the reach, in median half-widths, that is about
    // halved; a tenth of it is leveled
    level: 1,
    // unsquared spans inside the range, off at 0: how far, in median half-widths, they move the two ends of a
    // steady trend toward each other; a trend that rises less than 0.38 of it over a span of 0.2 is leveled.
    // 0.05 to 0.15 score alike on the reviewed targets and better than none by the bending share (PLAN §1.4f)
    inner: 0.1,
    span: 0.2, // the length of those spans, a share of the x range (at most half): no level stretch inside is shorter
    spanTo: 0, // with a value above span: spans of every length from span to this, the mean over the lengths
    // PROTOTYPE (PLAN §1.4g), off at 0: slope changes are charged linearly, not squared, beyond the curvature of a
    // wave of the feature scale's period and this amplitude (median half-widths), so a sharp bend costs its turn
    bend: 0,
    // PROTOTYPE (PLAN §1.4g), off at 0: every span inside (of length span) is charged the distance the fit
    // travels within it, up and down, whatever the steepness; in median half-widths, read as inner is
    travel: 0,
});
// Shaped bends (fitShaped): defaults of the costs, in units of one plain bend's cost λ per free second difference.
// toFlat is neutral: it acts only through the reweighting, where it never changed a fit (PLAN §1.4b). Extremes and
// inflections act through the shape search.
export const SHAPE_DEFAULTS = Object.freeze({
    toFlat: 1, // per difference of a bend whose flatter side has zero slope (1 when both sides are equally steep)
    extremum: 2, // added once per bend whose sides slope in opposite directions (a local maximum or minimum)
    inflection: 1, // added once per change of the bending direction (sign of the second differences)
    length: 0.05, // fraction of the x range over which a bend leaves its tangent by one median half-width
    // the most a bend's rounding costs, in plain bends times (range of the center / median half-width)², that is,
    // with R measured in the center's range (Infinity: not limited). Between the sine's tops (0.04–0.05) and the
    // narrow box's forced spike (0.3 and up, PLAN §1.4b).
    roundingLimit: 0.2,
    // how extremes are charged: 'sides' (a bend whose two sides slope in opposite directions, once per bend) or
    // 'turns' (every turn of the coefficients, coefficientTurns, wherever the bends' ends are). 'sides' charges
    // nothing for a turn inside a wide bend (the narrow box's spike in a bend of three differences; HeaviSine as one
    // bend with four extremes), which a search that reaches lower objectives uses more and more. 'turns' is a
    // prototype, not the app's setting.
    extremesBy: 'sides',
    // a prototype, off at 0: the share toward flat by the region's width. A free first difference costs λ₁·u,
    // u = (the region's half-width there / its median half-width)^−flatWidth where the region is wider than its
    // median, and 1 elsewhere. Above 0 a level stretch earns less where the region could not tell it from a
    // slope; below 0 it earns more where the region is wide, the data there having less to say for a slope
    // (widthWeights, fitShaped).
    flatWidth: 0,
});

/**
 * @typedef {object} Rows  linear functionals of the coefficients with contiguous support: row k is
 *     Σ_{r < width[k]} values[offset[k] + r]·β[first[k] + r]
 * @property {number} n           number of rows
 * @property {Int32Array} first   first coefficient of each row
 * @property {Int32Array} width   coefficients in each row
 * @property {Int32Array} offset  start of each row in values (length n + 1)
 * @property {Float64Array} values
 */

/**
 * @typedef {object} Phase2Spec
 * @property {Float64Array} [grid]  check grid, within [xl, xr]: the rows are the basis there (without rows)
 * @property {Rows} [rows]          the region's linear functionals (instead of grid)
 * @property {Float64Array} c       region center per row
 * @property {Float64Array} h       region half-width per row, > 0
 * @property {number} xl            knot range of the phase-2 basis
 * @property {number} xr
 * @property {number} nseg          segments of the phase-2 basis
 * @property {number} [deg]         degree (3)
 * @property {number} kappa         weight on the squared distance outside the region (κ)
 * @property {number} epsilon       weight on the squared distance from the center (ε > 0)
 * @property {Float64Array} [target]  what ε pulls toward, per row, inside the region (default c, its midpoint): a
 *     region that is not symmetric about its estimate (the bootstrap band) passes the estimate
 * @property {number} lambda1       weight on ‖D₁β‖²/s² (toward flat)
 * @property {number} lambda2       weight on ‖D₂β‖²/s² (toward straight)
 * @property {Float64Array} [w1]    weights on the squared first differences (adaptive ridge; 1 without)
 * @property {Float64Array} [w2]    weights on the squared second differences
 * @property {{x: ArrayLike<number>, y: ArrayLike<number>, weight: number}} [data]  the observations (x within
 *     [xl, xr], in any order) and ω ≥ 0, the weight of the least-squares term ω·(G/n)·Σ((y_i − g(x_i))/s)²;
 *     without it, or with ω = 0, the data enter through the region alone. For fitIterated and the QP: the
 *     counting penalties and the power penalty compare supports by the region's terms alone and refuse it
 * @property {import('./anchors.js').Anchors} [anchors]  points the fit passes through exactly; beyond [xl, xr] the
 *     fit is the tangent line at the nearer end (pointRows)
 */

/**
 * @typedef {object} Phase2Fit
 * @property {Float64Array} beta     coefficients (units of y)
 * @property {Float64Array} g        the rows applied to β: the fit at the grid, or its interval means (units of y)
 * @property {number} objective      S(β) (unitless)
 * @property {number} maxRatio       max_j |g_j − c_j| / h_j
 * @property {number} outside        rows (grid points) with ratio > 1
 * @property {number} ms             wall-clock time
 * @property {number} [anchorGap]    with anchors: the largest |g(x_a) − y_a| (units of y), rounding only
 * @property {number} [slopeGap]     with anchors that set a slope: the largest |g'(x_a) − slope_a| (units of y per
 *     unit of x), rounding only
 */

function prepare(spec) {
    const { grid, c, h, xl, xr, nseg } = spec;
    const deg = spec.deg ?? 3;
    if (!(spec.epsilon > 0))
        throw new RangeError('phase 2: epsilon > 0 required');
    const rows = spec.rows ?? basisRows(bsplineBasis(grid, xl, xr, nseg, deg));
    if (c.length !== rows.n || h.length !== rows.n)
        throw new RangeError('phase 2: rows, c and h differ in length');
    const sorted = Float64Array.from(h).sort();
    const s = sorted[sorted.length >> 1];
    if (!(sorted[0] > 0))
        throw new RangeError('phase 2: half-widths must be positive');
    const cs = Float64Array.from(c, v => v / s);
    const hs = Float64Array.from(h, v => v / s);
    if (spec.target && spec.target.length !== rows.n)
        throw new RangeError('phase 2: target differs in length from the rows');
    const ts = spec.target ? Float64Array.from(spec.target, v => v / s) : cs;
    const nb = nseg + deg;
    let widest = 0;
    for (let k = 0; k < rows.n; k++)
        widest = Math.max(widest, rows.width[k]);
    const W = Math.min(nb, Math.max(widest, Math.max(deg, 2) + 1));
    let anchorRows = null;
    let anchorTargets = null;
    let anchorValues = 0; // the first rows of anchorRows are values, the rest slopes
    if (spec.anchors) {
        const { x, y } = spec.anchors;
        const slope = spec.anchors.slope ?? new Float64Array(x.length).fill(NaN);
        const sloped = Array.from(x).filter((_, a) => !Number.isNaN(slope[a]));
        const k = x.length + sloped.length;
        if (k > nb - 1) {
            throw new RangeError(`phase 2: ${x.length} anchors${sloped.length ? ` and ${sloped.length} slopes`
                : ''} for ${nb} coefficients`);
        }
        const knots = { xl, xr, nseg, deg };
        anchorRows = concatRows(pointRows(x, knots), slopeRows(sloped, knots));
        anchorTargets = Float64Array.from([...y, ...Array.from(slope).filter(v => !Number.isNaN(v))], v => v / s);
        anchorValues = x.length;
    }
    return { spec, s, cs, hs, ts, rows, W, nb, anchorRows, anchorTargets, anchorValues,
        data: prepareData(spec, s, rows.n, nb, W) };
}

/**
 * The data term in units of s: the basis at the observations, y' = y/s, the weight per observation ω·G/n, and its
 * constant share of the Newton system, w·XᵀX and w·Xᵀy' (null without a data term).
 */
function prepareData(spec, s, G, nb, W) {
    if (!spec.data || spec.data.weight === 0)
        return null;
    const { x, y, weight } = spec.data;
    if (!(weight > 0 && Number.isFinite(weight)))
        throw new RangeError('phase 2: the data term\'s weight must be finite and ≥ 0');
    if (x.length === 0 || x.length !== y.length)
        throw new RangeError('phase 2: the data term needs as many x as y, and at least one');
    const rows = basisRows(bsplineBasis(x, spec.xl, spec.xr, spec.nseg, spec.deg ?? 3));
    const ys = Float64Array.from(y, v => v / s);
    const w = weight * G / x.length;
    const { A, rhs } = rowCrossProducts(rows, new Float64Array(x.length).fill(w), ys, nb, W);
    return { rows, y: ys, w, A, rhs };
}

/** The data term at scaled coefficients: w·Σ(g'(x_i) − y'_i)², 0 without one. */
function dataObjective(p, beta) {
    if (!p.data)
        return 0;
    const g = rowValues(p.data.rows, beta);
    let sum = 0;
    for (let i = 0; i < g.length; i++)
        sum += (g[i] - p.data.y[i]) ** 2;
    return p.data.w * sum;
}

/** Rows a, then rows b. */
function concatRows(a, b) {
    const n = a.n + b.n;
    const offset = new Int32Array(n + 1);
    offset.set(a.offset);
    for (let k = 0; k < b.n; k++)
        offset[a.n + k + 1] = a.offset[a.n] + b.offset[k + 1];
    const values = new Float64Array(offset[n]);
    values.set(a.values.subarray(0, a.offset[a.n]));
    values.set(b.values.subarray(0, b.offset[b.n]), a.offset[a.n]);
    return { n, first: Int32Array.from([...a.first, ...b.first]), width: Int32Array.from([...a.width, ...b.width]),
        offset, values };
}

/**
 * Solve Aβ' = r (banded, SPD) subject to the anchors' equalities, if any (the bordered solve in the header).
 * O(nb·p² + k·nb·p + k³) for k anchors.
 *
 * @returns {{beta: Float64Array, L: Float64Array, Z: Float64Array[]|null, S: Float64Array|null}}  L: Cholesky
 *     factor of A; Z: the columns A⁻¹Cᵀ; S = CA⁻¹Cᵀ (k × k, row-major), for the effective dimension
 */
function solveAnchored(p, A, rhs) {
    const L = choleskyBanded(A, p.nb, p.W);
    const beta = solveCholesky(L, p.nb, p.W, rhs);
    if (!p.anchorRows)
        return { beta, L, Z: null, S: null };
    const C = p.anchorRows;
    const k = C.n;
    const Z = [];
    for (let a = 0; a < k; a++) {
        const e = new Float64Array(p.nb);
        for (let r = 0; r < C.width[a]; r++)
            e[C.first[a] + r] = C.values[C.offset[a] + r];
        Z.push(solveCholesky(L, p.nb, p.W, e));
    }
    const CZ = Z.map(z => rowValues(C, z)); // CZ[b][a] = (C A⁻¹ Cᵀ)_ab, symmetric
    const S = new Float64Array(k * k);
    for (let a = 0; a < k; a++) {
        for (let b = 0; b < k; b++)
            S[a * k + b] = CZ[b][a];
    }
    const gap = rowValues(C, beta).map((v, a) => v - p.anchorTargets[a]);
    const lambda = solveSmall(S, k, gap);
    for (let a = 0; a < k; a++) {
        for (let i = 0; i < p.nb; i++)
            beta[i] -= Z[a][i] * lambda[a];
    }
    return { beta, L, Z, S };
}

/** Solve the k × k system Mx = b (row-major M) by Gaussian elimination with partial pivoting. O(k³). */
function solveSmall(M, k, b) {
    const a = Float64Array.from(M);
    const x = Float64Array.from(b);
    let top = 0;
    for (let i = 0; i < k; i++)
        top = Math.max(top, Math.abs(a[i * k + i]));
    for (let c = 0; c < k; c++) {
        let piv = c;
        for (let r = c + 1; r < k; r++) {
            if (Math.abs(a[r * k + c]) > Math.abs(a[piv * k + c]))
                piv = r;
        }
        if (!(Math.abs(a[piv * k + c]) > ANCHOR_PIVOT * top))
            throw new RangeError('phase 2: the anchors are too close together for the basis; use fewer anchors or '
                + 'more segments');
        if (piv !== c) {
            for (let j = 0; j < k; j++)
                [a[c * k + j], a[piv * k + j]] = [a[piv * k + j], a[c * k + j]];
            [x[c], x[piv]] = [x[piv], x[c]];
        }
        for (let r = c + 1; r < k; r++) {
            const f = a[r * k + c] / a[c * k + c];
            for (let j = c; j < k; j++)
                a[r * k + j] -= f * a[c * k + j];
            x[r] -= f * x[c];
        }
    }
    for (let c = k - 1; c >= 0; c--) {
        let v = x[c];
        for (let j = c + 1; j < k; j++)
            v -= a[c * k + j] * x[j];
        x[c] = v / a[c * k + c];
    }
    return x;
}

/**
 * The basis at its points as Rows.
 *
 * @param {import('./pspline.js').Basis} basis
 * @returns {Rows}
 */
export function basisRows(basis) {
    const bw = basis.deg + 1;
    return {
        n: basis.n,
        first: Int32Array.from(basis.first),
        width: new Int32Array(basis.n).fill(bw),
        offset: Int32Array.from({ length: basis.n + 1 }, (_, k) => k * bw),
        values: basis.values,
    };
}

/**
 * The mean of the basis rows over each interval of observations (basis at the sorted data x): the functional
 * β ↦ mean_{i∈I} g(x_i) of an Aₙ constraint. Rows of sorted x have nondecreasing first coefficients, so the
 * support of the mean is first[lo] .. first[hi] + deg. O(Σ|I|·deg) to build.
 *
 * @param {import('./pspline.js').Basis} basis  at the observations, x sorted
 * @param {{lo: number, hi: number}[]} intervals  0-based inclusive observation ranges
 * @returns {Rows}
 */
export function intervalRows(basis, intervals) {
    const bw = basis.deg + 1;
    const n = intervals.length;
    const first = new Int32Array(n);
    const width = new Int32Array(n);
    const offset = new Int32Array(n + 1);
    for (let k = 0; k < n; k++) {
        const { lo, hi } = intervals[k];
        first[k] = basis.first[lo];
        width[k] = basis.first[hi] + bw - first[k];
        offset[k + 1] = offset[k] + width[k];
    }
    const values = new Float64Array(offset[n]);
    for (let k = 0; k < n; k++) {
        const { lo, hi } = intervals[k];
        const inv = 1 / (hi - lo + 1);
        for (let i = lo; i <= hi; i++) {
            const at = offset[k] + basis.first[i] - first[k];
            for (let r = 0; r < bw; r++)
                values[at + r] += inv * basis.values[i * bw + r];
        }
    }
    return { n, first, width, offset, values };
}

/** The rows applied to β. */
function rowValues(rows, beta) {
    const g = new Float64Array(rows.n);
    for (let k = 0; k < rows.n; k++) {
        let v = 0;
        const f = rows.first[k];
        const off = rows.offset[k];
        for (let r = 0; r < rows.width[k]; r++)
            v += rows.values[off + r] * beta[f + r];
        g[k] = v;
    }
    return g;
}

/** RᵀWR (band storage of width W, which must cover the widest row) and RᵀWt. O(Σ width²). */
function rowCrossProducts(rows, w, t, nb, W) {
    const A = new Float64Array(nb * W);
    const rhs = new Float64Array(nb);
    for (let k = 0; k < rows.n; k++) {
        const f = rows.first[k];
        const off = rows.offset[k];
        for (let r = 0; r < rows.width[k]; r++) {
            const wv = w[k] * rows.values[off + r];
            rhs[f + r] += wv * t[k];
            for (let q = 0; q <= r; q++)
                A[(f + r) * W + (r - q)] += wv * rows.values[off + q];
        }
    }
    return { A, rhs };
}

/**
 * A spline with coefficients β (from a phase-2 fit) evaluated at points: within [xl, xr] the spline, beyond it the
 * tangent line at the nearer end (pointRows).
 *
 * @param {ArrayLike<number>} beta
 * @param {ArrayLike<number>} at
 * @param {{xl: number, xr: number, nseg: number, deg?: number}} knots
 * @returns {Float64Array}
 */
export function splineValues(beta, at, knots) {
    return rowValues(pointRows(at, knots), beta);
}

/**
 * The fit's value at points as Rows: the basis within [xl, xr]; beyond it the tangent line at the nearer end e,
 * g(e) + (x − e)·g'(e). For equally spaced knots (width δ) the derivative of Σβ_iN_{i,p} is
 * Σ_k (β_{k+1} − β_k)/δ · M_k, M the degree-(p − 1) basis on the same knots (de Boor's derivative formula, with
 * t_{i+p+1} − t_{i+1} = pδ; the 0-based M_k is the 1-based N_{k+1,p−1}). A tangent row spans the end's p + 1
 * coefficients (p + 2 at most).
 *
 * @param {ArrayLike<number>} at
 * @param {{xl: number, xr: number, nseg: number, deg?: number}} knots  deg ≥ 1 for points beyond the range
 * @returns {Rows}
 */
export function pointRows(at, { xl, xr, nseg, deg = 3 }) {
    const n = at.length;
    const tol = 1e-12 * (xr - xl); // pspline.js RANGE_TOL: points this close to an end are on it
    const inside = Array.from(at, v => v >= xl - tol && v <= xr + tol);
    if (inside.every(Boolean))
        return basisRows(bsplineBasis(at, xl, xr, nseg, deg));
    if (deg < 1)
        throw new RangeError('pointRows: a degree-0 spline has no tangent beyond its range');
    const dx = (xr - xl) / nseg;
    const value = basisRows(bsplineBasis(Array.from(at, (v, i) => (inside[i] ? v : v < xl ? xl : xr)), xl, xr,
        nseg, deg));
    const slope = bsplineBasis(Array.from(at, v => (v < xl ? xl : xr)), xl, xr, nseg, deg - 1);
    const first = new Int32Array(n);
    const width = new Int32Array(n);
    const offset = new Int32Array(n + 1);
    const parts = [];
    for (let i = 0; i < n; i++) {
        const f = value.first[i];
        const v = value.values.subarray(value.offset[i], value.offset[i + 1]);
        if (inside[i]) {
            first[i] = f;
            parts.push(v);
        }
        else {
            const m = slope.first[i];
            const lo = Math.min(f, m);
            const coef = new Float64Array(Math.max(f + deg, m + deg) - lo + 1);
            for (let r = 0; r <= deg; r++)
                coef[f - lo + r] += v[r];
            const reach = at[i] - (at[i] < xl ? xl : xr);
            for (let r = 0; r < deg; r++) {
                const w = reach * slope.values[i * deg + r] / dx;
                coef[m - lo + r] -= w;
                coef[m - lo + r + 1] += w;
            }
            first[i] = lo;
            parts.push(coef);
        }
        width[i] = parts[i].length;
        offset[i + 1] = offset[i] + width[i];
    }
    const values = new Float64Array(offset[n]);
    parts.forEach((v, i) => values.set(v, offset[i]));
    return { n, first, width, offset, values };
}

function addAmbition(A, p) {
    const { lambda1, lambda2, w1, w2 } = p.spec;
    addDifferencePenalty(A, p.nb, p.W, 2, PENALTY_FLOOR * strongestPenalty(p));
    if (lambda1 > 0)
        addWeightedDifferences(A, p.nb, p.W, 1, lambda1, w1);
    if (lambda2 > 0)
        addWeightedDifferences(A, p.nb, p.W, 2, lambda2, w2);
}

/**
 * The largest weight on any squared difference, λ_d·max w, or the pull per coefficient toward the center (and the
 * data, with a data term), (ε + ω)·G/nb, if larger.
 */
function strongestPenalty(p) {
    const { lambda1, lambda2, w1, w2, epsilon } = p.spec;
    const top = (lambda, w) => (lambda > 0 ? lambda * (w ? w.reduce((a, v) => Math.max(a, v), 0) : 1) : 0);
    const pull = epsilon + (p.data ? p.spec.data.weight : 0);
    return Math.max(pull * p.rows.n / p.nb, top(lambda1, w1), top(lambda2, w2));
}

/** λ·DᵀΩD into A, Ω = diag(w) (one weight per difference), or λ·DᵀD without w. */
function addWeightedDifferences(A, nb, W, d, lambda, w) {
    if (!w) {
        addDifferencePenalty(A, nb, W, d, lambda);
        return;
    }
    const c = differenceCoefficients(d);
    for (let r = 0; r + d < nb; r++) {
        const scale = lambda * w[r];
        for (let i = 0; i <= d; i++) {
            for (let j = 0; j <= i; j++)
                A[(r + i) * W + (i - j)] += scale * c[i] * c[j];
        }
    }
}

function bandedQuadratic(M, N, W, v) {
    let q = 0;
    for (let i = 0; i < N; i++) {
        q += M[i * W] * v[i] * v[i];
        for (let k = 1; k <= Math.min(i, W - 1); k++)
            q += 2 * M[i * W + k] * v[i] * v[i - k];
    }
    return q;
}

/** S at scaled coefficients β' (grid values g' already computed). */
function objective(p, beta, g) {
    const { kappa, epsilon } = p.spec;
    let sum = 0;
    for (let j = 0; j < g.length; j++) {
        const lo = p.cs[j] - p.hs[j];
        const hi = p.cs[j] + p.hs[j];
        const out = g[j] > hi ? g[j] - hi : g[j] < lo ? lo - g[j] : 0;
        sum += (kappa * out * out + epsilon * (g[j] - p.ts[j]) ** 2) / (p.hs[j] * p.hs[j]);
    }
    const P = new Float64Array(p.nb * p.W);
    addAmbition(P, p);
    return sum + dataObjective(p, beta) + bandedQuadratic(P, p.nb, p.W, beta);
}

function finish(p, betaScaled, start) {
    const gs = rowValues(p.rows, betaScaled);
    const check = checkRegion(gs, p.cs, p.hs);
    const fit = {
        beta: betaScaled.map(v => v * p.s),
        g: gs.map(v => v * p.s),
        objective: objective(p, betaScaled, gs),
        maxRatio: check.maxRatio,
        outside: check.outside,
        ms: performance.now() - start,
    };
    if (p.anchorRows) {
        const at = rowValues(p.anchorRows, betaScaled);
        const miss = (from, to) => {
            let m = 0;
            for (let a = from; a < to; a++)
                m = Math.max(m, Math.abs(at[a] - p.anchorTargets[a]) * p.s);
            return m;
        };
        fit.anchorGap = miss(0, p.anchorValues);
        if (at.length > p.anchorValues)
            fit.slopeGap = miss(p.anchorValues, at.length);
    }
    return fit;
}

/**
 * The phase-2 objective S at coefficients β (units of y), for checking a solver's result.
 *
 * @param {Phase2Spec} spec
 * @param {ArrayLike<number>} beta
 * @returns {number}  unitless
 */
export function phase2Objective(spec, beta) {
    const p = prepare(spec);
    const scaled = Float64Array.from(beta, v => v / p.s);
    return objective(p, scaled, rowValues(p.rows, scaled));
}

/**
 * Largest |g − c|/h and the number of points where it exceeds 1.
 *
 * @param {ArrayLike<number>} g
 * @param {ArrayLike<number>} c
 * @param {ArrayLike<number>} h
 * @returns {{maxRatio: number, outside: number}}
 */
export function checkRegion(g, c, h) {
    let maxRatio = 0;
    let outside = 0;
    for (let j = 0; j < g.length; j++) {
        const r = Math.abs(g[j] - c[j]) / h[j];
        maxRatio = Math.max(maxRatio, r);
        if (r > 1 + CHECK_TOL)
            outside++;
    }
    return { maxRatio, outside };
}

/**
 * Phase-2 fit by iterated weights: a semismooth Newton method. Each iteration fixes which grid points are outside
 * and solves the resulting banded penalized least squares (one Cholesky, O(G·deg² + K·p²)). That solve is the
 * Newton step for S at the current fit; if it keeps the same points outside, it is the exact minimizer. Otherwise
 * the fit moves along the step to the minimum of S on that line (exact line search, bisection on the derivative,
 * O(G) per probe), so S decreases strictly and the sets cannot cycle; undamped, they did (Blocks in the phase-0
 * risk check).
 *
 * @param {Phase2Spec} spec
 * @param {{maxIterations?: number, lineSearch?: boolean, side?: Int8Array}} [opts]  lineSearch: false takes every
 *     full step (the undamped iteration, kept for comparison; it can cycle); side: starting guess of which grid
 *     points are above (+1) or below (−1) the region, e.g. a previous fit's (all inside without it)
 * @returns {Phase2Fit & {ed: number, iterations: number, converged: boolean, damped: number, side: Int8Array}}
 *     ed: effective dimension; iterations: Newton solves; damped: steps shortened by the line search; side: which
 *     grid points end above (+1) or below (−1) the region
 */
export function fitIterated(spec, opts = {}) {
    const start = performance.now();
    const p = prepare(spec);
    const maxIterations = opts.maxIterations ?? MAX_ITERATIONS;
    const useLineSearch = opts.lineSearch ?? true;
    const G = p.rows.n;
    const P = new Float64Array(p.nb * p.W);
    addAmbition(P, p);
    let side = opts.side ? Int8Array.from(opts.side) : new Int8Array(G); // +1 above u, −1 below l, 0 inside
    let beta = null;
    let g = null;
    let iterations = 0;
    let damped = 0;
    let converged = false;
    while (iterations < maxIterations) {
        iterations++;
        const { A, rhs } = newtonSystem(p, side);
        const betaN = solveAnchored(p, A, rhs).beta;
        const gN = rowValues(p.rows, betaN);
        const sideN = sidesOf(gN, p);
        if (sameSides(sideN, side)) {
            beta = betaN;
            g = gN;
            converged = true;
            break;
        }
        if (beta === null) {
            beta = betaN;
            g = gN;
        }
        else {
            const t = useLineSearch ? lineSearch(p, P, beta, g, betaN, gN) : 1;
            if (t === 0)
                break; // no descent along the Newton step: only possible through rounding
            if (t < 1)
                damped++;
            for (let k = 0; k < p.nb; k++)
                beta[k] += t * (betaN[k] - beta[k]);
            for (let j = 0; j < G; j++)
                g[j] += t * (gN[j] - g[j]);
        }
        side = sidesOf(g, p);
    }
    const finalSide = sidesOf(g, p);
    const ed = effectiveDimension(p, finalSide, P);
    return { ...finish(p, beta, start), ed, iterations, converged, damped, side: finalSide };
}

/**
 * The Newton system for fixed sides: (BᵀVB + P)β' = BᵀVt, with weight v_j = (ε + κ_j)/h'_j² and target
 * t_j = (ε c'_j + κ_j e_j)/(ε + κ_j), where κ_j = κ and e_j the violated edge for a point outside, κ_j = 0 inside.
 * A data term adds w·XᵀX and w·Xᵀy', whatever the sides.
 */
function newtonSystem(p, side) {
    const { kappa, epsilon } = p.spec;
    const G = p.rows.n;
    const weight = new Float64Array(G);
    const target = new Float64Array(G);
    for (let j = 0; j < G; j++) {
        const h2 = p.hs[j] * p.hs[j];
        const k = side[j] !== 0 ? kappa : 0;
        const edge = p.cs[j] + side[j] * p.hs[j];
        weight[j] = (epsilon + k) / h2;
        target[j] = (epsilon * p.ts[j] + k * edge) / (epsilon + k);
    }
    const { A, rhs } = rowCrossProducts(p.rows, weight, target, p.nb, p.W);
    if (p.data) {
        for (let i = 0; i < A.length; i++)
            A[i] += p.data.A[i];
        for (let k = 0; k < p.nb; k++)
            rhs[k] += p.data.rhs[k];
    }
    addAmbition(A, p);
    return { A, rhs };
}

/**
 * Effective dimension of the fit, trace of the hat matrix of the final Newton system:
 * tr((BᵀVB + P)⁻¹BᵀVB) = K − tr(A⁻¹P), from the band of A⁻¹ (P lies within it). Between the order of the
 * ambition penalty (a line: 2) and K (no ambition). With fixed sides the fit is linear in the targets, so this is
 * the usual count of parameters spent; the sides themselves depend on the region, which it does not count.
 *
 * With k anchors the fit is β = M A⁻¹ BᵀVt + const, M = I − ZS⁻¹C (Z = A⁻¹Cᵀ, S = CZ), so the trace is
 * tr(M A⁻¹(A − P)) = (K − k) − tr(A⁻¹P) + tr(S⁻¹ZᵀPZ): each anchor spends one parameter (a line through one
 * anchor: 1).
 */
function effectiveDimension(p, side, P) {
    const { A, rhs } = newtonSystem(p, side);
    const { L, Z, S } = solveAnchored(p, A, rhs);
    const inv = bandedInverse(L, p.nb, p.W);
    let trace = 0;
    for (let i = 0; i < p.nb; i++) {
        trace += inv[i * p.W] * P[i * p.W];
        for (let k = 1; k <= Math.min(i, p.W - 1); k++)
            trace += 2 * inv[i * p.W + k] * P[i * p.W + k];
    }
    if (!Z)
        return p.nb - trace;
    const k = Z.length;
    const ZPZ = new Float64Array(k * k);
    for (let a = 0; a < k; a++) {
        for (let b = 0; b < k; b++)
            ZPZ[a * k + b] = bandedBilinear(P, p.nb, p.W, Z[a], Z[b]);
    }
    // tr(S⁻¹·ZᵀPZ), column by column
    let correction = 0;
    for (let b = 0; b < k; b++) {
        const col = solveSmall(S, k, Float64Array.from({ length: k }, (_, a) => ZPZ[a * k + b]));
        correction += col[b];
    }
    return p.nb - k - trace + correction;
}

const LINE_SEARCH_STEPS = 50; // bisection halvings: step length to 2⁻⁵⁰

function sidesOf(g, p) {
    const side = new Int8Array(g.length);
    for (let j = 0; j < g.length; j++)
        side[j] = g[j] > p.cs[j] + p.hs[j] ? 1 : g[j] < p.cs[j] - p.hs[j] ? -1 : 0;
    return side;
}

function sameSides(a, b) {
    for (let j = 0; j < a.length; j++) {
        if (a[j] !== b[j])
            return false;
    }
    return true;
}

/** uᵀMv for a banded symmetric M. */
function bandedBilinear(M, N, W, u, v) {
    let q = 0;
    for (let i = 0; i < N; i++) {
        q += M[i * W] * u[i] * v[i];
        for (let k = 1; k <= Math.min(i, W - 1); k++)
            q += M[i * W + k] * (u[i] * v[i - k] + u[i - k] * v[i]);
    }
    return q;
}

/**
 * The t ∈ [0, 1] minimizing φ(t) = S(β + t·d), d = βN − β. φ is convex and piecewise quadratic, so its derivative
 * φ'(t) = Σ_j 2[κ·r_j(t) + ε(g_j(t) − c_j)]·gd_j/h_j² + 2(βᵀPd + t·dᵀPd), with r_j the signed distance outside,
 * is nondecreasing and bisection finds its zero. A data term adds 2w·Σ_i (g(x_i) − y_i + t·gd_i)·gd_i, linear in t.
 */
function lineSearch(p, P, beta, g, betaN, gN) {
    const { kappa, epsilon } = p.spec;
    const d = Float64Array.from(betaN, (v, k) => v - beta[k]);
    const gd = Float64Array.from(gN, (v, j) => v - g[j]);
    const bPd = bandedBilinear(P, p.nb, p.W, beta, d);
    const dPd = bandedBilinear(P, p.nb, p.W, d, d);
    let dataLinear = 0;
    let dataQuadratic = 0;
    if (p.data) {
        const at = rowValues(p.data.rows, beta);
        const along = rowValues(p.data.rows, d);
        for (let i = 0; i < at.length; i++) {
            dataLinear += p.data.w * (at[i] - p.data.y[i]) * along[i];
            dataQuadratic += p.data.w * along[i] * along[i];
        }
    }
    const slope = t => {
        let s = 2 * (bPd + dataLinear + t * (dPd + dataQuadratic));
        for (let j = 0; j < g.length; j++) {
            const gj = g[j] + t * gd[j];
            const hi = p.cs[j] + p.hs[j];
            const lo = p.cs[j] - p.hs[j];
            const r = gj > hi ? gj - hi : gj < lo ? gj - lo : 0;
            s += 2 * (kappa * r + epsilon * (gj - p.ts[j])) * gd[j] / (p.hs[j] * p.hs[j]);
        }
        return s;
    };
    if (slope(1) <= 0)
        return 1;
    if (slope(0) >= 0)
        return 0;
    let a = 0;
    let b = 1;
    for (let i = 0; i < LINE_SEARCH_STEPS; i++) {
        const m = (a + b) / 2;
        if (slope(m) > 0)
            b = m;
        else
            a = m;
    }
    return (a + b) / 2;
}

/**
 * The phase-2 objective as HiGHS ModelData (a convex QP; HiGHS minimizes c'x + ½x'Qx + offset). Columns: the K
 * scaled coefficients β', then (soft region) one slack per grid point. Pure: builds arrays only.
 *
 * @param {Phase2Spec} spec
 * @param {{hard?: boolean}} [opts]  hard: the region as constraints, no slacks
 * @returns {{model: object, scale: number, nb: number}}  scale s: β = s·β'
 */
export function buildQP(spec, opts = {}) {
    const p = prepare(spec);
    const hard = opts.hard ?? false;
    const { kappa, epsilon } = spec;
    const { rows, nb, W, cs, hs, ts } = p;
    const G = rows.n;
    const numCols = hard ? nb : nb + G;
    const invH2 = Float64Array.from(hs, v => 1 / (v * v));
    const { A, rhs } = rowCrossProducts(rows, invH2, ts, nb, W);
    for (let i = 0; i < A.length; i++)
        A[i] = epsilon * A[i] + (p.data ? p.data.A[i] : 0);
    addAmbition(A, p);

    // Hessian Q = 2·(εBᵀH'B + P) on β' (plus the data term's 2w·XᵀX), 2κ/h'² on the slacks; lower triangle by columns
    const starts = new Int32Array(numCols + 1);
    const indices = [];
    const values = [];
    for (let j = 0; j < nb; j++) {
        starts[j] = indices.length;
        for (let k = 0; k < W && j + k < nb; k++) {
            const v = A[(j + k) * W + k];
            if (v !== 0) {
                indices.push(j + k);
                values.push(2 * v);
            }
        }
    }
    if (!hard) {
        for (let j = 0; j < G; j++) {
            starts[nb + j] = indices.length;
            indices.push(nb + j);
            values.push(2 * kappa * invH2[j]);
        }
    }
    starts[numCols] = indices.length;

    const colCost = new Float64Array(numCols);
    for (let k = 0; k < nb; k++)
        colCost[k] = -2 * (epsilon * rhs[k] + (p.data ? p.data.rhs[k] : 0));
    let offset = 0;
    if (p.data)
        offset = p.data.w * p.data.y.reduce((a, v) => a + v * v, 0);
    for (let j = 0; j < G; j++)
        offset += epsilon * ts[j] * ts[j] * invH2[j];

    // rows: l'_j ≤ (Bβ')_j (+ t_j) ≤ u'_j
    const rowStarts = new Int32Array(G + 1);
    const rowIndices = new Int32Array(rows.offset[G] + (hard ? 0 : G));
    const rowEntries = new Float64Array(rowIndices.length);
    let e = 0;
    for (let j = 0; j < G; j++) {
        rowStarts[j] = e;
        for (let r = 0; r < rows.width[j]; r++) {
            rowIndices[e] = rows.first[j] + r;
            rowEntries[e] = rows.values[rows.offset[j] + r];
            e++;
        }
        if (!hard) {
            rowIndices[e] = nb + j;
            rowEntries[e] = 1;
            e++;
        }
    }
    rowStarts[G] = e;
    const rowLower = Float64Array.from(cs, (v, j) => v - hs[j]);
    const rowUpper = Float64Array.from(cs, (v, j) => v + hs[j]);
    let numRows = G;
    let starts2 = rowStarts;
    let indices2 = rowIndices;
    let entries2 = rowEntries;
    let lower2 = rowLower;
    let upper2 = rowUpper;
    if (p.anchorRows) {
        // anchors: equality rows (C β')_a = y_a / s after the region's
        const C = p.anchorRows;
        numRows = G + C.n;
        starts2 = new Int32Array(numRows + 1);
        starts2.set(rowStarts);
        indices2 = new Int32Array(e + C.offset[C.n]);
        indices2.set(rowIndices);
        entries2 = new Float64Array(indices2.length);
        entries2.set(rowEntries);
        for (let a = 0; a < C.n; a++) {
            for (let r = 0; r < C.width[a]; r++) {
                indices2[e] = C.first[a] + r;
                entries2[e] = C.values[C.offset[a] + r];
                e++;
            }
            starts2[G + a + 1] = e;
        }
        lower2 = new Float64Array(numRows);
        lower2.set(rowLower);
        lower2.set(p.anchorTargets, G);
        upper2 = Float64Array.from(lower2);
        upper2.set(rowUpper);
    }

    const model = {
        numCols,
        numRows,
        offset,
        colCost,
        colLower: new Float64Array(numCols).fill(-Infinity),
        colUpper: new Float64Array(numCols).fill(Infinity),
        rowLower: lower2,
        rowUpper: upper2,
        matrix: { format: 'csr', numRows, numCols, starts: starts2, indices: indices2, values: entries2 },
        hessian: { format: 'triangular', dimension: numCols, starts, indices: Int32Array.from(indices),
            values: Float64Array.from(values) },
    };
    return { model, scale: p.s, nb };
}

/**
 * Turn a QP solution (from solveModel here or in the worker) into a phase-2 fit.
 *
 * @param {Phase2Spec} spec
 * @param {{status: string, x: Float64Array|null, ms: number}} solution
 * @returns {(Phase2Fit & {status: string})|{status: string, ms: number}}  without a fit unless optimal
 */
export function qpResult(spec, solution) {
    if (!solution.x)
        return { status: solution.status, ms: solution.ms };
    const p = prepare(spec);
    const fit = finish(p, solution.x.slice(0, p.nb), performance.now());
    return { ...fit, status: solution.status, ms: solution.ms };
}

/**
 * λ₁ and λ₂ for an ambition a and a share θ of it toward flat (PLAN open question 1). With x mapped to [0, 1] and
 * y in units of s, a difference of order d over K = nseg + 3 equally spaced coefficients approximates
 * δ^d·g⁽ᵈ⁾ with δ = 1/nseg, so ‖D_dβ'‖² ≈ nseg^(1−2d)·∫g'⁽ᵈ⁾², and the region terms, summed over G grid points,
 * ≈ G·∫(…). Scaling λ_d by G·nseg^(2d−1) turns S/G into the functional
 *
 *     κ∫dist²/h² + ε∫((g − c)/h)² + a·θ·∫g'² + a·(1 − θ)·∫g''²
 *
 * on [0, 1], so a means the same whatever the number of segments, the check-grid density and the units of x and
 * y (the integrals are in grid-point measure, which follows the data where the data are dense).
 *
 * @param {{ambition: number, flat?: number, G: number, nseg: number}} opts  ambition a ≥ 0; flat θ ∈ [0, 1]
 *     (0: toward straight only); G grid points; nseg segments of the phase-2 basis
 * @returns {{lambda1: number, lambda2: number}}
 */
export function ambitionLambdas({ ambition, flat = 0, G, nseg }) {
    return {
        lambda1: ambition * flat * G * nseg,
        lambda2: ambition * (1 - flat) * G * nseg ** 3,
    };
}

/**
 * Tapered differences (PLAN §1.4d): the quadratic ambition with weights that depend on the place, firmer toward
 * the two ends of the x range, where a region is widest and a spline freest. With ρ(x) = (1 − e(x)/reach)₊, e the
 * distance to the nearer end as a share of the range (1 at an end, 0 from reach inward), S/G gains
 *
 *     a·∫(1 + (E − 1)·ρ)·g''²  +  a·F/reach²·∫ρ·g'²
 *
 * on [0, 1]: slope changes cost a in the middle and E·a at the ends, and a slope costs only within reach of an
 * end. The linear ramp ρ is what a penalty for each span that starts at an end adds up to: Σ_m φ·‖D₁β over the
 * first m coefficients‖² charges a first difference once for every span that holds it, so with equal φ its weight
 * falls linearly from the end to the longest span's. Squared, such spans shrink the slope at an end and make no
 * piece exactly level. Dividing by reach² makes F compare with E whatever the reach: a rise of Δ carried
 * straight to the end costs F·Δ²/(2·reach³), and leveling it off within the reach by a constant g'' costs
 * 4·Δ²/reach³ at E = 1.
 *
 * The weights are ρ averaged over where each difference acts. The d-th derivative of the spline is
 * Σ_r (Δ^dβ)_r·N_r(x)/step^d with N_r the B-splines of degree deg − d on the same knots, so ∫ρ·g⁽ᵈ⁾² is about
 * step^(1−2d)·Σ_r ρ̄_r·(Δ^dβ)_r² with ρ̄_r = ∫ρ·N_r/step over [x_l, x_r] (lumped, as a P-spline's penalty is). The
 * outermost differences act mostly beyond the ends (a sixth of the first one's N_r lies inside), and ρ at their
 * middles counted them in full: with a reach of 0.15 that charged the ends 67% more at 20 segments than the
 * integral and 17% more at 80, and a line's fit moved by 0.22 h between the two. Inside, where ρ is linear over
 * N_r, ρ̄_r is ρ at its middle, x_l + (r + d/2 − (deg − 1)/2)·step. The middle's own weight on slope changes
 * stays 1 at every difference, the ordinary P-spline penalty.
 *
 * @param {{ambition: number, G: number, nseg: number, deg?: number, taper?: {reach?: number, straight?: number,
 *     flat?: number}}} opts  ambition a ≥ 0; taper: reach ∈ [0, 0.5] (share of the x range; 0: no taper),
 *     straight E > 0 (the cost of a slope change at an end, in the middle's), flat F ≥ 0 (TAPER_DEFAULTS); the
 *     taper's other fields (fitTapered's) are checked here too
 * @returns {{lambda1: number, lambda2: number, w1: Float64Array|undefined, w2: Float64Array}}  for a Phase2Spec;
 *     w1 and w2 are ρ̄ and 1 + (E − 1)·ρ̄ at the differences
 */
export function taperedLambdas({ ambition, G, nseg, deg = 3, taper = {} }) {
    const { reach, straight, flat, level, inner, span, spanTo, bend, travel } = { ...TAPER_DEFAULTS, ...taper };
    if (!(bend >= 0 && Number.isFinite(bend) && travel >= 0 && Number.isFinite(travel)))
        throw new RangeError('tapered differences: bend ≥ 0 and travel ≥ 0 required');
    if (!(reach >= 0 && reach <= 0.5 && straight > 0 && Number.isFinite(straight) && flat >= 0
        && Number.isFinite(flat) && level >= 0 && Number.isFinite(level)))
        throw new RangeError('tapered differences: reach in [0, 0.5], straight > 0, flat ≥ 0 and level ≥ 0 required');
    if (!(inner >= 0 && Number.isFinite(inner) && span > 0 && span <= 0.5 && spanTo >= 0 && spanTo <= 0.5))
        throw new RangeError('tapered differences: inner ≥ 0, span in (0, 0.5] and spanTo in [0, 0.5] required');
    // ρ̄_r by the midpoint rule, TAPER_QUADRATURE points a segment (to about 1e-4)
    const ramp = d => {
        const m = nseg * TAPER_QUADRATURE;
        const at = Float64Array.from({ length: m }, (_, j) => (j + 0.5) / m);
        const basis = bsplineBasis(at, 0, 1, nseg, deg - d);
        const mean = new Float64Array(nseg + deg - d);
        if (!(reach > 0))
            return mean;
        for (let j = 0; j < m; j++) {
            const rho = Math.max(0, 1 - Math.min(at[j], 1 - at[j]) / reach) / TAPER_QUADRATURE;
            for (let r = 0; r <= deg - d; r++)
                mean[basis.first[j] + r] += rho * basis.values[j * (deg - d + 1) + r];
        }
        return mean;
    };
    const toFlat = reach > 0 && flat > 0;
    return {
        lambda1: toFlat ? ambition * flat * G * nseg / (reach * reach) : 0,
        lambda2: ambition * G * nseg ** 3,
        w1: toFlat ? ramp(1) : undefined,
        w2: ramp(2).map(v => 1 + (straight - 1) * v),
    };
}

/**
 * The ambition at which squared second differences halve a sine of a given period: tapered differences' knob,
 * a feature scale as the band's λ has one (thumb.js scaleLambda). Inside the region, where the half-width is the
 * median, S/G is pull·∫(g − t)² + a·∫g''² on [0, 1] (pull: ε, plus ω when the target is also the data's), which
 * passes a sine of period T with the gain 1/(1 + (a/pull)·(2π/T)⁴): a half at a = pull·(T/2π)⁴. The region's
 * edges, the taper and a half-width that varies all move the fit from that, so it is a scale to read the knob by,
 * not a promise about the fit.
 *
 * @param {number} scale  T > 0, a share of the x range
 * @param {number} pull   ε + ω
 * @returns {number}
 */
export function scaleAmbition(scale, pull) {
    return pull * (scale / (2 * Math.PI)) ** 4;
}

/**
 * The largest ambition tapered differences compute reliably: maxAmbition's rule with the weights in, the largest
 * λ_d·w_r at most MAX_PENALTY_RATIO times the pull per coefficient toward the center and the data, (ε + ω)·G/nb.
 *
 * @param {Phase2Spec & {taper?: object}} spec  its λ₁, λ₂, w1 and w2 are ignored
 * @returns {number}
 */
export function taperedMaxAmbition(spec) {
    const nb = spec.nseg + (spec.deg ?? 3);
    const unit = taperedLambdas({ ambition: 1, G: 1, nseg: spec.nseg, deg: spec.deg, taper: spec.taper });
    const top = (lambda, w) => (lambda > 0 ? lambda * w.reduce((a, v) => Math.max(a, v), 0) : 0);
    const perUnit = Math.max(top(unit.lambda1, unit.w1), top(unit.lambda2, unit.w2)); // λ_d·w / (a·G)
    return MAX_PENALTY_RATIO * (spec.epsilon + (spec.data?.weight ?? 0)) / (nb * perUnit);
}

/**
 * ω(t) for each t of a sorted list in [0, 1]: ω_r(t) = ∫₀ᵗ N_r/step, the part below t of the B-spline of degree
 * deg − 1 that carries the r-th first difference, by the midpoint rule on TAPER_QUADRATURE cells a segment, a
 * cell that t cuts counted by its share. Σ_r ω_r(t) = t·nseg exactly.
 */
function sharesBelow(nseg, deg, ts) {
    const m = nseg * TAPER_QUADRATURE;
    const at = Float64Array.from({ length: m }, (_, j) => (j + 0.5) / m);
    const basis = bsplineBasis(at, 0, 1, nseg, deg - 1);
    const addCell = (into, j, share) => {
        for (let r = 0; r < deg; r++)
            into[basis.first[j] + r] += share * basis.values[j * deg + r] / TAPER_QUADRATURE;
    };
    const whole = new Float64Array(nseg + deg - 1); // ω over the cells that lie below t
    let cells = 0;
    return ts.map(t => {
        while (cells + 1 <= t * m) {
            addCell(whole, cells, 1);
            cells++;
        }
        const omega = whole.slice();
        if (cells < m && t * m > cells)
            addCell(omega, cells, t * m - cells);
        return omega;
    });
}

/**
 * A span [a, b] of the x range (shares) for fitTapered's unsquared terms: the weights v on the first differences
 * from `first` on with Σ v_r·(Δβ')_r² ≈ (b − a)·∫ₐᵇ g'², the square of the span's rise (its root-mean-square
 * slope times its length; |g(b) − g(a)| where the slope is constant). As in taperedLambdas, ∫ₐᵇ g'² is lumped:
 * nseg·Σ_r (ω_r(b) − ω_r(a))·(Δβ')_r², so a span counts each difference by the share of its B-spline inside the
 * span, whatever the number of segments. The weights are positive on every difference whose B-spline reaches
 * into the span, so its rise is zero only where the spline is level on the whole of it.
 */
function spanGroup(a, b, below, above, nseg, each) {
    let first = 0;
    while (first < above.length - 1 && !(above[first] - below[first] > 0))
        first++;
    let last = above.length - 1;
    while (last > first && !(above[last] - below[last] > 0))
        last--;
    const weights = new Float64Array(last - first + 1);
    for (let r = first; r <= last; r++)
        weights[r - first] = Math.max(0, above[r] - below[r]) * (b - a) * nseg;
    return { a, b, first, weights, each };
}

/**
 * fitTapered's unsquared terms for a spec, or null without one: the spans (spanGroup), each with its cost per
 * unit of rise, the ones from the left end first (ends of them at each end, shortest first), then the right
 * end's, then the windows inside; rises(β), every span's rise at coefficients β in units of y, in median
 * half-widths; cap, the most a first difference's weight gains from them.
 *
 * From an end: lengths t_k = reach·k/ends, each at μ·G/ends, so that their sum is the mean over t. Inside: for
 * each length s the windows start at u_i = i·(1 − s)/n, i = 0..n, which mirror each other, and each costs
 * ν·G/(sizes·(n + 1)), the mean over the positions and the lengths.
 */
function spanTerm(spec) {
    const { level, reach, inner, span, spanTo, travel } = { ...TAPER_DEFAULTS, ...spec.taper };
    const fromEnds = level > 0 && reach > 0;
    if (!fromEnds && !(inner > 0) && !(travel > 0))
        return null;
    const deg = spec.deg ?? 3;
    const { nseg } = spec;
    const { s, nb } = prepare(spec);
    const G = spec.c.length;
    const pull = spec.epsilon + (spec.data?.weight ?? 0);
    const ends = fromEnds ? Math.max(1, Math.ceil(reach * nseg * SPAN_STEPS)) : 0;
    const windows = []; // [a, b, cost]
    if (inner > 0) {
        const longest = Math.max(span, spanTo);
        const sizes = Math.min(SPAN_SIZES_MAX, 1 + Math.ceil((longest - span) * nseg * SPAN_STEPS));
        const nu = 2 * pull * inner * (1 - span);
        for (let j = 0; j < sizes; j++) {
            const size = sizes > 1 ? span + (longest - span) * j / (sizes - 1) : span;
            const n = Math.ceil((1 - size) * nseg * SPAN_STEPS);
            for (let i = 0; i <= n; i++) {
                const a = n > 0 ? (1 - size) * i / n : 0;
                windows.push([a, a + size, nu * G / (sizes * (n + 1))]);
            }
        }
    }
    const paths = []; // [a, b, cost]: the windows charged their travel
    if (travel > 0) {
        const n = Math.ceil((1 - span) * nseg * SPAN_STEPS);
        for (let i = 0; i <= n; i++) {
            const a = n > 0 ? (1 - span) * i / n : 0;
            paths.push([a, a + span, 2 * pull * travel * (1 - span) * G / (n + 1)]);
        }
    }
    const lengths = Array.from({ length: ends }, (_, k) => reach * (k + 1) / ends);
    const cuts = [...new Set([0, ...lengths, ...[...windows, ...paths].flatMap(([a, b]) => [a, Math.min(b, 1)])])]
        .sort((u, v) => u - v);
    const shares = new Map(sharesBelow(nseg, deg, cuts).map((omega, k) => [cuts[k], omega]));
    const none = shares.get(0);
    const endCost = fromEnds ? pull * G * level * reach / (SPAN_RISE_FACTOR * ends) : 0;
    const left = lengths.map(t => spanGroup(0, t, none, shares.get(t), nseg, endCost));
    // the right end's spans mirror the left's: difference r ↔ nd − 1 − r
    const right = left.map(({ b, first, weights }) => ({ a: 1 - b, b: 1, each: endCost,
        first: none.length - first - weights.length, weights: weights.slice().reverse() }));
    const groups = [...left, ...right,
        ...windows.map(([a, b, cost]) => spanGroup(a, b, shares.get(a), shares.get(Math.min(b, 1)), nseg, cost))];
    const rises = beta => {
        const d = differences(Float64Array.from(beta, v => v / s), 1);
        return groups.map(({ first, weights }) => {
            let q = 0;
            for (let r = 0; r < weights.length; r++)
                q += weights[r] * d[first + r] * d[first + r];
            return Math.sqrt(q);
        });
    };
    // a window's travel is ∫|g'| over it, lumped as the rises are: Σ_r (ω_r(b) − ω_r(a))·|(Δβ')_r|, a spanGroup's
    // weights without its (b − a)·nseg. The windows' costs add up to one cost per unit of each |Δβ'|.
    const tracks = paths.map(([a, b, cost]) => {
        const { first, weights } = spanGroup(a, b, shares.get(a), shares.get(Math.min(b, 1)), nseg, cost);
        return { a, b, first, each: cost, shares: weights.map(v => v / ((b - a) * nseg)) };
    });
    const perDifference = new Float64Array(none.length);
    for (const { first, shares: inside, each } of tracks) {
        for (let r = 0; r < inside.length; r++)
            perDifference[first + r] += each * inside[r];
    }
    const travels = beta => {
        const d = differences(Float64Array.from(beta, v => v / s), 1);
        return tracks.map(({ first, shares: inside }) => inside.reduce((a, v, r) => a + v * Math.abs(d[first + r]), 0));
    };
    return { groups, ends, rises, cap: SPAN_WEIGHT_RATIO * pull * G / nb, tracks, perDifference, travels, scale: s };
}

/**
 * fitTapered's linear charge on sharp bends for a spec at an ambition, or null without one (taper.bend = 0, or no
 * ambition): the threshold on a scaled second difference, c/nseg² with c = A·√((ε + ω)/a) the curvature |g''|
 * (median half-widths per x range squared) of a wave of amplitude A = taper.bend whose period is the feature scale
 * of the ambition (scaleAmbition), and the scale s of the coefficients.
 */
function bendTerm(spec, ambition) {
    const { bend } = { ...TAPER_DEFAULTS, ...spec.taper };
    if (!(bend > 0 && ambition > 0))
        return null;
    const pull = spec.epsilon + (spec.data?.weight ?? 0);
    return { threshold: bend * Math.sqrt(pull / ambition) / spec.nseg ** 2, scale: prepare(spec).s };
}

/**
 * The cost of second differences charged squared up to a threshold and linearly beyond it (Huber's function):
 * λ₂·Σ_r w2_r·ρ(d_r), ρ(d) = d² for |d| ≤ h and 2·h·|d| − h² beyond.
 */
function bendCost(base, d2, threshold) {
    let sum = 0;
    for (let r = 0; r < d2.length; r++) {
        const m = Math.abs(d2[r]);
        sum += base.w2[r] * (m <= threshold ? m * m : 2 * threshold * m - threshold * threshold);
    }
    return base.lambda2 * sum;
}

/**
 * Tapered differences with unsquared spans (PLAN §1.4e): fitIterated with taperedLambdas' weights, plus, with
 * taper.level = L > 0, a cost on the rise of every span that starts at an end of the x range,
 *
 *     S/G gains  μ·(1/reach)·∫₀^reach √(t·∫₀ᵗ g'²) dt  from each end,    μ = (ε + ω)·L·reach/3,
 *
 * with g in median half-widths and x from the end as a share of the range. These are the nested spans of
 * taperedLambdas' flat term with the square taken off each (a group lasso with nested groups; Yuan & Lin 2006,
 * Zhao, Rocha & Yu 2009, with each group's norm times √t as theirs times the root of its size). The sum stays
 * convex, and its minimum can have spans whose rise is exactly zero; a span that is level makes every shorter one
 * level, so what it gives is a level stretch from the end inward, of up to the reach, and beyond that stretch the
 * slopes within the reach are shrunk. Squared, the same spans shrink every end slope by a share and level none;
 * unsquared, a small rise is taken out whole and a large one is left with a bias. The knob reads as a rise
 * (SPAN_RISE_FACTOR): a straight rise of L half-widths over the reach is about halved, one of a tenth of L is
 * leveled over four fifths of the reach (the rest bends back into the slope), one of a quarter of L over half of
 * it, and one of several L loses less than L. That is a scale to read L by, measured on a line in a region of
 * constant width: a region wider than its median at an end lets more be leveled. μ is in units of the pull toward
 * the center and the data, not of the ambition, so L means the same at every feature scale.
 *
 * With taper.inner = M > 0 the same cost is on spans inside the range (PLAN §1.4f): every window of length s, a
 * share of the x range (taper.span), wherever it lies,
 *
 *     S/G gains  ν·mean_u √(s·∫ᵤ^(u+s) g'²)  over the windows [u, u + s] in [0, 1],    ν = 2·(ε + ω)·M·(1 − span),
 *
 * and with taper.spanTo above the span, the mean over the lengths s from span to spanTo as well (ν the same, so a
 * longer window pays for its larger rise). The groups overlap and are not nested: what the minimum can have is a
 * level stretch anywhere, made of whole windows, so of at least a span's length, which is what keeps short steps
 * inside a rise out. Squared, the windows would add up to one constant weight on the first differences away from
 * the ends, the share toward flat. A point within a span of an end lies in fewer windows, so the term fades
 * toward the ends, where the nested spans act.
 *
 * The knob M is a distance in median half-widths: how far the term moves the two ends of a trend toward each
 * other. Where the slope keeps its sign the windows' costs telescope: for a slope that varies little within a
 * window the cost is ν·mean_u of g(u + s) − g(u), which is ν·s/(1 − s) times the mean of g over the last span
 * less its mean over the first. So a steady trend is charged at its two ends and not along its way: it keeps its
 * slope in the middle, and within a span of each end it is moved toward the other end until the pull to the
 * center balances, 2·(ε + ω)·d·s against ν·s/(1 − s), at d = M (measured on a line with no region to stop it:
 * 1.1 to 1.2·M at the very ends). At M = 1 a trend's ends are at the region's edge where its half-width is the
 * median. A trend that rises less than 12·span²·(1 − span)·M over a span, 0.38·M at a span of 0.2, is leveled
 * whole. What the term acts on inside is a slope that changes sign (each turn costs its height) and a slope that
 * is uneven within a window, since a window's root-mean-square slope is least when the rise is spread evenly: it
 * levels wiggles and slow drifts, it widens a rise that is narrower than a span where the region leaves room (a
 * rise of 5 half-widths, 10% to 90% over 0.100 of x: 0.115, 0.128 and 0.167 at M = 0.05, 0.1 and 0.25, the last
 * at the region's edge; one the region holds to 0.053 keeps that), and it does not make a terrace in a steady
 * rise.
 *
 * Solved by majorize-minimize, as fitPower: √Q ≤ Q/(2·√Q₀) + √Q₀/2, so each step is one fitIterated in which the
 * first difference r has the weight λ₁·w1_r + Σ_spans μ'·v_r/(2·√(Q₀ + δ²)), δ = SPAN_DELTA. S with each rise
 * smoothed to √(Q + δ²) never increases, and since it is convex the steps approach its minimum; that is the
 * minimum of the smoothed S, so a level span rises by about δ and not by zero, and the result says by how much.
 * Weights are capped (SPAN_WEIGHT_RATIO); a capped weight is below the majorizer's, so S can then rise, and a
 * reweighting that raises it stops the loop as not settled. Without a level it is fitIterated's fit, exact.
 * Each reweighting is one fitIterated plus, for the rises and the weights, O(Σ spans' lengths in segments): about
 * SPAN_STEPS·nseg²·(reach² + span·(1 − span)·sizes), sizes being the window lengths in use (one, or SPAN_STEPS a
 * segment from span to spanTo, at most SPAN_SIZES_MAX).
 *
 * Two prototypes for steps and tight bends (PLAN §1.4g), both off by default and both convex. What rounds a step
 * is the windows above, which charge a rise of a given height more the narrower it is (their root-mean-square
 * slope), the spans from the ends where the reach covers the step, and the squared second differences.
 *
 * With taper.travel = M_t > 0 every window of length span inside the range is charged the distance the fit
 * travels within it, up and down:
 *
 *     S/G gains  ν_t·mean_u ∫ᵤ^(u+s) |g'|  over the windows [u, u + s] in [0, 1],    ν_t = 2·(ε + ω)·M_t·(1 − span).
 *
 * Summed over the windows this is one unsquared cost on each first difference, a total-variation penalty on g
 * that is the same everywhere but within a span of each end, where it fades (the spans from the ends act there).
 * A rise costs its height whatever its width, so the term does not widen a narrow rise as the windows above do,
 * and a turn costs its height. On a trend that keeps its sign the windows telescope exactly, so M_t reads as M
 * does. Measured on a line with no region, spans of 0.2, M_t = 1: a trend that rises 0.3 over a span is leveled
 * whole (the windows above: the same); one of 0.5 keeps 0.45 over a span in its middle and is exactly level
 * over a third of the range at each end; one of 2 or 4 keeps its slope and its ends move in by 1.08. Two rises of
 * 5 half-widths (10% to 90% over 0.098 of x at a feature scale of 10%) with a wave of ±0.25 between them: at
 * M_t = 0.25 the rise is 0.111 wide (0.169 with M = 0.25) and the stretch between them is exactly level (with M
 * it tilts). It makes level stretches strictly inside the range, which the windows above did on no measured fit:
 * flat tops and bottoms and the level between two rises (5 of the 39 reviewed targets at the study's setting);
 * none inside the ramp's rise or on the line at five seeds.
 *
 * With taper.bend = A > 0 the second differences are charged by Huber's function, squared up to a curvature and
 * linearly beyond it:
 *
 *     a·∫ρ(g'') in place of a·∫g''²,   ρ(v) = v² for |v| ≤ c, 2·c·|v| − c² beyond,   c = A·√((ε + ω)/a),
 *
 * with the taper's weights as they are. c is the curvature at the crest of a wave of amplitude A (median
 * half-widths) whose period is the feature scale T of the ambition, A·(2π/T)², so A is a height and the
 * threshold follows the ambition. A bend that turns the slope by Δ beyond the threshold costs 2·a·c·Δ =
 * 2·A·√((ε + ω)·a)·Δ however sharp it is: its turn, not its sharpness. Gentle curvature is charged as before.
 * The fit can then put a bend at a single knot, so at its sharp bends it depends on the number of segments, as
 * the power penalty's does: the ramp's fit moves by 0.12 to 0.14 half-widths from 20 to 80 segments at A = 0.12
 * (0.02 to 0.03 without), 0.16 to 0.19 with M_t = 0.25 as well. Each step's weight on a second difference beyond
 * the threshold is w2·h/|d₀|, Huber's majorizer, which needs no smoothing.
 *
 * With either prototype the steps are slow (travel: 82 reweightings a fit on the reviewed targets and 6 of 195
 * fits at the cap of 500), so every third step is a squared extrapolation of the two before it (SQUAREM), kept
 * only where it lowers S: 21 a fit, none at the cap, the same scores. The spans alone are fitted as they were.
 *
 * @param {Phase2Spec & {taper?: object}} spec  taper as taperedLambdas' with level; its λ₁, λ₂, w1 and w2 are
 *     ignored. A data term is allowed
 * @param {{ambition: number, maxReweights?: number, delta?: number, travelDelta?: number, accelerate?: boolean}}
 *     opts  ambition a ≥ 0; delta: the smoothing of a span's rise (SPAN_DELTA) and travelDelta that of a
 *     difference's travel, as a slope (TRAVEL_DELTA), for checking that they do not matter; accelerate: false
 *     takes plain steps with the prototypes too
 * @returns {Phase2Fit & {ed: number, iterations: number, converged: boolean, side: Int8Array, reweights: number,
 *     settled: boolean, spans: number, spanPenalty: number,
 *     levelEnds: {left: number, right: number, rise: number}|null, levelStretches: number[][]|null,
 *     linearBends: number|null}}
 *     spans: how many unsquared spans there are, from the ends and inside, the travel's windows among them;
 *     spanPenalty: their cost, the travel's too; linearBends (null without taper.bend or with no ambition): how
 *     many second differences are beyond the threshold, charged linearly;
 *     objective: S with the spans' cost unsmoothed (spanPenalty); ed: of the last reweighted system (approximate
 *     with a level); settled: the smoothed S stopped falling (SPAN_TOL) before maxReweights; levelEnds (null
 *     without a level at the ends): the longest span from each end that rises less than SPAN_LEVEL, as a share
 *     of the x range (0: none), and the larger of the two's rises (median h); levelStretches (null without
 *     an unsquared term): the union of every span, from an end or inside, that rises less than SPAN_LEVEL and of
 *     every window of the travel's in which the fit travels less than that, as [from, to] shares of the x range
 *     in order
 */
export function fitTapered(spec, opts) {
    const start = performance.now();
    const base = taperedBase(spec, opts.ambition);
    let fit = fitIterated(base);
    const term = spanTerm(spec);
    const bends = bendTerm(spec, opts.ambition);
    if (!term && !bends)
        return { ...fit, reweights: 0, settled: true, spans: 0, spanPenalty: 0, levelEnds: null,
            levelStretches: null, linearBends: null };
    const maxReweights = opts.maxReweights ?? MAX_SPAN_REWEIGHTS;
    const delta = opts.delta ?? SPAN_DELTA;
    const { groups, ends, cap, tracks, perDifference } = term ?? { groups: [], ends: 0, tracks: [] };
    const nd = base.nseg + (base.deg ?? 3) - 1;
    const scale = (term ?? bends).scale;
    const scaled = (beta, d) => differences(Float64Array.from(beta, v => v / scale), d);
    // a difference's travel is smoothed as a slope: the same curve at every number of segments
    const tiny = (opts.travelDelta ?? TRAVEL_DELTA) / base.nseg;
    const cost = (beta, size, step) => {
        let sum = term ? term.rises(beta).reduce((a, v, k) => a + groups[k].each * size(v), 0) : 0;
        if (tracks.length > 0)
            sum += scaled(beta, 1).reduce((a, d, r) => a + perDifference[r] * step(d), 0);
        return sum;
    };
    // with a linear charge on bends the squared second differences are not S's: Huber's function is
    const squared = bends ? { ...base, lambda2: 0 } : base;
    const rest = beta => phase2Objective(squared, beta)
        + (bends ? bendCost(base, scaled(beta, 2), bends.threshold) : 0);
    const smoothed = beta => rest(beta) + cost(beta, v => Math.hypot(v, delta), d => Math.hypot(d, tiny));
    const own = new Float64Array(nd);
    if (base.lambda1 > 0)
        own.set(base.w1.map(v => base.lambda1 * v));
    let iterations = fit.iterations;
    let reweights = 0;
    let settled = false;
    let previous = smoothed(fit.beta);
    // one majorize-minimize step from coefficients β (units of y): the weights at β, then their fit
    const reweigh = (beta, side) => {
        reweights++;
        const next = { ...base };
        if (term) {
            const rise = term.rises(beta);
            const added = new Float64Array(nd);
            groups.forEach(({ first, weights, each }, k) => {
                const share = each / (2 * Math.hypot(rise[k], delta));
                for (let r = 0; r < weights.length; r++)
                    added[first + r] += share * weights[r];
            });
            if (tracks.length > 0) {
                const d1 = scaled(beta, 1);
                for (let r = 0; r < nd; r++)
                    added[r] += perDifference[r] / (2 * Math.hypot(d1[r], tiny));
            }
            next.lambda1 = 1;
            next.w1 = own.map((v, r) => v + Math.min(added[r], cap));
        }
        if (bends) {
            const d2 = scaled(beta, 2);
            next.w2 = base.w2.map((v, r) => (Math.abs(d2[r]) > bends.threshold
                ? v * bends.threshold / Math.abs(d2[r]) : v));
        }
        const stepped = fitIterated(next, { side });
        iterations += stepped.iterations;
        return stepped;
    };
    // only with the prototype terms, whose steps are slow (PLAN §1.4g): the spans alone are fitted as they were
    const leaps = (opts.accelerate ?? true) && (tracks.length > 0 || bends !== null);
    while (reweights < maxReweights) {
        let next = reweigh(fit.beta, fit.side);
        let current = smoothed(next.beta);
        if (leaps && previous - current > SPAN_TOL * Math.abs(current)) {
            // Squared extrapolation (Varadhan & Roland 2008, SQUAREM, their step length S3): from β₀ and two steps
            // β₁, β₂, with r = β₁ − β₀ and v = (β₂ − β₁) − r, leap to β₀ − 2α·r + α²·v, α = −‖r‖/‖v‖ (at most −1,
            // which is β₂), and take one step from there. Kept only if S is lower than at β₂, so S never rises.
            const first = next;
            const second = reweigh(first.beta, first.side);
            next = second;
            current = smoothed(second.beta);
            let rr = 0;
            let vv = 0;
            for (let k = 0; k < fit.beta.length; k++) {
                const r = first.beta[k] - fit.beta[k];
                const v = second.beta[k] - first.beta[k] - r;
                rr += r * r;
                vv += v * v;
            }
            if (vv > 0) {
                const alpha = Math.min(-1, -Math.sqrt(rr / vv));
                const leap = Float64Array.from(fit.beta, (b0, k) => {
                    const r = first.beta[k] - b0;
                    return b0 - 2 * alpha * r + alpha * alpha * (second.beta[k] - first.beta[k] - r);
                });
                const third = reweigh(leap, second.side);
                const value = smoothed(third.beta);
                if (value < current) {
                    next = third;
                    current = value;
                }
            }
        }
        fit = next;
        const fell = previous - current;
        previous = current;
        if (fell <= SPAN_TOL * Math.abs(current)) {
            settled = fell >= -SPAN_TOL * Math.abs(current); // a rise: a capped weight, not the minimum
            break;
        }
    }
    const rise = term ? term.rises(fit.beta) : [];
    // from an end the spans are nested, so the level ones are the shortest: the longest of them
    const level = from => {
        let last = -1;
        for (let k = 0; k < ends && rise[from + k] < SPAN_LEVEL; k++)
            last = k;
        return last < 0 ? { share: 0, rise: 0 } : { share: groups[last].b, rise: rise[from + last] };
    };
    const left = level(0);
    const right = level(ends);
    const stretches = [];
    const travel = term ? term.travels(fit.beta) : [];
    [...groups.map(({ a, b }, k) => [a, b, rise[k]]), ...tracks.map(({ a, b }, k) => [a, b, travel[k]])]
        .filter(([, , v]) => v < SPAN_LEVEL).sort((u, v) => u[0] - v[0])
        .forEach(([a, b]) => {
            const open = stretches[stretches.length - 1];
            if (open && a <= open[1])
                open[1] = Math.max(open[1], b);
            else
                stretches.push([a, b]);
        });
    const spanPenalty = cost(fit.beta, v => v, Math.abs);
    return {
        ...fit, objective: rest(fit.beta) + spanPenalty, iterations, reweights, settled,
        spans: groups.length + tracks.length, spanPenalty,
        levelEnds: ends ? { left: left.share, right: right.share, rise: Math.max(left.rise, right.rise) } : null,
        levelStretches: term ? stretches : null,
        linearBends: bends ? scaled(fit.beta, 2).filter(d => Math.abs(d) > bends.threshold).length : null,
        ms: performance.now() - start,
    };
}

/** The spec of tapered differences' squared terms at an ambition: taperedLambdas' weights on spec. */
function taperedBase(spec, ambition) {
    return { ...spec, ...taperedLambdas({ ambition, G: spec.c.length, nseg: spec.nseg, deg: spec.deg,
        taper: spec.taper }) };
}

/**
 * Tapered differences' objective S at coefficients β (units of y), with the unsquared spans as they are (not
 * smoothed): what fitTapered reports, for checking it.
 *
 * @param {Phase2Spec & {taper?: object}} spec  as fitTapered's
 * @param {ArrayLike<number>} beta
 * @param {{ambition: number}} opts
 * @returns {number}  unitless
 */
export function taperedObjective(spec, beta, opts) {
    const base = taperedBase(spec, opts.ambition);
    const term = spanTerm(spec);
    const bends = bendTerm(spec, opts.ambition);
    const scaled = (scale, d) => differences(Float64Array.from(beta, v => v / scale), d);
    let sum = bends ? phase2Objective({ ...base, lambda2: 0 }, beta) + bendCost(base, scaled(bends.scale, 2),
        bends.threshold) : phase2Objective(base, beta);
    if (term) {
        sum += term.rises(beta).reduce((a, v, k) => a + term.groups[k].each * v, 0);
        sum += scaled(term.scale, 1).reduce((a, d, r) => a + term.perDifference[r] * Math.abs(d), 0);
    }
    return sum;
}

/**
 * The fit's slope at points as Rows, from the derivative formula in pointRows; beyond [xl, xr] the slope of the
 * tangent line, the end's. Each row spans p + 1 coefficients.
 *
 * @param {ArrayLike<number>} at
 * @param {{xl: number, xr: number, nseg: number, deg?: number}} knots  deg ≥ 1
 * @returns {Rows}
 */
export function slopeRows(at, { xl, xr, nseg, deg = 3 }) {
    if (deg < 1)
        throw new RangeError('slopeRows: a degree-0 spline has no slope');
    const n = at.length;
    const dx = (xr - xl) / nseg;
    const M = bsplineBasis(Array.from(at, v => Math.min(xr, Math.max(xl, v))), xl, xr, nseg, deg - 1);
    const first = Int32Array.from(M.first);
    const width = new Int32Array(n).fill(deg + 1);
    const offset = Int32Array.from({ length: n + 1 }, (_, i) => i * (deg + 1));
    const values = new Float64Array(n * (deg + 1));
    for (let i = 0; i < n; i++) {
        for (let r = 0; r < deg; r++) {
            const w = M.values[i * deg + r] / dx;
            values[i * (deg + 1) + r] -= w;
            values[i * (deg + 1) + r + 1] += w;
        }
    }
    return { n, first, width, offset, values };
}

/**
 * A phase-2 spec from a region: a phase-1 band (band.js: the check grid, center and half-width, and the band's
 * knot range; the phase-2 basis has the band's segments unless nseg is given) or Aₙ's boxes (an.js, which carry
 * their rows, built for their own segments), with the anchors the fit passes through, if any.
 *
 * @param {{grid: Float64Array, center: Float64Array, half: Float64Array, rows?: Rows, params: {xl: number,
 *     xr: number, nseg: number}, target?: Float64Array}} region  target: what ε pulls toward (Phase2Spec)
 * @param {{ambition: number, flat?: number, kappa?: number, epsilon?: number, nseg?: number,
 *     anchors?: import('./anchors.js').Anchors|null, data?: Phase2Spec['data']}} opts  data: the observations and
 *     the weight of their least-squares term (Phase2Spec)
 * @returns {Phase2Spec & {ambition: number, flat: number}}
 */
export function regionSpec(region, opts) {
    if (region.rows && opts.nseg !== undefined && opts.nseg !== region.params.nseg)
        throw new RangeError('regionSpec: the region\'s rows are for its own segments');
    const nseg = opts.nseg ?? region.params.nseg;
    const flat = opts.flat ?? 0;
    return {
        grid: region.grid, rows: region.rows, c: region.center, h: region.half, target: region.target,
        xl: region.params.xl, xr: region.params.xr, nseg, deg: 3, anchors: opts.anchors ?? undefined,
        kappa: opts.kappa ?? DEFAULT_KAPPA,
        epsilon: opts.epsilon ?? DEFAULT_EPSILON,
        data: opts.data ?? undefined,
        ambition: opts.ambition, flat,
        ...ambitionLambdas({ ambition: opts.ambition, flat, G: region.center.length, nseg }),
    };
}

/**
 * The largest ambition the iteration computes reliably: the larger of λ₁, λ₂ at most MAX_PENALTY_RATIO times
 * the center pull per coefficient, ε·G/nb (h' is 1 at the median).
 *
 * @param {{epsilon: number, flat?: number, nseg: number, deg?: number}} spec
 * @returns {number}
 */
export function maxAmbition(spec) {
    const flat = spec.flat ?? 0;
    const nb = spec.nseg + (spec.deg ?? 3);
    const perUnit = Math.max(flat * spec.nseg, (1 - flat) * spec.nseg ** 3); // λ_d / (a·G)
    return MAX_PENALTY_RATIO * spec.epsilon / (nb * perUnit);
}

/**
 * a*, the largest ambition before the fit first leaves the region: the ambition knob's zero (PLAN open question
 * 1), so the knob means the same on every data set. "Leaves" is a largest |g − c|/h above 1 + LEAVE_TOL; a soft
 * region is never met exactly, its violations shrink like 1/κ. Scans upward from SCAN_DECADES below the cap one
 * decade at a time and stops at the first ambition whose fit leaves, then bisects on log a. The ratio is not
 * proven monotone in a, so this is the first crossing found, not necessarily the only one. When no ambition up to
 * the cap leaves, a* is the cap: the region holds the limiting polynomial (a line, for D₂).
 *
 * @param {Phase2Spec & {flat?: number, q?: number, shape?: object, taper?: object}} spec  its λ₁, λ₂ and ambition
 *     are ignored
 * @param {{sparse?: boolean, shaped?: boolean, power?: boolean, tapered?: boolean}} [opts]  tapered: tapered
 *     differences (fitTapered, taperedMaxAmbition; spec.taper holds the taper, and spec.flat
 *     is not read); sparse: the adaptive-ridge ambition
 *     (fitSparse, sparseLambdas, sparseMaxAmbition) instead of the quadratic one; shaped: shaped bends (fitShaped,
 *     shapedLambdas, shapedMaxAmbition; spec.shape holds the costs, spec.flat the share on steps); power:
 *     Σ|D_dβ'|^q (fitPower, powerLambdas, powerMaxAmbition; spec.q holds q, spec.flat the share on first
 *     differences)
 * @returns {{ambition: number, capped: boolean, unreachable: boolean, top: number, fit: object, fits: number,
 *     ms: number}}  fit: at a* (from fitIterated or fitSparse); unreachable: even the smallest ambition scanned
 *     leaves the region, so no a* exists and ambition and fit are that smallest one's; top: the cap (maxAmbition
 *     or sparseMaxAmbition or shapedMaxAmbition); fits: phase-2 fits computed
 */
export function leavingAmbition(spec, opts = {}) {
    const start = performance.now();
    const G = spec.c.length;
    const flat = spec.flat ?? 0;
    const sparse = opts.sparse ?? false;
    const shaped = opts.shaped ?? false;
    const power = opts.power ?? false;
    const tapered = opts.tapered ?? false;
    const screenCache = new Map();
    const at = logA => {
        const ambition = 10 ** logA;
        if (tapered)
            return fitTapered(spec, { ambition });
        if (power)
            return fitPower({ ...spec, ...powerLambdas({ ambition, q: spec.q, flat, G, nseg: spec.nseg }) });
        if (shaped)
            return fitShaped({ ...spec, ...shapedLambdas({ ambition, flat, G }) }, { screenCache });
        return sparse
            ? fitSparse({ ...spec, ...sparseLambdas({ ambition, flat, G }) })
            : fitIterated({ ...spec, ...ambitionLambdas({ ambition, flat, G, nseg: spec.nseg }) });
    };
    const leaves = fit => fit.maxRatio > 1 + LEAVE_TOL;
    let top = Math.log10(maxAmbition(spec));
    if (tapered)
        top = Math.log10(taperedMaxAmbition(spec));
    else if (power)
        top = Math.log10(powerMaxAmbition(spec));
    else if (shaped)
        top = Math.log10(shapedMaxAmbition(spec));
    else if (sparse)
        top = Math.log10(sparseMaxAmbition(spec));
    let fits = 0;
    let lo = null;
    let loFit = null;
    let hi = null;
    let hiFit = null;
    const steps = Math.round(SCAN_DECADES / SCAN_STEP);
    for (let i = steps; i >= 0; i--) {
        const logA = top - i * SCAN_STEP;
        const fit = at(logA);
        fits++;
        if (leaves(fit)) {
            hi = logA;
            hiFit = fit;
            break;
        }
        lo = logA;
        loFit = fit;
    }
    const result = (ambition, capped, fit) => ({ ambition, capped, unreachable: false, top: 10 ** top, fit, fits,
        ms: performance.now() - start });
    if (hi === null)
        return result(10 ** top, true, loFit);
    if (lo === null) {
        // Leaves already at the smallest ambition scanned: no fit in this basis is inside the region (Aₙ's shortest
        // intervals can ask for more than the basis can follow; a band's center is inside by construction).
        return { ...result(10 ** hi, false, hiFit), unreachable: true };
    }
    while (hi - lo > BISECT_TOL) {
        const mid = (lo + hi) / 2;
        const fit = at(mid);
        fits++;
        if (leaves(fit)) {
            hi = mid;
        }
        else {
            lo = mid;
            loFit = fit;
        }
    }
    return result(10 ** lo, false, loFit);
}

/**
 * The top of the sparse ambition's range, and the polynomial fit there. With every difference pinned, the fit is a
 * polynomial (a line for D₂, a constant once D₁ is penalized) whose region terms are S_poly. Above
 * a = S_poly/G, one free difference costs λ_d = a·G > S_poly, more than all the region terms of the polynomial,
 * so the L0 optimum is the polynomial itself; SPARSE_TOP_FACTOR times that leaves room for the share θ. Not a
 * numerical limit (the weights are capped in fitSparse), but where the knob stops having an effect.
 *
 * @param {Phase2Spec & {flat?: number}} spec  its λ₁, λ₂ are ignored
 * @returns {number}
 */
export function sparseMaxAmbition(spec) {
    const flat = spec.flat ?? 0;
    const nb = spec.nseg + (spec.deg ?? 3);
    const G = spec.c.length;
    const pin = MAX_PENALTY_RATIO * spec.epsilon * G / nb; // λ_d·w_r of a pinned difference (fitSparse)
    const poly = fitIterated({
        ...spec, w1: undefined, w2: undefined, lambda1: flat > 0 ? pin : 0, lambda2: flat < 1 ? pin : 0,
    });
    const { s } = prepare(spec);
    const share = Math.min(...[flat, 1 - flat].filter(v => v > 0));
    return Math.max(SPARSE_TOP_FACTOR * regionObjective(spec, s, poly.g) / (G * share), SPARSE_MIN_TOP);
}

/** d-th differences of v. */
function differences(v, d) {
    let out = Float64Array.from(v);
    for (let k = 0; k < d; k++)
        out = out.subarray(1).map((x, i) => x - out[i]);
    return out;
}

/**
 * Sparse ambition (PLAN §1.4): the adaptive ridge of Frommlet & Nuel (2016), which approximates an L0 penalty,
 * λ_d times the number of nonzero d-th differences of β, by reweighting the squared differences,
 * w_r = 1/(θ_r² + δ_d²) with θ = D_dβ' at the previous fit. A difference much larger than δ_d then costs about λ_d
 * whatever its size, and a smaller one is driven to zero, so D₂ gives straight pieces joined by short bends and D₁
 * flat pieces joined by steps. Each reweighting is one fitIterated (the region terms are unchanged), started from
 * the fit without ambition (about the center) and then from the previous fit's sides.
 *
 * The support (which differences exceed δ_d) settles within a few reweightings, but the nonzero differences then
 * drift toward their limit only linearly (about 1e-5 of h per step after 100 steps on a sine). So the reweighting
 * stops when the support has not changed for SUPPORT_STABLE steps, and a final refit pins the differences outside
 * the support to zero and leaves those in it free: the exact minimizer of the region terms plus λ·(joins) for
 * that support. The L0 problem is not convex, so the support is a local optimum found from that start, not a
 * proven one.
 *
 * Pinning weights are capped where λ_d·w_r reaches MAX_PENALTY_RATIO times the center pull per coefficient (as
 * maxAmbition), so a pinned difference holds no harder than the quadratic penalty at its cap.
 *
 * @param {Phase2Spec} spec  lambda1, lambda2: cost per nonzero first or second difference (unitless; see
 *     sparseLambdas); w1 and w2 are ignored
 * @param {{maxReweights?: number, prunePasses?: number}} [opts]  prunePasses: backward-elimination passes
 *     (MAX_PRUNE_PASSES; 0 skips it, kept for comparison)
 * @returns {Phase2Fit & {ed: number, iterations: number, converged: boolean, side: Int8Array, reweights: number,
 *     settled: boolean, pruned: number, pieces: SparsePieces}}  iterations: Newton solves in all; converged: the
 *     final refit's iteration converged; settled: the support stopped changing before maxReweights; pruned: joins
 *     dropped by backward elimination
 */
export function fitSparse(spec, opts = {}) {
    const orders = [[1, spec.lambda1], [2, spec.lambda2]].filter(([, lambda]) => lambda > 0);
    return adaptiveRidge(spec, opts, orders, countModel(orders));
}

/**
 * fitSparse's costs: λ_d per free d-th difference, whatever its size or place. u[i], when given, weighs order i's
 * differences: difference r costs λ_d·u[i][r] (fitShaped's share toward flat by the region's width).
 */
function countModel(orders, u = []) {
    const unit = (i, r) => (u[i] ? u[i][r] : 1);
    return {
        weights: (i, t, delta, cap) => t.map((v, r) => Math.min(unit(i, r) / (v * v + delta * delta), cap)),
        pins: (i, m, cap) => Float64Array.from(m, v => (v ? 0 : cap)),
        cost: (scaled, support) => orders.reduce((sum, [, lambda], i) => sum + lambda
            * support[i].reduce((a, v, r) => a + v * unit(i, r), 0), 0),
    };
}

/**
 * The adaptive-ridge search shared by fitSparse and fitShaped: reweight until the support settles, refit with the
 * support pinned, then backward elimination of joins. The model gives the reweighting's weights for order i from
 * its differences t of β' (weights(i, t, delta, cap)), the pinned refit's weights for a support mask
 * (pins(i, mask, cap)), and the ambition part of the objective for a support at the refit's β' (cost).
 *
 * opts.signs (fitShaped's shape search) asks first or second differences to keep a sign: signs[d][r] = ±1 for a
 * difference that must not have the opposite sign, 0 where free. As in Bollaerts, Eilers & Van Mechelen (2006),
 * a difference found on the wrong side gets the pinning weight, and stays in that active set; the reweighting adds
 * to the set as it goes, and the refit repeats until no new difference violates its sign. Without signs nothing
 * changes. The result's objective is the L0 objective of the final refit. opts.startSupport skips the reweighting
 * and refits that support (fitShaped's second start, from the plain count's support); opts.startFit is the fit
 * without ambition, when the caller has it.
 */
function adaptiveRidge(spec, opts, orders, model) {
    const start = performance.now();
    const maxReweights = opts.maxReweights ?? MAX_REWEIGHTS;
    const prunePasses = opts.prunePasses ?? MAX_PRUNE_PASSES;
    if (spec.data?.weight > 0)
        throw new RangeError('phase 2: a data term goes with squared differences only');
    const { s, nb } = prepare(spec);
    const G = spec.c.length;
    const caps = orders.map(([, lambda]) => MAX_PENALTY_RATIO * spec.epsilon * G / (nb * lambda));
    // The cap on w makes the reweighting behave as if δ were at least 1/√cap, so that is also where a difference
    // counts as zero; with δ_d alone, differences the capped weights could not push below δ_d counted as free.
    const deltas = orders.map(([d], i) => Math.max(sparseDelta(d, spec.nseg), 1 / Math.sqrt(caps[i])));
    const base = { ...spec, w1: undefined, w2: undefined };
    const supportOf = beta => orders.map(([d], i) => differences(beta.map(v => v / s), d)
        .map(t => (Math.abs(t) > deltas[i] ? 1 : 0)));
    const signs = opts.signs ?? null;
    const signOrders = signs ? [1, 2].filter(d => signs[d]) : [];
    const newActive = () => Object.fromEntries(signOrders.map(d => [d, new Uint8Array(signs[d].length)]));
    const violate = (scaled, active) => signViolations(scaled, signs, active, spec.nseg);
    /**
     * The active set's pinning weights, added to weights for the orders' differences: an order's own pinning weight
     * where it is one of the orders, and otherwise the first order's λ and pinning weight.
     */
    const constrain = (weights, active) => {
        const out = { ...weights };
        for (const d of signOrders) {
            const i = orders.findIndex(([od]) => od === d);
            if (i >= 0) {
                out[`w${d}`] = weights[`w${d}`].map((w, r) => (active[d][r] ? Math.max(w, caps[i]) : w));
            }
            else {
                out[`lambda${d}`] = orders[0][1];
                out[`w${d}`] = Float64Array.from(active[d], v => (v ? caps[0] : 0));
            }
        }
        return out;
    };
    let active = newActive();
    // the fit without ambition: every start's first fit, so a caller refitting many supports passes it (startFit)
    let fit = opts.startFit ?? fitIterated({ ...base, lambda1: 0, lambda2: 0 });
    let iterations = opts.startFit ? 0 : fit.iterations;
    let support = supportOf(fit.beta);
    let stable = 0;
    let reweights = 0;
    if (opts.startSupport) {
        // a given support (fitShaped's start from the plain count's) skips the reweighting
        support = opts.startSupport.map(m => Uint8Array.from(m));
        stable = SUPPORT_STABLE;
    }
    while (orders.length > 0 && stable < SUPPORT_STABLE && reweights < maxReweights) {
        reweights++;
        const weights = {};
        const scaled = fit.beta.map(v => v / s);
        orders.forEach(([d], i) => {
            weights[`w${d}`] = model.weights(i, differences(scaled, d), deltas[i], caps[i], scaled, reweights,
                support);
        });
        const grew = signs ? violate(scaled, active) : false;
        fit = fitIterated({ ...base, ...(signs ? constrain(weights, active) : weights) }, { side: fit.side });
        iterations += fit.iterations;
        const next = supportOf(fit.beta);
        const same = next.every((m, i) => m.every((v, r) => v === support[i][r])) && !grew;
        stable = same ? stable + 1 : 0;
        support = next;
    }
    const settled = stable >= SUPPORT_STABLE || orders.length === 0;
    let pruned = 0;
    let objective = NaN;
    if (orders.length > 0) {
        // The pinned refit for a support, and its L0 objective: region terms plus the model's ambition cost. A model
        // whose free differences' weights depend on the fit (fitShaped with attenuated rounding) asks for
        // refitPasses majorize-minimize passes, each from the previous pass's coefficients; 1 otherwise.
        const refit = (m, from) => {
            let f = from;
            for (let pass = 0; pass < (model.refitPasses ?? 1); pass++) {
                const prev = f.beta.map(v => v / s);
                const pins = {};
                orders.forEach(([d], i) => {
                    pins[`w${d}`] = model.pins(i, m[i], caps[i], prev, m);
                });
                f = fitIterated({ ...base, ...(signs ? constrain(pins, active) : pins) }, { side: f.side });
                iterations += f.iterations;
                for (let k = 0; signs && k < MAX_SIGN_REFITS && violate(f.beta.map(v => v / s), active); k++) {
                    f = fitIterated({ ...base, ...constrain(pins, active) }, { side: f.side });
                    iterations += f.iterations;
                }
                if (model.settled?.(prev, f.beta.map(v => v / s), m))
                    break;
            }
            const l0 = regionObjective(spec, s, f.g) + model.cost(f.beta.map(v => v / s), m);
            return { fit: f, l0 };
        };
        let best = refit(support, fit);
        // Backward elimination: the reweighting can settle on a support with a join the region does not need
        // (a ramp: four straight pieces where three fit). Drop each join in turn and keep the drop when it lowers
        // the L0 objective; repeat while a pass drops one, at most prunePasses times.
        for (let pass = 0; pass < prunePasses; pass++) {
            let dropped = false;
            orders.forEach((_, i) => {
                for (const run of supportRuns(support[i])) {
                    const trial = support.map(m => Uint8Array.from(m));
                    trial[i].fill(0, run.from, run.to + 1);
                    const t = refit(trial, best.fit);
                    if (t.l0 < best.l0) {
                        best = t;
                        support = trial;
                        pruned++;
                        dropped = true;
                    }
                }
            });
            if (!dropped)
                break;
        }
        fit = best.fit;
        objective = best.l0;
    }
    return {
        ...fit, iterations, reweights, settled, pruned, support, l0: objective,
        pieces: sparsePieces(support, orders.map(([d]) => d), spec),
        ms: performance.now() - start,
    };
}

/**
 * Add the differences of β' on the wrong side of their required sign to the active set (signs and active by order
 * d = 1, 2); true when any was added. A difference within δ_d of zero is on neither side.
 */
function signViolations(scaled, signs, active, nseg) {
    let added = false;
    for (const d of [1, 2]) {
        if (!signs[d])
            continue;
        const t = differences(scaled, d);
        const tol = sparseDelta(d, nseg);
        for (let r = 0; r < t.length; r++) {
            if (signs[d][r] !== 0 && !active[d][r] && t[r] * signs[d][r] < -tol) {
                active[d][r] = 1;
                added = true;
            }
        }
    }
    return added;
}

/**
 * Shaped bends: the sparse ambition toward straight (fitSparse with D₂ only), with each bend's cost depending on its
 * shape. The plain count charges λ per free second difference, so the cheapest way to turn is in one difference:
 * the top of a sine becomes a sharp corner. Here a bend, a run of free second differences t (of β', units of the
 * median half-width), costs λ times
 *
 *     m·(toFlat + (1 − toFlat)·ρ)  +  extremum·[slopes on its two sides of opposite sign]  +  inflection·(changes
 *     of the sign of t at its differences, counted from the previous bend)  +  C·(1 − e^(−R/C)),  R = q·Σ t²
 *
 * with m its differences and ρ = min/max of |slope| on its two sides: a bend that levels off (or starts from
 * level) costs toFlat per difference, one between equally steep pieces 1. The bend is judged as a whole, by the
 * pieces it joins, so a symmetric peak costs the same read from either end. The quadratic term spreads a turn:
 * a turn T over m differences costs about λ(c·m + q·T²/m), least at a constant curvature √(c/q), so a bend's
 * width grows with its turn while a small turn stays in one difference. q = (L·nseg)⁴/4 puts that curvature
 * where, without extremum or toFlat costs (c = 1), the bend leaves its tangent by one median half-width over a
 * length L of the x range (shape.length), whatever the segments. An extremum on a level piece (rise, flat, fall)
 * counts at the bend that completes it.
 *
 * The rounding cost R levels off at C (shape.roundingLimit times (range of the center / median half-width)², so
 * that it means the same at every n): a turn the region forces to be sharp, such as a spike narrower than L, costs
 * at most about C instead of growing without bound. Unlimited, such a turn alone set a*, and the fit tilted the
 * straight pieces beside it to shrink the turn (the narrow box, PLAN §1.4b). The turns rounding is for cost far
 * less than C and are unchanged.
 *
 * A share toward flat (λ₁ > 0, shapedLambdas' θ) adds fitSparse's count of steps: λ₁ per free first difference,
 * whatever its size, with the pieces between flat. A step's two corners are bends and pay their shape costs at
 * λ₂ = a·(1 − θ)·G, but not the rounding cost: a step (a run of free first differences no longer than the bend
 * length) is a jump at the scale of the bends, so rounding its corners would only shorten it (the levels moved up to
 * 0.15 toward each other on Step, PLAN §1.4b). Longer runs are slopes, and their bends round. The search also starts
 * from the plain count's support and keeps the lower objective (countStart). θ = 1 has no bends, and is fitSparse
 * with D₁.
 *
 * The search is fitSparse's (reweighting, pinned refit, backward elimination), with weights
 * w_r = c_r/(t_r² + δ²) + q·e^(−R/C), where c_r spreads its bend's cost over the bend's differences and R is its
 * rounding cost (shapes from the previous fit; the first reweighting uses c = 1 and q), and the pinned refit leaves
 * free differences under q·e^(−R/C), majorize-minimize passes until those weights settle (ROUNDING_PASSES).
 * Backward elimination compares supports by the exact cost above at their refits. With toFlat = 1 and the other
 * costs 0 this is fitSparse with D₂ (test).
 *
 * The refit sets the signs of the free differences from the region alone, so the search above cannot trade an
 * extremum or inflection away. The shape search can: it reruns the search under sign constraints on the
 * differences (shapeCandidates: a stretch kept monotone, or bending one way) and keeps a rerun that lowers the
 * objective. A candidate is screened first by its fit with no ambition: if that leaves the region, or its region
 * terms are already no lower than the objective, the rerun cannot win and is skipped. Greedy, first improvement:
 * a local optimum, like the rest.
 *
 * Terraces (read, not acted on). A share toward flat makes a level piece cheap wherever the region allows one,
 * also inside a rise or a fall: a slope, a level stretch, a slope the same way. Where the stretch is short or the
 * region wide the region cannot tell it from the slope carried on, and the fit claims a step nothing shows. The
 * result lists them with a reading, the rise each stands in for: the mean of the two slopes beside it (each over
 * its whole run of free first differences) times the length the curve is level on, in the region's half-widths
 * there (terraceReadings). The fit with the two slopes joined can be the cheaper one at the costs as they are (dog
 * ages at the app's settings: 0.294 against 0.370 with its step at 1.25 to 1.63 years), and the search does not
 * find it, since backward elimination only drops joins and removing a terrace frees differences.
 *
 * The share toward flat by the region's width (shape.flatWidth ≠ 0, a prototype). A level piece is credited λ₁
 * for each first difference it pins, wherever it lies. With flatWidth = p a free first difference r costs
 * λ₁·u_r, u_r = (h_r/s)^−p where h_r > s and 1 elsewhere, h_r the region's half-width where the difference acts
 * and s its median (widthWeights). The two signs are two views of a wide region. p > 0 (u ≤ 1): a level piece
 * fits there as well as a slope does, so it should earn less; dog ages' step inside the rise lies where the
 * region is nearly twice its median width, and goes at 0.4 to 0.8. p < 0 (u ≥ 1): the data there have less to say
 * for a slope, so level should earn more; the step stays, and the ends of the range, where bands flare, are
 * held level more. On the reviewed targets both score a little better than 0 (0.7 to 0.8, and −0.5), by less
 * than neighboring settings differ. The weights are part of the penalty: the reweighting, the start from the
 * plain count, the pinned refits and the objective (l0) all use them, so an objective at one p does not compare
 * with one at another. Where the region is no wider than its median nothing changes. The top of the ambition's
 * range (shapedMaxAmbition) is the unweighted one.
 *
 * @param {Phase2Spec & {shape?: {toFlat?: number, extremum?: number, inflection?: number, length?: number,
 *     flatWidth?: number}}} spec
 *     lambda2 ≥ 0: cost of one free second difference of a plain bend; lambda1 ≥ 0: cost of one free first
 *     difference (a step), not both 0 (shapedLambdas); w1, w2 ignored;
 *     shape: the costs (SHAPE_DEFAULTS), toFlat in (0, 1], extremum and inflection ≥ 0, length ≥ 0, roundingLimit
 *     > 0 (Infinity: not limited), extremesBy 'sides' or 'turns' (how extremes are charged, SHAPE_DEFAULTS),
 *     flatWidth of either sign (0: every free first difference costs λ₁; without a grid too. Aₙ's boxes have
 *     one: each interval's mean x, widthWeights)
 * @param {{maxReweights?: number, prunePasses?: number, shapePasses?: number, screenCache?: Map,
 *     startSupport?: Uint8Array[], localMoves?: boolean}} [opts]
 *     shapePasses: accepted removals at most (MAX_SHAPE_PASSES; 0 skips the shape search); screenCache: the
 *     screen's results by candidate, to share between fits of the same spec at other ambitions; startSupport: the
 *     free differences by penalized order (a result's support) to refit in place of the reweighting, so that with
 *     prunePasses and shapePasses 0 the result is that support's fit and objective (for tests and search studies);
 *     localMoves (default false, a prototype): after the search, a local search over supports one move away
 *     (supportMoves) by exact refits, O(runs) refits per accepted move, about 4 times the time at the median
 *     and more for large n; only with steps and bends both (0 < θ < 1)
 * @returns {ReturnType<typeof fitSparse> & {bends: Bend[], extremes: number, inflections: number, l0: number,
 *     shapeTried: number, shapeAccepted: number, countStart: boolean, localMoves: number, localTried: number,
 *     terraces: Terrace[], stepWeights: Float64Array|null}}
 *     shapeTried: candidates searched (past the screen); shapeAccepted: kept; countStart: the start from the plain
 *     count's support won (a share toward flat); localMoves: local moves accepted; localTried: supports refit for
 *     them; terraces: the result's level stretches inside a rise or a fall, with the rise each stands in for
 *     (the half-width is the median's where the region has rows and no grid); stepWeights: u, the cost of each
 *     free first difference in units of λ₁ (null: all 1)
 */
export function fitShaped(spec, opts = {}) {
    const lambda1 = spec.lambda1 ?? 0;
    const lambda = spec.lambda2;
    if (!(lambda1 >= 0 && lambda >= 0 && lambda1 + lambda > 0))
        throw new RangeError('fitShaped: lambda1, lambda2 ≥ 0, not both 0, required');
    const start = performance.now();
    const shape = shapeOptions(spec.shape);
    const q = (shape.length * spec.nseg) ** 4 / 4;
    const orders = [[1, lambda1], [2, lambda]].filter(([, l]) => l > 0);
    const bendAt = orders.findIndex(([d]) => d === 2); // the bends' order in the support; −1 with no bends (θ = 1)
    const stepAt = orders.findIndex(([d]) => d === 1);
    const noBends = () => new Uint8Array(spec.nseg + (spec.deg ?? 3) - 2);
    const { s, nb } = prepare(spec);
    const deg = spec.deg ?? 3;
    const step = (spec.xr - spec.xl) / spec.nseg;
    const stepWeights = lambda1 > 0 ? widthWeights(spec, shape.flatWidth, s) : null;
    // The region's half-width (in median half-widths) where equal coefficients j0..j1 make the curve level, with a
    // segment on each side so that a short stretch still meets the grid; 1 without a grid (a region given by rows)
    const halfOver = (j0, j1) => {
        if (!spec.grid)
            return 1;
        const lo = spec.xl + (Math.min(j0, j1 - deg + 1) - 1) * step;
        const hi = spec.xl + (Math.max(j0, j1 - deg + 1) + 1) * step;
        const near = [];
        for (let j = 0; j < spec.grid.length; j++) {
            if (spec.grid[j] >= lo && spec.grid[j] <= hi)
                near.push(spec.h[j]);
        }
        if (near.length === 0)
            return 1;
        near.sort((a, b) => a - b);
        return near[near.length >> 1] / s;
    };
    // The limit is given in units of the center's range: R is in median half-widths s, which shrink as n grows (the
    // same rounded turn costs about n times as much), so a limit in plain bends would mean something else at every
    // n and for every band width. (range/s)² converts it.
    const range = Math.max(...spec.c) - Math.min(...spec.c);
    const limit = shape.roundingLimit * (range > 0 ? (range / s) ** 2 : 1);
    const limited = q > 0 && Number.isFinite(limit);
    const rounding = R => (limited ? limit * -Math.expm1(-R / limit) : R);
    // A step's corners are not rounded: the bends touching a run of free first differences (the slope between flat
    // pieces) no longer than the bend length. 1 per second difference that rounds, 0 for a step's corner. Second
    // difference k is u[k + 1] − u[k], so it touches the run u[a..b] for k in [a − 1, b].
    const stepMax = Math.max(1, Math.round(shape.length * spec.nseg));
    const roundsAt = (bendMask, stepMask) => {
        const f = new Uint8Array(bendMask.length).fill(1);
        if (!stepMask)
            return f;
        const steps = supportRuns(stepMask).filter(st => st.to - st.from + 1 <= stepMax);
        for (const run of supportRuns(bendMask)) {
            if (steps.some(st => run.from <= st.to && run.to >= st.from - 1))
                f.fill(0, run.from, run.to + 1);
        }
        return f;
    };
    const stepsOf = support => (stepAt >= 0 ? support[stepAt] : null);
    // the weight q·e^(−R_b/C) on each difference of a bend b with rounding cost R_b = q·Σt² (q when not limited),
    // 0 on a step's corners
    const roundingWeights = (t, mask, stepMask) => {
        const out = new Float64Array(t.length).fill(q);
        const f = roundsAt(mask, stepMask);
        for (const { from, to } of supportRuns(mask)) {
            let R = 0;
            for (let r = from; r <= to; r++)
                R += f[r] * q * t[r] * t[r];
            out.fill(f[from] * q * (limited ? Math.exp(-R / limit) : 1), from, to + 1);
        }
        return out;
    };
    // Steps (free first differences, the share toward flat) are counted as in fitSparse; the bends are shaped.
    const count = countModel([[1, lambda1]], [stepWeights]);
    const model = {
        weights: (i, t, delta, cap, scaled, reweights, support) => {
            if (i === stepAt)
                return count.weights(i, t, delta, cap);
            const c = reweights === 1 ? null : differenceCosts(bendShapes(scaled, t, delta, shape), t.length);
            const free = Uint8Array.from(t, v => (Math.abs(v) > delta ? 1 : 0));
            const qr = reweights === 1 ? null : roundingWeights(t, free, stepsOf(support));
            return t.map((v, r) => Math.min((c ? c[r] : 1) / (v * v + delta * delta) + (qr ? qr[r] : q), cap));
        },
        pins: (i, m, cap, prev, support) => {
            if (i === stepAt)
                return count.pins(i, m, cap);
            const qr = roundingWeights(differences(prev, 2), m, stepsOf(support));
            return Float64Array.from(m, (v, r) => (v ? qr[r] : cap));
        },
        refitPasses: limited && bendAt >= 0 ? ROUNDING_PASSES : 1,
        settled: (prev, next, support) => {
            if (bendAt < 0)
                return true;
            const a = roundingWeights(differences(prev, 2), support[bendAt], stepsOf(support));
            const b = roundingWeights(differences(next, 2), support[bendAt], stepsOf(support));
            return a.every((v, r) => Math.abs(v - b[r]) <= ROUNDING_TOL * q);
        },
        cost: (scaled, support) => {
            const steps = stepAt >= 0 ? lambda1 * support[stepAt].reduce((a, v, r) => a + v
                * (stepWeights ? stepWeights[r] : 1), 0) : 0;
            if (bendAt < 0)
                return steps;
            const t = differences(scaled, 2);
            const f = roundsAt(support[bendAt], stepsOf(support));
            let sum = 0;
            for (const b of bendShapes(scaled, t, null, shape, support[bendAt])) {
                let R = 0;
                for (let r = b.from; r <= b.to; r++)
                    R += f[r] * q * t[r] * t[r];
                sum += b.cost + rounding(R);
            }
            return steps + lambda * sum;
        },
    };
    const search = signs => adaptiveRidge({ ...spec, lambda1, lambda2: lambda }, { ...opts, signs }, orders, model);
    let fit = search(null);
    let countStart = false;
    if (stepAt >= 0 && bendAt >= 0) {
        // The reweighting's rounding term spreads each step over two or more differences before the steps are
        // known, and backward elimination only drops joins, so it settles on wide steps the region fits worse
        // (Step: twice the region terms). The plain count's support is a second start; the lower objective wins.
        const plain = adaptiveRidge({ ...spec, lambda1, lambda2: lambda }, { ...opts, signs: null }, orders,
            countModel(orders, orders.map((_, i) => (i === stepAt ? stepWeights : null))));
        const alt = adaptiveRidge({ ...spec, lambda1, lambda2: lambda }, { ...opts, signs: null,
            startSupport: plain.support }, orders, model);
        if (alt.l0 < fit.l0) {
            // its reweighting was the plain count's
            fit = { ...alt, reweights: plain.reweights, settled: plain.settled,
                iterations: plain.iterations + alt.iterations };
            countStart = true;
        }
    }
    const bendsOf = f => (bendAt >= 0 ? f.support[bendAt] : noBends());
    let signs = null;
    let tried = 0;
    let accepted = 0;
    if (bendAt >= 0 && (shape.extremum > 0 || shape.inflection > 0)) {
        // Shape search: try each way of removing extremes (making a stretch monotone) or inflections (keeping the
        // bending direction over a stretch) as sign constraints on the coefficients' differences, rerun the search
        // under them, and keep the first that lowers the objective; repeat. A candidate whose fit with no ambition
        // already leaves the region is skipped: the region forces that extremum or inflection.
        // The screen does not depend on the ambition (λ only scales its pinning weights), so a* reuses it. Its fit
        // has about the least region terms the constraints allow, a lower bound on a candidate's objective: one
        // whose bound is no better than the current objective is skipped without a search.
        const cache = opts.screenCache ?? new Map();
        const screen = cand => {
            if (!cache.has(cand.key)) {
                const f = constrainedCenterFit(spec, cand, lambda, s, nb);
                cache.set(cand.key, f.maxRatio <= 1 + LEAVE_TOL ? regionObjective(spec, s, f.g) : Infinity);
            }
            return cache.get(cand.key) < fit.l0;
        };
        for (let pass = 0; pass < (opts.shapePasses ?? MAX_SHAPE_PASSES); pass++) {
            const scaledNow = fit.beta.map(v => v / s);
            let improved = false;
            for (const cand of shapeCandidates(scaledNow, bendsOf(fit), shape, signs)) {
                if (!screen(cand))
                    continue;
                tried++;
                const f = search(cand);
                if (f.l0 < fit.l0 - SHAPE_GAIN * Math.abs(fit.l0)) {
                    fit = f;
                    signs = cand;
                    accepted++;
                    improved = true;
                    break;
                }
            }
            if (!improved)
                break;
        }
    }
    let localMoves = 0;
    let localTried = 0;
    if (opts.localMoves && stepAt >= 0 && bendAt >= 0) {
        // Local moves: the reweighting settles on supports its own objective scores worse than a neighbor's, and
        // backward elimination only drops whole joins. Refit every support one move away (supportMoves), take the
        // one that lowers the objective most, and repeat: best improvement, so the result does not depend on the
        // order of the moves. The refits carry no sign constraints; pruning and the shape search then run again
        // from where the moves end. Still a local optimum.
        const center = fitIterated({ ...spec, w1: undefined, w2: undefined, lambda1: 0, lambda2: 0 });
        const refitAt = support => adaptiveRidge({ ...spec, lambda1, lambda2: lambda }, { ...opts, signs: null,
            startSupport: support, startFit: center, prunePasses: 0 }, orders, model);
        let best = fit;
        for (let pass = 0; pass < MAX_LOCAL_PASSES; pass++) {
            let top = null;
            for (const move of supportMoves(best.support[stepAt], best.support[bendAt])) {
                const support = [];
                support[stepAt] = move.steps;
                support[bendAt] = move.bends;
                localTried++;
                const f = refitAt(support);
                if (f.l0 < (top ?? best).l0 - LOCAL_GAIN * Math.abs(best.l0))
                    top = f;
            }
            if (!top)
                break;
            best = top;
            localMoves++;
        }
        if (localMoves > 0) {
            const after = fitShaped(spec, { ...opts, localMoves: false, startSupport: best.support });
            tried += after.shapeTried;
            accepted += after.shapeAccepted;
            if (after.l0 < best.l0)
                best = after;
            // the reweighting's record stays the first search's
            fit = { ...best, reweights: fit.reweights, settled: fit.settled };
        }
    }
    const scaled = fit.beta.map(v => v / s);
    const bends = bendShapes(scaled, differences(scaled, 2), null, shape, bendsOf(fit));
    for (const b of bends)
        b.x = spec.xl + ((b.from + b.to + 2) / 2 - (deg - 1) / 2) * step;
    // equal coefficients from..to + 1 make the curve level from knot `from` to knot `to − deg + 2`
    const terraces = stepAt >= 0 && bendAt >= 0 ? terraceReadings(scaled, fit.support[stepAt], deg, halfOver)
        .map(tr => ({ ...tr, x0: spec.xl + tr.from * step, x1: spec.xl + (tr.to - deg + 2) * step })) : [];
    return {
        ...fit, bends, shapeTried: tried, shapeAccepted: accepted, countStart, localMoves, localTried,
        terraces, stepWeights,
        ms: performance.now() - start,
        extremes: bends.reduce((a, b) => a + b.extrema, 0),
        inflections: bends.reduce((a, b) => a + b.inflections, 0),
    };
}

/**
 * The supports one move away from a support with steps and bends (fitShaped's localMoves). On the runs of free
 * first differences (steps, and the slopes between flat pieces): an end moved in or out by one, the run slid by
 * one, two neighbors joined (keeping their bends, without the bends between them, or as one straight slope), and
 * the first or last run carried on straight to its end of the range. On the bends inside a slope: an end
 * difference dropped. After a move of the steps the bends are made consistent with them: second difference k is
 * u[k + 1] − u[k], so it is free where exactly one of u[k], u[k + 1] is, pinned where neither is, and as before
 * where both are.
 *
 * @param {Uint8Array} steps  free first differences
 * @param {Uint8Array} bends  free second differences (one fewer)
 * @returns {{steps: Uint8Array, bends: Uint8Array}[]}  distinct
 */
export function supportMoves(steps, bends) {
    const n = steps.length;
    const out = new Map();
    const bendsFor = (st, keep) => {
        const b = new Uint8Array(n - 1);
        for (let k = 0; k < n - 1; k++) {
            if (st[k] !== st[k + 1])
                b[k] = 1;
            else if (st[k] === 1)
                b[k] = keep[k];
        }
        return b;
    };
    const add = (st, b) => {
        const key = `${st.join('')}|${b.join('')}`;
        if (!out.has(key))
            out.set(key, { steps: st, bends: b });
    };
    // the steps with [from, to) set to value, and the bends that follow, keeping `keep` inside slopes
    const withSteps = (edits, keep = bends) => {
        const st = Uint8Array.from(steps);
        for (const [from, to, value] of edits)
            st.fill(value, from, to);
        add(st, bendsFor(st, keep));
    };
    const without = (from, to) => {
        const keep = Uint8Array.from(bends);
        keep.fill(0, from, to);
        return keep;
    };
    const runs = supportRuns(steps);
    runs.forEach(({ from: a, to: b }, i) => {
        if (b > a) {
            withSteps([[a, a + 1, 0]]);
            withSteps([[b, b + 1, 0]]);
        }
        if (a > 0 && !steps[a - 1]) {
            withSteps([[a - 1, a, 1]]);
            withSteps([[a - 1, a, 1], [b, b + 1, 0]]);
        }
        if (b < n - 1 && !steps[b + 1]) {
            withSteps([[b + 1, b + 2, 1]]);
            withSteps([[b + 1, b + 2, 1], [a, a + 1, 0]]);
        }
        if (i + 1 < runs.length) {
            const { from: c, to: d } = runs[i + 1];
            const join = [[b + 1, c, 1]];
            withSteps(join);
            withSteps(join, without(b, c));
            withSteps(join, without(a, d));
        }
    });
    if (runs.length > 0) {
        const first = runs[0].from;
        if (first > 0)
            withSteps([[0, first, 1]], without(0, first));
        const last = runs[runs.length - 1].to;
        if (last < n - 1)
            withSteps([[last + 1, n, 1]], without(last, n - 1));
    }
    for (const { from, to } of supportRuns(bends)) {
        for (const k of new Set([from, to])) {
            if (steps[k] === 1 && steps[k + 1] === 1) {
                const b = Uint8Array.from(bends);
                b[k] = 0;
                add(Uint8Array.from(steps), b);
            }
        }
    }
    return [...out.values()];
}

/**
 * The fit with no ambition (a floor on the second differences only) under sign constraints: whether the region
 * admits them at all. Iterates the active set as adaptiveRidge does, and stops once the fit is outside the region
 * by more than LEAVE_TOL (more constraints keep it out), so a rejected candidate's fit is not converged.
 */
function constrainedCenterFit(spec, signs, lambda, s, nb) {
    const cap = MAX_PENALTY_RATIO * spec.epsilon * spec.c.length / (nb * lambda);
    const active = { 1: signs[1] ? new Uint8Array(signs[1].length) : null,
        2: signs[2] ? new Uint8Array(signs[2].length) : null };
    const weights = () => ({
        lambda1: active[1] ? lambda : 0, w1: active[1] ? Float64Array.from(active[1], v => (v ? cap : 0)) : undefined,
        lambda2: active[2] ? lambda : 0, w2: active[2] ? Float64Array.from(active[2], v => (v ? cap : 0)) : undefined,
    });
    let fit = fitIterated({ ...spec, ...weights() });
    for (let k = 0; k < MAX_SIGN_REFITS && signViolations(fit.beta.map(v => v / s), signs, active, spec.nseg); k++) {
        fit = fitIterated({ ...spec, ...weights() }, { side: fit.side });
        // the active set only grows, so a fit already outside stays outside: stop there
        if (fit.maxRatio > 1 + LEAVE_TOL)
            break;
    }
    return fit;
}

/**
 * Sign constraints that would remove extremes or inflections of β' (support: its free second differences), each
 * added to the constraints already in force (current). The signs of the first differences (slopes; a level
 * straight piece takes its neighbors' sign) or of the free second differences (bending direction) form segments
 * of one sign; merging three neighboring segments into the first one's sign removes two sign changes (a maximum
 * and a minimum, or two inflections), and merging the first two or the last two removes one at an end.
 *
 * @returns {{1?: Int8Array, 2?: Int8Array}[]}
 */
function shapeCandidates(scaled, support, shape, current) {
    const u = differences(scaled, 1);
    const t = differences(scaled, 2);
    const candidates = [];
    const add = (d, segs) => {
        const K = segs.length;
        const merges = [];
        if (K >= 2) {
            // the first segment joins the second, or the last the one before (both ways when there are two)
            merges.push([0, 1, segs[1].sign], [K - 2, K - 1, segs[K - 2].sign]);
        }
        for (let k = 1; k + 1 < K; k++)
            merges.push([k - 1, k + 1, segs[k - 1].sign]);
        for (const [a, b, sign] of merges) {
            const cand = { 1: current?.[1] ? Int8Array.from(current[1]) : null,
                2: current?.[2] ? Int8Array.from(current[2]) : null };
            cand[d] ??= new Int8Array(d === 1 ? u.length : t.length);
            cand[d].fill(sign, segs[a].from, segs[b].to + 1);
            cand.key = `${current?.key ?? ''}|${d}:${segs[a].from}-${segs[b].to}:${sign}`;
            candidates.push(cand);
        }
    };
    if (shape.extremum > 0) {
        const runs = supportRuns(support);
        const sign = new Int8Array(u.length);
        for (let r = 0; r < u.length; r++)
            sign[r] = Math.abs(u[r]) > SPARSE_DELTA ? Math.sign(u[r]) : 0;
        // straight pieces that rise less than LEVEL_RISE over their length are level (as bendShapes)
        let from = 0;
        for (let k = 0; k <= runs.length; k++) {
            const to = k < runs.length ? runs[k].from : u.length - 1;
            if (Math.abs(u[to]) * Math.max(to - from + 1, 1) < LEVEL_RISE)
                sign.fill(0, from, to + 1);
            if (k < runs.length)
                from = runs[k].to + 1;
        }
        add(1, signSegments(sign));
    }
    if (shape.inflection > 0)
        add(2, signSegments(Int8Array.from(t, (v, r) => (support[r] ? Math.sign(v) : 0))));
    return candidates;
}

/** Maximal runs of one sign in a sequence of −1, 0, +1, zeros joining the run before them (the first, at the start). */
function signSegments(sign) {
    const segs = [];
    for (let r = 0; r < sign.length; r++) {
        if (sign[r] === 0)
            continue;
        if (segs.length === 0)
            segs.push({ from: 0, to: r, sign: sign[r] });
        else if (sign[r] === segs[segs.length - 1].sign) {
            segs[segs.length - 1].to = r;
        }
        else {
            segs[segs.length - 1].to = r - 1;
            segs.push({ from: r, to: r, sign: sign[r] });
        }
    }
    if (segs.length > 0)
        segs[segs.length - 1].to = sign.length - 1;
    return segs;
}

function shapeOptions(shape = {}) {
    const o = { ...SHAPE_DEFAULTS, ...shape };
    if (!(o.toFlat > 0 && o.toFlat <= 1) || !(o.extremum >= 0) || !(o.inflection >= 0) || !(o.length >= 0)
        || !(o.roundingLimit > 0) || !['sides', 'turns'].includes(o.extremesBy) || !Number.isFinite(o.flatWidth))
        throw new RangeError('fitShaped: toFlat in (0, 1], extremum, inflection and length ≥ 0, '
            + 'flatWidth finite, roundingLimit > 0, extremesBy \'sides\' or \'turns\' required');
    return o;
}

/**
 * @typedef {object} Bend  a run of free second differences, by index (inclusive), and what it costs (in units of
 *     λ, without the quadratic term)
 * @property {number} from
 * @property {number} to
 * @property {number} before   slope of β' (first difference) on its left
 * @property {number} after    on its right
 * @property {boolean} extremum  the straight pieces on its two sides slope in opposite directions (the last
 *     piece that was not level, before a level one); a piece is level when it rises less than LEVEL_RISE median
 *     half-widths over its length. With shape.extremesBy 'turns': it holds a turn of the coefficients
 * @property {number} extrema  the extremes charged to it: 0 or 1, or with 'turns' the turns it holds
 * @property {number} inflections  changes of the sign of the second differences at its differences
 * @property {number} cost
 * @property {number} [x]      its middle (fitShaped's result)
 */

/**
 * The bends of β' (scaled coefficients) with second differences t: the runs of the support (|t| > delta, or the
 * mask), their shapes and costs (fitShaped).
 *
 * @returns {Bend[]}
 */
function bendShapes(scaled, t, delta, shape, mask) {
    const m = mask ?? Uint8Array.from(t, v => (Math.abs(v) > delta ? 1 : 0));
    const u = differences(scaled, 1);
    const runs = supportRuns(m);
    // 'turns': each turn of the coefficients is charged to the bend that holds it (second difference r is centered
    // on coefficient r + 1), or, on a level piece, to the bend that completes it (the last bend, after them all)
    const turnsIn = shape.extremesBy === 'turns' ? new Int32Array(runs.length) : null;
    if (turnsIn && runs.length > 0) {
        for (const e of coefficientTurns(scaled)) {
            let k = runs.findIndex(run => run.to >= e - 1);
            if (k < 0)
                k = runs.length - 1;
            turnsIn[k]++;
        }
    }
    // A straight piece is level when it rises less than LEVEL_RISE over its whole length: a slight tilt the region
    // allows (5e-4 median half-widths per segment after a bend that levels off) is no extremum.
    const level = (slope, segments) => Math.abs(slope) * Math.max(segments, 1) < LEVEL_RISE;
    const bends = [];
    let lastSign = 0; // of the last straight piece that was not level
    let lastBend = 0; // sign of the last free second difference
    runs.forEach(({ from, to }, k) => {
        // first differences u[a..b] are equal along a straight piece: before this bend from the previous one's end
        const beforeLength = from - (k > 0 ? runs[k - 1].to + 1 : 0) + 1;
        const afterLength = (k + 1 < runs.length ? runs[k + 1].from : u.length - 1) - (to + 1) + 1;
        const before = u[from];
        const after = u[to + 1];
        if (!level(before, beforeLength))
            lastSign = Math.sign(before);
        const steepAfter = !level(after, afterLength);
        const extremum = steepAfter && lastSign !== 0 && Math.sign(after) !== lastSign;
        if (steepAfter)
            lastSign = Math.sign(after);
        let inflections = 0;
        for (let r = from; r <= to; r++) {
            const sg = Math.sign(t[r]);
            if (sg !== 0 && lastBend !== 0 && sg !== lastBend)
                inflections++;
            if (sg !== 0)
                lastBend = sg;
        }
        const steep = Math.max(Math.abs(before), Math.abs(after));
        const rho = steep > 0 ? Math.min(Math.abs(before), Math.abs(after)) / steep : 1;
        const extrema = turnsIn ? turnsIn[k] : (extremum ? 1 : 0);
        const cost = (to - from + 1) * (shape.toFlat + (1 - shape.toFlat) * rho)
            + shape.extremum * extrema + shape.inflection * inflections;
        bends.push({ from, to, before, after, extremum: extrema > 0, extrema, inflections, cost });
    });
    return bends;
}

/**
 * The turns of the coefficients β' (units of the median half-width): the indices of its local maxima and minima
 * that the sequence leaves by more than LEVEL_RISE on both sides, so a wiggle smaller than that is no turn (the
 * same allowance as a level piece's). A spline's slope changes sign no more often than its coefficients'
 * differences do (variation diminishing), so these bound the fit's own extremes, whatever its bends.
 *
 * @param {Float64Array} scaled
 * @returns {number[]}  ascending; a level top or bottom is reported where it starts
 */
export function coefficientTurns(scaled) {
    const turns = [];
    let dir = 0; // of the current stretch: +1 rising, −1 falling, 0 not yet known
    let at = 0; // index of the current stretch's extreme so far
    let lo = 0; // before a direction is known: indices of the least and greatest so far
    let hi = 0;
    for (let i = 1; i < scaled.length; i++) {
        const v = scaled[i];
        if (dir === 0) {
            if (v < scaled[lo])
                lo = i;
            if (v > scaled[hi])
                hi = i;
            if (v - scaled[lo] > LEVEL_RISE) {
                dir = 1;
                at = i;
            }
            else if (scaled[hi] - v > LEVEL_RISE) {
                dir = -1;
                at = i;
            }
        }
        else if ((v - scaled[at]) * dir > 0) {
            at = i;
        }
        else if ((scaled[at] - v) * dir > LEVEL_RISE) {
            turns.push(at);
            dir = -dir;
            at = i;
        }
    }
    return turns;
}

/**
 * @typedef {object} Terrace  a level stretch between two slopes that go the same way
 * @property {number} from   its first pinned first difference (index), the two runs of free ones beside it being
 *     the slopes
 * @property {number} to     its last
 * @property {number} rise   the rise it stands in for, in the region's half-widths there: the mean of the two
 *     slopes' sizes times the length the curve is level on
 * @property {number} [x0]   where the curve is level, from (fitShaped's result)
 * @property {number} [x1]   to
 */

/**
 * The terraces of β' (scaled coefficients, units of the median half-width): the runs of pinned first differences
 * with a run of free ones on each side whose mean slopes have the same sign. m pinned differences are m + 1 equal
 * coefficients, and a spline of degree deg is level where deg + 1 of them in a row are equal: over m − deg + 1
 * segments. With m < deg the curve is level nowhere: its slope only dips there, which is a change of slope and
 * no terrace (GISTEMP's pause of the 2000s, whose removal also straightened the rise after it). The reading is
 * the level length times the mean of the two slopes' sizes per segment, over the local half-width.
 *
 * @param {ArrayLike<number>} scaled
 * @param {Uint8Array} steps  free first differences
 * @param {number} deg
 * @param {function(number, number): number} halfOver  the half-width (median half-widths) where coefficients
 *     j0..j1 are equal
 * @returns {Terrace[]}
 */
function terraceReadings(scaled, steps, deg, halfOver) {
    const runs = supportRuns(steps);
    const slope = ({ from, to }) => (scaled[to + 1] - scaled[from]) / (to - from + 1);
    const out = [];
    for (let i = 0; i + 1 < runs.length; i++) {
        const left = slope(runs[i]);
        const right = slope(runs[i + 1]);
        if (left === 0 || Math.sign(left) !== Math.sign(right))
            continue;
        const from = runs[i].to + 1;
        const to = runs[i + 1].from - 1;
        const level = to - from + 1 - deg + 1;
        if (level < 1)
            continue;
        const rise = (Math.abs(left) + Math.abs(right)) / 2 * level / halfOver(from, to + 1);
        out.push({ from, to, rise });
    }
    return out;
}

/**
 * The cost of each free first difference in units of λ₁, by the region's width (shape.flatWidth = p):
 * u_r = (h_r/s)^−p where h_r > s, and 1 elsewhere (at most 1 for p > 0, at least 1 for p < 0). First difference
 * r is β_{r+1} − β_r; with B-splines of degree deg on knots x_l + k·step the two basis functions are centered at
 * x_l + (r − (deg − 1)/2)·step and one step on, so the difference acts around their middle,
 * x_l + (r + 1/2 − (deg − 1)/2)·step (kept inside [x_l, x_r]: the outer differences belong to the ends). h_r is
 * the median of the half-widths at the grid points within a step of there.
 *
 * @param {Phase2Spec} spec  grid and h: a band's check grid and half-widths; for Aₙ's boxes each interval's mean
 *     x and half-width, so that h_r is the median over the boxes centered within a step, of every length
 * @param {number} p  of either sign
 * @param {number} s  the median half-width (y units)
 * @returns {Float64Array|null}  nseg + deg − 1 weights above 0; null when p = 0 or there is no grid: all 1
 */
function widthWeights(spec, p, s) {
    if (p === 0 || !spec.grid)
        return null;
    const deg = spec.deg ?? 3;
    const step = (spec.xr - spec.xl) / spec.nseg;
    const u = new Float64Array(spec.nseg + deg - 1).fill(1);
    for (let r = 0; r < u.length; r++) {
        const at = Math.min(spec.xr, Math.max(spec.xl, spec.xl + (r + 0.5 - (deg - 1) / 2) * step));
        const near = [];
        for (let j = 0; j < spec.grid.length; j++) {
            if (Math.abs(spec.grid[j] - at) <= step)
                near.push(spec.h[j]);
        }
        if (near.length === 0)
            continue;
        near.sort((a, b) => a - b);
        const wide = near[near.length >> 1] / s;
        if (wide > 1)
            u[r] = wide ** -p;
    }
    return u;
}

/** Each bend's cost spread evenly over its differences (1 outside the bends), for the reweighting. */
function differenceCosts(bends, n) {
    const c = new Float64Array(n).fill(1);
    for (const b of bends)
        c.fill(b.cost / (b.to - b.from + 1), b.from, b.to + 1);
    return c;
}

/**
 * λ₁ and λ₂ for shaped bends: a·θ·G per step and a·(1 − θ)·G per plain bend difference, as sparseLambdas (S/G is
 * the region functional plus a·θ per step and a·(1 − θ) per plain bend difference).
 *
 * @param {{ambition: number, flat?: number, G: number}} opts  flat θ ∈ [0, 1], the share toward flat
 * @returns {{lambda1: number, lambda2: number}}
 */
export function shapedLambdas({ ambition, flat = 0, G }) {
    return sparseLambdas({ ambition, flat, G });
}

/**
 * The top of the shaped ambition's range: sparseMaxAmbition's, rescaled from its cheapest free difference
 * (min(θ, 1 − θ) of a·G) to the shaped one's, min(θ, (1 − θ)·toFlat) of a·G over the orders present.
 *
 * @param {Phase2Spec & {flat?: number, shape?: object}} spec
 * @returns {number}
 */
export function shapedMaxAmbition(spec) {
    const flat = spec.flat ?? 0;
    const toFlat = shapeOptions(spec.shape).toFlat;
    const cheapest = shares => Math.min(...shares.filter(v => v > 0));
    return sparseMaxAmbition(spec) * cheapest([flat, 1 - flat]) / cheapest([flat, (1 - flat) * toFlat]);
}

/** Maximal runs of ones in a 0/1 mask: [{from, to}], inclusive. */
function supportRuns(m) {
    const runs = [];
    let r = 0;
    while (r < m.length) {
        if (!m[r]) {
            r++;
            continue;
        }
        const from = r;
        while (r < m.length && m[r])
            r++;
        runs.push({ from, to: r - 1 });
    }
    return runs;
}

/**
 * The region terms of S, κ·Σdist²/h² + ε·Σ((g − t)/h)², for g in units of y (s: the median half-width; t the
 * target, the center by default).
 */
function regionObjective(spec, s, g) {
    const target = spec.target ?? spec.c;
    let sum = 0;
    for (let j = 0; j < g.length; j++) {
        const h = spec.h[j];
        const out = Math.max(0, Math.abs(g[j] - spec.c[j]) - h);
        const dev = g[j] - target[j];
        sum += (spec.kappa * out * out + spec.epsilon * dev * dev) / (h * h);
    }
    return sum;
}

/**
 * λ₁ and λ₂ for the sparse ambition: a·θ·G and a·(1 − θ)·G, so S/G is the region functional plus a·θ per flat
 * join and a·(1 − θ) per bend, whatever the grid density. A join's count does not grow with the segments, so,
 * unlike ambitionLambdas, there is no nseg factor.
 *
 * @param {{ambition: number, flat?: number, G: number}} opts
 * @returns {{lambda1: number, lambda2: number}}
 */
export function sparseLambdas({ ambition, flat = 0, G }) {
    return { lambda1: ambition * flat * G, lambda2: ambition * (1 - flat) * G };
}

/**
 * λ₁ and λ₂ for the power penalty a·(θ·∫|g'|^q + (1 − θ)·∫|g''|^q): a d-th difference of β' over nseg segments on
 * [0, 1] approximates g⁽ᵈ⁾/nseg^d, so Σ|D_dβ'|^q ≈ nseg^(1−dq)·∫|g⁽ᵈ⁾|^q, and λ_d = a·share·G·nseg^(dq−1) makes
 * S/G the region functional plus that penalty. At q = 2 these are ambitionLambdas'. θ = 0 (the default) is the
 * power penalty on second differences alone, toward straight. For q < 1 the integral favors ever sharper bends (or
 * steps), so the discrete penalty's sharpest join (one difference) leaves a dependence on nseg; a* absorbs it.
 *
 * @param {{ambition: number, q: number, flat?: number, G: number, nseg: number}} opts  flat θ ∈ [0, 1], the share
 *     on first differences (toward flat)
 * @returns {{lambda1: number, lambda2: number}}
 */
export function powerLambdas({ ambition, q, flat = 0, G, nseg }) {
    return {
        lambda1: ambition * flat * G * nseg ** (q - 1),
        lambda2: ambition * (1 - flat) * G * nseg ** (2 * q - 1),
    };
}

/**
 * Power (bridge) ambition: λ₂·Σ|D₂β'|^q, 0 < q ≤ 2, toward straight, plus optionally λ₁·Σ|D₁β'|^q toward flat
 * (powerLambdas' share θ; λ₁ = 0 by default). q = 2 is the squared differences; q = 1 is ℓ₁ trend filtering (Kim,
 * Koh, Boyd & Gorinevsky 2009; Tibshirani 2014), straight pieces with kinks, and on first differences the fused
 * lasso's total variation, flat pieces with steps; q → 0 approaches the count of bends (or steps). In terms of the
 * turning's distribution along x, smaller q concentrates it into fewer bends (lower entropy).
 *
 * Solved by majorize-minimize (Hunter & Li 2005, the local quadratic approximation of Fan & Li 2001): |t|^q is
 * concave in t² for q ≤ 2, so it lies below its tangent in t², (q/2)(t₀² + δ²)^((q−2)/2)·t² + const, and each step
 * is one fitIterated with those weights on each penalized order. S with |t|^q smoothed to (t² + δ²)^(q/2) never
 * increases. For q ≥ 1 the objective is convex and this approaches its minimizer; for q < 1 it is not, and the
 * result is a local minimum from the start, the fit without ambition (as fitSparse). Weights are capped as in
 * fitSparse, per order.
 *
 * @param {Phase2Spec & {q: number}} spec  lambda1, lambda2 from powerLambdas; w1 and w2 are ignored
 * @param {{maxReweights?: number}} [opts]
 * @returns {Phase2Fit & {ed: number, iterations: number, converged: boolean, side: Int8Array, reweights: number,
 *     settled: boolean, pieces: SparsePieces, support: Uint8Array[]}}  settled: S stopped falling (POWER_TOL)
 *     before maxReweights; pieces: bends (or steps) of at least POWER_BEND, as fitSparse's joins, for each
 *     penalized order
 */
export function fitPower(spec, opts = {}) {
    const start = performance.now();
    const q = spec.q;
    if (!(q > 0 && q <= 2))
        throw new RangeError('fitPower: 0 < q ≤ 2 required');
    const maxReweights = opts.maxReweights ?? MAX_POWER_REWEIGHTS;
    if (spec.data?.weight > 0)
        throw new RangeError('phase 2: a data term goes with squared differences only');
    const { s, nb } = prepare(spec);
    const G = spec.c.length;
    const orders = [[1, spec.lambda1 ?? 0], [2, spec.lambda2 ?? 0]].filter(([, lambda]) => lambda > 0);
    const base = { ...spec, w1: undefined, w2: undefined };
    let fit = fitIterated({ ...base, lambda1: 0, lambda2: 0 });
    let iterations = fit.iterations;
    let reweights = 0;
    let settled = orders.length === 0;
    const caps = orders.map(([, lambda]) => MAX_PENALTY_RATIO * spec.epsilon * G / (nb * lambda));
    const deltas = orders.map(([d]) => sparseDelta(d, spec.nseg));
    const penalty = (beta, size) => {
        const scaled = beta.map(v => v / s);
        return orders.reduce((sum, [d, lambda], i) => sum + lambda * differences(scaled, d)
            .reduce((a, t) => a + size(t, deltas[i]), 0), 0);
    };
    if (orders.length) {
        const smoothed = (beta, g) => regionObjective(spec, s, g) + penalty(beta, (t, delta) => (t * t + delta * delta)
            ** (q / 2));
        let previous = smoothed(fit.beta, fit.g);
        while (reweights < maxReweights) {
            reweights++;
            const scaled = fit.beta.map(v => v / s);
            const weights = {};
            orders.forEach(([d], i) => {
                weights[`w${d}`] = differences(scaled, d)
                    .map(v => Math.min((q / 2) * (v * v + deltas[i] * deltas[i]) ** ((q - 2) / 2), caps[i]));
            });
            fit = fitIterated({ ...base, ...weights }, { side: fit.side });
            iterations += fit.iterations;
            const current = smoothed(fit.beta, fit.g);
            const fell = previous - current;
            previous = current;
            if (fell <= POWER_TOL * Math.abs(current)) {
                settled = true;
                break;
            }
        }
    }
    const scaled = fit.beta.map(v => v / s);
    // a d-th difference t changes the fit by about |t|·nseg^(d−1) across the range (units of median h)
    const support = orders.map(([d]) => Uint8Array.from(differences(scaled, d),
        v => (Math.abs(v) * spec.nseg ** (d - 1) >= POWER_BEND ? 1 : 0)));
    const objective = regionObjective(spec, s, fit.g) + penalty(fit.beta, t => Math.abs(t) ** q);
    return {
        ...fit, objective, iterations, reweights, settled, support,
        pieces: sparsePieces(support, orders.map(([d]) => d), spec),
        ms: performance.now() - start,
    };
}

/**
 * The top of the power ambition's range, as maxAmbition's (which it equals at q = 2): the ambition at which the
 * reweighted penalty on the sharpest d-th difference of the fit without ambition, λ_d·(q/2)·|t_max|^(q−2), reaches
 * the cap on any difference's weight, MAX_PENALTY_RATIO times the center pull per coefficient, for the first
 * penalized order to get there. Smaller differences get larger weights (q < 2), so above it every difference of
 * that order is held at the cap and the fit is as straight (or flat) as the numbers allow.
 *
 * @param {Phase2Spec & {q: number, flat?: number}} spec  its λ₁, λ₂ are ignored; flat as powerLambdas
 * @returns {number}
 */
export function powerMaxAmbition(spec) {
    const q = spec.q;
    const flat = spec.flat ?? 0;
    const nb = spec.nseg + (spec.deg ?? 3);
    const G = spec.c.length;
    const pin = MAX_PENALTY_RATIO * spec.epsilon * G / nb;
    const free = fitIterated({ ...spec, w1: undefined, w2: undefined, lambda1: 0, lambda2: 0 });
    const { s } = prepare(spec);
    const scaled = free.beta.map(v => v / s);
    const unit = powerLambdas({ ambition: 1, q, flat, G, nseg: spec.nseg });
    const tops = [[1, unit.lambda1], [2, unit.lambda2]].filter(([, lambda]) => lambda > 0).map(([d, lambda]) => {
        const sharpest = differences(scaled, d).reduce((a, v) => Math.max(a, Math.abs(v)), 0);
        return pin / (lambda * (q / 2) * Math.max(sharpest, sparseDelta(d, spec.nseg)) ** (q - 2));
    });
    return Math.min(...tops);
}

/**
 * δ_d, the size below which a d-th difference of β' counts as zero: SPARSE_DELTA (in units of the median
 * half-width) for a step (d = 1); for d = 2 a bend θ changes the fit by about θ·nseg across [xl, xr], hence
 * SPARSE_DELTA/nseg.
 */
function sparseDelta(d, nseg) {
    return SPARSE_DELTA * nseg ** (1 - d);
}

/**
 * @typedef {object} SparsePieces
 * @property {{order: number, joins: {from: number, to: number, x: number}[], pieces: number, atEnds: number}[]}
 *     orders  for each penalized order d: the joins (maximal runs of nonzero d-th differences, by coefficient
 *     index, with x at their middle) and the pieces between them (flat for d = 1, straight for d = 2); a single
 *     piece is a constant or a line. A join that reaches the first or last coefficient (atEnds of them, 0–2)
 *     curves the fit's end rather than separating two pieces.
 */

/**
 * Pieces and joins from the support of a sparse fit (which d-th differences are free). Coefficient k of a cubic
 * B-spline basis peaks at xl + (k − 1)·(xr − xl)/nseg, so a run of differences r..r' (spanning coefficients
 * r..r' + d) is placed at the coefficient in its middle.
 *
 * @param {Uint8Array[]|Float64Array[]} support  per penalized order, 1 where the difference is free
 * @param {number[]} orders
 * @param {Phase2Spec} spec
 * @returns {SparsePieces}
 */
function sparsePieces(support, orders, spec) {
    const deg = spec.deg ?? 3;
    const step = (spec.xr - spec.xl) / spec.nseg;
    return {
        orders: orders.map((d, i) => {
            const m = support[i];
            const joins = supportRuns(m).map(({ from, to }) => {
                const mid = (from + to + d) / 2;
                return { from, to, x: spec.xl + (mid - (deg - 1) / 2) * step };
            });
            const atStart = joins.length > 0 && joins[0].from === 0 ? 1 : 0;
            const atEnd = joins.length > 0 && joins[joins.length - 1].to === m.length - 1 ? 1 : 0;
            return { order: d, joins, pieces: joins.length + 1 - atStart - atEnd, atEnds: atStart + atEnd };
        }),
    };
}
