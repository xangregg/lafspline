// Sensitivity screen of the phase-2 ("taste") settings: which of them change what the fit shows, on which data
// sets, and how wide the stretch of values around each default is over which the fit's features stay the same.
// A default in the middle of a wide plateau is defensible; one at the edge of a plateau is where to look.
//
// For every bundled example and every signal of the app's menu, the region is built once at the app's defaults
// (the bootstrap band, α = 0.9, λ by feature scale 8%), and then each knob is moved alone through its values, the
// others staying at their defaults. The region does not depend on these knobs, so each cell is one phase-2 fit.
//
// Each fit is reduced to
// - its signature: bends, extremes, inflections and steps, as the app's readouts count them (fit.js fitShaped);
// - the share of the x range where it is level (FLAT_RISE);
// - Δg: its largest distance from the fit at the defaults, in half-widths of the region there. The signature can
//   stay the same while the fit moves, and Δg says by how much;
// - whether it leaves the region (largest ratio above 1 + LEAVE_TOL).
//
// What this is not: a judgment of which fit is better. It finds the knobs and data sets that matter, before any
// scoring. One seed per signal by default, so a signal's row is one sample, not an average (--seeds).
//
// The knobs listed here (KNOB_DEFAULTS, KNOB_VALUES) are also those the targets' tools score and search over
// (targets.mjs, search-settings.mjs, explore-settings.mjs), and there are more of them than the screen moves: the
// ambition penalty and the power penalty's q, which change what a signature means, the knobs of tapered
// differences, which do not act under the default penalty, and the region's coverage and its choice of λ, which
// change the region the screen holds fixed. The screen moves SCREEN_KNOBS only.
//
// Usage: node tools/screen-knobs.mjs [--knobs logRatio,flat] [--data nile-flow,step] [--seeds 1,2,3]
//            [--out screen.json] [--quiet] [--local] [--turns]
//   --knobs: of SCREEN_KNOBS; --data: example ids (data/index.json) and signal names; --seeds: seeds of the
//   simulated signals;
//   --out: every cell as JSON; --quiet: the summaries without the per-knob tables;
//   --local, --turns: fitShaped's prototypes, the local moves after the search and extremes charged by the
//   coefficients' turns (neither is the app's setting).

import { readFileSync, writeFileSync } from 'node:fs';
import { bootstrapBand } from '../src/core/bootstrap.js';
import { readDataset } from '../src/core/datasets.js';
import { simulate, SIGNALS } from '../src/core/signals.js';
import { FLAT_RISE } from '../src/core/targets.js';
import {
    regionSpec, fitShaped, fitSparse, fitPower, fitIterated, fitTapered, shapedLambdas, sparseLambdas, powerLambdas,
    shapedMaxAmbition, sparseMaxAmbition, powerMaxAmbition, maxAmbition, taperedMaxAmbition, scaleAmbition,
    LEAVE_TOL, SHAPE_DEFAULTS, TAPER_DEFAULTS,
} from '../src/core/fit.js';

// The app's defaults (src/ui/main.js `state` and computeBand), repeated here because src/ui needs a browser.
// test/screen-knobs.test.js fails if they drift from main.js.
export const REGION_DEFAULTS = Object.freeze({
    alpha: 0.9,
    weights: 'matched',
    diff: 2,
    seed: 1,
    construction: 'band',
    criterion: 'scale',
    scale: 0.08, // feature scale, share of the x range
});
export const BOOT_B_SMALL = 2000; // bootstrap replicates for n ≤ BOOT_SMALL_N
export const BOOT_B_LARGE = 1000; // and above
export const BOOT_SMALL_N = 1000; // observations
const UNDERSMOOTH_DEFAULT = 1 / 4; // multiplier on the λ a criterion or a rule of thumb chose (main.js undersmooth)

