// Sensitivity screen of the phase-2 ("taste") settings: which of them change what the fit shows, on which data
// sets, and how wide the stretch of values around each default is over which the fit's features stay the same.
// A default in the middle of a wide plateau is defensible; one at the edge of a plateau is where to look.
//
// For every bundled example and every signal of the app's menu, the region is built once at the app's defaults
// (the P-spline band, α = 0.9, λ by feature scale 6%), and then each knob is moved alone through its values, the
// others staying at their defaults. The region does not depend on these knobs, so each cell is one phase-2 fit.
// The screen is of shaped bends (SCREEN_BASE): a signature is their count, and the knobs it moves are theirs.
// They were the app's default penalty until 2026-12-07; under leveled differences, the default since, a fit is
// smooth, with nothing to count, and six of the eight knobs do not act.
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
// ambition penalty and the power penalty's q, which change what a signature means, the knobs of leveled
// differences, which do not act under shaped bends, and the region's knobs (which region, its coverage, the
// two bands' choice of λ and what each region has of its own), which change the region the screen holds fixed.
// The screen moves SCREEN_KNOBS only.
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
import { bandRegion } from '../src/core/band.js';
import { anRegion, calibrateTau } from '../src/core/regions.js';
import { tauFromSample } from '../src/core/calibrate.js';
import { anBoxes } from '../src/core/an.js';
import { familyIntervals } from '../src/core/intervals.js';
import { defaultSegments } from '../src/core/pspline.js';
import { readDataset } from '../src/core/datasets.js';
import { simulate, signalSizes, SIGNALS } from '../src/core/signals.js';
import { FLAT_RISE, YARDSTICK } from '../src/core/targets.js';
import {
    regionSpec, fitShaped, fitSparse, fitPower, fitIterated, fitLeveled, shapedLambdas, sparseLambdas, powerLambdas,
    shapedMaxAmbition, sparseMaxAmbition, powerMaxAmbition, maxAmbition, leveledMaxAmbition, scaleAmbition,
    splineValues, LEAVE_TOL, SHAPE_DEFAULTS, LEVELING_DEFAULTS,
} from '../src/core/fit.js';
import { fitPieces, PIECES_DEFAULTS } from '../src/core/pieces.js';

// The app's defaults (src/ui/main.js `state` and computeBand), repeated here because src/ui needs a browser.
// test/screen-knobs.test.js fails if they drift from main.js.
export const REGION_DEFAULTS = Object.freeze({
    alpha: 0.9,
    weights: 'matched',
    diff: 2,
    seed: 1,
    construction: 'band',
    criterion: 'scale',
    scale: 0.06, // feature scale, share of the x range (0.08 until 2026-12-09)
});
// The other two regions' constants (main.js; a test holds them together): the P-spline band's Monte Carlo draws
// and, for Aₙ, the draws of its calibration, the growth of its intervals' lengths and the cap on the phase-2
// basis (urlstate.js AN_MAX_SEGMENTS).
export const BAND_B = 1000; // Monte Carlo draws for the P-spline band's critical value
export const AN_B = 1000; // Monte Carlo draws of Aₙ's multiscale statistic for a calibrated τ
export const AN_LAMBDA = 2; // Aₙ's interval lengths grow by this factor per level
export const AN_MAX_SEGMENTS = 100; // segments of the phase-2 basis under Aₙ, at most
export const BOOT_B_SMALL = 2000; // bootstrap replicates for n ≤ BOOT_SMALL_N
export const BOOT_B_LARGE = 1000; // and above
export const BOOT_SMALL_N = 1000; // observations
const UNDERSMOOTH_DEFAULT = 1 / 4; // multiplier on the λ a criterion or a rule of thumb chose (main.js undersmooth)

