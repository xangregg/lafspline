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
// - bends: the number of the fitter's bends whose middle is there is within count: [least, most].
// A fit's score is the weighted sum of its violations (scoreTarget): 0 is a fit that shows every feature. All but
// bends judge the curve itself, on the region's grid, never the settings or the fitter's bookkeeping.
//
// The files (targets/<id>.json), their drafting and the command line are in tools/targets.mjs; the app shows a
// target's score and edits it (src/ui/targets.js).

// Reading a curve. Heights are in median half-widths of the region, lengths in shares of the x range.
// A turn of the curve counts when the fit leaves it by more than this on both sides (curveTurns); and where the fit
// is within this of its lowest or highest over an area, it is at its bottom or top there (max, min)
export const TURN_RISE = 0.05;
export const FLAT_TOL = 0.05; // a flat or straight stretch may be off by this much without penalty
export const CHANGE_RISE = 0.05; // up and down must move the fit at least this far
// A grid interval is level when its slope, kept up over the whole x range, would rise less than this many median
// half-widths. Exactly flat pieces pass; a slow drift does not.
export const FLAT_RISE = 0.05;

export const KINDS = Object.freeze(['flat', 'straight', 'bow', 'up', 'down', 'not-falling', 'not-rising', 'max',
    'min', 'band', 'bends']);
const BOW_PARABOLA = 8; // a parabola of second derivative c is c·L²/8 off its chord at the middle of a stretch L
const FEATURE_FIELDS = Object.freeze(['kind', 'from', 'to', 'area', 'lo', 'hi', 'count', 'weight', 'note']);

/** The median of the values (the region's half-widths: the unit of every height here). */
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
 * middle of the stretch, average · length² / BOW_PARABOLA, in half-widths. That is on the scale of straight's
 * FLAT_TOL and adds up with the other kinds' violations, but it grows with the square of the stretch's length;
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
        if (f.kind === 'bow') {
            // an end left out is open: JSON has no infinity to write
            const given = [f.lo, f.hi].filter(v => v !== undefined);
            if (given.length === 0 || !given.every(v => Number.isFinite(v)) || f.lo > f.hi)
                fail(`${where}: needs lo, hi or both (numbers, lo not above hi)`);
        }
        else if (f.kind !== 'band' && (f.lo !== undefined || f.hi !== undefined)) {
            fail(`${where}: only band and bow have lo and hi`);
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

/** A bow feature's range in words. */
function bowRange(f) {
    if (f.lo === undefined)
        return `at most ${f.hi}`;
    if (f.hi === undefined)
        return `at least ${f.lo}`;
    return `${f.lo} to ${f.hi}`;
}

/**
 * One feature's violation by a fit, before its weight; 0 when the feature holds. Heights are in median
 * half-widths of the region (s):
 * - flat: the fit's range of values on the stretch, beyond FLAT_TOL;
 * - straight: its largest distance from the line through its two ends there, beyond FLAT_TOL;
 * - not-falling, not-rising: the farthest it turns back, beyond TURN_RISE (what makes a turn);
 * - up, down: the same, plus 1 unless it moves more than CHANGE_RISE that way between the two ends;
 * - max, min: the distance in x from the stretch to the fit's top or bottom over the feature's area (extremeOff,
 *   within TURN_RISE of its highest or lowest there), as a share of the distance from the stretch to the area's end
 *   on that side: 0 to 1, near 1 for a fit that rises or falls right through the area;
 * - band: its largest excursion outside [lo, hi];
 * - bow: how far its bow (bowOf) is outside [lo, hi];
 * - bends: how far the number of bends with their middle on the stretch is outside count.
 *
 * @returns {{penalty: number, found: string}}  found: what the fit shows instead, for the report
 */
function violation(f, grid, s, fit) {
    const { xs, ys } = pointsOver(grid, fit.g, f.from, f.to);
    const span = (Math.max(...ys) - Math.min(...ys)) / s;
    if (f.kind === 'flat')
        return { penalty: Math.max(span - FLAT_TOL, 0), found: `spans ${span.toFixed(2)} half-widths` };
    if (f.kind === 'straight') {
        const off = offChord(xs, ys) / s;
        return { penalty: Math.max(off - FLAT_TOL, 0), found: `${off.toFixed(2)} half-widths off a straight line` };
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
    if (f.kind === 'band') {
        const out = Math.max(f.lo - Math.min(...ys), Math.max(...ys) - f.hi, 0) / s;
        return { penalty: out, found: `${out.toFixed(2)} half-widths outside [${f.lo}, ${f.hi}]` };
    }
    const have = fit.bendAt.filter(x => x >= f.from && x <= f.to).length;
    return { penalty: Math.max(f.count[0] - have, have - f.count[1], 0),
        found: `${have} bends, wanted ${f.count[0] === f.count[1] ? f.count[0] : f.count.join(' to ')}` };
}

/**
 * A fit's violations of a target: each feature's violation times its weight (1 when left out), added up.
 *
 * @param {object} target
 * @param {{grid: Float64Array, half: Float64Array}} region  a band: its check grid and half-widths
 * @param {{g: Float64Array, bendAt?: number[]}} fit  the fit on the grid, and the middle of each of its bends (x);
 *     without bendAt (a fit that does not count bends) the bends features cannot be judged
 * @returns {{total: number, items: {statement: string, penalty: number, index: number}[], penalties: number[],
 *     readings: string[], skipped: number}}  items: the violated features only, penalty with the weight applied,
 *     index in target.features; penalties: every feature's, NaN for one not judged; readings: what the fit shows
 *     for every feature, violated or not ('' for one not judged); skipped: features not judged, which the total
 *     leaves out
 */
export function scoreTarget(target, region, fit) {
    const { grid } = region;
    const s = median(region.half);
    validateTarget(target, grid[0], grid[grid.length - 1]);
    const items = [];
    const penalties = [];
    const readings = [];
    let skipped = 0;
    target.features.forEach((f, index) => {
        if (f.kind === 'bends' && !fit.bendAt) {
            penalties.push(NaN);
            readings.push('');
            skipped++;
            return;
        }
        const weight = f.weight ?? 1;
        const { penalty, found } = violation(f, grid, s, fit);
        penalties.push(weight * penalty);
        readings.push(found);
        if (weight * penalty > 0) {
            items.push({ statement: `${f.kind} [${f.from}, ${f.to}]: ${found}`
                + (weight === 1 ? '' : ` (${penalty.toFixed(2)} × weight ${weight})`), penalty: weight * penalty,
                index });
        }
    });
    return { total: items.reduce((a, item) => a + item.penalty, 0), items, penalties, readings, skipped };
}

/** A target as JSON, one feature per line so that a file reads as a list and diffs by feature. */
export function formatTarget(target) {
    const lines = ['{'];
    for (const key of ['id', 'reviewed', 'note', 'view', 'draftedFrom'].filter(k => k in target))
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