// The app's defaults (src/ui/main.js state; a test holds the two together). flat, bendLength, inflectionCost,
// epsilon and logKappa are where a search on the reviewed targets ended (targets/README.md), not the fitter's own
// defaults; the rounding limit is not a setting of the app, which leaves it at the fitter's.
export const KNOB_DEFAULTS = Object.freeze({
    logRatio: -2, // log₁₀ a/ε
    flat: 0.2, // share of the ambition toward flat
    bendLength: 0.01, // share of the x range
    extremumCost: SHAPE_DEFAULTS.extremum, // plain bends
    inflectionCost: 2, // plain bends
    roundingLimit: SHAPE_DEFAULTS.roundingLimit, // plain bends × (center's range / median half-width)²
    epsilon: 0.01, // pull toward the region's center, per grid point
    logKappa: 3.5, // log₁₀ κ, the weight outside the region
    // the ambition penalty (main.js penalty): shaped bends, the count of differences (sparse), Σ|differences|^q
    // (power), their squares (quadratic), or tapered differences with a data term (tapered)
    penalty: 'shaped',
    q: 1, // the power penalty's exponent
    // tapered differences (PLAN §1.4d to §1.4f), under the names of the app's links: the ambition as a feature
    // scale, the data term, the taper at the ends of x and the unsquared spans from the ends and inside
    // fitScale, taperReach, taperInner and taperSpan are where a search on the reviewed targets ended
    // (targets/README.md, 2026-12-07), not the fitter's own defaults (0.4, 0.1 and 0.2 for the last three)
    fitScale: 0.13, // share of the x range: a = (ε + ω)·(fitScale/2π)⁴ in place of a/ε
    dataWeight: 0.01, // ω, the weight of the observations' least squares, in ε's units
    taperReach: 0, // share of the x range, from each end (0: the ends are charged as the middle is)
    taperStraight: TAPER_DEFAULTS.straight, // E: the cost on slope changes at an end, times the middle's
    taperFlat: TAPER_DEFAULTS.flat, // F: the squared cost on slopes within the reach
    taperLevel: TAPER_DEFAULTS.level, // L: a rise over the reach, median half-widths (unsquared spans from the ends)
    taperInner: 0.25, // M: median half-widths (unsquared spans inside)
    taperSpan: 0.1, // the length of the spans inside, share of the x range
    taperSpanTo: TAPER_DEFAULTS.spanTo, // above taperSpan: lengths from the span to this; else the one length
    // the region, a bootstrap band throughout: its coverage, and how its P-spline's λ is chosen (main.js
    // lambdaMode: by feature scale, by GCV or AIC, or by a rule of thumb), with the feature scale or the
    // undersmoothing that goes with the choice
    alpha: REGION_DEFAULTS.alpha,
    lambdaMode: REGION_DEFAULTS.criterion,
    featureScale: REGION_DEFAULTS.scale, // share of the x range
    undersmooth: UNDERSMOOTH_DEFAULT,
});

// The values each knob is moved through; each list holds the knob's default. epsilon is moved with a/ε held, so
// the ambition moves with it: if the fit does not change, epsilon is redundant with a/ε.
export const KNOB_VALUES = Object.freeze({
    logRatio: [-4, -3.5, -3, -2.75, -2.5, -2.25, -2, -1.75, -1.5, -1.25, -1, -0.5, 0],
    flat: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5],
    bendLength: [0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.15],
    extremumCost: [0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 6],
    inflectionCost: [0, 0.5, 1, 1.5, 2, 3, 4],
    // without Infinity (no limit): over the reviewed targets at seeds 1 to 5 it scored as every value from 0.15
    // up, and a value that is not a number has no place on an axis. --set roundingLimit=Infinity still tries it
    roundingLimit: [0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 1],
    epsilon: [0.01, 0.03, 0.1, 0.3, 1],
    logKappa: [3, 3.5, 4, 5, 6],
    // names, in no order: a design's level k is the k-th of them (tapered was added last, so the others keep
    // their levels)
    penalty: ['shaped', 'sparse', 'power', 'quadratic', 'tapered'],
    q: [0.25, 0.5, 0.75, 1, 1.5], // 2 is the quadratic penalty
    // Tapered differences' grids are around the values a study tried on the reviewed targets (PLAN §1.4d to
    // §1.4f) and inside the ranges a link takes. Some pairs repeat a fit: the reach at 0 leaves taperStraight,
    // taperFlat and taperLevel nothing to act on, taperInner at 0 leaves the spans' lengths none, and a longest
    // span at or below the span is the one length.
    fitScale: [0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.4, 0.6],
    // moved with fitScale held, so the ambition (ε + ω)·(fitScale/2π)⁴ moves with it, as epsilon's does
    dataWeight: [0, 0.001, 0.01, 0.03, 0.1, 0.3, 1],
    taperReach: [0, 0.05, 0.1, 0.15, 0.25, 0.4, 0.5],
    taperStraight: [1, 2, 3, 10, 30],
    taperFlat: [0, 1, 10, 100],
    taperLevel: [0, 0.25, 0.5, 1, 2, 4],
    taperInner: [0, 0.05, 0.1, 0.15, 0.25, 0.5, 1],
    taperSpan: [0.1, 0.15, 0.2, 0.3, 0.4],
    taperSpanTo: [0, 0.25, 0.4, 0.5],
    alpha: [0.7, 0.8, 0.85, 0.9, 0.95, 0.99],
    lambdaMode: ['scale', 'gcv', 'aic', 'silverman', 'rot'], // without 'given': one λ means nothing across data sets
    featureScale: [0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3],
    undersmooth: [1 / 64, 1 / 16, 1 / 4, 1], // the app's choices (urlstate.js UNDERSMOOTH_VALUES)
});

