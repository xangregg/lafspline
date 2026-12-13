// Built-in test signals on t ∈ [0, 1] and simulated data y = f(tᵢ) + σ·Zᵢ at evenly spaced tᵢ from 0 to 1
// (the paper's §1 has tᵢ = i/n: designPoints).
// Donoho–Johnstone constants as in WaveLab's MakeSignal. SIGNALS are the app's menu; Blocks, Bumps and Doppler
// (TEST_SIGNALS) are not offered there (lafspline: academic tests of jump and spike detection, closer to tautfit's
// subject) but simulate as before, for the tests and tools that use them.
//
// Two things a signal may have of its own (lafspline): an x range in place of [0, 1], its design points being
// xl + (xr − xl)·tᵢ, and Bernoulli noise in place of Gaussian, y being 1 with probability f and else 0, for which
// σ is not read. The exam pass rates have both: the textbook setting of logistic regression, pass or fail by
// hours of study.
//
// Two more (lafspline): x drawn by the seed in place of the even tᵢ, with a density of the signal's own (place),
// and noise whose sd changes along x (spread), since data are seldom evenly spaced or evenly noisy. Four signals
// have them, each an even signal's curve where it has one, so that the two can be compared: a sine with most x
// near 0, a logistic ramp with no x where it rises, a straight line whose noise grows with x, and a rise to a
// plateau that is sparse and noisy at high x. Two more have a curve of their own: an arch, a quadratic, sparse
// and noisy at both edges, and a decline to a level stretch just above zero whose noise falls with it, as the
// ozone readings by wind speed do. Two more are the straight line again, with uniform x drawn by the seed and four
// times its noise, and with few x in the middle, a straight line being where a fit at the defaults did poorly.
// The decline draws counts (noise: 'negbin'): whole numbers from 0 up with the
// curve as their mean and more variance than a Poisson count has, so that no value is below zero and the
// variance falls with the mean by itself; σ is not read for it either.
//
// Last, a signal may give its whole draw (draw) and its truth in x (truth), where its x and its noise are more
// than place and spread say: the five stand-ins (standins.js), four of which were files of one draw each.
//
// A draw's generator starts from its signal's name, n and seed hashed (drawSeed, lafspline, 2026-12-11), so that
// each signal and size has noise of its own at a seed; with the seed as given they shared one (opts.sharedSeed
// keeps that, for the tests pinned to a draw).

import { createRng } from './rng.js';
import { STAND_IN_SIGNALS } from './standins.js';

const FNV_OFFSET = 0x811c9dc5; // FNV-1a's 32-bit offset basis (drawSeed)
const FNV_PRIME = 0x01000193;  // FNV-1a's 32-bit prime

