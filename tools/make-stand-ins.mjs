// Write the simulated stand-ins in data/: four data sets, each made to have the shape of a data set that cannot be
// shared, so that a clone has something of that shape to fit and to score. A stand-in holds none of its
// original's measurements. Its curve, its noise and where its x fall are set by hand below, in round numbers read
// off a summary of the original in bins of x (the level and the spread in each bin, how many observations fall
// there), so a stand-in is on its original's scale: the same range of x, levels and spread of the same size. One
// is not, the scores by period, whose original's terms bar anything derived from it: it is on an axis and a scale
// of its own (periods 1 to 50, scores near 100 falling toward 40, four to six a period), with only the shape in
// common. Nothing is fitted or optimized, no value is copied, and no setting was changed after a stand-in was
// scored, with that one exception: the scores by period were on their original's years and scale at first and
// were moved, once, for distance from it and not for a score.
// Seeded, so rerunning reproduces the files exactly (test/stand-ins.test.js compares them).
//
// Each file has the truth beside the draw (column truth: the mean of y at that x).
//
// Usage: node tools/make-stand-ins.mjs

import { writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRng } from '../src/core/rng.js';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');
const SOURCE = 'tools/make-stand-ins.mjs';

// A response that rises fast and levels off, observed mostly at low x, its spread narrowing as x grows.
const YIELD = Object.freeze({
    SEED: 2027,
    N: 150, // plots
    X_START: 5, // nutrient level of the lowest plots
    X_MEAN_EXCESS: 25, // nutrient units: mean of the exponential excess over X_START
    X_MAX: 100, // nutrient units: a draw above this is drawn again
    PLATEAU: 9000, // yield at high nutrient levels
    DEFICIT: 4500, // yield units below the plateau at X_START
    RISE_SCALE: 10, // nutrient units over which the deficit shrinks by a factor e
    SD_FLOOR: 800, // yield units: the noise's sd at high nutrient levels
    SD_EXTRA: 1500, // yield units: added to it at X_START
    SD_SCALE: 20, // nutrient units over which the extra shrinks by a factor e
});

// Three groups along x with nothing between them: the first high and loose, the other two level and tight.
const GROUPS = Object.freeze({
    SEED: 2028,
    PER_GROUP: 10, // people
    AGES: [[22, 30], [43, 53], [60, 72]], // years: each group's ages are uniform on its interval
    MEANS: [0.75, 0.45, 0.45], // marker level of each group
    SDS: [0.18, 0.05, 0.05], // marker units: each group's noise
});

// Several scores a period: a level, a fall that eases out over about a quarter of the periods, a lower level; the
// noise is skewed to the high side, and more so near the lower level.
const PERIODS = Object.freeze({
    SEED: 2029,
    FIRST: 1, // period
    LAST: 50, // period
    COUNTS: [4, 5, 6], // scores in a period
    COUNT_SHARES: [0.25, 0.5, 0.25], // how often a period has each count
    HIGH: 100, // score before the fall
    LOW: 40, // score the fall approaches
    BREAK: 27, // period the fall starts after
    FALL_SCALE: 5, // periods over which the distance to LOW shrinks by a factor e
    SIGMA_HIGH: 0.25, // sd of the log of the noise factor at HIGH
    SIGMA_LOW: 0.5, // at LOW; linear in the truth between
});

// A rate against a share, most observations at low shares: flat at first, then a steady rise, the spread the same
// throughout.
const SHARE = Object.freeze({
    SEED: 2030,
    N: 430, // units
    DRAWS: 5, // uniform draws per unit; its share is 100 × the second smallest (a Beta(2, 4): mean 33%)
    BASE: 70, // %: the rate at low shares
    HINGE: 10, // % share where the rise starts
    SLOPE: 0.25, // points of rate per point of share above the hinge
    SD: 5, // points of rate: the noise
});

/** @typedef {{x: number, y: number, truth: number}} Row */

