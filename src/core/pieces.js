// Flat and sloped pieces (PLAN §1.4i): a phase-2 ambition penalty whose fit is continuous and piecewise linear,
// chosen by dynamic programming over its knots.
//
//     S/G = ε·mean_j ((g_j − c_j) / h_j)²  +  a·Σ_pieces cost(piece),     l_j ≤ g_j ≤ u_j at every grid point
//
// A piece is a maximal straight stretch of g between two knots, its length L a share of the x range. It is flat
// when its two ends are at the same level, and then costs φ·ℓ/(ℓ + L): little (φ of a sloped piece at most) and
// less the longer it is. Otherwise it is sloped and costs 1 + L/ℓ: more than a flat piece, and more the longer it
// is, so a rise is taken in a short, steep piece between flat ones (a sharp step) unless a long slope is cheaper
// than the steps the region would need. The units are a sloped piece's fixed cost; a scales them against the pull
// toward the center as the count of differences does (fit.js sparseLambdas: S/G is the region functional plus a
// per counted thing, with no factor for the segments). Both costs are subadditive in L, so two collinear pieces
// always cost more than the one they make, and the optimum never splits a straight stretch.
//
// The region is hard here (κ → ∞): every grid point's box holds g. That makes the search exact and fast: from a
// knot at (x_i, y_a), the slopes that keep a straight piece inside every box up to x_k are an interval, narrowed
// one grid point at a time, and the pull of such a piece is a quadratic in its slope, accumulated with it, so each
// (start, end) pair costs O(1) beyond the sweep. Knots sit at grid points (all of them up to MAX_KNOTS, else that
// many spread evenly over x), at levels on one ladder y₀ + kΔ shared by every knot (Δ = LEVEL_STEP median
// half-widths), so that two knots on the same rung are exactly level with each other; a box holding more than
// MAX_LEVELS rungs takes every 2nd, 4th, … of them. Each knot also has three levels of its own, which no other
// knot shares: its box's two edges and its center, so a box narrower than Δ still holds the fit and a long slope
// can run edge to edge.
//
// The fit is the exact minimizer of S over those knots and levels (a test checks it against brute force), not over
// all levels. Where a flat piece must fit a window narrower than Δ, whether a rung falls in it decides what the
// fit can do: measured on the 49 examples and signals (seed 1) at φ 0.2 and a = ε, shifting the band by a quarter,
// half and three quarters of Δ changed the pieces on 1 (GISTEMP, 5 or 6 flat pieces, S 0.53 to 0.64) and S by
// more than 10% on 3 more (ozone and wind 38%, the same pieces at other levels), by less than 2% on the rest.
//
// Cost: O(M·Y·(G + M·Y)) for M knots and Y levels per knot (at most MAX_KNOTS and MAX_LEVELS + OWN_LEVELS, some
// 10⁹ steps at worst), but a sweep from a start stops once its interval of slopes is empty and reaches only the
// rungs in that interval, so it is far less in practice: 1 to 304 ms in Node on the 96 examples and signals at
// seeds 1 to 3, the most where the region holds long level stretches (59 ms for a sine with n = 5000).
//
// The fit is not a B-spline: it carries its knots (x, y) and is read between them by linear interpolation
// (piecesValues). It has no coefficients β.

const LEVEL_STEP = 0.05; // median half-widths: the spacing of the levels a knot can take
const MAX_LEVELS = 200; // rungs per knot at most: a wider box takes every 2nd, 4th, … rung
const MAX_KNOTS = 300; // knot candidates at most: every grid point up to this many, else this many spread over x
const OWN_LEVELS = 3; // levels of a knot's own beyond the ladder's rungs: its box's two edges and its center
const RUNG_TOL = 1e-9; // share of Δ: a rung this close outside a box is inside it
export const PIECES_DEFAULTS = Object.freeze({
    flat: 0.25, // φ: a flat piece's cost at length 0, in sloped pieces' fixed costs (0.2 until 2026-12-13)
    length: 0.1, // ℓ: share of the x range; a flat piece of this length costs φ/2, a sloped one 2
});

