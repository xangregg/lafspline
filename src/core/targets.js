// Targets: what a good fit shows on a data set, written down so that settings can be scored against it.
//
// A target is a list of features, each a statement about the fitted curve on one stretch of x (from, to), with a
// weight saying how much it matters (1 when left out):
// - flat: the fit is level there;
// - straight: the fit is a straight line there, at any slope; read as a share of its rise over the stretch, so that
//   a line bent by the same share of its rise misses by as much however noisy the data (STRAIGHT_TOL);
// - convex, concave: the fit bends one way only there, or not at all: convex, its slope never falls (a valley, a
//   rise that steepens), concave, its slope never rises; read as how far it leaves its convex or concave hull
//   (offHull), not by the sign of its curvature, which flips at random where the fit is nearly straight;
// - up, down: the fit moves that way over the stretch and does not turn back;
// - not-falling, not-rising: the fit does not turn back, and may be level;
// - max, min: the fit's highest or lowest over a local area (area: [from, to], around the stretch; the whole x
//   range when left out) lies on the stretch. A level top or bottom that reaches the stretch counts, so a fall
//   that ends level there is a minimum; one off the stretch costs its distance in x, as a share of the way to
//   the area's end;
// - band: the fit stays between two y values (lo, hi);
// - bow: the fit's average second derivative over the stretch, as a height (bowOf), is between lo and hi, either
//   of which may be left out: straight is a bow of 0, a soft bend a small one, the corner of a step a large one;
//   a miss counts as a share of the range (bowSpan);
// - bending: all the fit's bending over the stretch, whichever way, as a height (bendingOf), is between lo and
//   hi: the amount of bend where a count of bends would take many small ones for more than a few sharp ones;
// - sharpest: the fit's sharpest bend there, the most it turns over any piece of its curve of a fixed length
//   inside the stretch (sharpestOf), in degrees, is between lo and hi: an upper limit asks for a smooth bend,
//   which a bow and a bending cannot (a kink and a soft bend have the same end slopes and the same total), a
//   lower one for a corner; each degree outside costs SHARP_COST;
// - bends: the number of the fitter's bends whose middle is there is within count: [least, most]; each bend too
//   many costs 1 / (most + 1), each too few 1 / least.
// A fit's score on a data set is how much of the target it misses (scoreTarget): each feature's violation counts
// up to VIOLATION_CAP, and the score is their root mean square, each counting by its weight, so 0 is a fit that
// shows every feature and 1 one that misses them all, whatever the size of the weights. The root mean square,
// not the mean (since 2026-12-11): by the mean, a miss among many features that are met was diluted by their
// number (one in six read 0.167), so a target with more features counted each miss for less in a combined score;
// squared, one in six reads 0.41, and every feature still counts. A fit that leaves the region scores 1. A
// feature's scale (1 when left out) multiplies its violation before the cap: where the region is wide beside what
// the eye calls a miss of that feature (a monthly count whose half-width is 8), a scale of 4 counts a quarter of a
// half-width as a full miss, where raising its weight could not lift the score above its largest violation. Scores
// of several data sets are combined by their mean, with the worst beside it (combineScores). All but bends judge
// the curve itself, on the region's grid, never the settings or the fitter's bookkeeping.
//
// The region a score is read in is one fixed region, the yardstick (YARDSTICK, yardstickRegion), whatever region
// the fit was made in: its half-widths are the unit of the heights, and its phase-1 fit the reference of the
// bending. A fit must still stay inside its own region.
//
// Beside what a target says, two things are asked of every fit. It stays inside the region, or it scores 1. And
// it is no more ambitious than it needs to be, which no feature says: the share of the phase-1 fit's bending it
// keeps (bendingShare) is read for every fit and reported beside the score, not as part of it, so that the score
// stays what the target says is missed. A search may add it with a weight (tools/targets.mjs weighedScore).
//
// The files (targets/<id>.json), their drafting and the command line are in tools/targets.mjs; the app shows a
// target's score and edits it (src/ui/targets.js).