// The knobs that make the region; the others make the fit inside it.
export const REGION_KNOBS = Object.freeze(['alpha', 'lambdaMode', 'featureScale', 'undersmooth']);
const SHAPE_KNOBS = Object.freeze(['bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit']);
const TAPER_KNOBS = Object.freeze(['fitScale', 'dataWeight', 'taperReach', 'taperStraight', 'taperFlat', 'taperLevel',
    'taperInner', 'taperSpan', 'taperSpanTo']);
// What tapered differences do not read: their ambition comes from the feature scale, and their costs on slopes are
// their own.
const NOT_TAPERED_KNOBS = Object.freeze(['logRatio', 'flat']);
// The knobs the screen moves: those of the fit that are numbers and act at the defaults.
export const SCREEN_KNOBS = Object.freeze(['logRatio', 'flat', ...SHAPE_KNOBS, 'epsilon', 'logKappa']);

/**
 * Whether a knob acts at a setting. The shape costs are shaped bends' alone, q the power penalty's, the taper's
 * knobs, the fit's feature scale and the data term tapered differences', which in turn read neither a/ε nor the
 * share toward flat; the feature scale goes with λ by feature scale and the undersmoothing with every other choice
 * of λ: elsewhere the knob's value changes nothing. Each rule reads one knob (the penalty or the choice of λ),
 * which covering-design.mjs counts on (decidingKnobs): that the spans' lengths say nothing with taperInner at 0
 * is not a rule here, and such settings are scored as the separate settings they are written as.
 *
 * @param {string} name
 * @param {typeof KNOB_DEFAULTS} knobs
 * @returns {boolean}
 */
export function knobApplies(name, knobs) {
    if (SHAPE_KNOBS.includes(name))
        return knobs.penalty === 'shaped';
    if (name === 'q')
        return knobs.penalty === 'power';
    if (TAPER_KNOBS.includes(name))
        return knobs.penalty === 'tapered';
    if (NOT_TAPERED_KNOBS.includes(name))
        return knobs.penalty !== 'tapered';
    if (name === 'featureScale')
        return knobs.lambdaMode === 'scale';
    if (name === 'undersmooth')
        return knobs.lambdaMode !== 'scale';
    return true;
}

/**
 * A setting with the knobs that do not act there (knobApplies) at their defaults: two settings with the same
 * effective knobs give the same region and the same fit.
 *
 * @param {typeof KNOB_DEFAULTS} knobs
 * @returns {typeof KNOB_DEFAULTS}
 */
export function effectiveKnobs(knobs) {
    const out = { ...knobs };
    for (const name of Object.keys(KNOB_DEFAULTS)) {
        if (!knobApplies(name, knobs))
            out[name] = KNOB_DEFAULTS[name];
    }
    return out;
}

/**
 * A setting as a key: its effective knobs by name, so that neither the order they were written in nor the value
 * of a knob that does not act there matters.
 *
 * @param {typeof KNOB_DEFAULTS} knobs
 * @param {readonly string[]} [names]  the knobs in the key (all)
 * @returns {string}
 */
export function settingKey(knobs, names = Object.keys(KNOB_DEFAULTS)) {
    const effective = effectiveKnobs(knobs);
    return [...names].sort().map(name => `${name}=${effective[name]}`).join(',');
}

/** The part of a setting its region depends on, as a key (settingKey of REGION_KNOBS). */
export function regionKey(knobs) {
    return settingKey(knobs, REGION_KNOBS);
}

const NAME_WIDTH = 30; // characters of a data set's name in the tables
const DATA_DIR = new URL('../data/', import.meta.url);