// The app's defaults (src/ui/main.js state; a test holds the two together). flat, bendLength, inflectionCost,
// epsilon and logKappa are where searches on the reviewed targets ended (targets/README.md), not the fitter's own
// defaults; epsilon and logKappa, with the fit's feature scale and the straightening, since a broad scan and its
// climbs on 2026-12-12 (0.01 and 3.5 before). The rounding limit is not a setting of the app,
// which leaves it at the fitter's.
export const KNOB_DEFAULTS = Object.freeze({
    logRatio: -2, // log₁₀ a/ε
    flat: 0.2, // share of the ambition toward flat
    bendLength: 0.01, // share of the x range
    extremumCost: SHAPE_DEFAULTS.extremum, // plain bends
    inflectionCost: 2, // plain bends
    roundingLimit: SHAPE_DEFAULTS.roundingLimit, // plain bends × (center's range / median half-width)²
    epsilon: 0.1, // pull toward the region's center, per grid point (0.01 until 2026-12-12)
    logKappa: 5, // log₁₀ κ, the weight outside the region (3.5 until 2026-12-12)
    // the ambition penalty (main.js penalty): shaped bends, the count of differences (sparse), Σ|differences|^q
    // (power), their squares (quadratic), or leveled differences (leveled), the default since 2026-12-07 (shaped
    // bends before: targets/README.md has the scores of both)
    penalty: 'leveled',
    q: 1, // the power penalty's exponent
    // leveled differences (PLAN §1.4d to §1.4f), under the names of the app's links: the ambition as a feature
    // scale, the data term and the leveling (the fitter's unsquared spans). fitScale,
    // leveling and levelSpan are where a search on the reviewed targets ended (targets/README.md, 2026-12-07;
    // the leveling 0.2 on 2026-12-12, from 0.25, then 0.15 with the straightening and 0.2 again after a broad
    // scan that day), not the fitter's own defaults (0.1 and 0.2 for the last two); fitScale since the broad
    // scan
    fitScale: 0.16, // share of the x range: a = (ε + ω)·(fitScale/2π)⁴ in place of a/ε (0.13 until 2026-12-12)
    // ω, the weight of the observations' least squares, in ε's units (0: no data term; 0.01 from the broad scan of
    // 2026-12-12 to 2026-12-13, which gained 0.0015 over none, less than neighboring settings differ by)
    dataWeight: 0,
    leveling: 0.2, // M, the leveling: median half-widths (0: none)
    levelSpan: 0.1, // the length of the leveling's spans, share of the x range
    levelSpanTo: LEVELING_DEFAULTS.spanTo, // above levelSpan: lengths from the span to this; else the one length
    // the straightening (fitLeveled's windows on the curvature, PLAN §1.4h): its weight in median half-widths
    // (0: none), and the windows' length, a share of the x range; where a broad scan and its climbs ended
    // (2026-12-12; 0.05 on windows of 0.1 after a study and two searches that day), not the fitter's own defaults
    // (STRAIGHTENING_DEFAULTS: off)
    straightening: 0.15,
    straightSpan: 0.2,
    // where a window's cost levels off: its distance off straight, median half-widths (0: it does not)
    straightTolerance: 0.1,
    // flat and sloped pieces (pieces.js, PLAN §1.4i), under the names of the app's links: their own a/ε (log₁₀),
    // the cost of a flat piece at length 0 (φ) and the length by which flat pieces cheapen and sloped ones dearen
    // (ℓ, share of the x range). The app's, chosen by eye in the gallery (2026-12-13), not on the targets
    pieceRatio: -1.6,
    pieceFlat: PIECES_DEFAULTS.flat,
    pieceLength: PIECES_DEFAULTS.length,
    // the region: its coverage, and for the two bands how their P-spline's λ is chosen (main.js lambdaMode: by
    // feature scale, by GCV or AIC, or by a rule of thumb), with the feature scale or the undersmoothing that
    // goes with the choice
    alpha: REGION_DEFAULTS.alpha,
    lambdaMode: REGION_DEFAULTS.criterion,
    featureScale: REGION_DEFAULTS.scale, // share of the x range
    undersmooth: UNDERSMOOTH_DEFAULT,
    // which region (main.js region): the bootstrap band (boot), the P-spline band (band) or Aₙ (An), not the two
    // constructions the app has for comparison; and what each has of its own: the bootstrap's weights, the
    // P-spline band's covariance, the order of both bands' penalty, Aₙ's intervals and the shortest of them.
    // The P-spline band at a feature scale of 6% is the default since 2026-12-09, the bootstrap band at 8% before
    // (targets/README.md has the search, and what the change does to the scores: the region at the defaults was
    // what every fit was measured with until 2026-12-12, when it was fixed as the yardstick, core/targets.js)
    region: 'band',
    bootWeights: REGION_DEFAULTS.weights,
    covariance: 'bayes',
    diff: REGION_DEFAULTS.diff, // the order of the differences in the bands' penalty
    family: 'blocks',
    anShare: 0.08, // Aₙ's shortest interval, share of the x range (0: every interval)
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
    // names, in no order: a design's level k is the k-th of them (leveled was added last, so the others keep
    // their levels)
    penalty: ['shaped', 'sparse', 'power', 'quadratic', 'leveled', 'pieces'],
    q: [0.25, 0.5, 0.75, 1, 1.5], // 2 is the quadratic penalty
    // Leveled differences' grids are around the values a study tried on the reviewed targets (PLAN §1.4d to
    // §1.4f) and inside the ranges a link takes. Some pairs repeat a fit: leveling at 0 leaves the spans'
    // lengths nothing to act on, and a longest span at or below the span is the one length.
    fitScale: [0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.4, 0.6],
    // moved with fitScale held, so the ambition (ε + ω)·(fitScale/2π)⁴ moves with it, as epsilon's does
    dataWeight: [0, 0.001, 0.01, 0.03, 0.1, 0.3, 1],
    leveling: [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.5, 1],
    levelSpan: [0.1, 0.15, 0.2, 0.3, 0.4],
    levelSpanTo: [0, 0.25, 0.4, 0.5],
    // the straightening's around the values a study tried (PLAN §1.4h), where above 0.05 it widened the tight
    // bends more than it straightened the lines; with the tolerance a broad scan's climbs went to 0.15 (2026-12-12)
    straightening: [0, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1, 0.15, 0.2],
    straightSpan: [0.03, 0.05, 0.1, 0.2, 0.3],
    straightTolerance: [0, 0.05, 0.1, 0.2, 0.5, 1],
    // flat and sloped pieces' around the app's defaults, a/ε in half decades but for the default, −1.6, in place
    // of −1.5, and φ's 0.25 in place of 0.2; a first search on the reviewed targets (2026-12-13) ended at the low
    // end of a/ε and the high end of ℓ, which were widened from −1 and 1
    pieceRatio: [-3, -2.5, -2, -1.6, -1, -0.5, 0, 0.5, 1, 1.5, 2],
    pieceFlat: [0, 0.05, 0.1, 0.25, 0.3, 0.5, 1],
    pieceLength: [0.03, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5, 10],
    alpha: [0.7, 0.8, 0.85, 0.9, 0.95, 0.99],
    lambdaMode: ['scale', 'gcv', 'aic', 'silverman', 'rot'], // without 'given': one λ means nothing across data sets
    featureScale: [0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3],
    undersmooth: [1 / 64, 1 / 16, 1 / 4, 1], // the app's choices (urlstate.js UNDERSMOOTH_VALUES)
    region: ['boot', 'band', 'An'], // without bootPct and bootCap, which the app has for comparison
    bootWeights: ['matched', 'dirichlet'],
    covariance: ['bayes', 'sandwich'],
    diff: [1, 2, 3],
    // without 'all' (every interval), which is refused above 300 distinct x
    family: ['blocks', 'quarter', 'every'],
    anShare: [0, 0.04, 0.08, 0.15],
});