/**
 * @typedef {object} Piece
 * @property {number} x0  where it starts (units of x)
 * @property {number} x1  where it ends
 * @property {number} y0  its value at x0
 * @property {number} y1  its value at x1
 * @property {boolean} flat  whether y0 = y1 (the same level)
 * @property {number} cost  in sloped pieces' fixed costs
 */

/**
 * The phase-2 fit with flat and sloped pieces: the continuous piecewise-linear g, with knots at grid points, that
 * minimizes ε·mean((g − c)/h)² + a·Σ cost(piece) while staying inside every box of the region (exact over the
 * knots and the levels the search allows, not over all levels; see the module comment).
 *
 * @param {{grid: Float64Array, c: Float64Array, h: Float64Array, epsilon: number, ambition: number,
 *     rows?: object, anchors?: object, xl?: number, xr?: number}} spec  a band's check grid (ascending x) with its
 *     center c and half-widths h (units of y), the pull ε and the ambition a; regionSpec's spec will do. Rows other
 *     than the grid's (Aₙ) and anchors are refused
 * @param {{flat?: number, length?: number, levelStep?: number, maxKnots?: number}} [costs]  φ and ℓ
 *     (PIECES_DEFAULTS); levelStep in median half-widths (LEVEL_STEP); maxKnots (MAX_KNOTS)
 * @returns {{g: Float64Array, knotX: Float64Array, knotY: Float64Array, parts: Piece[], flats: number,
 *     slopes: number, ed: number, objective: number, maxRatio: number, outside: number, levelStep: number,
 *     knotCandidates: number, ms: number, converged: boolean, settled: boolean}}  g: on the grid; knotX, knotY: the
 *     fit's knots, the ends included; ed: the free values, knots less flat pieces (1 for a constant, 2 for a line);
 *     objective: S/G; maxRatio and outside: the check against the region (outside is 0 up to rounding);
 *     levelStep: Δ in units of y
 * @throws {RangeError} for a region that is not a band on a grid, for anchors, and when no piecewise-linear path
 *     through the knots stays inside (knots thinned past a narrow turn of the region)
 */
