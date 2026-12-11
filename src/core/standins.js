// The simulated stand-ins, as signals: five data sets, each made to have the shape of a data set that cannot be
// shared, so that a clone has something of that shape to fit and to score. A stand-in holds none of its
// original's measurements. Its curve, its noise and where its x fall are set by hand below, in round numbers read
// off a summary of the original in bins of x (the level and the spread in each bin, how many observations fall
// there), so a stand-in is on its original's scale: the same range of x, levels and spread of the same size. One
// is not, the scores by period, whose original's terms bar anything derived from it: it is on an axis and a scale
// of its own (periods 1 to 50, scores near 100 falling toward 40, about five a period), with only the shape in
// common. Nothing is fitted or optimized, no value is copied, and no setting is adjusted toward a score.
//
// They were files of one draw each (data/, written by a script) until 2026-12-10. As signals each is drawn anew
// for a seed, so a target is scored on several draws and not on one draw's noise. What a target needs of them:
// its stretches are in x and may not reach outside the data, so every draw of a stand-in has the same x range,
// whatever the seed and the n: the x are drawn inside the range, and the lowest is then placed at its lower end
// and the highest at its upper end (the periods are every period at any n of 50 or more).
//
// Two are small at their own n, 30 people and about five scores a period, and are scored at larger sizes where
// the others are scored at smaller ones (signals.js LARGER_SIZES; the factors are written out here, this module
// being the one signals.js imports).
const LARGER = [1, 3, 6];

// Each gives its own draw (SignalSpec draw) and its truth as a function of x (truth); signals.js lists them
// after its own.

// A response that rises fast and levels off, observed mostly at low x, its spread narrowing as x grows.
const YIELD = Object.freeze({
    N: 150, // plots
    X_START: 5, // nutrient level of the lowest plots
    X_MEAN_EXCESS: 25, // nutrient units: mean of the exponential excess over X_START
    X_MAX: 95, // nutrient units: a draw above this is drawn again; the highest plot is placed here
    PLATEAU: 9000, // yield at high nutrient levels
    DEFICIT: 4500, // yield units below the plateau at X_START
    RISE_SCALE: 10, // nutrient units over which the deficit shrinks by a factor e
    SD_FLOOR: 800, // yield units: the noise's sd at high nutrient levels
    SD_EXTRA: 1500, // yield units: added to it at X_START
    SD_SCALE: 20, // nutrient units over which the extra shrinks by a factor e
});

// Three groups along x with nothing between them: the first high and loose, the other two level and tight.
const GROUPS = Object.freeze({
    N: 30, // people, a third in each group
    AGES: [[22, 30], [43, 53], [60, 72]], // years: each group's ages are uniform on its interval
    MEANS: [0.75, 0.45, 0.45], // marker level of each group
    SDS: [0.18, 0.05, 0.05], // marker units: each group's noise
});

// Several scores a period: a level, a fall that eases out over about a quarter of the periods, a lower level; the
// noise is skewed to the high side, and more so near the lower level.
const PERIODS = Object.freeze({
    N: 250, // scores: five a period on average
    FIRST: 1, // period
    LAST: 50, // period
    WEIGHTS: [4, 5, 6], // how many scores a period has, relative to the others
    WEIGHT_SHARES: [0.25, 0.5, 0.25], // how often a period has each weight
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
    N: 430, // units
    DRAWS: 5, // uniform draws per unit; its share is 100 × the second smallest (a Beta(2, 4): mean 33%)
    X_MIN: 1, // % share: a draw outside X_MIN to X_MAX is drawn again; the lowest and highest units are placed
    X_MAX: 90, // at them
    BASE: 70, // %: the rate at low shares
    HINGE: 10, // % share where the rise starts
    SLOPE: 0.25, // points of rate per point of share above the hinge
    SD: 5, // points of rate: the noise
});