const DJ_POS = [0.10, 0.13, 0.15, 0.23, 0.25, 0.40, 0.44, 0.65, 0.76, 0.78, 0.81];
const BLOCKS_HGT = [4, -5, 3, -4, 5, -4.2, 2.1, 4.3, -3.1, 2.1, -4.2];
const BUMPS_HGT = [4, 5, 3, 4, 5, 4.2, 2.1, 4.3, 3.1, 5.1, 4.2];
const BUMPS_WTH = [0.005, 0.005, 0.006, 0.01, 0.01, 0.03, 0.01, 0.01, 0.005, 0.008, 0.005];
// The sizes a signal is scored at, as multiples of its own n (signalSizes): its own, a third and a sixth, so that
// a target is met on small samples too and not at one n alone. A signal says otherwise in its sizes: one that is
// small already takes larger ones, and one whose target cannot be seen at another n leaves that n out.
export const SIZE_FACTORS = Object.freeze([1, 1 / 3, 1 / 6]);
export const LARGER_SIZES = Object.freeze([1, 3, 6]); // for a signal that is small at its own n
const DJ_SD = 7; // conventional sd(f) for the Donoho–Johnstone signals with σ = 1
const BOX_CENTER = 0.5; // eq. (18)
const BOX_HALF_WIDTH = 0.01; // eq. (18): b((t − 1/2)/0.01), b = 1 on [−1, 1]
const BOX_EDGE_TOL = 1e-9; // relative; keeps design points on the closed edges (e.g. t = 0.49) inside
const RAMP_CENTER = 0.5;
const RAMP_SCALE = 0.04; // logistic ramp steepness, units of t
const STEP_EDGES = [1 / 3, 2 / 3]; // three equal flat spans, at the STEP_LEVELS
const STEP_LEVELS = [0, 1, 0.5];
const STEP_EDGE_TOL = 1e-9; // relative; t on an edge (n a multiple of 3) belongs to the span it starts
const CLEVELAND_PIECES = 3; // equal spans of t, each with its own curve of z = 0 … 1 along the span
const CLEVELAND_LEVEL = 5; // units of y: where the pieces meet
// The signals with drawn x and changing noise. Set by hand in round numbers; none was adjusted toward a score.
const SKEW_POWER = 2; // x = u^this for u uniform: at 2 half the x are below 0.25 and a tenth above 0.81
const GAP = [0.35, 0.65]; // no x between these: the logistic ramp goes from 2% to 98% inside
const FAN = [0.2, 1.6]; // the noise's sd as a multiple of σ: at x = 0, and its rise to x = 1 (1 at the middle)
const PLATEAU_RATE = 5; // the rise to a plateau, 1 − e^(−this·t): 92% of the way at t = 0.5
const PLATEAU_SPREAD = [0.5, 2]; // its noise's sd as a multiple of σ: at x = 0, and its rise to x = 1
const NOISY_LINE_SIGMA = 1; // four times the line's σ: its whole rise is one sd of the noise
const THIN_MIDDLE = [0.3, 0.7]; // the stretch of t where the thin-middle line has few x
const THIN_SHARE = 0.1; // the share of its x drawn there: a sixth of the density at the edges
const ARCH_SPREAD = [0.5, 6]; // the arch's noise sd as a multiple of σ: at the middle, and its rise with (t − ½)²,
// so 2 at the edges
const DECLINE_END = 0.7; // t from which the decline is level: 0.6 at first, the level stretch then cut by a quarter
const DECLINE_LEVEL = 2; // counts: the mean it ends at, just above zero
const DECLINE_DROP = 60; // counts: how far above the level the mean starts
// The size of the counts' negative binomial distribution: their variance is μ + μ²/this at mean μ, so the sd is
// 23 at the start (mean 62), 8.9 at t = 0.3 (mean 22) and 1.6 on the level stretch. A whole number, since a draw
// is made as a sum of this many geometric counts.
const DECLINE_SIZE = 8;
const EXAM_HOURS = [0.5, 6.5]; // hours of study: the range of x
// The seed the app starts the exam pass rates at, and their thumbnail is drawn at (startSeed): at START_SEED the
// draw is the most unlucky of seeds 1 to 12, the true curve 1.77 half-widths off the center of the band at the
// defaults (the others 0.76 to 1.47). This one is their median by that measure (1.04), chosen by it and not by a
// fit, so that it holds when the fitter's defaults change (2026-12-12). The scores and tests read seeds 1 to 5
// and 6 to 10 as for every signal.
const EXAM_SEED = 11;
export const START_SEED = 1; // the seed the app starts a signal at, and draws its thumbnail at, unless it has one
export const EXAM_MIDPOINT = 3; // hours at which the probability of passing is ½
// per hour: the log odds of passing rise by this much for each hour, so the probability goes from 10% to 90% in
// 2·ln 9/3 = 1.46 hours. At 1.5, as it was, the curve rose through the stretches its target calls level; at 5 it
// shows every feature of that target, and the data are all 0 or all 1 over stretches so long that a band made by
// resampling has no width there. 3 is between: the curve misses the target's first level stretch by a little
export const EXAM_SLOPE = 3;

function blocks(t) {
    let f = 0;
    for (let j = 0; j < DJ_POS.length; j++)
        f += BLOCKS_HGT[j] * (1 + Math.sign(t - DJ_POS[j])) / 2;
    return f;
}

function bumps(t) {
    let f = 0;
    for (let j = 0; j < DJ_POS.length; j++)
        f += BUMPS_HGT[j] / Math.pow(1 + Math.abs((t - DJ_POS[j]) / BUMPS_WTH[j]), 4);
    return f;
}