// Reading a curve. Heights are in half-widths of the region: its median half-width, but for flat, convex, concave
// and band, which read the fit against the region on their own stretch and use the median half-width there
// (localHalf), and for straight, a share of the fit's rise over its stretch, or of the local half-width where it
// rises less. Lengths are in shares of the x range. A sharpest bend alone is read as a shape,
// in a frame as wide as the x range and as tall as the data's y range (frameHeight): a length of curve and a
// direction need x and y in one unit.
// A turn of the curve counts when the fit leaves it by more than this on both sides (curveTurns); and where the fit
// is within this of its lowest or highest over an area, it is at its bottom or top there (max, min)
export const TURN_RISE = 0.05;
// A flat stretch may span this much (local half-widths): 0.05 until 2026-12-12, halved by Xan, as a short stretch
// of a steady trend passed (Montana's monthly deaths rise 0.04 half-widths over their last 10% of x)
export const FLAT_TOL = 0.025;
// a convex or concave stretch may be off its hull by this much (local half-widths); FLAT_TOL until it was halved
export const HULL_TOL = 0.05;
// A straight stretch is read as its largest distance from the chord through its ends, as a share of the chord's
// rise: what the eye judges a line by, whatever the noise. In local half-widths (as until 2026-12-11) a wide region
// let a fit wiggle: on a straight line with four times the noise, the fit at the defaults was off by 9% to 28% of
// its rise and scored better than on the plain line, though it is bent as much or more. It may be off by
// STRAIGHT_TOL of its rise, and STRAIGHT_MISS more is a miss: a fit 22% of its rise off its chord is missed in
// full.
export const STRAIGHT_TOL = 0.01; // share of the rise (0.02 until 2026-12-12, halved by Xan)
export const STRAIGHT_MISS = 0.2; // share of the rise, beyond STRAIGHT_TOL
// The least rise a straight stretch's distance is a share of (local half-widths): a stretch that rises less, a
// level one or a short one, would divide by about 0 (on the fanning line's last 8% of x the fit is off by 244% of a
// rise of nearly none). There it is read in local half-widths, which is what the data can tell from level.
export const STRAIGHT_FLOOR = 1;
export const CHANGE_RISE = 0.05; // up and down must move the fit at least this far
// A grid interval is level when its slope, kept up over the whole x range, would rise less than this many median
// half-widths. Exactly flat pieces pass; a slow drift does not.
export const FLAT_RISE = 0.05;

// A feature's violation counts up to this. Heights are in half-widths of the region (overall, or on the stretch),
// the scale of what the data can tell apart, so a feature off by 1 is missed, and how much further off it is
// should not outweigh the rest.
export const VIOLATION_CAP = 1;

// The scoring's version: raised whenever a kind's violation is measured otherwise, or what is kept of a run
// changes, so that scores kept from before (the log of a design's finished settings) are not taken for today's.
// 2: a band's is its average distance outside, not its largest. 3: a run has its bending share. 4: a sharpest
// bend's is SHARP_COST a degree outside its range, not a share of the limit; a bow's is a share of its range
// (bowSpan), not its distance outside in half-widths. 5: SHARP_COST is 0.05, where it was 0.1. 6: a target's
// score is the root mean square of its features' violations, not their mean. 7: the convex and concave kinds,
// which change no score of a target without them. 8: straight is a share of its rise (STRAIGHT_TOL), not a
// distance in local half-widths. 9: flat's and straight's tolerances halved (FLAT_TOL, STRAIGHT_TOL), and a
// feature's scale, where it has one, applied before a tolerance in half-widths (violation).
export const SCORING = 9;
// A phase-1 fit that bends less than this (half-widths) counts as bending this much in a bending share: below
// it the share would be the ratio of two bendings that the data cannot tell from none
export const BENDING_FLOOR = 1;

export const KINDS = Object.freeze(['flat', 'straight', 'convex', 'concave', 'bow', 'bending', 'sharpest', 'up',
    'down', 'not-falling', 'not-rising', 'max', 'min', 'band', 'bends']);
// The length of curve a sharpest bend is read over, in the frame (frame widths): where the curve is level that
// is this share of the x range, the fitter's default bend length (fit.js SHAPE_DEFAULTS.length), and less of x
// the steeper the curve
export const SHARP_WINDOW = 0.05;
const SHARP_STEPS = 4; // places a window starts at per grid interval of the stretch
const DEGREES = 180 / Math.PI; // degrees per radian
export const TURN_MOST = 180; // degrees: the graph of a function turns less than this, whatever its slopes
// A sharpest bend's violation per degree outside its range, so that 20° off is a miss. It was a share of the
// limit until 2026-12-11, about 0.01 a degree at the limits written (35° to 117°), which a search hardly saw:
// a bend 10° off a limit of 95° cost 0.1. Then 0.1 a degree for a day, by which 45% of the misses at the
// defaults counted in full, the limits having been written when a few degrees cost little. Degrees are the unit
// a limit is set in, read by eye on the chart.
export const SHARP_COST = 0.05;
// A bending this far outside its range is rounding, not bending (half-widths): slopes that are equal add up to
// some 1e-14, which would show a straight fit as violating a range that allows none
const BENDING_ROUNDING = 1e-9;
const BOW_PARABOLA = 8; // a parabola of second derivative c is c·L²/8 off its chord at the middle of a stretch L
// The least a bow's miss is divided by (half-widths; bowSpan), so that a range of one value or an open limit of 0
// does not divide by 0. It is the narrowest range the targets had when it was set (0 to 0.1).
import { bandRegion } from './band.js';