// The knobs that make the region; the others make the fit inside it.
export const REGION_KNOBS = Object.freeze(['alpha', 'lambdaMode', 'featureScale', 'undersmooth', 'region',
    'bootWeights', 'covariance', 'diff', 'family', 'anShare']);
// Which region, and what each region has of its own: the knobs added on 2026-12-09. A design or a search has
// them when they are named, and leaves them at the defaults otherwise (a fit in Aₙ takes many times a band's).
export const METHOD_KNOBS = Object.freeze(['region', 'bootWeights', 'covariance', 'diff', 'family', 'anShare']);
// The region knobs of the two bands' P-spline, which Aₙ does not have.
const BAND_KNOBS = Object.freeze(['lambdaMode', 'featureScale', 'undersmooth', 'diff']);
const SHAPE_KNOBS = Object.freeze(['bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit']);
const LEVELED_KNOBS = Object.freeze(['fitScale', 'dataWeight', 'leveling', 'levelSpan', 'levelSpanTo',
    'straightening', 'straightSpan', 'straightTolerance']);
// What leveled differences and flat and sloped pieces do not read: their ambition comes from the feature scale or
// their own a/ε, and their costs on slopes are their own.
const NOT_LEVELED_KNOBS = Object.freeze(['logRatio', 'flat']);
const PIECES_KNOBS = Object.freeze(['pieceRatio', 'pieceFlat', 'pieceLength']);
// What flat and sloped pieces do not read either: their region is hard, so κ has no part, and their ambition is
// ε·10^pieceRatio, so ε scales the pull and the pieces' costs alike and the fit is the same at every ε.
const NOT_PIECES_KNOBS = Object.freeze(['epsilon', 'logKappa']);
// The knobs the screen moves: those of the fit that are numbers and act under shaped bends, which the screen is
// held at (its signatures are their counts), whatever the default penalty is.
export const SCREEN_KNOBS = Object.freeze(['logRatio', 'flat', ...SHAPE_KNOBS, 'epsilon', 'logKappa']);

