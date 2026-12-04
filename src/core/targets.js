// Targets: what a good fit shows on a data set, written down so that settings can be scored against it.
//
// A target is a list of features, each a statement about the fitted curve on one stretch of x (from, to), with a
// weight saying how much it matters (1 when left out):
// - flat: the fit is level there;
// - straight: the fit is a straight line there, at any slope;
// - up, down: the fit moves that way over the stretch and does not turn back;
// - not-falling, not-rising: the fit does not turn back, and may be level;
// - max, min: the stretch holds a maximum or a minimum of the fit, judged by height: a level top or bottom that
//   reaches into the stretch counts, and one outside costs what the fit climbs or falls from it to the stretch;
// - band: the fit stays between two y values (lo, hi);
// - bends: the number of the fitter's bends whose middle is there is within count: [least, most].
// A fit's score is the weighted sum of its violations (scoreTarget): 0 is a fit that shows every feature. All but
// bends judge the curve itself, on the region's grid, never the settings or the fitter's bookkeeping.
//
// The files (targets/<id>.json), their drafting and the command line are in tools/targets.mjs; the app shows a
// target's score and edits it (src/ui/targets.js).

// Reading a curve. Heights are in median half-widths of the region, lengths in shares of the x range.
export const TURN_RISE = 0.05; // a maximum or minimum counts when the fit leaves it by more than this on both sides
export const FLAT_TOL = 0.05; // a flat or straight stretch may be off by this much without penalty
export const CHANGE_RISE = 0.05; // up and down must move the fit at least this far
// violation of max or min by a fit with no such turn; a turn off the stretch costs at most this
export const TURN_MISSING = 1;
// A grid interval is level when its slope, kept up over the whole x range, would rise less than this many median
// half-widths. Exactly flat pieces pass; a slow drift does not.
export const FLAT_RISE = 0.05;

export const KINDS = Object.freeze(['flat', 'straight', 'up', 'down', 'not-falling', 'not-rising', 'max', 'min',
    'band', 'bends']);
const FEATURE_FIELDS = Object.freeze(['kind', 'from', 'to', 'lo', 'hi', 'count', 'weight', 'note']);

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
 * How far the curve is, in height, from having the turn at grid index t on [from, to]: 0 with the turn on the
 * stretch, otherwise the most the curve rises above a minimum (falls below a maximum) between the turn and the
 * nearer end of the stretch. The most on the way, not the difference at the stretch's end, so a turn beyond a hump
 * is not taken for the stretch's own. A level bottom reaching into the stretch costs nothing, wherever its index is.
 *
 * @param {Float64Array} grid  x, ascending
 * @param {Float64Array} g     the fit on the grid
 * @param {number} from        the stretch, units of x
 * @param {number} to
 * @param {number} t           grid index of the turn
 * @param {number} sign        +1 for a minimum, −1 for a maximum
 * @returns {number}  units of y, ≥ 0
 */
function turnMiss(grid, g, from, to, t, sign) {
    if (grid[t] >= from && grid[t] <= to)
        return 0;
    const before = grid[t] < from;
    const end = before ? from : to;
    let most = (valueAt(grid, g, end) - g[t]) * sign;
    for (let j = t; before ? grid[j] < end : grid[j] > end; j += before ? 1 : -1)
        most = Math.max(most, (g[j] - g[t]) * sign);
    return Math.max(most, 0);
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
        if (f.kind === 'bends'
            && !(Array.isArray(f.count) && f.count.length === 2 && f.count[0] >= 0 && f.count[0] <= f.count[1]))
            fail(`${where}: count must be [least, most]`);
    }
}

/**
 * One feature's violation by a fit, before its weight; 0 when the feature holds. Heights are in median
 * half-widths of the region (s):
 * - flat: the fit's range of values on the stretch, beyond FLAT_TOL;
 * - straight: its largest distance from the line through its two ends there, beyond FLAT_TOL;
 * - not-falling, not-rising: the farthest it turns back, beyond TURN_RISE (what makes a turn);
 * - up, down: the same, plus 1 unless it moves more than CHANGE_RISE that way between the two ends;
 * - max, min: what the fit climbs or falls from its nearest such turn (in height: turnMiss) to the stretch,
 *   beyond TURN_RISE and at most TURN_MISSING, which is also the violation of a fit with no such turn;
 * - band: its largest excursion outside [lo, hi];
 * - bends: how far the number of bends with their middle on the stretch is outside count.
 *
 * @returns {{penalty: number, found: string}}  found: what the fit shows instead, for the report
 */
function violation(f, grid, s, fit, turns) {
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
        const sign = f.kind === 'min' ? 1 : -1;
        let miss = Infinity;
        let at = -1;
        for (const t of turns) {
            if (t.kind !== f.kind)
                continue;
            const m = turnMiss(grid, fit.g, f.from, f.to, t.index, sign) / s;
            if (m < miss) {
                miss = m;
                at = t.index;
            }
        }
        if (at < 0)
            return { penalty: TURN_MISSING, found: `the fit has no ${f.kind}` };
        return { penalty: Math.min(Math.max(miss - TURN_RISE, 0), TURN_MISSING),
            found: `the nearest ${f.kind} is at ${Number(grid[at].toPrecision(5))}, and the fit ${sign > 0 ? 'climbs'
                : 'falls'} ${miss.toFixed(2)} half-widths from it to the stretch` };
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
 *     skipped: number}}  items: the violated features only, penalty with the weight applied, index in
 *     target.features; penalties: every feature's, NaN for one not judged; skipped: features not judged, which
 *     the total leaves out
 */
export function scoreTarget(target, region, fit) {
    const { grid } = region;
    const s = median(region.half);
    validateTarget(target, grid[0], grid[grid.length - 1]);
    const turns = curveTurns(fit.g, TURN_RISE * s);
    const items = [];
    const penalties = [];
    let skipped = 0;
    target.features.forEach((f, index) => {
        if (f.kind === 'bends' && !fit.bendAt) {
            penalties.push(NaN);
            skipped++;
            return;
        }
        const weight = f.weight ?? 1;
        const { penalty, found } = violation(f, grid, s, fit, turns);
        penalties.push(weight * penalty);
        if (weight * penalty > 0) {
            items.push({ statement: `${f.kind} [${f.from}, ${f.to}]: ${found}`
                + (weight === 1 ? '' : ` (${penalty.toFixed(2)} × weight ${weight})`), penalty: weight * penalty,
                index });
        }
    });
    return { total: items.reduce((a, item) => a + item.penalty, 0), items, penalties, skipped };
}

/** A target as JSON, one feature per line so that a file reads as a list and diffs by feature. */
export function formatTarget(target) {
    const lines = ['{'];
    for (const key of ['id', 'reviewed', 'note', 'view', 'draftedFrom'].filter(k => k in target))
        lines.push(`    ${JSON.stringify(key)}: ${JSON.stringify(target[key])},`);
    lines.push('    "features": [');
    target.features.forEach((f, i) => {
        const fields = Object.entries(f).map(([name, value]) => `${JSON.stringify(name)}: `
            + JSON.stringify(value).replaceAll(',', ', '));
        lines.push(`        { ${fields.join(', ')} }${i < target.features.length - 1 ? ',' : ''}`);
    });
    lines.push('    ]');
    lines.push('}');
    return lines.join('\n') + '\n';
}