// The yardstick: the P-spline band with Bayesian covariance at a coverage of 90%, its λ by a feature scale of 6% of
// the x range, a penalty of order 2 and the default segments, as bandRegion takes it (B and seed as the app's and
// the tools' band: main.js BAND_B and BAND_SEED, screen-knobs.mjs BAND_B and REGION_DEFAULTS.seed). Fixed on
// 2026-12-12 by Xan as the default region of that day, so that scores keep their meaning when the region's options
// or its default change: until then the app read a fit in the region on show, and a bootstrap band nearly closes
// on some level stretches (on a tenth of the reviewed targets' flat stretches it was under 0.16 of this band's
// half-width), so their drift read several times larger there (the crowded top's fit in the bootstrap band at 8%
// scored 0.44 in its own half-widths, 0.17 in these).
export const YARDSTICK = Object.freeze({ alpha: 0.9, covariance: 'bayes', criterion: 'scale', scale: 0.06, diff: 2,
    B: 1000, seed: 1 });
export const YARDSTICK_LABEL = 'the P-spline band (Bayesian covariance) at 90%, λ by a feature scale of 6%';

/**
 * The region every score is read in (YARDSTICK), for the data.
 *
 * @param {ArrayLike<number>} x
 * @param {ArrayLike<number>} y
 * @returns {ReturnType<typeof bandRegion>}  the band: grid, center, half (units of y), params
 */
export function yardstickRegion(x, y) {
    return bandRegion(x, y, YARDSTICK);
}

export const BOW_SPAN_FLOOR = 0.1;
const FEATURE_FIELDS = Object.freeze(['kind', 'from', 'to', 'area', 'lo', 'hi', 'count', 'weight', 'scale',
    'note']);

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
 * How far a curve is outside [lo, hi] over a stretch, for a band: its distance outside averaged over x, so that a
 * curve outside all along is further out than one that leaves at one end (the largest distance says the same of
 * both); with it the largest distance and the share of the stretch where the curve is outside at all. The curve
 * is straight between its points, and so is its distance outside but for a corner where the curve crosses lo or
 * hi: each piece is cut there and added up exactly. An average over the points would count a part of the stretch
 * by how many grid points it has, and the grid is denser where the data are.
 *
 * @param {number[]} xs  the curve's points over the stretch, ascending, from its start to its end (pointsOver)
 * @param {number[]} ys
 * @param {number} lo  units of y
 * @param {number} hi
 * @returns {{mean: number, most: number, share: number}}  mean, most: units of y; share: 0 to 1
 */
export function outsideOf(xs, ys, lo, hi) {
    const out = y => Math.max(lo - y, y - hi, 0);
    let area = 0;
    let length = 0;
    let most = 0;
    for (let j = 1; j < xs.length; j++) {
        const y0 = ys[j - 1];
        const rise = ys[j] - y0;
        // where the piece crosses lo and hi, as shares of it (none for a level piece: the division is not finite)
        const cuts = [lo, hi].map(level => (level - y0) / rise).filter(t => t > 0 && t < 1).sort((a, b) => a - b);
        const ts = [0, ...cuts, 1];
        for (let k = 1; k < ts.length; k++) {
            const width = (ts[k] - ts[k - 1]) * (xs[j] - xs[j - 1]);
            area += (out(y0 + ts[k - 1] * rise) + out(y0 + ts[k] * rise)) / 2 * width;
            // by its middle: at a crossing the distance is 0 only up to rounding
            if (out(y0 + (ts[k - 1] + ts[k]) / 2 * rise) > 0)
                length += width;
        }
        most = Math.max(most, out(y0), out(ys[j]));
    }
    const whole = xs[xs.length - 1] - xs[0];
    return { mean: area / whole, most, share: length / whole };
}

/**
 * The half-width of the region on a stretch: the median of its half-widths at the two ends and at the grid points
 * between them. It is the unit of flat, convex, concave and band (and straight's floor), which ask where the fit
 * is on the stretch: what the data can tell apart there. Where the region is several times its median width (the ends,
 * sparse data) a fit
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

/**
 * How much of the phase-1 fit's bending a fit keeps: its bending over the whole x range (bendingOf) as a share
 * of the phase-1 fit's. It is the implicit target beside staying inside the region: of two fits that show a
 * target's features alike, the one that bends less is the less ambitious. The bending alone would not compare
 * between data sets (at the app's defaults it runs from none to some 330 half-widths, as the data ask), so it is
 * set against the curve that follows the data without restraint: 0 is a straight line, 1 a fit that bends as
 * much as phase 1 found, and a fit with sharper corners than the phase-1 fit can pass 1.
 *
 * The phase-1 fit is the P-spline a bootstrap band is built around (params.fit, what the chart draws as the
 * phase-1 fit), else the band's center. One that bends less than BENDING_FLOOR counts as bending that much.
 * O(G²) on a grid of G points: every slope is read by a scan of the grid (valueAt).
 *
 * @param {{grid: Float64Array, half: Float64Array, center: Float64Array, params?: {fit?: Float64Array}}} region
 * @param {Float64Array} g  the fit on the region's grid
 * @returns {{share: number, fit: number, reference: number}}  share: 0 or more; fit, reference: the bending of
 *     the fit and of the phase-1 fit, median half-widths of the region
 */