// A rate against a share, most units crowded at the top of the shares: sparse and flat at low shares, rising
// where the units crowd, the spread growing with the rate and skewed to the high side.
const CROWD = Object.freeze({
    N: 200, // units
    X_MIN: 10, // % share: a unit below is drawn again; the lowest is placed here
    X_MAX: 100, // % share: no unit is above; the highest is placed here
    PACKED_SHARE: 0.4, // of the units, those packed within PACKED_WIDTH of X_MAX
    PACKED_WIDTH: 2, // points of share
    PACKED_POWER: 3, // a packed unit is PACKED_WIDTH·U^3 below X_MAX, so most of them are at the very top
    GAP_MEAN: 15, // points of share: the others are PACKED_WIDTH + an exponential draw of this mean below X_MAX
    LOW: 1.5, // rate far below X_MAX
    RISE: 1.5, // rate added at X_MAX
    RISE_SCALE: 10, // points of share below X_MAX over which the added rate shrinks by a factor e
    SIGMA_LOW: 0.25, // sd of the log of the noise factor at LOW
    SIGMA_HIGH: 0.4, // at LOW + RISE; linear in the truth between
});

const STAND_IN_SAYS = 'A stand-in: it has the shape and the scale of a data set that cannot be shared, and none '
    + 'of its measurements';
const OWN_SCALE_SAYS = 'A stand-in: it has the shape of a data set that cannot be shared, on an axis and a scale '
    + 'of its own, and none of its measurements';

/** What the note says of the ends of x, which are placed. */
function endsSay(lo, hi) {
    return `the lowest is placed at ${lo} and the highest at ${hi}, so every draw has the same x range`;
}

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

/**
 * The rate's mean at a share of the crowded stand-in.
 *
 * @param {number} share  %
 * @returns {number}
 */
export function crowdTruth(share) {
    return CROWD.LOW + CROWD.RISE * Math.exp(-(CROWD.X_MAX - share) / CROWD.RISE_SCALE);
}

/**
 * Sorted x with the lowest placed at `lo` and the highest at `hi`: the one x range of every draw.
 *
 * @param {Float64Array} x  drawn inside [lo, hi]; sorted in place
 * @param {number} lo
 * @param {number} hi
 * @returns {Float64Array}
 */
function withEnds(x, lo, hi) {
    x.sort();
    if (x.length > 0)
        x[0] = lo;
    if (x.length > 1)
        x[x.length - 1] = hi;
    return x;
}

/** @typedef {{uniform: function(): number, normal: function(): number}} Rng */

/**
 * @param {number} n  plots
 * @param {Rng} rng
 * @returns {{x: Float64Array, y: Float64Array}}
 */
function drawYield(n, rng) {
    const x = new Float64Array(n);
    let filled = 0;
    while (filled < n) {
        const level = YIELD.X_START - YIELD.X_MEAN_EXCESS * Math.log(1 - rng.uniform());
        if (level <= YIELD.X_MAX)
            x[filled++] = level;
    }
    withEnds(x, YIELD.X_START, YIELD.X_MAX);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const sd = YIELD.SD_FLOOR + YIELD.SD_EXTRA * Math.exp(-(x[i] - YIELD.X_START) / YIELD.SD_SCALE);
        // a yield is not negative: a draw below 0 is 0
        y[i] = Math.max(0, yieldTruth(x[i]) + sd * rng.normal());
    }
    return { x, y };
}

/**
 * @param {number} n  people: a third in each group, the first groups one more where n is not a multiple of three
 * @param {Rng} rng
 * @returns {{x: Float64Array, y: Float64Array}}
 */
function drawGroups(n, rng) {
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    const groups = GROUPS.AGES.length;
    let at = 0;
    GROUPS.AGES.forEach(([from, to], k) => {
        const size = Math.floor(n / groups) + (k < n % groups ? 1 : 0);
        const ages = Float64Array.from({ length: size }, () => from + (to - from) * rng.uniform()).sort();
        for (let i = 0; i < size; i++) {
            x[at] = ages[i];
            y[at++] = GROUPS.MEANS[k] + GROUPS.SDS[k] * rng.normal();
        }
    });
    // the groups are in order of age, so x is sorted: the youngest and the oldest at the ends of the ages
    if (n > 0)
        x[0] = GROUPS.AGES[0][0];
    if (n > 1)
        x[n - 1] = GROUPS.AGES[groups - 1][1];
    return { x, y };
}