export function fitPieces(spec, costs = {}) {
    const start = performance.now();
    if (spec.rows)
        throw new RangeError('phase 2: flat and sloped pieces need a band (boxes at points of x), not Aₙ');
    if (spec.anchors)
        throw new RangeError('phase 2: flat and sloped pieces take no anchors yet');
    const phi = costs.flat ?? PIECES_DEFAULTS.flat;
    const ell = costs.length ?? PIECES_DEFAULTS.length;
    if (!(phi >= 0) || !(ell > 0))
        throw new RangeError('phase 2: pieces need a flat cost ≥ 0 and a length > 0');
    const x = spec.grid;
    const c = spec.c;
    const h = spec.h;
    const G = x.length;
    const range = x[G - 1] - x[0];
    const pullWeight = spec.epsilon / G;
    const a = spec.ambition;
    const pieceCost = (flat, dx) => {
        const L = dx / range;
        return flat ? phi * ell / (ell + L) : 1 + L / ell;
    };

    const knots = knotColumns(G, x, costs.maxKnots ?? MAX_KNOTS);
    const M = knots.length;
    const knotAt = new Int32Array(G).fill(-1);
    knots.forEach((col, m) => {
        knotAt[col] = m;
    });

    // the ladder of levels, one for every knot, so that knots on the same rung are exactly level with each other
    const delta = (costs.levelStep ?? LEVEL_STEP) * median(h);
    let lowest = Infinity;
    for (let j = 0; j < G; j++)
        lowest = Math.min(lowest, c[j] - h[j]);
    const y0 = delta * Math.floor(lowest / delta);
    // Each knot's levels: the rungs in its box, every stride-th one where the box holds more than MAX_LEVELS
    // (strides are powers of 2, so a wide box's rungs are among a narrower one's and flat pieces can join them);
    // then its own levels, which no other knot shares: its box's lower edge, center and upper edge.
    const kStart = new Int32Array(M);
    const stride = new Int32Array(M);
    const rungs = new Int32Array(M);
    const levels = [];
    for (let m = 0; m < M; m++) {
        const j = knots[m];
        const lo = Math.ceil((c[j] - h[j] - y0) / delta - RUNG_TOL);
        const hi = Math.floor((c[j] + h[j] - y0) / delta + RUNG_TOL);
        let st = 1;
        while ((hi - lo + 1) / st > MAX_LEVELS)
            st *= 2;
        stride[m] = st;
        kStart[m] = Math.ceil(lo / st) * st;
        rungs[m] = Math.max(0, Math.floor((Math.floor(hi / st) * st - kStart[m]) / st) + 1);
        const v = new Float64Array(rungs[m] + OWN_LEVELS);
        for (let i = 0; i < rungs[m]; i++)
            v[i] = y0 + (kStart[m] + i * st) * delta;
        v[rungs[m]] = c[j] - h[j];
        v[rungs[m] + 1] = c[j];
        v[rungs[m] + 2] = c[j] + h[j];
        levels.push(v);
    }
    // the rung (index on the ladder) of a knot's level, or −1 for one of its own
    const rungOf = (m, i) => (i < rungs[m] ? kStart[m] + i * stride[m] : -1);
    const best = levels.map(v => new Float64Array(v.length).fill(Infinity));
    const fromKnot = levels.map(v => new Int32Array(v.length).fill(-1));
    const fromLevel = levels.map(v => new Int32Array(v.length).fill(-1));
    for (let i = 0; i < levels[0].length; i++) {
        const r = (levels[0][i] - c[0]) / h[0];
        best[0][i] = pullWeight * r * r;
    }

    for (let m = 0; m < M - 1; m++) {
        const col = knots[m];
        const xi = x[col];
        for (let ia = 0; ia < levels[m].length; ia++) {
            const base = best[m][ia];
            if (base === Infinity)
                continue;
            const ya = levels[m][ia];
            const flatRung = rungOf(m, ia);
            let sMin = -Infinity;
            let sMax = Infinity;
            let A = 0; // the pull over the piece's grid points, A·s² + B·s + C for slope s
            let B = 0;
            let C = 0;
            for (let k = col + 1; k < G; k++) {
                const dx = x[k] - xi;
                const tol = RUNG_TOL * delta / dx;
                sMin = Math.max(sMin, (c[k] - h[k] - ya) / dx);
                sMax = Math.min(sMax, (c[k] + h[k] - ya) / dx);
                if (sMin > sMax + 2 * tol)
                    break;
                const r = (ya - c[k]) / h[k];
                const q = dx / h[k];
                A += q * q;
                B += 2 * r * q;
                C += r * r;
                const n = knotAt[k];
                if (n < 0)
                    continue;
                const yLo = ya + (sMin - tol) * dx;
                const yHi = ya + (sMax + tol) * dx;
                const ys = levels[n];
                const bestN = best[n];
                const slopedCost = base + a * pieceCost(false, dx);
                const st = stride[n];
                const d = flatRung - kStart[n];
                const flatAt = flatRung >= 0 && d >= 0 && d % st === 0 && d / st < rungs[n] ? d / st : -1;
                const from = Math.max(0, Math.ceil((Math.ceil((yLo - y0) / delta - RUNG_TOL) - kStart[n]) / st));
                const to = Math.min(rungs[n] - 1,
                    Math.floor((Math.floor((yHi - y0) / delta + RUNG_TOL) - kStart[n]) / st));
                const inReach = Math.max(0, to - from + 1);
                for (let t = 0; t < inReach + OWN_LEVELS; t++) {
                    // the rungs in reach, then the knot's own levels where in reach
                    const ib = t < inReach ? from + t : rungs[n] + t - inReach;
                    if (ib >= rungs[n] && (ys[ib] < yLo || ys[ib] > yHi))
                        continue;
                    const s = (ys[ib] - ya) / dx;
                    const pull = pullWeight * (A * s * s + B * s + C);
                    const total = pull + (ib === flatAt ? base + a * pieceCost(true, dx) : slopedCost);
                    if (total < bestN[ib]) {
                        bestN[ib] = total;
                        fromKnot[n][ib] = m;
                        fromLevel[n][ib] = ia;
                    }
                }
            }
        }
    }

    // back from the cheapest level at the last knot
    const last = M - 1;
    let ib = -1;
    for (let i = 0; i < levels[last].length; i++) {
        if (best[last][i] < (ib < 0 ? Infinity : best[last][ib]))
            ib = i;
    }
    if (ib < 0) {
        throw new RangeError('phase 2: no flat and sloped pieces stay inside the region through the knots '
            + `allowed (${M} of ${G} grid points)`);
    }
    const objective = best[last][ib];
    const pathKnot = [];
    const pathLevel = [];
    for (let m = last, i = ib; m >= 0; ) {
        pathKnot.push(m);
        pathLevel.push(i);
        const pm = fromKnot[m][i];
        i = fromLevel[m][i];
        m = pm;
    }
    pathKnot.reverse();
    pathLevel.reverse();
    const knotX = Float64Array.from(pathKnot, m => x[knots[m]]);
    const knotY = Float64Array.from(pathKnot, (m, p) => levels[m][pathLevel[p]]);
    const pieces = [];
    for (let p = 0; p + 1 < pathKnot.length; p++) {
        const r = rungOf(pathKnot[p], pathLevel[p]);
        const flat = r >= 0 && r === rungOf(pathKnot[p + 1], pathLevel[p + 1]);
        pieces.push({ x0: knotX[p], x1: knotX[p + 1], y0: knotY[p], y1: knotY[p + 1], flat,
            cost: pieceCost(flat, knotX[p + 1] - knotX[p]) });
    }
    const g = piecewiseLinear(knotX, knotY, x);
    let maxRatio = 0;
    let outside = 0;
    for (let j = 0; j < G; j++) {
        const ratio = Math.abs(g[j] - c[j]) / h[j];
        maxRatio = Math.max(maxRatio, ratio);
        if (ratio > 1 + RUNG_TOL)
            outside++;
    }
    const flats = pieces.filter(p => p.flat).length;
    return {
        g, knotX, knotY, parts: pieces, flats, slopes: pieces.length - flats, ed: knotX.length - flats, objective,
        maxRatio, outside, levelStep: delta, knotCandidates: M, ms: performance.now() - start,
        converged: true, settled: true,
    };
}