export function bendingShare(region, g) {
    const { grid } = region;
    const s = median(region.half);
    const from = grid[0];
    const to = grid[grid.length - 1];
    const fit = bendingOf(grid, g, from, to, s);
    const reference = bendingOf(grid, region.params?.fit ?? region.center, from, to, s);
    return { share: fit / Math.max(reference, BENDING_FLOOR), fit, reference };
}

/**
 * The curve's direction at x in the frame of a sharpest bend (as wide as the x range, as tall as `height`): 0 is
 * level, 45 crosses the frame from corner to corner. The slope is read as bowOf reads it (slopeAt).
 *
 * @param {Float64Array} grid  x, ascending and evenly spaced
 * @param {Float64Array} g     the fit on the grid
 * @param {number} x           units of x
 * @param {number} height      the frame's height (frameHeight), units of y, above 0
 * @returns {number}  degrees, between -90 and 90
 */
export function directionAt(grid, g, x, height) {
    return Math.atan(slopeAt(grid, g, x) * (grid[grid.length - 1] - grid[0]) / height) * DEGREES;
}

/**
 * The height of the frame a sharpest bend is read in: the data's y range. With the x range for its width that is
 * the box around the data, about what the chart shows when first drawn (which also makes room for the band).
 *
 * @param {ArrayLike<number>} y  the data's y values
 * @returns {number}  units of y
 */
export function frameHeight(y) {
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < y.length; i++) {
        lo = Math.min(lo, y[i]);
        hi = Math.max(hi, y[i]);
    }
    return hi - lo;
}

/**
 * The curve's sharpest bend on [from, to]: the most its direction turns over any piece of the curve of a fixed
 * length, SHARP_WINDOW, wherever on the stretch that is. A stretch whose curve is shorter is one piece.
 *
 * Length and direction need x and y in one unit, so the curve is read in a frame as wide as the x range and as
 * tall as `height` (the data's y range, frameHeight), each 1 there: a direction of 45° crosses the frame from
 * corner to corner. The piece has a fixed length along the curve, not a fixed width in x, because that is where
 * the eye finds a bend: where a level curve starts to climb it turns by most of a right angle in a short length,
 * while further up, where its slope may change more, it only goes from steep to steeper. (A window of fixed width
 * read by its change of slope found the sharpest bend of such a climb halfway up it.)
 *
 * It tells a smooth bend from a sharp one, which the stretch's bow and bending do not: a kink turns the curve by
 * its whole change of direction inside one piece, a bend spread over the stretch by a share of it. A fit with
 * more bends than it needs reads sharper, not smoother, each piece being read on its own. Three limits of the
 * reading: a bend that fits inside one piece reads like a kink; where the curve is steep on both sides of a
 * turn (a narrow peak) the reading is near its ceiling whether the top is round or pointed; and a different
 * height (an outlier in y) changes every direction.
 *
 * The turn is read from the slopes at the piece's two ends (slopeAt), so it is the net turn. Pieces start at
 * SHARP_STEPS places per grid interval, and one ends at the end of the stretch; the length along the curve is
 * exact, the curve being straight between grid points. O(points on the stretch · SHARP_STEPS) slopes, each
 * O(grid).
 *
 * @param {Float64Array} grid  x, ascending and evenly spaced
 * @param {Float64Array} g     the fit on the grid
 * @param {number} from        the stretch, units of x
 * @param {number} to
 * @param {number} height      the frame's height (frameHeight), units of y, above 0
 * @returns {{turn: number, from: number, to: number}}  turn: of the piece that turns most, degrees, with its
 *     sign (positive where the slope increases), between -TURN_MOST and TURN_MOST; from, to: that piece's ends,
 *     units of x
 */