const REGION_NAMES = { boot: 'bootstrap band', band: 'P-spline band', An: 'Aₙ' }; // for the screen's heading

// The setting the screen moves its knobs from: the defaults, under shaped bends.
export const SCREEN_BASE = Object.freeze({ ...KNOB_DEFAULTS, penalty: 'shaped' });

/**
 * Whether a knob acts at a setting. The shape costs are shaped bends' alone, q the power penalty's, the leveling's
 * knobs, the fit's feature scale and the data term leveled differences', which in turn read neither a/ε nor the share
 * toward flat; flat and sloped pieces read their own three knobs and none of those, nor ε and κ (a hard region, and an
 * ambition in ε's units); the feature scale goes with λ by feature scale and the undersmoothing with every other choice
 * of λ: elsewhere the knob's value changes nothing. The region decides too: the bootstrap's weights are the bootstrap
 * band's, the covariance the P-spline band's, the intervals and their shortest Aₙ's, and the choice of λ with what goes
 * with it and the penalty's order are the two bands'. Every rule reads the knobs as they are written, the region among
 * them, so that a knob that does not act is found whatever the others that do not act say (under Aₙ an undersmoothing
 * does not act, whatever the choice of λ written there). The knobs that decide are the penalty, the region and the
 * choice of λ (covering-design.mjs decidingKnobs): that the spans' lengths say nothing with leveling at 0 is not a rule
 * here, and such settings are scored as the separate settings they are written as.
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
    if (LEVELED_KNOBS.includes(name))
        return knobs.penalty === 'leveled';
    if (PIECES_KNOBS.includes(name))
        return knobs.penalty === 'pieces';
    if (NOT_LEVELED_KNOBS.includes(name))
        return knobs.penalty !== 'leveled' && knobs.penalty !== 'pieces';
    if (NOT_PIECES_KNOBS.includes(name))
        return knobs.penalty !== 'pieces';
    if (BAND_KNOBS.includes(name) && knobs.region === 'An')
        return false;
    if (name === 'featureScale')
        return knobs.lambdaMode === 'scale';
    if (name === 'undersmooth')
        return knobs.lambdaMode !== 'scale';
    if (name === 'bootWeights')
        return knobs.region === 'boot';
    if (name === 'covariance')
        return knobs.region === 'band';
    if (name === 'family' || name === 'anShare')
        return knobs.region === 'An';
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

/**
 * Whether the region at these knobs is the yardstick every score is read in (core/targets.js YARDSTICK), so that
 * it need not be made twice.
 *
 * @param {typeof KNOB_DEFAULTS} knobs
 * @returns {boolean}
 */
