// Targets: what a good fit shows on a data set, written down so that settings can be scored against it.
//
// A target is a list of features, each a statement about the fitted curve on one stretch of x (from, to), with a
// weight saying how much it matters (1 when left out):
// - flat: the fit is level there;
// - straight: the fit is a straight line there, at any slope;
// - up, down: the fit moves that way over the stretch and does not turn back;
// - not-falling, not-rising: the fit does not turn back, and may be level;
// - max, min: the fit's highest or lowest over a local area (area: [from, to], around the stretch; the whole x
//   range when left out) lies on the stretch. A level top or bottom that reaches the stretch counts, so a fall
//   that ends level there is a minimum; one off the stretch costs its distance in x, as a share of the way to
//   the area's end;
// - band: the fit stays between two y values (lo, hi);
// - bow: the fit's average second derivative over the stretch, as a height (bowOf), is between lo and hi, either
//   of which may be left out: straight is a bow of 0, a soft bend a small one, the corner of a step a large one;
// - bending: all the fit's bending over the stretch, whichever way, as a height (bendingOf), is between lo and
//   hi: the amount of bend where a count of bends would take many small ones for more than a few sharp ones;
// - bends: the number of the fitter's bends whose middle is there is within count: [least, most]; each bend too
//   many costs 1 / (most + 1), each too few 1 / least.
// A fit's score on a data set is the weighted share of the target it misses (scoreTarget): each feature's
// violation counts up to VIOLATION_CAP, times its weight, and the sum is divided by the weights' sum, so 0 is a fit
// that shows every feature and 1 one that misses them all, however many features a target has and whatever the
// size of its weights. A fit that leaves the region scores 1. Scores of several data sets are combined by their
// mean, with the worst beside it (combineScores). All but bends judge the curve itself, on the region's grid,
// never the settings or the fitter's bookkeeping.
//
// The files (targets/<id>.json), their drafting and the command line are in tools/targets.mjs; the app shows a
// target's score and edits it (src/ui/targets.js).

// Reading a curve. Heights are in half-widths of the region: its median half-width, but for flat, straight and
// band, which read the fit against the region on their own stretch and use the median half-width there
// (localHalf). Lengths are in shares of the x range.
// A turn of the curve counts when the fit leaves it by more than this on both sides (curveTurns); and where the fit
// is within this of its lowest or highest over an area, it is at its bottom or top there (max, min)
export const TURN_RISE = 0.05;
export const FLAT_TOL = 0.05; // a flat or straight stretch may be off by this much (local half-widths)
export const CHANGE_RISE = 0.05; // up and down must move the fit at least this far
// A grid interval is level when its slope, kept up over the whole x range, would rise less than this many median
// half-widths. Exactly flat pieces pass; a slow drift does not.
export const FLAT_RISE = 0.05;

// A feature's violation counts up to this. Heights are in half-widths of the region (overall, or on the stretch),
// the scale of what the data can tell apart, so a feature off by 1 is missed, and how much further off it is
// should not outweigh the rest.
export const VIOLATION_CAP = 1;

export const KINDS = Object.freeze(['flat', 'straight', 'bow', 'bending', 'up', 'down', 'not-falling', 'not-rising',
    'max', 'min', 'band', 'bends']);
// A bending this far outside its range is rounding, not bending (half-widths): slopes that are equal add up to
// some 1e-14, which would show a straight fit as violating a range that allows none
const BENDING_ROUNDING = 1e-9;
const BOW_PARABOLA = 8; // a parabola of second derivative c is c·L²/8 off its chord at the middle of a stretch L
const FEATURE_FIELDS = Object.freeze(['kind', 'from', 'to', 'area', 'lo', 'hi', 'count', 'weight', 'note']);