function parseArgs(argv) {
    const opts = { knobs: [...SCREEN_KNOBS], data: null, seeds: [1], out: null, quiet: false, local: false,
        turns: false };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--knobs')
            opts.knobs = argv[++i].split(',');
        else if (argv[i] === '--data')
            opts.data = new Set(argv[++i].split(','));
        else if (argv[i] === '--seeds')
            opts.seeds = argv[++i].split(',').map(Number);
        else if (argv[i] === '--out')
            opts.out = argv[++i];
        else if (argv[i] === '--quiet')
            opts.quiet = true;
        else if (argv[i] === '--local')
            opts.local = true;
        else if (argv[i] === '--turns')
            opts.turns = true;
        else
            throw new Error(`unknown argument ${argv[i]}`);
    }
    for (const knob of opts.knobs) {
        if (!SCREEN_KNOBS.includes(knob))
            throw new Error(`--knobs ${knob}: the screen moves ${SCREEN_KNOBS.join(', ')}`);
    }
    return opts;
}

/**
 * The data sets screened: the bundled examples, then the app's signals at their default n and σ, once per seed.
 *
 * @param {{data: Set<string>|null, seeds: number[]}} opts
 * @returns {{id: string, x: Float64Array, y: Float64Array}[]}
 */
export function loadDataSets(opts) {
    const wanted = id => !opts.data || opts.data.has(id);
    const sets = [];
    const index = JSON.parse(readFileSync(new URL('index.json', DATA_DIR), 'utf8'));
    for (const entry of index) {
        if (!wanted(entry.id))
            continue;
        const d = readDataset(readFileSync(new URL(entry.file, DATA_DIR), 'utf8'));
        if (d.errors.length)
            throw new Error(`${entry.id}: ${d.errors.join('; ')}`);
        sets.push({ id: entry.id, x: d.x, y: d.y });
    }
    for (const [name, signal] of Object.entries(SIGNALS)) {
        if (!wanted(name))
            continue;
        for (const seed of opts.seeds) {
            const sim = simulate(name, signal.n, signal.sigma, seed);
            sets.push({ id: opts.seeds.length > 1 ? `${name}#${seed}` : name, x: sim.x, y: sim.y });
        }
    }
    return sets;
}

/**
 * The region at a setting's region knobs, as the app computes it (main.js computeBand for the bootstrap band):
 * λ by feature scale takes the scale and no undersmoothing, every other choice of λ the undersmoothing.
 *
 * @param {Float64Array} x
 * @param {Float64Array} y
 * @param {typeof KNOB_DEFAULTS} [knobs]  its REGION_KNOBS are read (the defaults)
 * @returns {object}  bootstrap.js bootstrapBand's region
 */
export function regionAt(x, y, knobs = KNOB_DEFAULTS) {
    const { criterion, scale, alpha, ...rest } = REGION_DEFAULTS;
    const opts = { ...rest, alpha: knobs.alpha, criterion: knobs.lambdaMode,
        B: y.length <= BOOT_SMALL_N ? BOOT_B_SMALL : BOOT_B_LARGE };
    if (knobs.lambdaMode === 'scale')
        opts.scale = knobs.featureScale;
    else
        opts.undersmooth = knobs.undersmooth;
    return bootstrapBand(x, y, opts);
}

/**
 * The region at the app's defaults.
 *
 * @param {Float64Array} x
 * @param {Float64Array} y
 * @returns {object}  bootstrap.js bootstrapBand's region
 */
export function defaultRegion(x, y) {
    return regionAt(x, y, KNOB_DEFAULTS);
}