export function isYardstick(knobs) {
    return knobs.region === 'band' && knobs.covariance === YARDSTICK.covariance && knobs.alpha === YARDSTICK.alpha
        && knobs.lambdaMode === YARDSTICK.criterion && knobs.featureScale === YARDSTICK.scale
        && knobs.diff === YARDSTICK.diff && BAND_B === YARDSTICK.B && REGION_DEFAULTS.seed === YARDSTICK.seed;
}

const NAME_WIDTH = 30; // characters of a data set's name in the tables
const DATA_DIR = new URL('../data/', import.meta.url);
export const SIZE_MARK = '@'; // loadDataSets names a signal's draw at another n than its own step#2@83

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
 * A run's seed and size from its label, the part of a draw's id after the seed's mark ('2', '2@83', '' for an
 * example or a signal at one seed and size).
 *
 * @param {string} id  the data set
 * @param {string} label
 * @returns {{seed: string, n: number|undefined}}  n: the draw's size, a signal's own without a size in the label;
 *     undefined for an example
 */
export function drawOf(id, label) {
    const [seed, size] = label.split(SIZE_MARK);
    return { seed, n: size === undefined ? SIGNALS[id]?.n : Number(size) };
}

/**
 * The data sets screened: the bundled examples, then the app's signals at their default n and σ, once per seed;
 * with opts.sizes, at each of a signal's sizes (signalSizes: its own n and, for most, a third and a sixth of it)
 * once per seed. A signal's draws share its name before SIZE_MARK's and SEED_MARK's part: step#2 is seed 2 at its
 * own n, step#2@83 seed 2 at n = 83 (drawOf reads a draw's seed and n back).
 *
 * @param {{data: Set<string>|null, seeds: number[], sizes?: boolean}} opts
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
        const sizes = opts.sizes ? signalSizes(name) : [signal.n];
        for (const n of sizes) {
            for (const seed of opts.seeds) {
                const sim = simulate(name, n, signal.sigma, seed);
                const draw = n === signal.n ? `${seed}` : `${seed}${SIZE_MARK}${n}`;
                const one = opts.seeds.length === 1 && sizes.length === 1;
                sets.push({ id: one ? name : `${name}#${draw}`, x: sim.x, y: sim.y });
            }
        }
    }
    return sets;
}

/**
 * The region at a setting's region knobs, as the app computes it (main.js computeBand for the two bands,
 * computeAn for Aₙ): λ by feature scale takes the scale and no undersmoothing, every other choice of λ the
 * undersmoothing; Aₙ's τ is calibrated for the coverage, its phase-2 basis the default segments, AN_MAX_SEGMENTS
 * at most.
 *
 * The two bands are on one check grid, whatever their knobs. Aₙ is not a band: its grid, center and half are
 * its boxes', one per interval of observations (an.js anBoxes), and a fit in it is read as a curve from its
 * coefficients (fitAt's proto.yardstick).
 *
 * @param {Float64Array} x  sorted
 * @param {Float64Array} y
 * @param {typeof KNOB_DEFAULTS} [knobs]  its REGION_KNOBS are read (the defaults)
 * @param {Map<string, Float64Array>} [nulls]  Aₙ's calibration samples for this x, by its intervals (the family
 *     and the shortest share): a sample depends on neither y nor the coverage, and is the costly part
 * @returns {object}  bootstrap.js bootstrapBand's region, band.js bandRegion's, or an.js anBoxes' (kind 'An')
 * @throws {RangeError} when the region cannot be made (too few degrees of freedom, σ̂ = 0)
 */