/** The median of the values (the region's half-widths: the unit of the heights here). */
export function median(values) {
    const sorted = Float64Array.from(values).sort();
    const mid = sorted.length >> 1;
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

/**
 * The turns of a curve: its local maxima and minima that it leaves by more than tol on both sides, so a ripple
 * smaller than tol is no turn (the hysteresis of fit.js coefficientTurns, on the fit instead of its coefficients).
 *
 * @param {Float64Array} g   the curve on a grid (units of y)
 * @param {number} tol       units of y
 * @returns {{index: number, kind: 'max'|'min'}[]}  ascending; a level top or bottom is reported at one of its
 *     points, whichever rounding makes the extreme, so nothing may depend on where along it the index falls
 */
export function curveTurns(g, tol) {
    const turns = [];
    let dir = 0; // of the current stretch: +1 rising, −1 falling, 0 not yet known
    let at = 0; // index of the current stretch's extreme so far
    let lo = 0; // before a direction is known: indices of the least and greatest so far
    let hi = 0;
    for (let i = 1; i < g.length; i++) {
        const v = g[i];
        if (dir === 0) {
            if (v < g[lo])
                lo = i;
            if (v > g[hi])
                hi = i;
            if (v - g[lo] > tol) {
                dir = 1;
                at = i;
            }
            else if (g[hi] - v > tol) {
                dir = -1;
                at = i;
            }
        }
        else if ((v - g[at]) * dir > 0) {
            at = i;
        }
        else if ((g[at] - v) * dir > tol) {
            turns.push({ index: at, kind: dir > 0 ? 'max' : 'min' });
            dir = -dir;
            at = i;
        }
    }
    return turns;
}

/**
 * The stretches of the grid where the curve is level (FLAT_RISE, as the screen's level share).
 *
 * @param {Float64Array} grid  x, ascending
 * @param {Float64Array} g     the fit on the grid
 * @param {number} s           median half-width of the region, units of y
 * @returns {{from: number, to: number}[]}  grid indices of each stretch's two ends
 */
export function levelRuns(grid, g, s) {
    const range = grid[grid.length - 1] - grid[0];
    const runs = [];
    let from = -1;
    for (let j = 1; j <= grid.length; j++) {
        const level = j < grid.length
            && Math.abs(g[j] - g[j - 1]) * range < FLAT_RISE * s * (grid[j] - grid[j - 1]);
        if (level && from < 0)
            from = j - 1;
        if (!level && from >= 0) {
            runs.push({ from, to: j - 1 });
            from = -1;
        }
    }
    return runs;
}

/** The curve at x, by linear interpolation on the grid (x within the grid's range). */
export function valueAt(grid, g, x) {
    let j = 1;
    while (j < grid.length - 1 && grid[j] < x)
        j++;
    const t = (x - grid[j - 1]) / (grid[j] - grid[j - 1]);
    return g[j - 1] + t * (g[j] - g[j - 1]);
}

/** The curve over [from, to]: its points at the two ends and at the grid points between them. */
function pointsOver(grid, g, from, to) {
    const xs = [from];
    const ys = [valueAt(grid, g, from)];
    for (let j = 0; j < grid.length; j++) {
        if (grid[j] > from && grid[j] < to) {
            xs.push(grid[j]);
            ys.push(g[j]);
        }
    }
    xs.push(to);
    ys.push(valueAt(grid, g, to));
    return { xs, ys };
}

/**
 * The half-width of the region on a stretch: the median of its half-widths at the two ends and at the grid points
 * between them. It is the unit of flat, straight and band, which ask where the fit is on the stretch: what the
 * data can tell apart there. Where the region is several times its median width (the ends, sparse data) a fit
 * moves several median half-widths without leaving it, and in that unit such a feature would be missed long before
 * the fit is anywhere near the region's edge.
 *
 * @param {{grid: Float64Array, half: Float64Array}} region
 * @param {number} from  units of x
 * @param {number} to    units of x
 * @returns {number}  units of y
 */
export function localHalf(region, from, to) {
    return median(pointsOver(region.grid, region.half, from, to).ys);
}

/**
 * The local area of a max or min feature: its area, or the whole x range without one.
 *
 * @param {{area?: number[]}} f
 * @param {Float64Array} grid  x, ascending
 * @returns {number[]}  [from, to], units of x
 */
export function areaOf(f, grid) {
    return f.area ?? [grid[0], grid[grid.length - 1]];
}

/**
 * Where the curve's lowest (sign +1) or highest (−1) over an area lies, against a stretch inside the area. The
 * bottom is every part of the area where the curve is within tol of its lowest there, so a level bottom is one
 * place however rounding orders its points, and a fall that ends level has its bottom where it is level. The
 * curve is read at the grid's points, the area's ends and the stretch's ends, and straight between them, so the
 * bottom's edges move smoothly with the curve.
 *
 * @param {Float64Array} grid  x, ascending
 * @param {Float64Array} g     the fit on the grid
 * @param {number} from        the stretch, units of x
 * @param {number} to
 * @param {number[]} area      [from, to], containing the stretch
 * @param {number} sign        +1 for the lowest, −1 for the highest
 * @param {number} tol         units of y
 * @returns {{share: number, distance: number, at: number}}  distance: from the stretch to the nearest part of the
 *     bottom, units of x (0 when the bottom reaches the stretch); share: that distance over the distance from the
 *     stretch to the area's end on that side, 0 to 1; at: x of that nearest part
 */
function extremeOff(grid, g, from, to, area, sign, tol) {
    const [a0, a1] = area;
    const points = [a0, from, to, a1].map(x => [x, valueAt(grid, g, x) * sign]);
    for (let j = 0; j < grid.length; j++) {
        if (grid[j] > a0 && grid[j] < a1)
            points.push([grid[j], g[j] * sign]);
    }
    points.sort((p, q) => p[0] - q[0]);
    let top = Infinity;
    for (const [, v] of points)
        top = Math.min(top, v);
    top += tol;
    let best = { share: Infinity, distance: Infinity, at: NaN };
    for (let k = 1; k < points.length; k++) {
        const [x0, v0] = points[k - 1];
        const [x1, v1] = points[k];
        if (x1 === x0 || (v0 > top && v1 > top))
            continue;
        // the part of this piece at or below top
        const lo = v0 > top ? x0 + (x1 - x0) * (v0 - top) / (v0 - v1) : x0;
        const hi = v1 > top ? x0 + (x1 - x0) * (top - v0) / (v1 - v0) : x1;
        let found;
        if (hi < from)
            found = { share: (from - hi) / (from - a0), distance: from - hi, at: hi };
        else if (lo > to)
            found = { share: (lo - to) / (a1 - to), distance: lo - to, at: lo };
        else
            return { share: 0, distance: 0, at: Math.min(Math.max(lo, from), to) };
        if (found.share < best.share)
            best = found;
    }
    return best;
}

/**
 * The curve's slope at x, read over one grid step to either side (less at an end of the grid), so that it changes
 * steadily across a grid interval and a stretch narrower than one still has a slope at each end.
 */
function slopeAt(grid, g, x) {
    const last = grid.length - 1;
    const h = (grid[last] - grid[0]) / last;
    const x0 = Math.max(x - h, grid[0]);
    const x1 = Math.min(x + h, grid[last]);
    return (valueAt(grid, g, x1) - valueAt(grid, g, x0)) / (x1 - x0);
}

/**
 * The curve's average second derivative over [from, to]: its slope at to less its slope at from, over the length.
 * Only the two end slopes enter, so it does not tell a soft bend from a kink inside the stretch, and a stretch
 * across a whole step (level at both ends) reads 0.
 *
 * It is reported as a height, the bow: how far a parabola with that second derivative is from its chord at the
 * middle of the stretch, average · length² / BOW_PARABOLA, in half-widths (s). That adds up with the other
 * kinds' violations (straight is a bow of 0), but it grows with the square of the stretch's length;
 * rate is the same average with x in shares of the x range, which does not. Positive where the slope increases
 * (the curve hangs below its chord).
 *
 * @param {Float64Array} grid  x, ascending and evenly spaced
 * @param {Float64Array} g     the fit on the grid
 * @param {number} from        the stretch, units of x
 * @param {number} to
 * @param {number} s           median half-width of the region, units of y
 * @returns {{bow: number, rate: number}}  bow: half-widths; rate: half-widths per x range squared
 */
export function bowOf(grid, g, from, to, s) {
    const range = grid[grid.length - 1] - grid[0];
    const mean = (slopeAt(grid, g, to) - slopeAt(grid, g, from)) / (to - from);
    return { bow: mean * (to - from) ** 2 / BOW_PARABOLA / s, rate: mean * range ** 2 / s };
}

/**
 * All the curve's bending over [from, to], whichever way it bends: the sum of the sizes of its slope's changes
 * along the stretch, where the bow (bowOf) has their net. It is written as the same height, total · length /
 * BOW_PARABOLA in half-widths (s), so the two compare: the bending is the size of the bow where the curve bends
 * one way only, and more by twice what it bends the other way. Many small bends count as much as one sharp bend
 * of their sum, which a count of bends does not see.
 *
 * The slopes are read as bowOf reads them (slopeAt), at the two ends and at the grid points between them, so
 * that the bending is never less than the size of the bow.
 *
 * @param {Float64Array} grid  x, ascending and evenly spaced
 * @param {Float64Array} g     the fit on the grid
 * @param {number} from        the stretch, units of x
 * @param {number} to
 * @param {number} s           median half-width of the region, units of y
 * @returns {number}  half-widths, 0 or more
 */
export function bendingOf(grid, g, from, to, s) {
    const { xs } = pointsOver(grid, g, from, to);
    let total = 0;
    let before = slopeAt(grid, g, xs[0]);
    for (let k = 1; k < xs.length; k++) {
        const slope = slopeAt(grid, g, xs[k]);
        total += Math.abs(slope - before);
        before = slope;
    }
    return total * (to - from) / BOW_PARABOLA / s;
}

/** The farthest the values go back after going in direction dir (+1 up, −1 down): 0 when they never turn back. */
function setback(ys, dir) {
    let best = -Infinity;
    let worst = 0;
    for (const y of ys) {
        best = Math.max(best, y * dir);
        worst = Math.max(worst, best - y * dir);
    }
    return worst;
}

/** The values' largest distance from the straight line through the first and the last of them. */
function offChord(xs, ys) {
    const last = xs.length - 1;
    const slope = (ys[last] - ys[0]) / (xs[last] - xs[0]);
    let worst = 0;
    for (let k = 1; k < last; k++)
        worst = Math.max(worst, Math.abs(ys[k] - ys[0] - slope * (xs[k] - xs[0])));
    return worst;
}

/**
 * Throws unless the target is well formed for a data set on [xl, xr].
 *
 * @param {object} target
 * @param {number} xl
 * @param {number} xr
 */
export function validateTarget(target, xl, xr) {
    const fail = message => {
        throw new Error(`target ${target.id}: ${message}`);
    };
    if (typeof target.reviewed !== 'boolean')
        fail('reviewed must be true or false');
    if (!Array.isArray(target.features))
        fail('features must be a list');
    if (target.weight !== undefined && !(target.weight >= 0))
        fail('weight must be 0 or more');
    for (const f of target.features) {
        const where = `${f.kind} [${f.from}, ${f.to}]`;
        if (!KINDS.includes(f.kind))
            fail(`unknown kind ${f.kind}: one of ${KINDS.join(', ')}`);
        for (const field of Object.keys(f)) {
            if (!FEATURE_FIELDS.includes(field))
                fail(`${where}: unknown field ${field}`);
        }
        if (!(f.from < f.to))
            fail(`${where}: from must be below to`);
        if (f.from < xl || f.to > xr)
            fail(`${where} reaches outside the data's x range [${xl}, ${xr}]`);
        if (f.weight !== undefined && !(f.weight >= 0))
            fail(`${where}: weight must be 0 or more`);
        if (f.kind === 'band' && !(f.lo < f.hi))
            fail(`${where}: lo must be below hi`);
        if (f.kind === 'bow' || f.kind === 'bending') {
            // an end left out is open: JSON has no infinity to write
            const given = [f.lo, f.hi].filter(v => v !== undefined);
            if (given.length === 0 || !given.every(v => Number.isFinite(v)) || f.lo > f.hi)
                fail(`${where}: needs lo, hi or both (numbers, lo not above hi)`);
            if (f.kind === 'bending' && given.some(v => v < 0))
                fail(`${where}: lo and hi must be 0 or more (bending has no direction)`);
        }
        else if (f.kind !== 'band' && (f.lo !== undefined || f.hi !== undefined)) {
            fail(`${where}: only band, bow and bending have lo and hi`);
        }
        if (f.area !== undefined) {
            if (f.kind !== 'max' && f.kind !== 'min')
                fail(`${where}: only max and min have an area`);
            if (!(Array.isArray(f.area) && f.area.length === 2 && f.area[0] <= f.from && f.area[1] >= f.to))
                fail(`${where}: area must be [from, to] and contain the stretch`);
            if (f.area[0] < xl || f.area[1] > xr)
                fail(`${where}: area reaches outside the data's x range [${xl}, ${xr}]`);
        }
        if (f.kind === 'bends'
            && !(Array.isArray(f.count) && f.count.length === 2 && f.count[0] >= 0 && f.count[0] <= f.count[1]))
            fail(`${where}: count must be [least, most]`);
    }
}

/** A bow or bending feature's range in words. */
function bowRange(f) {
    if (f.lo === undefined)
        return `at most ${f.hi}`;
    if (f.hi === undefined)
        return `at least ${f.lo}`;
    return `${f.lo} to ${f.hi}`;
}

/**
 * One feature's violation by a fit, before its weight; 0 when the feature holds. Heights are in median
 * half-widths of the region (s), but for flat, straight and band, which are in half-widths of the region on the
 * stretch (localHalf):
 * - flat: the fit's range of values on the stretch, beyond FLAT_TOL;
 * - straight: its largest distance from the line through its two ends there, beyond FLAT_TOL;
 * - not-falling, not-rising: the farthest it turns back, beyond TURN_RISE (what makes a turn);
 * - up, down: the same, plus 1 unless it moves more than CHANGE_RISE that way between the two ends;
 * - max, min: the distance in x from the stretch to the fit's top or bottom over the feature's area (extremeOff,
 *   within TURN_RISE of its highest or lowest there), as a share of the distance from the stretch to the area's end
 *   on that side: 0 to 1, near 1 for a fit that rises or falls right through the area;
 * - band: its largest excursion outside [lo, hi];
 * - bow: how far its bow (bowOf) is outside [lo, hi];
 * - bending: how far its bending (bendingOf) is outside [lo, hi], as a share of what was asked, like the bend
 *   count it stands in for: over hi by (bending − hi) / (hi + 1), under lo by (lo − bending) / lo. A height
 *   would not do: over a long stretch the bending is many half-widths (a sine's four turns: some 90), and any
 *   miss would count as VIOLATION_CAP. The 1 beside hi keeps a range that allows none (hi: 0) from dividing by
 *   0, and makes bending of 1 there a miss, as it is for straight;
 * - bends: how far the number of bends with their middle on the stretch is outside count: [least, most], as a
 *   share of what was asked. Each bend over the most costs 1 / (most + 1), so a fit with twice the bends allowed
 *   and one more is a miss (and one bend where none was allowed); each bend short of the least costs 1 / least,
 *   so a fit with none of them is a miss. Whole bends would all count as VIOLATION_CAP: one too many as much as
 *   ten, which gives a search nothing to follow.
 *
 * @returns {{penalty: number, found: string}}  found: what the fit shows instead, for the report
 */
function violation(f, region, s, fit) {
    const { grid } = region;
    const { xs, ys } = pointsOver(grid, fit.g, f.from, f.to);
    const local = localHalf(region, f.from, f.to);
    // the unit in y, so that a height in local half-widths can be checked against the chart
    const unit = `local half-widths (${Number(local.toPrecision(3))} each)`;
    if (f.kind === 'flat') {
        const span = (Math.max(...ys) - Math.min(...ys)) / local;
        return { penalty: Math.max(span - FLAT_TOL, 0), found: `spans ${span.toFixed(2)} ${unit}` };
    }
    if (f.kind === 'straight') {
        const off = offChord(xs, ys) / local;
        return { penalty: Math.max(off - FLAT_TOL, 0), found: `${off.toFixed(2)} ${unit} off a straight line` };
    }
    if (f.kind === 'up' || f.kind === 'down' || f.kind === 'not-falling' || f.kind === 'not-rising') {
        const dir = f.kind === 'up' || f.kind === 'not-falling' ? 1 : -1;
        const back = setback(ys, dir) / s;
        const moved = (ys[ys.length - 1] - ys[0]) * dir / s;
        const still = (f.kind === 'up' || f.kind === 'down') && !(moved > CHANGE_RISE);
        return { penalty: Math.max(back - TURN_RISE, 0) + (still ? 1 : 0),
            found: `moves ${(moved * dir).toFixed(2)} half-widths, turns back ${back.toFixed(2)}` };
    }
    if (f.kind === 'max' || f.kind === 'min') {
        const area = areaOf(f, grid);
        const off = extremeOff(grid, fit.g, f.from, f.to, area, f.kind === 'min' ? 1 : -1, TURN_RISE * s);
        return { penalty: off.share,
            found: `the fit's ${f.kind === 'min' ? 'lowest' : 'highest'} over [${area.join(', ')}] is at `
                + `${Number(off.at.toPrecision(5))}, ${Number(off.distance.toPrecision(3))} off the stretch` };
    }
    if (f.kind === 'bow') {
        const { bow, rate } = bowOf(grid, fit.g, f.from, f.to, s);
        return { penalty: Math.max((f.lo ?? -Infinity) - bow, bow - (f.hi ?? Infinity), 0),
            found: `bows ${bow.toFixed(2)} half-widths (an average second derivative of ${rate.toPrecision(3)} `
                + `half-widths per x range squared), wanted ${bowRange(f)}` };
    }
    if (f.kind === 'bending') {
        const total = bendingOf(grid, fit.g, f.from, f.to, s);
        const { bow } = bowOf(grid, fit.g, f.from, f.to, s);
        const shown = `bends ${total.toFixed(2)} half-widths in all (a bow of ${bow.toFixed(2)}), `
            + `wanted ${bowRange(f)}`;
        if (total > (f.hi ?? Infinity) + BENDING_ROUNDING) {
            return { penalty: (total - f.hi) / (f.hi + 1),
                found: `${shown}: ${(total - f.hi).toFixed(2)} over, as a share of ${f.hi} + 1` };
        }
        // lo is above 0 here, the bending being 0 or more
        if (total < (f.lo ?? 0) - BENDING_ROUNDING) {
            return { penalty: (f.lo - total) / f.lo,
                found: `${shown}: ${(f.lo - total).toFixed(2)} short, as a share of ${f.lo}` };
        }
        return { penalty: 0, found: shown };
    }
    if (f.kind === 'band') {
        const out = Math.max(f.lo - Math.min(...ys), Math.max(...ys) - f.hi, 0) / local;
        return { penalty: out, found: `${out.toFixed(2)} ${unit} outside [${f.lo}, ${f.hi}]` };
    }
    const have = fit.bendAt.filter(x => x >= f.from && x <= f.to).length;
    const [least, most] = f.count;
    const wanted = `${have} bends, wanted ${least === most ? least : f.count.join(' to ')}`;
    if (have > most)
        return { penalty: (have - most) / (most + 1), found: `${wanted}: ${have - most} over, at 1/${most + 1} each` };
    if (have < least)
        return { penalty: (least - have) / least, found: `${wanted}: ${least - have} short, at 1/${least} each` };
    return { penalty: 0, found: wanted };
}

/**
 * A fit's score against a target: the weighted share of the target it misses, 0 to 1. Each feature's violation
 * counts up to VIOLATION_CAP, times its weight (1 when left out), and the sum (total) is divided by the sum of the
 * weights, so the weights say how much a feature matters beside the others of its target, not how much the data
 * set matters beside other data sets. A fit that leaves the region misses the whole target: its score is 1, and
 * its features are still read, for the report.
 *
 * @param {object} target
 * @param {{grid: Float64Array, half: Float64Array}} region  a band: its check grid and half-widths
 * @param {{g: Float64Array, bendAt?: number[], leaves?: boolean}} fit  the fit on the grid; the middle of each of
 *     its bends (x), without which (a fit that does not count bends) the bends features cannot be judged; and
 *     whether it leaves the region (fit.js LEAVE_TOL)
 * @returns {{score: number, total: number, weight: number, leaves: boolean,
 *     items: {statement: string, penalty: number, index: number}[], violations: number[], penalties: number[],
 *     readings: string[], skipped: number}}  score: 0 to 1; total: the weighted, capped violations added up;
 *     weight: the sum of the weights of the features judged; items: the violated features only, penalty with the
 *     cap and the weight applied, index in target.features; violations: every feature's as measured, without cap
 *     or weight; penalties: every feature's with both; readings: what the fit shows for every feature, violated or
 *     not; skipped: features not judged, which total and weight leave out (NaN and '' in the three lists)
 */
export function scoreTarget(target, region, fit) {
    const { grid } = region;
    const s = median(region.half);
    validateTarget(target, grid[0], grid[grid.length - 1]);
    const items = [];
    const violations = [];
    const penalties = [];
    const readings = [];
    let skipped = 0;
    let weights = 0;
    target.features.forEach((f, index) => {
        if (f.kind === 'bends' && !fit.bendAt) {
            violations.push(NaN);
            penalties.push(NaN);
            readings.push('');
            skipped++;
            return;
        }
        const weight = f.weight ?? 1;
        const { penalty, found } = violation(f, region, s, fit);
        const counted = Math.min(penalty, VIOLATION_CAP);
        weights += weight;
        violations.push(penalty);
        penalties.push(weight * counted);
        readings.push(found);
        if (weight * counted > 0) {
            const capped = penalty > VIOLATION_CAP ? `${penalty.toFixed(2)} counted as ${VIOLATION_CAP}` : '';
            const weighted = weight === 1 ? '' : `${counted.toFixed(2)} × weight ${weight}`;
            const how = [capped, weighted].filter(Boolean).join(', ');
            items.push({ statement: `${f.kind} [${f.from}, ${f.to}]: ${found}${how ? ` (${how})` : ''}`,
                penalty: weight * counted, index });
        }
    });
    const total = items.reduce((a, item) => a + item.penalty, 0);
    const leaves = Boolean(fit.leaves);
    return { score: leaves ? 1 : (weights > 0 ? total / weights : 0), total, weight: weights, leaves, items,
        violations, penalties, readings, skipped };
}

/**
 * The scores of several data sets as one: their mean, each data set counting by its weight (a target's weight, 1
 * when left out), and the worst of them, so that a mean bought by ruining one data set shows.
 *
 * @param {{id: string, score: number, weight?: number}[]} entries  score: 0 to 1 (scoreTarget, or its mean over
 *     the seeds of a simulated signal)
 * @returns {{mean: number, worst: {id: string, score: number}|null, count: number}}  mean: NaN without entries of
 *     positive weight; worst: among those entries; count: how many there are
 */
export function combineScores(entries) {
    let sum = 0;
    let weights = 0;
    let worst = null;
    let count = 0;
    for (const { id, score, weight = 1 } of entries) {
        if (!(weight > 0))
            continue;
        sum += weight * score;
        weights += weight;
        count++;
        if (!worst || score > worst.score)
            worst = { id, score };
    }
    return { mean: weights > 0 ? sum / weights : NaN, worst, count };
}

/** A target as JSON, one feature per line so that a file reads as a list and diffs by feature. */
export function formatTarget(target) {
    const lines = ['{'];
    for (const key of ['id', 'reviewed', 'weight', 'note', 'view', 'draftedFrom'].filter(k => k in target))
        lines.push(`    ${JSON.stringify(key)}: ${JSON.stringify(target[key])},`);
    lines.push('    "features": [');
    target.features.forEach((f, i) => {
        // in the order of FEATURE_FIELDS, whatever order an editor added them in
        const fields = Object.entries(f)
            .sort((a, b) => FEATURE_FIELDS.indexOf(a[0]) - FEATURE_FIELDS.indexOf(b[0]))
            .map(([name, value]) => `${JSON.stringify(name)}: ` + JSON.stringify(value).replaceAll(',', ', '));
        lines.push(`        { ${fields.join(', ')} }${i < target.features.length - 1 ? ',' : ''}`);
    });
    lines.push('    ]');
    lines.push('}');
    return lines.join('\n') + '\n';
}