/**
 * A flat-and-sloped-pieces fit's values at x: linear between its knots, and beyond its ends along its end
 * pieces.
 *
 * @param {{knotX: Float64Array, knotY: Float64Array}} fit  fitPieces's
 * @param {ArrayLike<number>} at  x, any order
 * @returns {Float64Array}
 */
export function piecesValues(fit, at) {
    return piecewiseLinear(fit.knotX, fit.knotY, at);
}

function piecewiseLinear(kx, ky, at) {
    const out = new Float64Array(at.length);
    const n = kx.length;
    if (n === 1) {
        out.fill(ky[0]);
        return out;
    }
    for (let j = 0; j < at.length; j++) {
        const v = at[j];
        // the piece holding v (the first or last beyond the ends), by bisection
        let lo = 0;
        let hi = n - 1;
        while (hi - lo > 1) {
            const mid = (lo + hi) >> 1;
            if (kx[mid] <= v)
                lo = mid;
            else
                hi = mid;
        }
        const t = (v - kx[lo]) / (kx[hi] - kx[lo]);
        out[j] = ky[lo] + t * (ky[hi] - ky[lo]);
    }
    return out;
}

/**
 * The grid points a knot may sit at: all of them up to `most`, else `most` spread evenly over x (the nearest grid
 * point to each), the two ends always.
 */
function knotColumns(G, x, most) {
    if (G <= most)
        return Int32Array.from({ length: G }, (_, j) => j);
    const cols = [0];
    let j = 0;
    for (let m = 1; m < most - 1; m++) {
        const want = x[0] + m * (x[G - 1] - x[0]) / (most - 1);
        while (j + 1 < G && Math.abs(x[j + 1] - want) <= Math.abs(x[j] - want))
            j++;
        if (j > cols[cols.length - 1] && j < G - 1)
            cols.push(j);
    }
    cols.push(G - 1);
    return Int32Array.from(cols);
}

function median(values) {
    const sorted = Float64Array.from(values).sort();
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}