function heavisine(t) {
    return 4 * Math.sin(4 * Math.PI * t) - Math.sign(t - 0.3) - Math.sign(0.72 - t);
}

function doppler(t) {
    return Math.sqrt(t * (1 - t)) * Math.sin(2 * Math.PI * 1.05 / (t + 0.05));
}

function step(t) {
    let k = 0;
    while (k < STEP_EDGES.length && t >= STEP_EDGES[k] * (1 - STEP_EDGE_TOL))
        k++;
    return STEP_LEVELS[k];
}

/**
 * The artificial example of W. S. Cleveland, Visualizing Data (Hobart Press, 1993): three smooth pieces joined
 * end to end, each on a third of t with z running 0 … 1 along it:
 *   5 − √(1 − z), then 5 + sin(2πz), then 5 + z²/2.
 * Every piece starts or ends at 5, so the curve is continuous; the first ends in a vertical tangent (the slope of
 * −√(1 − z) is unbounded at z = 1), and the slope jumps at both seams.
 *
 * It was an example data set before (one draw, x = 5 … 10, 50 points a piece with z = j/49, so that both points
 * next to a seam had f = 5); here the pieces are thirds of t and the design is even like every signal's.
 * Defined for every t: the truth is drawn on the check grid, not only at the design points.
 */
function cleveland(t) {
    const k = Math.min(Math.max(Math.floor(CLEVELAND_PIECES * t), 0), CLEVELAND_PIECES - 1);
    const z = CLEVELAND_PIECES * t - k;
    if (k === 0)
        return CLEVELAND_LEVEL - Math.sqrt(Math.max(1 - z, 0));
    if (k === 1)
        return CLEVELAND_LEVEL + Math.sin(2 * Math.PI * z);
    return CLEVELAND_LEVEL + z * z / 2;
}

/**
 * The quantile function of the triangular density on [0, 1], the density of the mean of two uniforms: none at
 * the edges, most at the middle, 2% of x below 0.1 and 2% above 0.9.
 */
function triangular(u) {
    return u < 0.5 ? Math.sqrt(u / 2) : 1 - Math.sqrt((1 - u) / 2);
}
const TRIANGULAR_SAYS = '√(U/2) below ½, 1 − √((1 − U)/2) from there';

/**
 * The quantile function of a density thin on THIN_MIDDLE: THIN_SHARE of the x uniform there, the rest split
 * evenly between the two edges and uniform on each.
 */
function thinMiddle(u) {
    const [a, b] = THIN_MIDDLE;
    const edge = (1 - THIN_SHARE) / 2; // the share of x below a, and above b
    if (u < edge)
        return a * u / edge;
    if (u < edge + THIN_SHARE)
        return a + (b - a) * (u - edge) / THIN_SHARE;
    return b + (1 - b) * (u - edge - THIN_SHARE) / edge;
}
const THIN_SAYS = (() => {
    // rounded, for the binary tails of differences (0.7 − 0.3 is 0.39999999999999997)
    const r = v => Number(v.toPrecision(12));
    const [a, b] = THIN_MIDDLE;
    const edge = r((1 - THIN_SHARE) / 2);
    const cut = r(edge + THIN_SHARE);
    return `${a}·U/${edge} below ${edge}, ${a} + ${r(b - a)}·(U − ${edge})/${THIN_SHARE} below ${cut}, `
        + `${b} + ${r(1 - b)}·(U − ${cut})/${edge} from there`;
})();

/** The decline's height above its level: a parabola from 1 at t = 0 that meets the level with no corner. */
function declineHeight(t) {
    return t < DECLINE_END ? (1 - t / DECLINE_END) ** 2 : 0;
}