export function regionAt(x, y, knobs = KNOB_DEFAULTS, nulls = new Map()) {
    if (knobs.region === 'An')
        return anAt(x, y, knobs, nulls);
    if (knobs.region !== 'boot' && knobs.region !== 'band')
        throw new Error(`region ${knobs.region}: one of ${KNOB_VALUES.region.join(', ')}`);
    const lambda = knobs.lambdaMode === 'scale' ? { scale: knobs.featureScale } : { undersmooth: knobs.undersmooth };
    const shared = { alpha: knobs.alpha, criterion: knobs.lambdaMode, diff: knobs.diff, seed: REGION_DEFAULTS.seed,
        ...lambda };
    if (knobs.region === 'band')
        return bandRegion(x, y, { ...shared, covariance: knobs.covariance, B: BAND_B });
    return bootstrapBand(x, y, { ...shared, weights: knobs.bootWeights, construction: REGION_DEFAULTS.construction,
        B: y.length <= BOOT_SMALL_N ? BOOT_B_SMALL : BOOT_B_LARGE });
}

/** An Aₙ family as intervals.js takes it (main.js familyOf). */
function anFamily(knobs) {
    let family = { kind: 'blocks', lambda: AN_LAMBDA };
    if (knobs.family === 'quarter' || knobs.family === 'every')
        family = { kind: 'overlapping', lambda: AN_LAMBDA, offsets: knobs.family === 'quarter' ? 4 : Infinity };
    else if (knobs.family !== 'blocks')
        throw new Error(`family ${knobs.family}: one of ${KNOB_VALUES.family.join(', ')}`);
    if (knobs.anShare > 0)
        family.minShare = knobs.anShare;
    return family;
}

/** regionAt for Aₙ (main.js computeAn with τ calibrated). */
function anAt(x, y, knobs, nulls) {
    const family = anFamily(knobs);
    const intervals = familyIntervals(x, family);
    const key = `${knobs.family}|${knobs.anShare}`;
    let sample = nulls.get(key);
    if (!sample) {
        sample = calibrateTau(x, intervals, { alpha: knobs.alpha, B: AN_B }).sample;
        nulls.set(key, sample);
    }
    const t = tauFromSample(sample, knobs.alpha, x.length);
    const an = anRegion(x, y, { family, tau: t.tau,
        calibration: { alpha: knobs.alpha, B: AN_B, family: 'chosen', tauLo: t.tauLo, tauHi: t.tauHi } });
    if (!(an.params.sigma > 0))
        throw new RangeError('σ̂ = 0: neighboring observations agree exactly, so Aₙ admits only the data themselves');
    let distinct = 1;
    for (let i = 1; i < x.length; i++) {
        if (x[i] !== x[i - 1])
            distinct++;
    }
    return anBoxes(an, x, { nseg: Math.min(defaultSegments(distinct), AN_MAX_SEGMENTS) });
}