/**
 * How many scores each period has: one each and the rest in proportion to the periods' weights (largest
 * remainders first), so every period is there at any n of the number of periods or more; below that, one score in
 * each of n periods spread evenly from the first to the last.
 *
 * @param {number} n  scores
 * @param {Rng} rng  one uniform a period is taken, for its weight
 * @returns {Int32Array}  per period, FIRST to LAST
 */
function periodCounts(n, rng) {
    const periods = PERIODS.LAST - PERIODS.FIRST + 1;
    const weights = new Float64Array(periods);
    let total = 0;
    for (let p = 0; p < periods; p++) {
        const u = rng.uniform();
        let k = 0;
        let below = PERIODS.WEIGHT_SHARES[0];
        while (k < PERIODS.WEIGHTS.length - 1 && u >= below)
            below += PERIODS.WEIGHT_SHARES[++k];
        weights[p] = PERIODS.WEIGHTS[k];
        total += weights[p];
    }
    const counts = new Int32Array(periods);
    if (n < periods) {
        for (let i = 0; i < n; i++)
            counts[n > 1 ? Math.round(i * (periods - 1) / (n - 1)) : 0] = 1;
        return counts;
    }
    const rest = n - periods;
    const shares = Array.from(weights, (w, p) => ({ p, share: rest * w / total }));
    let given = 0;
    for (const s of shares) {
        counts[s.p] = 1 + Math.floor(s.share);
        given += Math.floor(s.share);
    }
    shares.sort((a, b) => (b.share - Math.floor(b.share)) - (a.share - Math.floor(a.share)) || a.p - b.p);
    for (let i = 0; i < rest - given; i++)
        counts[shares[i].p]++;
    return counts;
}

/**
 * @param {number} n  scores
 * @param {Rng} rng
 * @returns {{x: Float64Array, y: Float64Array}}
 */
function drawPeriods(n, rng) {
    const counts = periodCounts(n, rng);
    const x = new Float64Array(n);
    const y = new Float64Array(n);
    let at = 0;
    for (let p = 0; p < counts.length; p++) {
        const period = PERIODS.FIRST + p;
        const truth = periodsTruth(period);
        const sigma = PERIODS.SIGMA_HIGH
            + (PERIODS.SIGMA_LOW - PERIODS.SIGMA_HIGH) * (PERIODS.HIGH - truth) / (PERIODS.HIGH - PERIODS.LOW);
        for (let i = 0; i < counts[p]; i++) {
            x[at] = period;
            // lognormal noise with mean 1, so that the truth is the mean of y
            y[at++] = truth * Math.exp(sigma * rng.normal() - sigma * sigma / 2);
        }
    }
    return { x, y };
}

/**
 * @param {number} n  units
 * @param {Rng} rng
 * @returns {{x: Float64Array, y: Float64Array}}
 */
function drawShare(n, rng) {
    const x = new Float64Array(n);
    const draws = new Float64Array(SHARE.DRAWS);
    let filled = 0;
    while (filled < n) {
        for (let k = 0; k < SHARE.DRAWS; k++)
            draws[k] = rng.uniform();
        draws.sort();
        const share = 100 * draws[1];
        if (share >= SHARE.X_MIN && share <= SHARE.X_MAX)
            x[filled++] = share;
    }
    withEnds(x, SHARE.X_MIN, SHARE.X_MAX);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++)
        y[i] = shareTruth(x[i]) + SHARE.SD * rng.normal();
    return { x, y };
}

/**
 * @param {number} n  units
 * @param {Rng} rng
 * @returns {{x: Float64Array, y: Float64Array}}
 */
function drawCrowd(n, rng) {
    const x = new Float64Array(n);
    let filled = 0;
    while (filled < n) {
        // each unit is packed at the top or not by its own draw, so a draw has about PACKED_SHARE of them
        const packed = rng.uniform() < CROWD.PACKED_SHARE;
        const below = packed
            ? CROWD.PACKED_WIDTH * rng.uniform() ** CROWD.PACKED_POWER
            : CROWD.PACKED_WIDTH - CROWD.GAP_MEAN * Math.log(1 - rng.uniform());
        const share = CROWD.X_MAX - below;
        if (share >= CROWD.X_MIN)
            x[filled++] = share;
    }
    withEnds(x, CROWD.X_MIN, CROWD.X_MAX);
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
        const truth = crowdTruth(x[i]);
        const sigma = CROWD.SIGMA_LOW + (CROWD.SIGMA_HIGH - CROWD.SIGMA_LOW) * (truth - CROWD.LOW) / CROWD.RISE;
        // lognormal noise with mean 1, so that the truth is the mean of y and no rate is below 0
        y[i] = truth * Math.exp(sigma * rng.normal() - sigma * sigma / 2);
    }
    return { x, y };
}