/**
 * @typedef {object} SignalSpec
 * @property {string} label
 * @property {string} short    a few words, for where the label does not fit (under a thumbnail)
 * @property {function(number): number} f   signal on t ∈ [0, 1]
 * @property {number} n        default sample size
 * @property {number} [seed]   the seed the app starts it at and draws its thumbnail at; START_SEED without
 * @property {number} sigma    default noise sd (not read where the signal names its noise: readsSigma)
 * @property {'bernoulli'|'negbin'|'own'} [noise]  'bernoulli': y is 1 with probability f and else 0. 'negbin': y
 *     is a count, negative binomial with mean f and the signal's size. 'own': the signal's draw makes it. The
 *     others add σ·Z to f
 * @property {function(number, object): {x: Float64Array, y: Float64Array}} [draw]  the signal's own draw of n
 *     observations from a generator of rng.js, x increasing and in the signal's own units; then f, place, spread
 *     and sd are not read, and truth is
 * @property {function(number): number} [truth]  with draw: the mean of y at x
 * @property {number} [size]  under 'negbin', a whole number: the counts' variance is f + f²/size
 * @property {[number, number]} [x]  the range of x, the design points being xl + (xr − xl)·tᵢ; [0, 1] without
 * @property {{x: string, y: string}} [axes]  axis titles, with units; t and y without
 * @property {function(number): number} [place]  x drawn by the seed: tᵢ = place(Uᵢ) for uniform Uᵢ, sorted, in
 *     place of i/n. Nondecreasing from [0, 1] to [0, 1], the quantile function of the density of x. Not with sd
 * @property {function(number): number} [spread]  the noise's sd at t as a multiple of σ, positive; 1 without
 * @property {{x?: string, noise?: string, recipe?: string}} [says]  place and spread as formulas, for the data's
 *     note: x in U (uniform), the noise's sd in σ and t as a factor that Z multiplies; with draw, the whole
 *     recipe in words
 * @property {number[]} [sizes]  the sizes it is scored at, as multiples of n; SIZE_FACTORS without
 * @property {number|null} sd  if set, f is rescaled so its sd over the design points equals this
 */