/**
 * The region at the app's defaults.
 *
 * @param {Float64Array} x
 * @param {Float64Array} y
 * @returns {object}  band.js bandRegion's region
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

// The top of the ambition's range under each penalty (fit.js leavingAmbition's `top`); flat and sloped pieces have
// none, as in the app (main.js PIECES_STAR): their region is hard.
const TOP_AMBITION = Object.freeze({ shaped: shapedMaxAmbition, sparse: sparseMaxAmbition, power: powerMaxAmbition,
    quadratic: maxAmbition, leveled: leveledMaxAmbition, pieces: () => Infinity });

/**
 * The phase-2 fit at the knobs, as the app computes it (main.js computeFit with the a/ε knob, under the penalty
 * the setting names; leveled differences at their feature scale's ambition, (ε + ω)·(fitScale/2π)⁴), reduced to
 * what the screen compares.
 *
 * What a fit counts depends on its penalty. Shaped bends count bends, extremes, inflections and steps. The count
 * of differences and the power penalty leave runs of nonzero differences, which are counted as bends (second
 * differences) and steps (first), without extremes or inflections; the quadratic penalty and leveled differences
 * leave a smooth curve and count nothing. Flat and sloped pieces count their joins as bends (each is a kink,
 * where the slope changes), without extremes, inflections or steps. Only shaped bends give bendAt, as in the app,
 * so a target's bends feature is judged for them alone (core/targets.js scoreTarget).
 *
 * Leveled differences' data term reads the observations, which a region does not hold: they are given in
 * proto.data, and a data weight above 0 without them throws (a fit without the term would pass for the setting's).
 *
 * A band's fit is its values on the band's check grid. Aₙ has no such grid (its boxes are intervals of
 * observations), so a fit in it is read from its coefficients on the grid of a band given in proto.yardstick,
 * where its level share is measured by that band's half-widths; without one it throws. Its largest ratio and
 * whether it leaves are Aₙ's own, over its boxes. Flat and sloped pieces need a band and throw in Aₙ, as in the
 * app.
 *
 * @param {object} region  a band (bootstrapBand, bandRegion) or Aₙ's boxes (regionAt)
 * @param {typeof KNOB_DEFAULTS} knobs  its region knobs are not read: the region is given
 * @param {{local?: boolean, turns?: boolean, flatWidth?: number, data?: {x: Float64Array, y: Float64Array},
 *  *     yardstick?: {grid: Float64Array, half: Float64Array}}}
 *     [proto]  fitShaped's prototypes: local moves, extremes by turns, and the share toward flat by the region's
 *     width (shape.flatWidth, of either sign; 0 or absent: off); data: the observations the region was made
 *     from, for leveled differences; yardstick: the band a fit in Aₙ is read on
 * @returns {{g: Float64Array, bends?: number, extremes?: number, inflections?: number, steps?: number,
 *     bendAt?: number[], terraces?: object[], flatShare: number, ed: number, maxRatio: number, leaves: boolean,
 *     clamped: boolean, settled: boolean, ms: number}}  g: on the region's grid, or under Aₙ on the yardstick's;
 *     bendAt: the middle of each bend (x); terraces: shaped
 *     bends' level stretches inside a rise or a fall (fit.js Terrace); clamped: the ambition asked for was above
 *     the top of the range; settled: the search's support stopped changing (the quadratic penalty's iteration
 *     converged; leveled differences' reweighting stopped lowering the objective and its last iteration converged)
 */
export function fitAt(region, knobs, proto = {}) {
    const { penalty } = knobs;
    if (!TOP_AMBITION[penalty])
        throw new Error(`penalty ${penalty}: one of ${Object.keys(TOP_AMBITION).join(', ')}`);
    if (region.kind === 'An' && !(proto.yardstick?.grid && proto.yardstick?.half))
        throw new Error('a fit in Aₙ is read on a band\'s grid (fitAt\'s proto.yardstick)');
    if (penalty === 'leveled')
        return leveledAt(region, knobs, proto);
    if (penalty === 'pieces')
        return piecesAt(region, knobs);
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
        ...curveOf(region, fit, spec, proto.yardstick), bends: fit.bends ? fit.bends.length : joins(2),
        extremes: fit.extremes,
        inflections: fit.inflections, steps: fit.pieces ? joins(1) ?? 0 : undefined,
        bendAt: fit.bends?.map(b => b.x), terraces: fit.terraces,
        ed: fit.ed, maxRatio: fit.maxRatio,
        leaves: fit.maxRatio > 1 + LEAVE_TOL, clamped: wanted > top, settled: fit.settled ?? fit.converged, ms,
    };
}

/**
 * A fit as the curve the scoring reads, with the share of x it is level on: its values on its band's check grid,
 * or under Aₙ, whose boxes are not points of a curve, its spline on the yardstick's grid.
 */
function curveOf(region, fit, spec, yardstick) {
    if (region.kind !== 'An')
        return { g: fit.g, flatShare: flatShare(region.grid, fit.g, median(region.half)) };
    const g = splineValues(fit.beta, yardstick.grid, { xl: spec.xl, xr: spec.xr, nseg: spec.nseg });
    return { g, flatShare: flatShare(yardstick.grid, g, median(yardstick.half)) };
}