export function sharpestOf(grid, g, from, to, height) {
    const range = grid[grid.length - 1] - grid[0];
    const { xs, ys } = pointsOver(grid, g, from, to);
    const last = xs.length - 1;
    const along = [0]; // the length of curve from `from` to each point
    for (let i = 1; i <= last; i++)
        along.push(along[i - 1] + Math.hypot((xs[i] - xs[i - 1]) / range, (ys[i] - ys[i - 1]) / height));
    const total = along[last];
    const length = Math.min(SHARP_WINDOW, total);
    const starts = [];
    for (let i = 0; i < last; i++) {
        for (let k = 0; k < SHARP_STEPS; k++) {
            const a = along[i] + (along[i + 1] - along[i]) * k / SHARP_STEPS;
            if (a + length < total)
                starts.push(a);
        }
    }
    starts.push(total - length);
    // x at a length along the curve; the lengths asked for only grow, so the search goes on from where it was
    const walker = () => {
        let j = 1;
        return a => {
            while (j < last && along[j] < a)
                j++;
            const span = along[j] - along[j - 1];
            return span > 0 ? xs[j - 1] + (xs[j] - xs[j - 1]) * Math.min((a - along[j - 1]) / span, 1) : xs[j];
        };
    };
    const startAt = walker();
    const endAt = walker();
    let best = null;
    for (const a of starts) {
        const x0 = startAt(a);
        const x1 = endAt(a + length);
        const turn = directionAt(grid, g, x1, height) - directionAt(grid, g, x0, height);
        if (!best || Math.abs(turn) > Math.abs(best.turn))
            best = { turn, from: x0, to: x1 };
    }
    return best;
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

/**
 * How far a curve leaves its convex hull from below (dir +1: the hull a convex curve lies on, the greatest convex
 * curve under it) or its concave hull from above (dir −1), over a stretch: 0 for a curve that bends that way only,
 * or not at all. A curve that is both convex and concave is straight, and then the gap is its distance from the
 * chord (offChord). The hull is built over the points by Andrew's monotone chain, O(n), the points being in
 * order of x. Besides the largest gap, the share of the stretch where the gap is above tol says where it is.
 *
 * @param {number[]} xs  the curve's points over the stretch, ascending (pointsOver)
 * @param {number[]} ys
 * @param {number} dir  +1 for convex, −1 for concave
 * @param {number} tol  units of y: the gap above which a part of the stretch counts in share
 * @returns {{gap: number, share: number}}  gap: units of y; share: 0 to 1, of the stretch's length in x
 */
export function offHull(xs, ys, dir, tol) {
    const v = ys.map(y => y * dir);
    const hull = [];
    for (let i = 0; i < xs.length; i++) {
        // keep the turn from the last hull edge to the new point a left one (a convex chain from below)
        while (hull.length >= 2) {
            const a = hull[hull.length - 2];
            const b = hull[hull.length - 1];
            if ((xs[b] - xs[a]) * (v[i] - v[a]) - (v[b] - v[a]) * (xs[i] - xs[a]) > 0)
                break;
            hull.pop();
        }
        hull.push(i);
    }
    let gap = 0;
    let over = 0;
    for (let h = 0; h + 1 < hull.length; h++) {
        const a = hull[h];
        const b = hull[h + 1];
        const slope = (v[b] - v[a]) / (xs[b] - xs[a]);
        for (let k = a; k <= b; k++)
            gap = Math.max(gap, v[k] - v[a] - slope * (xs[k] - xs[a]));
        // the length of x where the gap is above tol, the gap taken as straight between points
        for (let k = a; k < b; k++) {
            const p = v[k] - v[a] - slope * (xs[k] - xs[a]) - tol;
            const q = v[k + 1] - v[a] - slope * (xs[k + 1] - xs[a]) - tol;
            const w = xs[k + 1] - xs[k];
            if (p > 0 && q > 0)
                over += w;
            else if (p > 0 || q > 0)
                over += w * Math.max(p, q) / Math.abs(p - q);
        }
    }
    const length = xs[xs.length - 1] - xs[0];
    return { gap, share: length > 0 ? over / length : 0 };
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
        if (f.scale !== undefined && !(f.scale > 0 && Number.isFinite(f.scale)))
            fail(`${where}: scale must be a number above 0`);
        if (f.kind === 'band' && !(f.lo < f.hi))
            fail(`${where}: lo must be below hi`);
        if (f.kind === 'bow' || f.kind === 'bending' || f.kind === 'sharpest') {
            // an end left out is open: JSON has no infinity to write
            const given = [f.lo, f.hi].filter(v => v !== undefined);
            if (given.length === 0 || !given.every(v => Number.isFinite(v)) || f.lo > f.hi)
                fail(`${where}: needs lo, hi or both (numbers, lo not above hi)`);
            if (f.kind === 'bending' && given.some(v => v < 0))
                fail(`${where}: lo and hi must be 0 or more (bending has no direction)`);
            if (f.kind === 'sharpest' && given.some(v => v < 0 || v > TURN_MOST))
                fail(`${where}: lo and hi must be 0 to ${TURN_MOST} (the sharpest bend is a turn in degrees)`);
            // the reading is never exactly 0 on a fit with any curve; a stretch with no bend at all is a straight
            if (f.kind === 'sharpest' && f.hi === 0)
                fail(`${where}: hi must be above 0 (for no bend at all, use straight)`);
        }
        else if (f.kind !== 'band' && (f.lo !== undefined || f.hi !== undefined)) {
            fail(`${where}: only band, bow, bending and sharpest have lo and hi`);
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

/**
 * What a bow's miss is divided by: the width of its range, hi − lo; with one end open, the size of the other
 * limit, which says the scale of the bow asked for; and BOW_SPAN_FLOOR at least.
 *
 * @param {{lo?: number, hi?: number}} f
 * @returns {number}  half-widths
 */
export function bowSpan(f) {
    const span = f.lo !== undefined && f.hi !== undefined ? f.hi - f.lo : Math.abs(f.lo ?? f.hi);
    return Math.max(span, BOW_SPAN_FLOOR);
}

/** A bow, bending or sharpest feature's range in words; unit: written after each number ('°'). */
function bowRange(f, unit = '') {
    if (f.lo === undefined)
        return `at most ${f.hi}${unit}`;
    if (f.hi === undefined)
        return `at least ${f.lo}${unit}`;
    return `${f.lo}${unit} to ${f.hi}${unit}`;
}

/**
 * One feature's violation by a fit, before its weight; 0 when the feature holds. Heights are in median
 * half-widths of the region (s), but for flat, convex, concave and band, which are in half-widths of the
 * region on the stretch (localHalf):
 * - flat: the fit's range of values on the stretch, beyond FLAT_TOL;
 * - straight: its largest distance from the line through its two ends there, as a share of that line's rise (but
 *   at least STRAIGHT_FLOOR local half-widths), beyond STRAIGHT_TOL, over STRAIGHT_MISS: a share of the rise
 *   is what the eye judges a line by, and a wide region no longer lets a fit wiggle;
 * - convex, concave: its largest distance from its convex or concave hull there (offHull), beyond HULL_TOL, so
 *   that a straight stretch meets both, and a wiggle the data cannot tell from none is not a miss;
 * - not-falling, not-rising: the farthest it turns back, beyond TURN_RISE (what makes a turn);
 * - up, down: the same, plus 1 unless it moves more than CHANGE_RISE that way between the two ends;
 * - max, min: the distance in x from the stretch to the fit's top or bottom over the feature's area (extremeOff,
 *   within TURN_RISE of its highest or lowest there), as a share of the distance from the stretch to the area's end
 *   on that side: 0 to 1, near 1 for a fit that rises or falls right through the area;
 * - band: its distance outside [lo, hi], averaged over the stretch (outsideOf): a fit outside all along by a
 *   half-width is a miss, one that leaves at one end costs by how much of the stretch it is outside and how
 *   far. The largest distance outside, which this was, cannot tell the two apart;
 * - bow: how far its bow (bowOf) is outside [lo, hi], as a share of the range's width, hi − lo (bowSpan), so a
 *   bow off by the width of its range is a miss. Bows written in targets run from tenths of a half-width to
 *   tens, and their ranges with them: in half-widths a miss of 0.02 on a range of 0 to 0.1 cost 0.02, and of 5 on
 *   30 to 50 a miss in full;
 * - bending: how far its bending (bendingOf) is outside [lo, hi], as a share of what was asked, like the bend
 *   count it stands in for: over hi by (bending − hi) / (hi + 1), under lo by (lo − bending) / lo. A height
 *   would not do: over a long stretch the bending is many half-widths (a sine's four turns: some 90), and any
 *   miss would count as VIOLATION_CAP. The 1 beside hi keeps a range that allows none (hi: 0) from dividing by
 *   0, and makes bending of 1 there a miss, as it is for straight;
 * - sharpest: how many degrees the size of its sharpest bend (sharpestOf, in the frame of height `height`) is
 *   outside [lo, hi], times SHARP_COST, so 20° off either way is a miss. Degrees are not half-widths: SHARP_COST
 *   is what makes them add up with the other kinds' violations;
 * - bends: how far the number of bends with their middle on the stretch is outside count: [least, most], as a
 *   share of what was asked. Each bend over the most costs 1 / (most + 1), so a fit with twice the bends allowed
 *   and one more is a miss (and one bend where none was allowed); each bend short of the least costs 1 / least,
 *   so a fit with none of them is a miss. Whole bends would all count as VIOLATION_CAP: one too many as much as
 *   ten, which gives a search nothing to follow.
 * A feature's scale (1 when left out) is the number of its units to a half-width where its kind is read in
 * half-widths against a tolerance (flat, convex, concave and the turning back of up, down, not-falling and
 * not-rising): what is read is multiplied by it before the tolerance comes off, so a scale of 4 holds the
 * stretch to a quarter of the tolerance, and returned as scaled, with what it reads at that scale (atScale).
 * Elsewhere scoreTarget multiplies the violation by it.
 *
 * @returns {{penalty: number, found: string}}  found: what the fit shows instead, for the report
 */
function violation(f, region, s, fit, height, scale = 1) {
    const { grid } = region;
    const { xs, ys } = pointsOver(grid, fit.g, f.from, f.to);
    const local = localHalf(region, f.from, f.to);
    // the unit in y, so that a height in local half-widths can be checked against the chart
    const unit = `local half-widths (${Number(local.toPrecision(3))} each)`;
    if (f.kind === 'flat') {
        const span = (Math.max(...ys) - Math.min(...ys)) / local;
        return { penalty: Math.max(span - FLAT_TOL, 0), found: `spans ${span.toFixed(2)} ${unit}`,
            scaled: Math.max(scale * span - FLAT_TOL, 0), atScale: `spans ${(scale * span).toFixed(2)}` };
    }
    if (f.kind === 'straight') {
        const off = offChord(xs, ys);
        const rise = Math.abs(ys[ys.length - 1] - ys[0]);
        const floored = rise < STRAIGHT_FLOOR * local;
        const share = off / (floored ? STRAIGHT_FLOOR * local : rise);
        const halves = `${(off / local).toFixed(2)} ${unit}`;
        const found = floored
            ? `${halves} off a straight line, read against ${STRAIGHT_FLOOR} of them as it rises only `
                + `${(rise / local).toFixed(2)}`
            : `${(100 * share).toFixed(0)}% of its rise off a straight line (${halves})`;
        return { penalty: Math.max(share - STRAIGHT_TOL, 0) / STRAIGHT_MISS, found };
    }
    if (f.kind === 'convex' || f.kind === 'concave') {
        const convex = f.kind === 'convex';
        const { gap, share } = offHull(xs, ys, convex ? 1 : -1, HULL_TOL * local / scale);
        const off = gap / local;
        const where = scale * off > HULL_TOL ? `, by more than ${HULL_TOL}${scale === 1 ? '' : ` at scale ${scale}`} `
            + `over ${(100 * share).toFixed(0)}% of the stretch` : '';
        return { penalty: Math.max(off - HULL_TOL, 0),
            found: `${off.toFixed(2)} ${unit} ${convex ? 'above its convex' : 'below its concave'} hull${where}`,
            scaled: Math.max(scale * off - HULL_TOL, 0), atScale: `is off by ${(scale * off).toFixed(2)}` };
    }
    if (f.kind === 'up' || f.kind === 'down' || f.kind === 'not-falling' || f.kind === 'not-rising') {
        const dir = f.kind === 'up' || f.kind === 'not-falling' ? 1 : -1;
        const back = setback(ys, dir) / s;
        const moved = (ys[ys.length - 1] - ys[0]) * dir / s;
        const still = (f.kind === 'up' || f.kind === 'down') && !(moved > CHANGE_RISE);
        return { penalty: Math.max(back - TURN_RISE, 0) + (still ? 1 : 0),
            found: `moves ${(moved * dir).toFixed(2)} half-widths, turns back ${back.toFixed(2)}`,
            scaled: Math.max(scale * back - TURN_RISE, 0) + (still ? 1 : 0),
            atScale: `turns back ${(scale * back).toFixed(2)}` };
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
        const off = Math.max((f.lo ?? -Infinity) - bow, bow - (f.hi ?? Infinity), 0);
        const span = bowSpan(f);
        const shown = `bows ${bow.toFixed(2)} half-widths (an average second derivative of ${rate.toPrecision(3)} `
            + `half-widths per x range squared), wanted ${bowRange(f)}`;
        return { penalty: off / span,
            found: off > 0 ? `${shown}: ${off.toFixed(2)} off, as a share of ${Number(span.toPrecision(3))}` : shown };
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
    if (f.kind === 'sharpest') {
        if (!(height > 0))
            throw new Error('a sharpest feature needs the frame\'s height, the data\'s y range (frameHeight)');
        const sharp = sharpestOf(grid, fit.g, f.from, f.to, height);
        const size = Math.abs(sharp.turn);
        const shown = `its sharpest bend turns ${sharp.turn.toFixed(1)}° over `
            + `[${Number(sharp.from.toPrecision(5))}, ${Number(sharp.to.toPrecision(5))}], wanted `
            + bowRange(f, '°');
        if (size > (f.hi ?? Infinity)) {
            return { penalty: (size - f.hi) * SHARP_COST,
                found: `${shown}: ${(size - f.hi).toFixed(1)}° over, at ${SHARP_COST} a degree` };
        }
        if (size < (f.lo ?? 0)) {
            return { penalty: (f.lo - size) * SHARP_COST,
                found: `${shown}: ${(f.lo - size).toFixed(1)}° short, at ${SHARP_COST} a degree` };
        }
        return { penalty: 0, found: shown };
    }
    if (f.kind === 'band') {
        const out = outsideOf(xs, ys, f.lo, f.hi);
        // the largest distance and the share beside the average, which alone does not say where the fit is
        return { penalty: out.mean / local,
            found: `averages ${(out.mean / local).toFixed(2)} ${unit} outside [${f.lo}, ${f.hi}]: outside over `
                + `${(100 * out.share).toFixed(0)}% of the stretch, by ${(out.most / local).toFixed(2)} at most` };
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
 * A fit's score against a target: how much of the target it misses, 0 to 1. Each feature's violation, at its scale
 * (1 when left out; violation), counts up to VIOLATION_CAP, and the score is their root mean square by weight (1
 * when left out): √(Σ weight · violation² / Σ weight). So the weights say how much a feature matters beside the
 * others of its target, not how much the data set matters beside other data sets, and a miss is not diluted by the
 * number of features met as it is in a mean. A fit that leaves the region misses the whole target: its score is 1,
 * and its features are still read, for the report.
 *
 * @param {object} target
 * @param {{grid: Float64Array, half: Float64Array}} region  a band: its check grid and half-widths
 * @param {{g: Float64Array, bendAt?: number[], leaves?: boolean}} fit  the fit on the grid; the middle of each of
 *     its bends (x), without which (a fit that does not count bends) the bends features cannot be judged; and
 *     whether it leaves the region (fit.js LEAVE_TOL)
 * @param {number} [height]  the height of the frame a sharpest bend is read in: the data's y range (frameHeight),
 *     units of y. Only sharpest features need it, and with one of them its absence throws
 * @returns {{score: number, total: number, squares: number, weight: number, leaves: boolean,
 *     items: {statement: string, penalty: number, counted: number, index: number}[], violations: number[],
 *     penalties: number[], readings: string[], skipped: number}}  score: 0 to 1; total: the weighted, capped
 *     violations added up; squares: the weighted squares of the capped violations added up, which the score is
 *     the root of over weight; weight: the sum of the weights of the features judged; items: the violated
 *     features only, penalty with the scale, the cap and the weight applied, counted with the scale and the cap,
 *     index in target.features; violations: every feature's as measured, without scale, cap
 *     or weight; penalties: every feature's with all three; readings: what the fit shows for every feature, violated or
 *     not; skipped: features not judged, which total and weight leave out (NaN and '' in the three lists)
 */
export function scoreTarget(target, region, fit, height) {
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
        const scale = f.scale ?? 1;
        const read = violation(f, region, s, fit, height, scale);
        const { penalty, found } = read;
        // read in units of a half-width over the scale where the kind has a tolerance in half-widths, else
        // multiplied by it
        const scaled = read.scaled ?? scale * penalty;
        const counted = Math.min(scaled, VIOLATION_CAP);
        weights += weight;
        violations.push(penalty);
        penalties.push(weight * counted);
        readings.push(found);
        if (weight * counted > 0) {
            // what was measured, and what it was counted as: at the scale, then up to the cap
            let counting = '';
            if (scale !== 1 && read.scaled !== undefined) {
                counting = `${read.atScale} at scale ${scale}, ${scaled.toFixed(2)} beyond the tolerance`
                    + (scaled > VIOLATION_CAP ? `, counted as ${VIOLATION_CAP}` : '');
            }
            else if (scale !== 1) {
                const as = scaled > VIOLATION_CAP ? `counted as ${VIOLATION_CAP}` : `= ${scaled.toFixed(2)}`;
                counting = `${penalty.toFixed(2)} × scale ${scale} ${as}`;
            }
            else if (scaled > VIOLATION_CAP)
                counting = `${penalty.toFixed(2)} counted as ${VIOLATION_CAP}`;
            const weighted = weight === 1 ? '' : `${counted.toFixed(2)} × weight ${weight}`;
            const how = [counting, weighted].filter(Boolean).join(', ');
            items.push({ statement: `${f.kind} [${f.from}, ${f.to}]: ${found}${how ? ` (${how})` : ''}`,
                penalty: weight * counted, counted, index });
        }
    });
    const total = items.reduce((a, item) => a + item.penalty, 0);
    const squares = items.reduce((a, item) => a + item.penalty * item.counted, 0);
    const leaves = Boolean(fit.leaves);
    return { score: leaves ? 1 : (weights > 0 ? Math.sqrt(squares / weights) : 0), total, squares,
        weight: weights, leaves, items, violations, penalties, readings, skipped };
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