/** @type {Record<string, SignalSpec>} the app's simulated signals */
export const SIGNALS = {
    heavisine: { label: 'HeaviSine', short: 'HeaviSine', f: heavisine, n: 1024, sigma: 1, sd: DJ_SD },
    exp5: {
        label: 'exp(5t) (paper Fig. 3)',
        short: 'exp(5t)',
        f: t => Math.exp(5 * t),
        n: 1000, sigma: 5, sd: null,
        // its own n alone: at a third and a sixth the true curve itself leaves its target (0.51 and 0.60 against
        // 0.31 at n, seeds 1 to 5). The target's bows are counted in half-widths of the band, which is wider at a
        // smaller n, so the same curve bows by fewer of them (11 over the whole range at a sixth, 25 at n)
        sizes: [1],
    },
    sine: {
        label: 'sin(4πt) (paper Fig. 6)',
        short: 'sin(4πt)',
        f: t => Math.sin(4 * Math.PI * t),
        n: 500, sigma: 0.2, sd: null,
    },
    box: {
        label: 'Narrow box (paper eq. 18)',
        short: 'Narrow box',
        f: t => (Math.abs((t - BOX_CENTER) / BOX_HALF_WIDTH) <= 1 + BOX_EDGE_TOL ? 1 : 0),
        n: 500, sigma: 0.25, sd: null,
        // not a sixth: at n = 83 one observation is in the box (3 at 167, 10 at 500), which no fit can then show
        // (0.54 at the defaults against 0.28 at n and 0.27 at a third, the truth scoring 0 at all three)
        sizes: [1, 1 / 3],
    },
    step: { label: 'Step (thirds at 0, 1, ½)', short: 'Step', f: step, n: 500, sigma: 0.25, sd: null },
    noise: { label: 'Pure noise', short: 'Pure noise', f: () => 0, n: 500, sigma: 1, sd: null },
    line: { label: 'Straight line', short: 'Straight line', f: t => t, n: 500, sigma: 0.25, sd: null },
    ramp: {
        label: 'Logistic ramp',
        short: 'Logistic ramp',
        f: t => 1 / (1 + Math.exp(-(t - RAMP_CENTER) / RAMP_SCALE)),
        n: 500, sigma: 0.2, sd: null,
    },
    'cleveland-curve': {
        label: 'Cleveland curve, three pieces',
        short: 'Cleveland curve',
        f: cleveland,
        n: 150, sigma: 0.2, sd: null,
    },
    'exam-pass': {
        label: 'Exam pass or fail by hours of study',
        short: 'Exam pass',
        // the probability of passing, a logistic curve in the hours t stands for
        f: t => 1 / (1 + Math.exp(-EXAM_SLOPE * (EXAM_HOURS[0] + (EXAM_HOURS[1] - EXAM_HOURS[0]) * t - EXAM_MIDPOINT))),
        n: 200, sigma: 0, sd: null,
        seed: EXAM_SEED,
        noise: 'bernoulli',
        x: EXAM_HOURS,
        axes: { x: 'Hours of study', y: 'Passed (1) or failed (0)' },
    },
    // from here: x drawn by the seed and noise that changes along x; after the others, which keep their places
    'sine-skewed': {
        label: 'sin(4πt), most x near 0',
        short: 'Sine, skewed x',
        f: t => Math.sin(4 * Math.PI * t),
        n: 500, sigma: 0.2, sd: null,
        place: u => u ** SKEW_POWER,
        says: { x: `U^${SKEW_POWER}` },
    },
    'ramp-gap': {
        label: 'Logistic ramp, no x where it rises',
        short: 'Ramp with a gap',
        f: t => 1 / (1 + Math.exp(-(t - RAMP_CENTER) / RAMP_SCALE)),
        n: 500, sigma: 0.2, sd: null,
        // half the x on each side of the gap, uniform there
        place: u => (u < 0.5 ? 2 * u * GAP[0] : GAP[1] + (2 * u - 1) * (1 - GAP[1])),
        says: { x: `${2 * GAP[0]}·U below ½, ${GAP[1]} + ${2 * (1 - GAP[1])}·(U − ½) from there` },
    },
    'line-fan': {
        label: 'Straight line, noise growing with x',
        short: 'Line, fanning',
        f: t => t,
        n: 500, sigma: 0.25, sd: null,
        spread: t => FAN[0] + FAN[1] * t,
        says: { noise: `σ·(${FAN[0]} + ${FAN[1]}·t)` },
    },
    'plateau-sparse': {
        label: 'Rise to a plateau, sparse and noisy at high x',
        short: 'Sparse and noisy',
        f: t => 1 - Math.exp(-PLATEAU_RATE * t),
        n: 300, sigma: 0.1, sd: null,
        place: u => u ** SKEW_POWER,
        spread: t => PLATEAU_SPREAD[0] + PLATEAU_SPREAD[1] * t,
        says: { x: `U^${SKEW_POWER}`, noise: `σ·(${PLATEAU_SPREAD[0]} + ${PLATEAU_SPREAD[1]}·t)` },
    },
    'arch-edges': {
        label: 'Quadratic arch, sparse and noisy at the edges',
        short: 'Arch, thin edges',
        f: t => 4 * t * (1 - t),
        n: 300, sigma: 0.15, sd: null,
        place: triangular,
        spread: t => ARCH_SPREAD[0] + ARCH_SPREAD[1] * (t - 0.5) ** 2,
        says: { x: TRIANGULAR_SAYS,
            noise: `σ·(${ARCH_SPREAD[0]} + ${ARCH_SPREAD[1]}·(t − ½)²)` },
    },
    'decline-flat': {
        label: 'Counts declining to a level just above zero',
        short: 'Decline to flat',
        // the mean count
        f: t => DECLINE_LEVEL + DECLINE_DROP * declineHeight(t),
        n: 200, sigma: 0, sd: null,
        noise: 'negbin',
        size: DECLINE_SIZE,
        // sparse at both edges, as the ozone readings by wind speed are
        place: triangular,
        says: { x: TRIANGULAR_SAYS },
        axes: { x: 't', y: 'Count' },
    },
    'line-noisy': {
        label: 'Straight line, very noisy, uniform x',
        short: 'Line, very noisy',
        f: t => t,
        n: 500, sigma: NOISY_LINE_SIGMA, sd: null,
        place: u => u,
        says: { x: 'U' },
    },
    'line-thin-middle': {
        label: 'Straight line, few x in the middle',
        short: 'Line, sparse mid',
        f: t => t,
        n: 500, sigma: 0.25, sd: null,
        place: thinMiddle,
        says: { x: THIN_SAYS },
    },
    ...STAND_IN_SIGNALS,
};