/**
 * The stand-ins as signals (signals.js SignalSpec, with draw and truth). corners: the x where the truth has a
 * corner, its only bends, for a target that counts bends.
 *
 * @type {Record<string, object>}
 */
export const STAND_IN_SIGNALS = {
    'yield-plateau': {
        label: 'Yield by nutrient level: a fast rise to a plateau',
        short: 'Yield plateau',
        n: YIELD.N, sigma: 0, sd: null,
        noise: 'own',
        x: [YIELD.X_START, YIELD.X_MAX],
        axes: { x: 'Nutrient level', y: 'Yield' },
        draw: drawYield,
        truth: yieldTruth,
        corners: [],
        says: { recipe: `nutrient = ${YIELD.X_START} + an exponential draw of mean ${YIELD.X_MEAN_EXCESS} (drawn `
            + `again above ${YIELD.X_MAX}), so most plots are at low levels, and `
            + `${endsSay(YIELD.X_START, YIELD.X_MAX)}; yield = `
            + `${YIELD.PLATEAU} − ${YIELD.DEFICIT}·e^(−(nutrient − ${YIELD.X_START})/${YIELD.RISE_SCALE}) plus `
            + 'Gaussian noise of sd '
            + `${YIELD.SD_FLOOR} + ${YIELD.SD_EXTRA}·e^(−(nutrient − ${YIELD.X_START})/${YIELD.SD_SCALE}), `
            + `narrowing as the level grows; a draw below 0 is 0. ${STAND_IN_SAYS}` },
        story: { intro: 'Yield by nutrient level: each dot is one plot (simulated)',
            outro: `The truth rises fast and levels off at ${YIELD.PLATEAU}` },
    },
    'age-groups': {
        label: 'Marker level by age in three age groups',
        short: 'Age groups',
        n: GROUPS.N, sigma: 0, sd: null,
        sizes: LARGER,
        noise: 'own',
        x: [GROUPS.AGES[0][0], GROUPS.AGES[GROUPS.AGES.length - 1][1]],
        axes: { x: 'Age (years)', y: 'Marker level' },
        draw: drawGroups,
        truth: groupsTruth,
        corners: [GROUPS.AGES[0][1], GROUPS.AGES[1][0]],
        says: { recipe: 'a third of the people in each of three groups, ages uniform on '
            + `${GROUPS.AGES.map(([from, to]) => `${from}–${to}`).join(', ')}, with nobody between; the youngest `
            + 'and the oldest are placed at the ends of the ages, so every draw has the same x range; marker = the '
            + `group's mean (${GROUPS.MEANS.join(', ')}) plus Gaussian noise of sd ${GROUPS.SDS.join(', ')}: the `
            + `youngest group is higher and far more spread out, the other two alike. ${STAND_IN_SAYS}` },
        story: { intro: 'Marker level by age: each dot is one person, in three age groups (simulated)',
            outro: 'The truth: one level for the youngest group, a lower one shared by the other two' },
    },
    'level-fall': {
        label: 'Scores by period: a level, a fall, a lower level',
        short: 'Level and fall',
        n: PERIODS.N, sigma: 0, sd: null,
        sizes: LARGER,
        noise: 'own',
        x: [PERIODS.FIRST, PERIODS.LAST],
        axes: { x: 'Period', y: 'Score' },
        draw: drawPeriods,
        truth: periodsTruth,
        corners: [PERIODS.BREAK],
        says: { recipe: `periods ${PERIODS.FIRST}–${PERIODS.LAST}, every one with a score and the rest of the n `
            + `scores shared out by the periods' weights (${PERIODS.WEIGHTS.join(', ')} in `
            + `${PERIODS.WEIGHT_SHARES.map(s => `${Math.round(100 * s)}%`).join(', ')} of them); with fewer scores `
            + 'than periods, one in each of n periods spread from the first to the last; the mean is '
            + `${PERIODS.HIGH} through period ${PERIODS.BREAK}, then ${PERIODS.LOW} + ${PERIODS.HIGH - PERIODS.LOW}`
            + `·e^(−(period − ${PERIODS.BREAK})/${PERIODS.FALL_SCALE}); score = the mean × lognormal noise of `
            + `mean 1, the sd of its log ${PERIODS.SIGMA_HIGH} at ${PERIODS.HIGH} and ${PERIODS.SIGMA_LOW} at `
            + `${PERIODS.LOW}: skewed to the high side, the more so after the fall. ${OWN_SCALE_SAYS}` },
        story: { intro: 'Scores by period, a few each period (simulated)',
            outro: `The truth: ${PERIODS.HIGH} through period ${PERIODS.BREAK}, then a fall that eases out toward `
                + `${PERIODS.LOW}` },
    },
    'share-rise': {
        label: 'Rate by share: flat at first, then a steady rise',
        short: 'Share rise',
        n: SHARE.N, sigma: 0, sd: null,
        noise: 'own',
        x: [SHARE.X_MIN, SHARE.X_MAX],
        axes: { x: 'Share (%)', y: 'Rate (%)' },
        draw: drawShare,
        truth: shareTruth,
        corners: [SHARE.HINGE],
        says: { recipe: `share = 100 × the second smallest of ${SHARE.DRAWS} uniform draws (drawn again outside `
            + `${SHARE.X_MIN} to ${SHARE.X_MAX}), so most units are at low shares, and `
            + `${endsSay(SHARE.X_MIN, SHARE.X_MAX)}; rate = `
            + `${SHARE.BASE} up to a share of ${SHARE.HINGE}, then ${SHARE.SLOPE} more per point of share, plus `
            + `Gaussian noise of sd ${SHARE.SD}. ${STAND_IN_SAYS}` },
        story: { intro: 'Rate by share: each dot is one unit (simulated)',
            outro: `The truth: ${SHARE.BASE} up to a share of ${SHARE.HINGE}%, then a straight rise` },
    },
    'crowded-top': {
        label: 'Rate by share: sparse and flat, then rising and spread out where the units crowd at the top',
        short: 'Crowded top',
        n: CROWD.N, sigma: 0, sd: null,
        noise: 'own',
        x: [CROWD.X_MIN, CROWD.X_MAX],
        axes: { x: 'Share (%)', y: 'Rate' },
        draw: drawCrowd,
        truth: crowdTruth,
        corners: [],
        says: { recipe: `share = ${CROWD.X_MAX} − ${CROWD.PACKED_WIDTH}·U^${CROWD.PACKED_POWER} for `
            + `${Math.round(100 * CROWD.PACKED_SHARE)}% of the units, so they crowd at the top, and `
            + `${CROWD.X_MAX} − ${CROWD.PACKED_WIDTH} − an exponential draw of mean ${CROWD.GAP_MEAN} for the rest `
            + `(drawn again below ${CROWD.X_MIN}), and ${endsSay(CROWD.X_MIN, CROWD.X_MAX)}; the mean is `
            + `${CROWD.LOW} + ${CROWD.RISE}·e^(−(${CROWD.X_MAX} − share)/${CROWD.RISE_SCALE}); rate = the mean × `
            + `lognormal noise of mean 1, the sd of its log ${CROWD.SIGMA_LOW} at ${CROWD.LOW} and `
            + `${CROWD.SIGMA_HIGH} at ${CROWD.LOW + CROWD.RISE}: the spread grows with the rate and is skewed to `
            + `the high side. ${STAND_IN_SAYS}` },
        story: { intro: 'Rate by share: each dot is one unit, most of them crowded at the top (simulated)',
            outro: `The truth: near ${CROWD.LOW} at low shares, rising to ${CROWD.LOW + CROWD.RISE} at `
                + `${CROWD.X_MAX}%` },
    },
};