/**
 * The yield's mean at a nutrient level.
 *
 * @param {number} x  nutrient level
 * @returns {number}
 */
export function yieldTruth(x) {
    return YIELD.PLATEAU - YIELD.DEFICIT * Math.exp(-(x - YIELD.X_START) / YIELD.RISE_SCALE);
}

/**
 * The marker's mean at an age: each group's mean within its ages; a line across a gap, where nothing is observed.
 *
 * @param {number} age  years
 * @returns {number}
 */
export function groupsTruth(age) {
    const { AGES, MEANS } = GROUPS;
    if (age <= AGES[0][1])
        return MEANS[0];
    for (let k = 1; k < AGES.length; k++) {
        if (age < AGES[k][0]) {
            const t = (age - AGES[k - 1][1]) / (AGES[k][0] - AGES[k - 1][1]);
            return MEANS[k - 1] + t * (MEANS[k] - MEANS[k - 1]);
        }
        if (age <= AGES[k][1])
            return MEANS[k];
    }
    return MEANS[MEANS.length - 1];
}

/**
 * The scores' mean in a period.
 *
 * @param {number} period
 * @returns {number}
 */
export function periodsTruth(period) {
    if (period <= PERIODS.BREAK)
        return PERIODS.HIGH;
    return PERIODS.LOW + (PERIODS.HIGH - PERIODS.LOW) * Math.exp(-(period - PERIODS.BREAK) / PERIODS.FALL_SCALE);
}

/**
 * The rate's mean at a share.
 *
 * @param {number} share  %
 * @returns {number}  %
 */
export function shareTruth(share) {
    return SHARE.BASE + SHARE.SLOPE * Math.max(0, share - SHARE.HINGE);
}

/** @returns {Row[]} */
function drawYield() {
    const rng = createRng(YIELD.SEED);
    const xs = [];
    while (xs.length < YIELD.N) {
        const x = YIELD.X_START - YIELD.X_MEAN_EXCESS * Math.log(1 - rng.uniform());
        if (x <= YIELD.X_MAX)
            xs.push(Number(x.toFixed(2)));
    }
    xs.sort((a, b) => a - b);
    return xs.map(x => {
        const truth = yieldTruth(x);
        const sd = YIELD.SD_FLOOR + YIELD.SD_EXTRA * Math.exp(-(x - YIELD.X_START) / YIELD.SD_SCALE);
        // a yield is not negative: a draw below 0 is written as 0
        return { x, y: Math.max(0, truth + sd * rng.normal()), truth };
    });
}

/** @returns {Row[]} */
function drawGroups() {
    const rng = createRng(GROUPS.SEED);
    const rows = [];
    GROUPS.AGES.forEach(([from, to], k) => {
        const ages = Array.from({ length: GROUPS.PER_GROUP }, () => Number((from + (to - from) * rng.uniform())
            .toFixed(1))).sort((a, b) => a - b);
        for (const x of ages)
            rows.push({ x, y: GROUPS.MEANS[k] + GROUPS.SDS[k] * rng.normal(), truth: GROUPS.MEANS[k] });
    });
    return rows;
}

/** @returns {Row[]} */
function drawPeriods() {
    const rng = createRng(PERIODS.SEED);
    const rows = [];
    for (let period = PERIODS.FIRST; period <= PERIODS.LAST; period++) {
        const u = rng.uniform();
        let k = 0;
        let below = PERIODS.COUNT_SHARES[0];
        while (k < PERIODS.COUNTS.length - 1 && u >= below)
            below += PERIODS.COUNT_SHARES[++k];
        const truth = periodsTruth(period);
        const sigma = PERIODS.SIGMA_HIGH
            + (PERIODS.SIGMA_LOW - PERIODS.SIGMA_HIGH) * (PERIODS.HIGH - truth) / (PERIODS.HIGH - PERIODS.LOW);
        for (let i = 0; i < PERIODS.COUNTS[k]; i++) {
            // lognormal noise with mean 1, so that the truth is the mean of y
            rows.push({ x: period, y: truth * Math.exp(sigma * rng.normal() - sigma * sigma / 2), truth });
        }
    }
    return rows;
}