/** @type {Record<string, SignalSpec>} signals for tests and tools only, not in the app's menu */
export const TEST_SIGNALS = {
    blocks: { label: 'Blocks', f: blocks, n: 1024, sigma: 1, sd: DJ_SD },
    bumps: { label: 'Bumps', f: bumps, n: 1024, sigma: 1, sd: DJ_SD },
    doppler: { label: 'Doppler', f: doppler, n: 1024, sigma: 1, sd: DJ_SD },
};

function specOf(name) {
    return SIGNALS[name] ?? TEST_SIGNALS[name];
}

/**
 * Design points tᵢ = i/(n − 1), i = 0..n − 1: evenly spaced from 0 to 1 with both ends, so that the x range is
 * the same at every n (lafspline: a target's stretches are in x and may not reach outside the data, and a
 * signal is scored at several n). The paper's §1 has tᵢ = i/n, i = 1..n, from 1/n to 1, which they were until
 * 2026-12-10. A single point is at 0.
 *
 * @param {number} n
 * @returns {Float64Array}
 */
export function designPoints(n) {
    const t = new Float64Array(n);
    for (let i = 1; i < n; i++)
        t[i] = i / (n - 1);
    return t;
}

/**
 * The sizes a signal is scored at: its own n first, then n times each of its other factors, rounded.
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @returns {number[]}
 */
export function signalSizes(name) {
    const spec = specOf(name);
    if (!spec)
        throw new RangeError(`unknown signal '${name}'`);
    return (spec.sizes ?? SIZE_FACTORS).map(factor => Math.round(spec.n * factor));
}

/**
 * Whether a signal's noise has the sd σ: not where it draws 1 or 0, or counts, whose variance follows from f.
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @returns {boolean}
 */
export function readsSigma(name) {
    return !specOf(name)?.noise;
}

/**
 * The seed the app starts a signal at, when it is chosen or named in a link without a seed, and its thumbnail is
 * drawn at: its own, or START_SEED. The tools' seeds are their own and do not read it.
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @returns {number}
 */
export function startSeed(name) {
    return specOf(name)?.seed ?? START_SEED;
}

/**
 * A negative binomial count with mean `mean` and size `size` (variance mean + mean²/size): the failures before
 * `size` successes at success probability p = size/(size + mean), drawn as a sum of `size` geometric counts, each
 * by inversion, ⌊ln U / ln(1 − p)⌋. Exact, and `size` uniforms a draw whatever the mean. O(size).
 *
 * @param {number} mean  ≥ 0
 * @param {number} size  a whole number ≥ 1
 * @param {{uniform: function(): number}} rng
 * @returns {number}  a whole number ≥ 0
 */
export function negativeBinomial(mean, size, rng) {
    let count = 0;
    const logMiss = Math.log(mean / (size + mean)); // ln(1 − p); −∞ at mean 0, where every count is 0
    for (let k = 0; k < size; k++) {
        const u = 1 - rng.uniform(); // in (0, 1], so that its log is finite
        if (mean > 0)
            count += Math.floor(Math.log(u) / logMiss);
    }
    return count;
}

/**
 * A signal's positions in t: the even design points, or for a signal with drawn x (place) the next n uniforms of
 * `rng` put through place and sorted, with the lowest then placed at 0 and the highest at 1. The one place
 * they come from: f, x and the noise's spread are all read at these.
 *
 * @param {SignalSpec} spec
 * @param {number} n
 * @param {{uniform: function(): number}|null} rng  needed for a signal with drawn x; n draws are taken from it
 * @returns {Float64Array}  increasing
 */
function positions(spec, n, rng) {
    if (!spec.place)
        return designPoints(n);
    if (!rng)
        throw new RangeError('this signal\'s x are drawn by the seed: give the seed');
    const t = new Float64Array(n);
    for (let i = 0; i < n; i++)
        t[i] = spec.place(rng.uniform());
    t.sort();
    // the lowest at 0 and the highest at 1: one x range on every draw, as the even design has, since a target's
    // stretches may not reach outside the data
    if (n > 0)
        t[0] = 0;
    if (n > 1)
        t[n - 1] = 1;
    return t;
}