/** fitAt for leveled differences (main.js computeFit's leveled branch). */
function leveledAt(region, knobs, proto) {
    const { data } = proto;
    if (knobs.dataWeight > 0 && !(data?.x && data?.y))
        throw new Error('leveled differences with a data weight need the observations (fitAt\'s proto.data)');
    const spec = {
        ...regionSpec(region, { ambition: 0, kappa: 10 ** knobs.logKappa, epsilon: knobs.epsilon,
            data: knobs.dataWeight > 0 ? { x: data.x, y: data.y, weight: knobs.dataWeight } : undefined }),
        leveling: { amount: knobs.leveling, span: knobs.levelSpan, spanTo: knobs.levelSpanTo },
        straightening: { amount: knobs.straightening, span: knobs.straightSpan, tolerance: knobs.straightTolerance },
    };
    const top = leveledMaxAmbition(spec);
    const wanted = scaleAmbition(knobs.fitScale, knobs.epsilon + knobs.dataWeight);
    const start = performance.now();
    const fit = fitLeveled(spec, { ambition: Math.min(wanted, top) });
    const ms = performance.now() - start;
    return {
        ...curveOf(region, fit, spec, proto.yardstick), bends: undefined, extremes: undefined,
        inflections: undefined, steps: undefined,
        bendAt: undefined, terraces: undefined,
        ed: fit.ed, maxRatio: fit.maxRatio,
        leaves: fit.maxRatio > 1 + LEAVE_TOL, clamped: wanted > top, settled: fit.settled && fit.converged, ms,
    };
}

/** fitAt for flat and sloped pieces (main.js computeFit's piecewise branch): a = ε·10^pieceRatio, no top. */
function piecesAt(region, knobs) {
    const spec = regionSpec(region, { ambition: knobs.epsilon * 10 ** knobs.pieceRatio, epsilon: knobs.epsilon });
    const start = performance.now();
    const fit = fitPieces(spec, { flat: knobs.pieceFlat, length: knobs.pieceLength });
    const ms = performance.now() - start;
    return {
        g: fit.g, flatShare: flatShare(region.grid, fit.g, median(region.half)), bends: fit.parts.length - 1,
        extremes: undefined, inflections: undefined, steps: undefined,
        bendAt: undefined, terraces: undefined,
        ed: fit.ed, maxRatio: fit.maxRatio,
        leaves: fit.maxRatio > 1 + LEAVE_TOL, clamped: false, settled: fit.settled && fit.converged, ms,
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
 * One data set's screen: the fit at the screen's base (SCREEN_BASE: the defaults under shaped bends), and each
 * knob's values with the others at the base's.
 *
 * @param {object} region
 * @param {string[]} knobs
 * @param {{local?: boolean, turns?: boolean}} [proto]  fitShaped's prototypes (fitAt)
 * @returns {{base: object, knobs: Record<string, object[]>}}  each cell: fitAt's summary without g, plus value,
 *     signature, same (as the default's signature) and delta (Δg); or {value, error}
 */
export function screenRegion(region, knobs, proto = {}) {
    const baseFit = fitAt(region, SCREEN_BASE, proto);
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
                return cell(value, fitAt(region, { ...SCREEN_BASE, [knob]: value }, proto));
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
        + `${((performance.now() - start) / 1000).toFixed(0)} s. Region: ${REGION_NAMES[KNOB_DEFAULTS.region]}, α = ${REGION_DEFAULTS.alpha}, `
        + `feature scale ${REGION_DEFAULTS.scale}. Fit: shaped bends (the screen's own base, not the default penalty)`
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
        const json = JSON.stringify({ regionDefaults: REGION_DEFAULTS, knobDefaults: SCREEN_BASE,
            knobValues: KNOB_VALUES, results },
        (key, value) => (value === Infinity ? 'Infinity' : value), 1);
        writeFileSync(opts.out, json);
        console.log(`\nwrote ${opts.out}`);
    }
}

if (import.meta.url === `file://${process.argv[1]}`)
    main();