/** @returns {Row[]} */
function drawShare() {
    const rng = createRng(SHARE.SEED);
    const xs = Array.from({ length: SHARE.N }, () => {
        const draws = Array.from({ length: SHARE.DRAWS }, () => rng.uniform()).sort((a, b) => a - b);
        return Number((100 * draws[1]).toFixed(2));
    }).sort((a, b) => a - b);
    return xs.map(x => {
        const truth = shareTruth(x);
        return { x, y: truth + SHARE.SD * rng.normal(), truth };
    });
}

const SHARED_NOTE = 'A stand-in: it has the shape and the scale of a data set that cannot be shared, and none of '
    + 'its measurements';

/**
 * The stand-ins: each with its file's id, its metadata lines, its columns and its rows.
 *
 * @type {ReadonlyArray<{id: string, seed: number, meta: Record<string, string>, columns: string[],
 *     digits: number[], draw: () => Row[], truth: (x: number) => number, corners: number[]}>}  digits: the
 *     decimals written for x, y and the truth; corners: the x where the truth has a corner (its only bends)
 */
export const STAND_INS = Object.freeze([
    {
        id: 'yield-plateau-simulated',
        seed: YIELD.SEED,
        meta: {
            label: 'Yield by nutrient level: a fast rise to a plateau (simulated)',
            short: 'Sim: plateau',
            x: 'nutrient',
            y: 'yield',
            xlabel: 'Nutrient level',
            ylabel: 'Yield',
            note: `${YIELD.N} plots, nutrient = ${YIELD.X_START} + an exponential draw of mean ${YIELD.X_MEAN_EXCESS} `
                + `(drawn again above ${YIELD.X_MAX}), so most plots are at low levels; yield = ${YIELD.PLATEAU} − `
                + `${YIELD.DEFICIT}·e^(−(nutrient − ${YIELD.X_START})/${YIELD.RISE_SCALE}) plus Gaussian noise of sd `
                + `${YIELD.SD_FLOOR} + ${YIELD.SD_EXTRA}·e^(−(nutrient − ${YIELD.X_START})/${YIELD.SD_SCALE}), `
                + `narrowing as the level grows; a draw below 0 is written as 0; column truth is the mean. ${SHARED_NOTE}`,
            intro: 'Yield by nutrient level: each dot is one plot (simulated)',
            outro: `The truth rises fast and levels off at ${YIELD.PLATEAU}`,
        },
        columns: ['nutrient', 'yield', 'truth'],
        digits: [2, 0, 0],
        draw: drawYield,
        truth: yieldTruth,
        corners: [],
    },
    {
        id: 'age-groups-simulated',
        seed: GROUPS.SEED,
        meta: {
            label: 'Marker level by age in three age groups (simulated)',
            short: 'Sim: age groups',
            x: 'age',
            y: 'marker',
            xlabel: 'Age (years)',
            ylabel: 'Marker level',
            note: `${GROUPS.PER_GROUP} people in each of three groups, ages uniform on `
                + `${GROUPS.AGES.map(([from, to]) => `${from}–${to}`).join(', ')}, with nobody between; marker = the `
                + `group's mean (${GROUPS.MEANS.join(', ')}) plus Gaussian noise of sd ${GROUPS.SDS.join(', ')}: the `
                + `youngest group is higher and far more spread out, the other two alike; column truth is the group's `
                + `mean. ${SHARED_NOTE}`,
            intro: 'Marker level by age: each dot is one person, in three age groups (simulated)',
            outro: 'The truth: one level for the youngest group, a lower one shared by the other two',
        },
        columns: ['age', 'marker', 'truth'],
        digits: [1, 3, 2],
        draw: drawGroups,
        truth: groupsTruth,
        corners: [GROUPS.AGES[0][1], GROUPS.AGES[1][0]],
    },
    {
        id: 'level-fall-simulated',
        seed: PERIODS.SEED,
        meta: {
            label: 'Scores by period: a level, a fall, a lower level (simulated)',
            short: 'Sim: level, fall',
            x: 'period',
            y: 'score',
            xlabel: 'Period',
            ylabel: 'Score',
            note: `${PERIODS.COUNTS.join(', ')} scores a period (in ${PERIODS.COUNT_SHARES.map(s => `${Math.round(100 * s)}%`)
                .join(', ')} of the periods), periods ${PERIODS.FIRST}–${PERIODS.LAST}; the mean is ${PERIODS.HIGH} `
                + `through period ${PERIODS.BREAK}, then ${PERIODS.LOW} + ${PERIODS.HIGH - PERIODS.LOW}·e^(−(period − `
                + `${PERIODS.BREAK})/`
                + `${PERIODS.FALL_SCALE}); score = the mean × lognormal noise of mean 1, the sd of its log `
                + `${PERIODS.SIGMA_HIGH} at ${PERIODS.HIGH} and ${PERIODS.SIGMA_LOW} at ${PERIODS.LOW}: skewed to the high `
                + `side, the more so after the fall; column truth is the mean. ${SHARED_NOTE}`,
            intro: 'Scores by period, a few each period (simulated)',
            outro: `The truth: ${PERIODS.HIGH} through period ${PERIODS.BREAK}, then a fall that eases out toward ${PERIODS.LOW}`,
        },
        columns: ['period', 'score', 'truth'],
        digits: [0, 1, 2],
        draw: drawPeriods,
        truth: periodsTruth,
        corners: [PERIODS.BREAK],
    },
    {
        id: 'share-rise-simulated',
        seed: SHARE.SEED,
        meta: {
            label: 'Rate by share: flat at first, then a steady rise (simulated)',
            short: 'Sim: share rise',
            x: 'share',
            y: 'rate',
            xlabel: 'Share (%)',
            ylabel: 'Rate (%)',
            note: `${SHARE.N} units, share = 100 × the second smallest of ${SHARE.DRAWS} uniform draws, so most are `
                + `at low shares; rate = ${SHARE.BASE} up to a share of ${SHARE.HINGE}, then ${SHARE.SLOPE} more per `
                + `point of share, plus Gaussian noise of sd ${SHARE.SD}; column truth is the mean. ${SHARED_NOTE}`,
            intro: 'Rate by share: each dot is one unit (simulated)',
            outro: `The truth: ${SHARE.BASE} up to a share of ${SHARE.HINGE}%, then a straight rise`,
        },
        columns: ['share', 'rate', 'truth'],
        digits: [2, 1, 2],
        draw: drawShare,
        truth: shareTruth,
        corners: [SHARE.HINGE],
    },
]);

const META_ORDER = ['label', 'short', 'source', 'x', 'y', 'xlabel', 'ylabel', 'note', 'intro', 'outro'];

/**
 * A stand-in's file, as text.
 *
 * @param {typeof STAND_INS[number]} standIn
 * @returns {string}
 */
export function standInText(standIn) {
    const meta = { ...standIn.meta, source: `simulated by ${SOURCE}, seed ${standIn.seed}` };
    const lines = META_ORDER.map(key => `# ${key}: ${meta[key]}`);
    lines.push(standIn.columns.join(','));
    const [dx, dy, dt] = standIn.digits;
    for (const row of standIn.draw())
        lines.push(`${row.x.toFixed(dx)},${row.y.toFixed(dy)},${row.truth.toFixed(dt)}`);
    return lines.join('\n') + '\n';
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    for (const standIn of STAND_INS) {
        const text = standInText(standIn);
        writeFileSync(join(DATA_DIR, `${standIn.id}.csv`), text);
        console.log(`wrote data/${standIn.id}.csv (n = ${text.split('\n').length - META_ORDER.length - 2})`);
    }
}