/**
 * The paper's design points tᵢ = i/n, i = 1..n (§1); 0-based index i holds (i + 1)/n. What designPoints gave
 * until 2026-12-10, kept for the tests whose data are pinned to it (simulate's opts.paper).
 *
 * @param {number} n
 * @returns {Float64Array}
 */
export function paperPoints(n) {
    const t = new Float64Array(n);
    for (let i = 0; i < n; i++)
        t[i] = (i + 1) / n;
    return t;
}

/**
 * A signal's design points in its own x: the even tᵢ, or xl + (xr − xl)·tᵢ for a signal with an x range; for a
 * signal with drawn x, the x simulate draws with that seed.
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @param {number} n
 * @param {number|null} [seed]  needed for a signal with drawn x (place), and not read for the others
 * @param {{sharedSeed?: boolean}} [opts]  sharedSeed: the seed as given (drawSeed), as simulate's
 * @returns {Float64Array}
 */
export function signalX(name, n, seed = null, opts = {}) {
    const spec = specOf(name);
    if (!spec)
        throw new RangeError(`unknown signal '${name}'`);
    if (spec.draw) {
        if (seed === null)
            throw new RangeError('this signal\'s x are drawn by the seed: give the seed');
        return spec.draw(n, createRng(drawSeed(name, n, seed, opts))).x;
    }
    const rng = spec.place && seed !== null ? createRng(drawSeed(name, n, seed, opts)) : null;
    return inX(spec, positions(spec, n, rng));
}

/**
 * The seed a draw's generator starts from (lafspline, 2026-12-11): the signal's name, n and the seed, hashed
 * (FNV-1a, 32 bits), so that each signal and size has noise of its own at a seed. With the seed as given, every
 * signal on the even design had the same Z at a seed (the line, ramp, step, box, sine and noise were off their
 * curves by the same amounts), and a smaller n had the first of a larger n's, so a suite of data sets at seeds
 * 1 to 5 had 5 draws of noise, not one per data set. σ is not hashed: a draw at another σ is the same Z scaled.
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @param {number} n
 * @param {number} seed
 * @param {{sharedSeed?: boolean, paper?: boolean}} [opts]  sharedSeed or paper: the seed as given, as it was
 *     until 2026-12-11, for the tests whose data are pinned to a draw
 * @returns {number}  an unsigned 32-bit integer
 */
export function drawSeed(name, n, seed, opts = {}) {
    if (opts.sharedSeed || opts.paper)
        return seed;
    const key = `${name}|${n}|${seed}`;
    let h = FNV_OFFSET;
    for (let i = 0; i < key.length; i++)
        h = Math.imul(h ^ key.charCodeAt(i), FNV_PRIME) >>> 0;
    return h;
}

/** Positions in t as the signal's own x. */
function inX(spec, t) {
    if (!spec.x)
        return t;
    const [xl, xr] = spec.x;
    return t.map(v => xl + (xr - xl) * v);
}

/**
 * Evaluate a built-in signal at the design points, rescaled to sd `sd` if given.
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @param {number} n
 * @param {number|null} [sd]  target sd over the design points; defaults to the signal's spec
 * @param {Float64Array|null} [at]  the positions in t to evaluate at, for a signal with drawn x (place), which
 *     has no design points without a seed; the even design points when not given
 * @returns {Float64Array}
 */
export function signalValues(name, n, sd = specOf(name)?.sd ?? null, at = null) {
    const spec = specOf(name);
    if (!spec)
        throw new RangeError(`unknown signal '${name}'`);
    if (spec.draw)
        throw new RangeError('this signal has a draw of its own: simulate it, or read its truth (signalFunction)');
    const t = at ?? positions(spec, n, null);
    const f = new Float64Array(n);
    for (let i = 0; i < n; i++)
        f[i] = spec.f(t[i]);
    if (sd !== null) {
        let mean = 0;
        for (let i = 0; i < n; i++)
            mean += f[i];
        mean /= n;
        let ss = 0;
        for (let i = 0; i < n; i++)
            ss += (f[i] - mean) ** 2;
        const current = Math.sqrt(ss / (n - 1));
        // Scale about zero, not the mean, so features keep their meaning (e.g. Bumps stays ≥ 0).
        if (current > 0) {
            for (let i = 0; i < n; i++)
                f[i] *= sd / current;
        }
    }
    return f;
}