function median(values) {
    const sorted = Float64Array.from(values).sort();
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The share of the x range where g is level (FLAT_RISE).
 *
 * @param {Float64Array} grid  x, ascending
 * @param {Float64Array} g     the fit on the grid
 * @param {number} s           median half-width of the region, units of y
 * @returns {number} in [0, 1]
 */
export function flatShare(grid, g, s) {
    const range = grid[grid.length - 1] - grid[0];
    let level = 0;
    for (let j = 1; j < grid.length; j++) {
        const dx = grid[j] - grid[j - 1];
        if (Math.abs(g[j] - g[j - 1]) * range < FLAT_RISE * s * dx)
            level += dx;
    }
    return level / range;
}

// The top of the ambition's range under each penalty (fit.js leavingAmbition's `top`).
const TOP_AMBITION = Object.freeze({ shaped: shapedMaxAmbition, sparse: sparseMaxAmbition, power: powerMaxAmbition,
    quadratic: maxAmbition, tapered: taperedMaxAmbition });

/**
 * The phase-2 fit at the knobs, as the app computes it (main.js computeFit with the a/ε knob, under the penalty
 * the setting names; tapered differences at their feature scale's ambition, (ε + ω)·(fitScale/2π)⁴), reduced to
 * what the screen compares.
 *
 * What a fit counts depends on its penalty. Shaped bends count bends, extremes, inflections and steps. The count
 * of differences and the power penalty leave runs of nonzero differences, which are counted as bends (second
 * differences) and steps (first), without extremes or inflections; the quadratic penalty and tapered differences
 * leave a smooth curve and count nothing. Only shaped bends give bendAt, as in the app, so a target's bends
 * feature is judged for them alone (core/targets.js scoreTarget).
 *
 * Tapered differences' data term reads the observations, which a region does not hold: they are given in
 * proto.data, and a data weight above 0 without them throws (a fit without the term would pass for the setting's).
 *
 * @param {object} region  a band (bootstrapBand)
 * @param {typeof KNOB_DEFAULTS} knobs  its region knobs are not read: the region is given
 * @param {{local?: boolean, turns?: boolean, flatWidth?: number, data?: {x: Float64Array, y: Float64Array},
 *     taper?: {bend?: number, travel?: number}}}
 *     [proto]  fitShaped's prototypes: local moves, extremes by turns, and the share toward flat by the region's
 *     width (shape.flatWidth, of either sign; 0 or absent: off); data: the observations the region was made
 *     from, for tapered differences; taper: tapered differences' prototypes (fit.js TAPER_DEFAULTS' bend and
 *     travel, PLAN §1.4g), which are no knobs here: a setting's key does not see them, so none of the tools
 *     passes one
 * @returns {{g: Float64Array, bends?: number, extremes?: number, inflections?: number, steps?: number,
 *     bendAt?: number[], terraces?: object[], flatShare: number, ed: number, maxRatio: number, leaves: boolean,
 *     clamped: boolean, settled: boolean, ms: number, reweights?: number, levelStretches?: number[][]|null,
 *     linearBends?: number|null}}  bendAt: the middle of each bend (x); terraces: shaped
 *     bends' level stretches inside a rise or a fall (fit.js Terrace); clamped: the ambition asked for was above
 *     the top of the range; settled: the search's support stopped changing (the quadratic penalty's iteration
 *     converged; tapered differences' reweighting stopped lowering the objective and its last iteration converged)
 */
export function fitAt(region, knobs, proto = {}) {
    const { penalty } = knobs;
    if (!TOP_AMBITION[penalty])
        throw new Error(`penalty ${penalty}: one of ${Object.keys(TOP_AMBITION).join(', ')}`);
    if (penalty === 'tapered')
        return taperedAt(region, knobs, proto.data, proto.taper);
    const shape = penalty === 'shaped' ? { length: knobs.bendLength, extremum: knobs.extremumCost,
        inflection: knobs.inflectionCost, roundingLimit: knobs.roundingLimit,
        extremesBy: proto.turns ? 'turns' : 'sides', flatWidth: proto.flatWidth ?? 0 } : undefined;
    const q = penalty === 'power' ? knobs.q : undefined;
    const base = { flat: knobs.flat, kappa: 10 ** knobs.logKappa, epsilon: knobs.epsilon };
    const top = TOP_AMBITION[penalty]({ ...regionSpec(region, { ...base, ambition: 0 }), shape, q });
    const wanted = knobs.epsilon * 10 ** knobs.logRatio;
    const a = Math.min(wanted, top);
    const G = region.center.length;
    const spec = { ...regionSpec(region, { ...base, ambition: a }), shape, q };
    const start = performance.now();
    let fit;
    if (penalty === 'shaped') {
        fit = fitShaped({ ...spec, ...shapedLambdas({ ambition: a, flat: knobs.flat, G }) },
            { localMoves: Boolean(proto.local) });
    }
    else if (penalty === 'sparse')
        fit = fitSparse({ ...spec, ...sparseLambdas({ ambition: a, flat: knobs.flat, G }) });
    else if (penalty === 'power')
        fit = fitPower({ ...spec, ...powerLambdas({ ambition: a, q, flat: knobs.flat, G, nseg: spec.nseg }) });
    else
        fit = fitIterated(spec);
    const ms = performance.now() - start;
    const joins = order => fit.pieces?.orders.find(o => o.order === order)?.joins.length;
    return {
        g: fit.g, bends: fit.bends ? fit.bends.length : joins(2), extremes: fit.extremes,
        inflections: fit.inflections, steps: fit.pieces ? joins(1) ?? 0 : undefined,
        bendAt: fit.bends?.map(b => b.x), terraces: fit.terraces,
        flatShare: flatShare(region.grid, fit.g, median(region.half)), ed: fit.ed, maxRatio: fit.maxRatio,
        leaves: fit.maxRatio > 1 + LEAVE_TOL, clamped: wanted > top, settled: fit.settled ?? fit.converged, ms,
    };
}

/** fitAt for tapered differences (main.js computeFit's tapered branch). */
function taperedAt(region, knobs, data, prototypes = {}) {
    if (knobs.dataWeight > 0 && !(data?.x && data?.y))
        throw new Error('tapered differences with a data weight need the observations (fitAt\'s proto.data)');
    const spec = {
        ...regionSpec(region, { ambition: 0, kappa: 10 ** knobs.logKappa, epsilon: knobs.epsilon,
            data: knobs.dataWeight > 0 ? { x: data.x, y: data.y, weight: knobs.dataWeight } : undefined }),
        taper: { reach: knobs.taperReach, straight: knobs.taperStraight, flat: knobs.taperFlat,
            level: knobs.taperLevel, inner: knobs.taperInner, span: knobs.taperSpan, spanTo: knobs.taperSpanTo,
            ...prototypes },
    };
    const top = taperedMaxAmbition(spec);
    const wanted = scaleAmbition(knobs.fitScale, knobs.epsilon + knobs.dataWeight);
    const start = performance.now();
    const fit = fitTapered(spec, { ambition: Math.min(wanted, top) });
    const ms = performance.now() - start;
    return {
        g: fit.g, bends: undefined, extremes: undefined, inflections: undefined, steps: undefined,
        bendAt: undefined, terraces: undefined,
        flatShare: flatShare(region.grid, fit.g, median(region.half)), ed: fit.ed, maxRatio: fit.maxRatio,
        leaves: fit.maxRatio > 1 + LEAVE_TOL, clamped: wanted > top, settled: fit.settled && fit.converged, ms,
        reweights: fit.reweights, levelStretches: fit.levelStretches, linearBends: fit.linearBends,
    };
}

/**
 * bends·extremes·inflections·steps, with ! when the fit leaves the region; – for what its penalty does not
 * count (fitAt), and "smooth" for a fit that counts nothing.
 */
export function signature(f) {
    const count = v => v ?? '–';
    if (f.bends === undefined && f.steps === undefined)
        return `smooth${f.leaves ? '!' : ''}`;
    return `${count(f.bends)}·${count(f.extremes)}·${count(f.inflections)}·${count(f.steps)}${f.leaves ? '!' : ''}`;
}

/** max_j |g_j − ref_j| / h_j: the largest distance between two fits, in half-widths of the region there. */
function distance(g, ref, half) {
    let d = 0;
    for (let j = 0; j < g.length; j++)
        d = Math.max(d, Math.abs(g[j] - ref[j]) / half[j]);
    return d;
}

/**
 * One data set's screen: the fit at the defaults, and each knob's values with the others at their defaults.
 *
 * @param {object} region
 * @param {string[]} knobs
 * @param {{local?: boolean, turns?: boolean}} [proto]  fitShaped's prototypes (fitAt)
 * @returns {{base: object, knobs: Record<string, object[]>}}  each cell: fitAt's summary without g, plus value,
 *     signature, same (as the default's signature) and delta (Δg); or {value, error}
 */
export function screenRegion(region, knobs, proto = {}) {
    const baseFit = fitAt(region, KNOB_DEFAULTS, proto);
    const baseSig = signature(baseFit);
    const cell = (value, fit) => {
        const { g, bendAt, ...rest } = fit;
        return { value, ...rest, signature: signature(fit), same: signature(fit) === baseSig,
            delta: distance(g, baseFit.g, region.half) };
    };
    const out = { base: cell(null, baseFit), knobs: {} };
    for (const knob of knobs) {
        out.knobs[knob] = KNOB_VALUES[knob].map(value => {
            if (value === KNOB_DEFAULTS[knob])
                return cell(value, baseFit);
            try {
                return cell(value, fitAt(region, { ...KNOB_DEFAULTS, [knob]: value }, proto));
            }
            catch (err) {
                if (!(err instanceof RangeError))
                    throw err;
                return { value, error: err.message };
            }
        });
    }
    return out;
}

/**
 * The stretch of a knob's values around its default over which the signature stays the default's.
 *
 * @param {object[]} cells  one knob's cells, in the order of its values
 * @param {number} at       index of the default
 * @returns {{lo: number, hi: number, loOpen: boolean, hiOpen: boolean}}  lo, hi: the first and last value of the
 *     stretch; loOpen, hiOpen: it reaches the end of the values tried, so it may extend further
 */
export function plateau(cells, at) {
    let lo = at;
    while (lo > 0 && cells[lo - 1].same)
        lo--;
    let hi = at;
    while (hi < cells.length - 1 && cells[hi + 1].same)
        hi++;
    return { lo: cells[lo].value, hi: cells[hi].value, loOpen: lo === 0, hiOpen: hi === cells.length - 1 };
}

const pad = (text, width) => String(text).padEnd(width);
const padLeft = (text, width) => String(text).padStart(width);
const fmtValue = v => (v === Infinity ? '∞' : String(v));

function printKnobTable(knob, results) {
    const values = KNOB_VALUES[knob];
    const at = values.indexOf(KNOB_DEFAULTS[knob]);
    const width = 11;
    console.log(`\n## ${knob} (default ${fmtValue(KNOB_DEFAULTS[knob])}): bends·extremes·inflections·steps, `
        + '! = leaves the region, = same as the default');
    console.log(pad('', NAME_WIDTH) + values.map((v, k) => padLeft(fmtValue(v) + (k === at ? '*' : ''), width))
        .join(''));
    for (const { id, screen } of results) {
        const cells = screen.knobs[knob].map((c, k) => {
            if (c.error)
                return 'err';
            return k !== at && c.same ? '=' : c.signature;
        });
        console.log(pad(id.slice(0, NAME_WIDTH - 1), NAME_WIDTH) + cells.map(c => padLeft(c, width)).join(''));
    }
    const count = values.map((v, k) => results.filter(r => r.screen.knobs[knob][k].same).length);
    console.log(pad(`same signature (of ${results.length})`, NAME_WIDTH) + count.map(c => padLeft(c, width)).join(''));
    // not relative to the default, which every data set matches by construction: a stretch of values with few
    // changes between neighbors is stable wherever the default is
    const moved = values.map((v, k) => (k === 0 ? '' : results.filter(r => r.screen.knobs[knob][k].signature
        !== r.screen.knobs[knob][k - 1].signature).length));
    console.log(pad('changed from the value before', NAME_WIDTH) + moved.map(c => padLeft(c, width)).join(''));
    const deltas = values.map((v, k) => results.map(r => r.screen.knobs[knob][k].delta).filter(Number.isFinite));
    console.log(pad('median Δg (half-widths)', NAME_WIDTH)
        + deltas.map(d => padLeft(median(d).toFixed(2), width)).join(''));
    console.log(pad('largest Δg', NAME_WIDTH)
        + deltas.map(d => padLeft(Math.max(...d).toFixed(2), width)).join(''));
}

/** Per knob: how often it changes the signature, and the stretch of values where no data set's changes. */
function printSummary(knobs, results) {
    console.log('\n## Summary: one row per knob');
    console.log('changed: share of (data set, value) cells off the default whose signature differs from the '
        + 'default\'s;\nsets: data sets whose signature changes somewhere in the range; common plateau: the '
        + 'values where every\ndata set keeps its default signature (… = reaches the end of the values tried); '
        + 'Δg: over all cells.');
    console.log(pad('knob', 16) + padLeft('default', 9) + padLeft('changed', 9) + padLeft('sets', 7)
        + padLeft('median Δg', 11) + padLeft('max Δg', 8) + '  common plateau');
    for (const knob of knobs) {
        const values = KNOB_VALUES[knob];
        const at = values.indexOf(KNOB_DEFAULTS[knob]);
        let cells = 0;
        let changed = 0;
        let sets = 0;
        const deltas = [];
        let lo = 0;
        let hi = values.length - 1;
        for (const { screen } of results) {
            const row = screen.knobs[knob];
            let any = false;
            row.forEach((c, k) => {
                if (k === at)
                    return;
                cells++;
                if (!c.same) {
                    changed++;
                    any = true;
                }
                if (Number.isFinite(c.delta))
                    deltas.push(c.delta);
            });
            if (any)
                sets++;
            const p = plateau(row, at);
            lo = Math.max(lo, values.indexOf(p.lo));
            hi = Math.min(hi, values.indexOf(p.hi));
        }
        const common = `${lo === 0 ? '… ' : ''}${fmtValue(values[lo])} – ${fmtValue(values[hi])}`
            + (hi === values.length - 1 ? ' …' : '');
        console.log(pad(knob, 16) + padLeft(fmtValue(KNOB_DEFAULTS[knob]), 9)
            + padLeft(`${Math.round(100 * changed / cells)}%`, 9) + padLeft(`${sets}/${results.length}`, 7)
            + padLeft(median(deltas).toFixed(2), 11) + padLeft(Math.max(...deltas).toFixed(2), 8) + `  ${common}`);
    }
}

/** Per data set: its fit at the defaults and each knob's plateau around the default. */
function printPlateaus(knobs, results) {
    console.log('\n## Plateaus: the values around each default over which a data set keeps its default signature '
        + '(… = to the end of the values tried; a single value = it changes on both sides)');
    const width = 15;
    console.log(pad('', NAME_WIDTH) + pad('at defaults', 13) + padLeft('level', 6) + '  '
        + knobs.map(k => pad(k, width)).join(''));
    for (const { id, screen } of results) {
        const cols = knobs.map(knob => {
            const values = KNOB_VALUES[knob];
            const p = plateau(screen.knobs[knob], values.indexOf(KNOB_DEFAULTS[knob]));
            const text = p.lo === p.hi ? fmtValue(p.lo) : `${fmtValue(p.lo)}–${fmtValue(p.hi)}`;
            return pad(`${p.loOpen ? '…' : ''}${text}${p.hiOpen ? '…' : ''}`, width);
        });
        console.log(pad(id.slice(0, NAME_WIDTH - 1), NAME_WIDTH) + pad(screen.base.signature, 13)
            + padLeft(`${Math.round(100 * screen.base.flatShare)}%`, 6) + '  ' + cols.join(''));
    }
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    const sets = loadDataSets(opts);
    const results = [];
    const skipped = [];
    const start = performance.now();
    for (const { id, x, y } of sets) {
        const t = performance.now();
        let region;
        try {
            region = defaultRegion(x, y);
        }
        catch (err) {
            if (!(err instanceof RangeError))
                throw err;
            skipped.push(`${id}: ${err.message}`);
            continue;
        }
        const screen = screenRegion(region, opts.knobs, opts);
        results.push({ id, n: y.length, screen });
        process.stderr.write(`${id}: ${((performance.now() - t) / 1000).toFixed(1)} s\n`);
    }
    console.log(`# Knob screen: ${results.length} data sets, ${opts.knobs.length} knobs, `
        + `${((performance.now() - start) / 1000).toFixed(0)} s. Region: bootstrap band, α = ${REGION_DEFAULTS.alpha}, `
        + `feature scale ${REGION_DEFAULTS.scale}. Fit: shaped bends`
        + `${opts.local ? ', local moves' : ''}${opts.turns ? ', extremes by turns' : ''}, one knob moved at a time.`);
    for (const line of skipped)
        console.log(`skipped ${line}`);
    const unsettled = [];
    const errors = [];
    for (const { id, screen } of results) {
        for (const knob of opts.knobs) {
            for (const c of screen.knobs[knob]) {
                if (c.error)
                    errors.push(`${id} ${knob} = ${fmtValue(c.value)}: ${c.error}`);
                else if (!c.settled)
                    unsettled.push(`${id} ${knob} = ${fmtValue(c.value)}`);
            }
        }
    }
    if (!opts.quiet) {
        for (const knob of opts.knobs)
            printKnobTable(knob, results);
    }
    printPlateaus(opts.knobs, results);
    printSummary(opts.knobs, results);
    if (errors.length)
        console.log(`\n${errors.length} fits failed:\n  ${errors.join('\n  ')}`);
    if (unsettled.length) {
        console.log(`\n${unsettled.length} fits whose bends were still changing when the search stopped (their `
            + `signatures are less certain):\n  ${unsettled.join('\n  ')}`);
    }
    if (opts.out) {
        const json = JSON.stringify({ regionDefaults: REGION_DEFAULTS, knobDefaults: KNOB_DEFAULTS,
            knobValues: KNOB_VALUES, results },
        (key, value) => (value === Infinity ? 'Infinity' : value), 1);
        writeFileSync(opts.out, json);
        console.log(`\nwrote ${opts.out}`);
    }
}

if (import.meta.url === `file://${process.argv[1]}`)
    main();