/**
 * A built-in signal as a function of its x (t, or the signal's own x range: what simulate returns as x), with the
 * same rescaling signalValues applies for sample size n, so it can be evaluated between the design points
 * (lafspline: true f on a check grid).
 *
 * @param {string} name  key of SIGNALS or TEST_SIGNALS
 * @param {number} n     the sample size whose rescaling to use
 * @returns {function(number): number}
 */
export function signalFunction(name, n) {
    const spec = specOf(name);
    if (!spec)
        throw new RangeError(`unknown signal '${name}'`);
    if (spec.truth)
        return spec.truth;
    if (spec.x) {
        const [xl, xr] = spec.x;
        const inT = signalFunctionOfT(spec, name, n);
        return x => inT((x - xl) / (xr - xl));
    }
    return signalFunctionOfT(spec, name, n);
}

/** signalFunction in t, whatever the signal's x range. */
function signalFunctionOfT(spec, name, n) {
    if (spec.sd === null)
        return t => spec.f(t);
    const values = signalValues(name, n);
    const t = designPoints(n);
    let k = 0;
    for (let i = 0; i < n; i++) {
        if (Math.abs(spec.f(t[i])) > Math.abs(spec.f(t[k])))
            k = i;
    }
    const scale = spec.f(t[k]) === 0 ? 1 : values[k] / spec.f(t[k]);
    return u => scale * spec.f(u);
}

/**
 * Simulate y = f(tᵢ) + σ·Zᵢ, or under Bernoulli noise y = 1 with probability f(tᵢ) and else 0, or under
 * negative binomial noise a count with mean f(tᵢ). For a signal
 * with drawn x the tᵢ are drawn first, n uniforms of the same generator, and the noise after them; for one with
 * a spread the noise is σ·spread(tᵢ)·Zᵢ. The generator starts from drawSeed: noise of its own for each signal,
 * n and seed, unless opts.sharedSeed or opts.paper asks for the seed as given.
 *
 * @param {string} name   key of SIGNALS or TEST_SIGNALS
 * @param {number} n      sample size
 * @param {number} sigma  noise sd, units of f; where the signal has a spread, the sd where its spread is 1; not
 *     read under Bernoulli or negative binomial noise
 * @param {number} seed   seed for `createRng`
 * @param {{sd?: number|null, paper?: boolean, sharedSeed?: boolean}} [opts]  sd: override the signal's sd
 *     rescaling (null = none); paper: the paper's design tᵢ = i/n in place of the even design from 0 to 1 (not
 *     for a signal with drawn x), with the seed as given; sharedSeed: the seed as given, as it was until
 *     2026-12-11, shared by every signal and size (drawSeed)
 * @returns {{x: Float64Array, f: Float64Array, y: Float64Array}}  x = the design points, in the signal's own x
 *     (signalX), increasing
 */
export function simulate(name, n, sigma, seed, opts = {}) {
    const spec = specOf(name);
    const sd = 'sd' in opts ? opts.sd : spec?.sd ?? null;
    const rng = createRng(drawSeed(name, n, seed, opts));
    if (spec.draw) {
        const { x, y } = spec.draw(n, rng);
        return { x, f: x.map(spec.truth), y };
    }
    const t = opts.paper && !spec.place ? paperPoints(n) : positions(spec, n, rng);
    const f = signalValues(name, n, sd, t);
    const y = new Float64Array(n);
    if (spec.noise === 'bernoulli') {
        for (let i = 0; i < n; i++)
            y[i] = rng.uniform() < f[i] ? 1 : 0;
    }
    else if (spec.noise === 'negbin') {
        for (let i = 0; i < n; i++)
            y[i] = negativeBinomial(f[i], spec.size, rng);
    }
    else if (spec.spread) {
        for (let i = 0; i < n; i++)
            y[i] = f[i] + sigma * spec.spread(t[i]) * rng.normal();
    }
    else {
        for (let i = 0; i < n; i++)
            y[i] = f[i] + sigma * rng.normal();
    }
    return { x: inX(spec, t), f, y };
}
