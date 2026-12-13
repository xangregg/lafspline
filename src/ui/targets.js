// The target of the data set on show (targets/<id>.json, core/targets.js): its score against the fit drawn, under
// the chart, wherever the page is served; and, on this machine, an editor for it. The features' stretches are bars
// on the chart, and the selected one has knobs on the x axis for its two ends (a band: also on the y axis for its
// two values; a max or min: also along the top of the plot for the two ends of its local area; a bow: its limits
// drawn as arcs on the fit, with a knob on each, see arcsOf; a sharpest bend: the piece of the fit that turns
// most, and its limits as directions from the piece's end, with a knob on each, see turnsOf).
//
// A target is no setting of the app: it is not in the link or the undo history, and editing it refits nothing. It
// is scored against the fit as the settings now make it, so the total moves with the settings.
//
// Which targets exist is read from targets/index.json, so that a data set without one is not asked for (a 404 is
// an error in the console). Saving is a PUT to the dev server (tools/serve.py), which writes the file and the
// index; another server gets a download to put in targets/ by hand.
//
// On this machine the editor is always open where a data set has a target (since 2026-12-11, for reviewing every
// target in turn), and leaving a data set, for another or for the gallery, saves its target if it was changed
// (autoSave). A save that fails then keeps the changes in the page, says so, and downloads nothing: a download at
// every change of data set would be worse than the message. Revert is the way to leave changes unsaved.
//
// A data set in localdata/ (this machine only) has its target beside it, in localdata/targets/ with an index of
// its own, so that nothing about it is committed. Here a target is known by its file's path without the
// extension (key), since a local data set may have the id of a bundled one.

import {
    scoreTarget, validateTarget, formatTarget, areaOf, bowOf, bendingOf, sharpestOf, directionAt, valueAt,
    localHalf, bendingShare, KINDS, median, SHARP_WINDOW, SHARP_COST, TURN_MOST, BENDING_FLOOR, FLAT_TOL, HULL_TOL,
    STRAIGHT_TOL, STRAIGHT_MISS, STRAIGHT_FLOOR,
    TURN_RISE, CHANGE_RISE, YARDSTICK_LABEL,
} from '../core/targets.js';
import { adaptiveSteps, nextValue, DECADE_STEPS } from './stepping.js';

const TARGET_DIR = 'targets/';
const LOCAL_TARGET_DIR = 'localdata/targets/'; // the targets of the data sets in localdata/
const TARGET_INDEX = 'index.json'; // in either: a JSON array of the ids that have a target there
const ROUND_DIGITS = 3; // a dragged knob's value is rounded to this many significant digits of the axis's range
const MIN_STRETCH = 0.005; // share of the x range a stretch keeps when one knob is dragged onto the other
const SCALE_STEP_MIN = 0.01; // a feature's scale is above 0: its spinner stops here
const BLANK_FACTOR = 1; // an empty scale or weight box stands for 1, and its spinner steps from there

/** A box whose spinner steps by decades (stepping.js), from 1 when empty, not below lo. */
function decadeSteps(input, lo) {
    return adaptiveSteps(input, (v, up) => nextValue(v, up, DECADE_STEPS, lo), { blank: BLANK_FACTOR });
}
const NEW_FROM = 0.4; // a new feature's stretch, as shares of the x range
const NEW_TO = 0.6;
const NEW_AREA = 1; // a max or min made here gets an area this many widths of its stretch wider on each side
const NEW_BOW_ROOM = 0.1; // half-widths: a bow made here allows the fit's own bow and this much to either side
const BOW_DIGITS = 2; // decimals of a bow, in half-widths
// A bending made here allows the fit's own and this share of it to either side: bending over a long stretch is
// many half-widths, so its room goes with its size. At most, it also allows NEW_BOW_ROOM over, for a level stretch
const NEW_BENDING_ROOM = 0.1;
const BENDING_DIGITS = 3; // significant digits of a bending's range made here
// A sharpest bend made here may be the fit's own and this share of it sharper (and at least a degree)
const NEW_SHARPEST_ROOM = 0.1;
const TURN_DIGITS = 0; // decimals of a sharpest bend's limit, in degrees
// How far from the end of its piece of curve a sharpest bend's directions are drawn, in the frame it is read in
// (frame widths): long enough to tell two directions a few degrees apart
const TURN_RAY = 0.1;
const TURN_FAN = 24; // directions drawn between the two limits to shade the turns allowed
const DEGREES = 180 / Math.PI; // degrees per radian
const SCORE_DIGITS = 3; // decimals of a target's score, which is 0 to 1
const PENALTY_DIGITS = 2; // and of a feature's weighted violation
// The tips of the feature table's columns
const TABLE_TIPS = Object.freeze({
    scale: 'How strictly the feature is read (1 when left empty), for one the region\'s half-width judges too '
        + 'leniently, where the region is wide beside what is a miss by eye; raising its weight cannot lift the '
        + 'score above its largest violation. Where the kind is read in half-widths against a tolerance (flat, '
        + 'convex, concave, and turning back for up, down, not-falling and not-rising), what is read is multiplied '
        + 'by it before the tolerance comes off: at 4, a flat stretch is held to a quarter of the tolerance. '
        + 'Elsewhere the violation is multiplied by it: at 4 a miss of a quarter of a half-width counts in full. '
        + 'Either way it counts up to 1.',
    violation: 'The feature\'s violation, times its scale and counted up to 1, times its weight. Heights are in '
        + 'half-widths of the region: for flat, convex, concave and band its half-width on the stretch (local), '
        + 'for the rest its median half-width; straight is a share of its rise. Hover a value for what the fit '
        + 'shows.',
});

function el(tag, props = {}, children = []) {
    const node = document.createElement(tag);
    for (const [key, value] of Object.entries(props)) {
        if (key === 'text')
            node.textContent = value;
        else if (key === 'class')
            node.className = value;
        else if (key.startsWith('on'))
            node.addEventListener(key.slice(2), value);
        else if (value !== null && value !== false)
            node.setAttribute(key, value === true ? '' : value);
    }
    node.append(...children);
    return node;
}

/** v to the nearest step of 10^(digits of span − ROUND_DIGITS), without the binary tail (1891.3000000000002). */
function roundTo(v, span) {
    const unit = 10 ** (Math.floor(Math.log10(span)) - ROUND_DIGITS + 1);
    return Number((Math.round(v / unit) * unit).toPrecision(12));
}

// What each kind asks and how it is read, shown under the editor for the selected feature alone (since
// 2026-12-11; all of them at once made a wall of text). Heights are in half-widths of the region, local ones
// where the kind says so.
const KIND_HINTS = {
    flat: 'Flat asks that the fit be level on the stretch. Its violation is the fit\'s range of values there, in '
        + `local half-widths, beyond ${FLAT_TOL}.`,
    straight: 'Straight asks for a straight line at any slope. Its violation is the fit\'s largest distance from '
        + 'the line through its two ends there, as a share of that line\'s rise (or of '
        + `${STRAIGHT_FLOOR} local half-width where it rises less), beyond ${100 * STRAIGHT_TOL}%; `
        + `${Math.round(100 * (STRAIGHT_TOL + STRAIGHT_MISS))}% off is a miss. A share of the rise is what the eye `
        + 'judges a line by, however noisy the data.',
    convex: 'Convex asks that the fit bend up only on the stretch (its slope never falls), at any amount of bend; '
        + 'a straight line is convex. Its violation is how far the fit rises above its convex hull, in local '
        + `half-widths, beyond ${HULL_TOL}, and not the sign of its curvature, which wiggles where the fit is `
        + 'nearly straight.',
    concave: 'Concave asks that the fit bend down only on the stretch (its slope never rises), at any amount of '
        + 'bend; a straight line is concave. Its violation is how far the fit falls below its concave hull, in '
        + `local half-widths, beyond ${HULL_TOL}, and not the sign of its curvature, which wiggles where the fit `
        + 'is nearly straight.',
    bow: 'A bow is the fit\'s average second derivative over the stretch as a height in half-widths (straight is '
        + '0, positive bends up; an empty end is open); it sees only the slopes at the two ends, and grows with the '
        + 'square of the stretch\'s length. Its violation is how far the bow is outside the range, as a share of '
        + 'the range. The chart draws each limit as an arc on the chord between the fit\'s two ends of the '
        + 'stretch, with a knob to drag, and dashed the fit\'s own reading as the same kind of arc: compare arc '
        + 'with arcs, since the reading comes from the slopes at the two ends and not from where the fit lies.',
    bending: 'A bending is all the bending over the stretch, whichever way, as a height in half-widths (the size '
        + 'of the bow where the fit bends one way only): the amount of bend, however many bends make it up. Its '
        + 'violation is a share of the range\'s end.',
    sharpest: 'A sharpest bend is the most the fit turns, in degrees, over any piece of its curve '
        + `${100 * SHARP_WINDOW}% of the frame's width long inside the stretch, in a frame as wide as the x range `
        + 'and as tall as the data\'s y range: an upper limit asks for a smooth bend, a lower one for a corner; a '
        + `bend that fits inside one piece reads like a kink. Its violation is ${SHARP_COST} a degree outside the `
        + 'range. The chart marks the piece that turns most, and from its end draws straight on (thin), each '
        + 'limit as a direction with a knob to drag, and dashed the direction the fit leaves in; the angle on '
        + 'screen is the degrees given only when the view has the frame\'s shape.',
    up: 'Up asks that the fit rise over the stretch and not turn back. Its violation is the farthest it falls '
        + `back, in half-widths, beyond ${TURN_RISE}, and 1 more unless it ends at least ${CHANGE_RISE} higher `
        + 'than it starts.',
    down: 'Down asks that the fit fall over the stretch and not turn back. Its violation is the farthest it rises '
        + `back, in half-widths, beyond ${TURN_RISE}, and 1 more unless it ends at least ${CHANGE_RISE} lower than `
        + 'it starts.',
    'not-falling': 'Not falling asks that the fit not turn back down on the stretch; it may be level. Its '
        + `violation is the farthest it falls back, in half-widths, beyond ${TURN_RISE}.`,
    'not-rising': 'Not rising asks that the fit not turn back up on the stretch; it may be level. Its violation '
        + `is the farthest it rises back, in half-widths, beyond ${TURN_RISE}.`,
    max: 'A max asks that the fit\'s highest over its area lie on the stretch, a level top that reaches it '
        + 'counting. Drag the knobs along the top of the plot to move the area\'s ends (the whole x range when '
        + 'left empty). Its violation is the distance from the stretch to the top, as a share of the way to the '
        + 'area\'s end.',
    min: 'A min asks that the fit\'s lowest over its area lie on the stretch, a level bottom that reaches it '
        + 'counting. Drag the knobs along the top of the plot to move the area\'s ends (the whole x range when '
        + 'left empty). Its violation is the distance from the stretch to the bottom, as a share of the way to '
        + 'the area\'s end.',
    band: 'A band asks that the fit stay between two y values on the stretch; drag the knobs on the y axis to '
        + 'move them. Its violation is the fit\'s distance outside, averaged over the stretch, in local '
        + 'half-widths.',
    bends: 'A bend count asks that the number of the fitter\'s bends whose middle is on the stretch be within '
        + 'its least and most. Each bend too many costs 1 / (most + 1), each too few 1 / least. Only shaped bends '
        + 'count bends; under another penalty it is not judged.',
};

/**
 * A feature with the fields its kind needs and no others, keeping what it has: a band gets lo and hi around the
 * fit on its stretch (a half-width of the region there of room on each side), a bow gets them around the fit's
 * own bow there (NEW_BOW_ROOM), a bending around the fit's own bending (NEW_BENDING_ROOM), a bend count gets
 * [0, the fit's bends there], a max or min gets a local area around its stretch (NEW_AREA), a sharpest bend gets
 * an upper limit a little above the fit's own (NEW_SHARPEST_ROOM). lo and hi are kept only within a kind: a band's
 * are y values, a bow's are half-widths either way, a bending's are half-widths, 0 or more, and a sharpest bend's
 * are degrees.
 */
function shapedFor(feature, kind, ctx) {
    const next = { kind, from: feature.from, to: feature.to };
    if (kind === 'max' || kind === 'min') {
        const { grid } = ctx.region;
        const xl = grid[0];
        const xr = grid[grid.length - 1];
        const room = NEW_AREA * (feature.to - feature.from);
        next.area = feature.area ?? [Math.max(roundTo(feature.from - room, xr - xl), xl),
            Math.min(roundTo(feature.to + room, xr - xl), xr)];
    }
    if (kind === 'bow') {
        if (feature.kind === 'bow') {
            for (const field of ['lo', 'hi'].filter(name => feature[name] !== undefined))
                next[field] = feature[field];
        }
        else {
            const { bow } = bowOf(ctx.region.grid, ctx.fit.g, feature.from, feature.to, median(ctx.region.half));
            next.lo = Number((bow - NEW_BOW_ROOM).toFixed(BOW_DIGITS));
            next.hi = Number((bow + NEW_BOW_ROOM).toFixed(BOW_DIGITS));
        }
    }
    if (kind === 'bending') {
        if (feature.kind === 'bending') {
            for (const field of ['lo', 'hi'].filter(name => feature[name] !== undefined))
                next[field] = feature[field];
        }
        else {
            const total = bendingOf(ctx.region.grid, ctx.fit.g, feature.from, feature.to, median(ctx.region.half));
            next.lo = Number((total * (1 - NEW_BENDING_ROOM)).toPrecision(BENDING_DIGITS));
            next.hi = Number(Math.max(total * (1 + NEW_BENDING_ROOM), total + NEW_BOW_ROOM)
                .toPrecision(BENDING_DIGITS));
        }
    }
    if (kind === 'sharpest') {
        if (feature.kind === 'sharpest') {
            for (const field of ['lo', 'hi'].filter(name => feature[name] !== undefined))
                next[field] = feature[field];
        }
        else {
            const size = ctx.height > 0
                ? Math.abs(sharpestOf(ctx.region.grid, ctx.fit.g, feature.from, feature.to, ctx.height).turn) : 0;
            const step = 10 ** -TURN_DIGITS;
            next.hi = Math.min(Number((Math.ceil(size * (1 + NEW_SHARPEST_ROOM) / step) * step + step)
                .toFixed(TURN_DIGITS)), TURN_MOST);
        }
    }
    if (kind === 'band') {
        const s = localHalf(ctx.region, feature.from, feature.to);
        const values = Array.from(ctx.fit.g).filter((v, j) => ctx.region.grid[j] >= feature.from
            && ctx.region.grid[j] <= feature.to);
        const inside = values.length ? values : Array.from(ctx.fit.g);
        const span = Math.max(...ctx.fit.g) - Math.min(...ctx.fit.g) + 2 * s;
        const own = feature.kind === 'band' ? feature : {};
        next.lo = own.lo ?? roundTo(Math.min(...inside) - s, span);
        next.hi = own.hi ?? roundTo(Math.max(...inside) + s, span);
    }
    if (kind === 'bends') {
        const have = (ctx.fit.bendAt ?? []).filter(x => x >= feature.from && x <= feature.to).length;
        next.count = feature.count ?? [0, have];
    }
    next.weight = feature.weight ?? 1;
    if (feature.scale !== undefined)
        next.scale = feature.scale;
    if (feature.note)
        next.note = feature.note;
    return next;
}

/**
 * The targets panel under the main chart.
 *
 * @param {HTMLElement} container
 * @param {{setTargets: function(object|null): void}} chart  the main chart (chart.js)
 * @param {{editable: boolean, appUrl: string, localTargets?: function(): boolean,
 *     neighbors?: function(): {previous: ?{source: string, label: string}, next: ?{source: string, label: string}},
 *     go?: function(string): void}} opts  editable: the page is served from this machine, so targets can be
 *     added, edited and saved, the editor is open wherever there is a target, and a changed target is saved when
 *     its data set is left; appUrl: the page's address without its hash, for a new target's view link;
 *     localTargets: whether localdata/targets/ has an index to ask for; neighbors and go: the data sets before
 *     and after the one on show, and how to go to one (a source), for the editor's previous and next buttons
 * @returns {{show: function(object|null): void}}  show: the data set and fit now drawn, {id, local, source,
 *     region, shownIsYardstick, fit, reason}: id null for data without a file name (pasted), local for a data set
 *     in localdata/; region the yardstick every score is read in (core/targets.js YARDSTICK), whatever region is
 *     on show, and fit {g, bendAt?, leaves} on its grid (leaves: of the region on show), or both null with the
 *     reason there is nothing to score; shownIsYardstick: the region on show is the yardstick; null hides the
 *     panel (the gallery)
 */
export function createTargets(container, chart, opts) {
    const indexes = new Map(); // directory → Set of the ids with a target there, once its index is read
    const saved = new Map(); // key → the target as last read or saved (JSON text), or null without one
    const working = new Map(); // key → the target as edited here
    let ctx = null;
    const editing = opts.editable; // on this machine the editor is open wherever there is a target
    let selected = -1; // the feature selected in the editor, −1 for none
    let message = '';
    let shown = 0; // counts show() calls, so a fetch that returns late does not draw over a newer data set
    let bendingRead = { g: null, kept: null }; // the bending share of the fit last read, by its curve

    const dirty = key => working.has(key) && formatTarget(working.get(key)) !== (saved.get(key) ?? '');

    async function loadIndex(dir) {
        // localdata/targets/ is there only once a local target has been drafted or saved
        if (dir === LOCAL_TARGET_DIR && !opts.localTargets?.()) {
            indexes.set(dir, new Set());
            return;
        }
        try {
            const response = await fetch(dir + TARGET_INDEX, { cache: 'no-store' });
            const ids = response.ok ? await response.json() : [];
            indexes.set(dir, new Set(Array.isArray(ids) ? ids : []));
        }
        catch {
            indexes.set(dir, new Set());
        }
    }

    async function load({ dir, id, key }) {
        if (!indexes.has(dir))
            await loadIndex(dir);
        if (saved.has(key) || !indexes.get(dir).has(id)) {
            if (!saved.has(key))
                saved.set(key, null);
            return;
        }
        try {
            const response = await fetch(`${key}.json`, { cache: 'no-store' });
            if (!response.ok)
                throw new Error(`HTTP ${response.status}`);
            const target = await response.json();
            saved.set(key, formatTarget(target));
            working.set(key, target);
        }
        catch (err) {
            console.warn(`Target ${key} not read: ${err.message ?? err}`);
            saved.set(key, null);
        }
    }

    /** The working target's score against the fit drawn, or the reason it has none. */
    function scored(target) {
        if (!ctx.region)
            return { reason: ctx.reason };
        try {
            return { result: scoreTarget(target, ctx.region, ctx.fit, ctx.height) };
        }
        catch (err) {
            return { reason: err.message ?? String(err) };
        }
    }

    /**
     * A bow's limits as the chart draws them (chart.js setTargets, arcs). A bow is a height: how far a parabola
     * bending that much is from its chord at the middle, in half-widths. So each limit is drawn as that parabola
     * on the chord between the fit's two points at the ends of the stretch, and the fit's own reading the same
     * way. It is read from the slopes at the two ends, not from where the fit lies, so the fit's curve may leave
     * the limits while its bow is inside them: arc against arcs is the comparison that holds.
     *
     * @returns {object|undefined}  undefined for other kinds, and while the stretch is not one
     */
    function arcsOf(f) {
        if (f.kind !== 'bow' || !(f.from < f.to))
            return undefined;
        const { grid } = ctx.region;
        const s = median(ctx.region.half);
        return { x0: f.from, x1: f.to, y0: valueAt(grid, ctx.fit.g, f.from), y1: valueAt(grid, ctx.fit.g, f.to),
            scale: s, fit: bowOf(grid, ctx.fit.g, f.from, f.to, s).bow, lo: f.lo, hi: f.hi, name: 'bow' };
    }

    /**
     * A sharpest bend as the chart draws it (chart.js setTargets, turns): the piece of the fit that turns most,
     * and from the piece's end a line for each direction that matters. The curve comes into the piece in one
     * direction; straight on is a turn of 0, each limit is that direction turned by the limit to the side the
     * fit turns, and the fit's own reading is the direction it leaves the piece in, its tangent there.
     *
     * The directions are those of the frame the bend is read in (as wide as the x range, as tall as the data's y
     * range), mapped to the chart, so a line is right wherever the view is zoomed to; the angle seen on screen
     * is the degrees given only where the view has the frame's shape.
     *
     * @returns {object|undefined}  undefined for other kinds, and while the stretch is not one
     */
    function turnsOf(f) {
        if (f.kind !== 'sharpest' || !(f.from < f.to) || !(ctx.height > 0))
            return undefined;
        const { grid } = ctx.region;
        const { g } = ctx.fit;
        const range = grid[grid.length - 1] - grid[0];
        const piece = sharpestOf(grid, g, f.from, f.to, ctx.height);
        const side = piece.turn < 0 ? -1 : 1; // the limits are sizes: drawn on the side the fit turns to
        const entry = directionAt(grid, g, piece.from, ctx.height);
        const pivot = [piece.to, valueAt(grid, g, piece.to)];
        const points = [[piece.from, valueAt(grid, g, piece.from)],
            ...Array.from(grid).filter(x => x > piece.from && x < piece.to).map(x => [x, valueAt(grid, g, x)]),
            pivot];
        // the graph of a function cannot turn past the vertical: the most a turn to this side can be
        const most = side > 0 ? 90 - entry : 90 + entry;
        return { points, pivot, fit: Math.abs(piece.turn), lo: f.lo, hi: f.hi, name: 'sharpest bend', unit: '°',
            span: [f.lo ?? 0, Math.min(f.hi ?? TURN_MOST, most)], fan: TURN_FAN,
            note: 'in a frame as wide as the x range and as tall as the data\'s y range',
            end: value => {
                const a = (entry + side * value) / DEGREES;
                return [pivot[0] + TURN_RAY * Math.cos(a) * range, pivot[1] + TURN_RAY * Math.sin(a) * ctx.height];
            },
            value: (x, y) => {
                const a = Math.atan2((y - pivot[1]) / ctx.height, (x - pivot[0]) / range) * DEGREES;
                const turn = side * (a - entry);
                return turn - 360 * Math.round(turn / 360);
            } };
    }

    function marks(target, result) {
        if (!target || !ctx.region) {
            chart.setTargets(null);
            return;
        }
        chart.setTargets({
            // a max or min is drawn with the area it is read with, also when it has none of its own
            features: target.features.map((f, i) => ({ ...f,
                area: f.kind === 'max' || f.kind === 'min' ? areaOf(f, ctx.region.grid) : undefined,
                arcs: editing && i === selected ? arcsOf(f) : undefined,
                turns: editing && i === selected ? turnsOf(f) : undefined,
                violated: result ? result.penalties[i] > 0 : false })),
            selected: editing ? selected : -1,
            editable: editing,
            onSelect: i => {
                if (!editing)
                    return;
                // the selected bar clicked again leaves it
                selected = i === selected ? -1 : i;
                render();
            },
            onMove: (field, value) => move(field, value),
        });
    }

    /** A knob dragged to value: clamped to the data's range and its partner, rounded, written and rescored. */
    function move(field, value) {
        const target = working.get(ctx.key);
        const f = target.features[selected];
        const { grid } = ctx.region;
        const xl = grid[0];
        const xr = grid[grid.length - 1];
        const gap = MIN_STRETCH * (xr - xl);
        let v;
        if (field === 'from')
            v = Math.min(Math.max(roundTo(value, xr - xl), f.area?.[0] ?? xl), f.to - gap);
        else if (field === 'to')
            v = Math.max(Math.min(roundTo(value, xr - xl), f.area?.[1] ?? xr), f.from + gap);
        else if (field === 'area0' || field === 'area1') {
            // an end of the local area: between its end of the data and the stretch
            const k = field === 'area0' ? 0 : 1;
            const area = [...areaOf(f, grid)];
            v = k === 0 ? Math.min(Math.max(roundTo(value, xr - xl), xl), f.from)
                : Math.max(Math.min(roundTo(value, xr - xl), xr), f.to);
            if (v === area[k] && f.area)
                return;
            area[k] = v;
            f.area = area;
            // both boxes: the first move of an area left out writes its other end too
            area.forEach((end, j) => {
                const box = container.querySelector(`tr[data-index="${selected}"] input[data-field="area${j}"]`);
                if (box)
                    box.value = end;
            });
            refresh();
            return;
        }
        else if (f.kind === 'bow' || f.kind === 'sharpest') {
            // a limit dragged: a bow's arc (half-widths) or a sharpest bend's direction (degrees: a size, its
            // upper limit above 0), kept on its side of the other limit
            const digits = f.kind === 'sharpest' ? TURN_DIGITS : BOW_DIGITS;
            v = Number(value.toFixed(digits));
            if (f.kind === 'sharpest')
                v = Math.min(Math.max(v, field === 'hi' ? 10 ** -digits : 0), TURN_MOST);
            if (field === 'lo' && f.hi !== undefined)
                v = Math.min(v, f.hi);
            if (field === 'hi' && f.lo !== undefined)
                v = Math.max(v, f.lo);
        }
        else {
            const span = Math.max(...ctx.fit.g) - Math.min(...ctx.fit.g);
            v = roundTo(value, span);
            if (field === 'lo' && !(v < f.hi))
                return;
            if (field === 'hi' && !(v > f.lo))
                return;
        }
        if (v === f[field])
            return;
        f[field] = v;
        // the row's input is updated in place: rebuilding the rows would take the knob's drag from under the pointer
        const input = container.querySelector(`tr[data-index="${selected}"] input[data-field="${field}"]`);
        if (input)
            input.value = v;
        refresh();
    }

    /** The score line, the rows' penalties and the chart's marks, after a change that leaves the rows as they are. */
    /**
     * The hint under the editor: what the selected feature's kind asks and how it is read, with how to move its
     * ends; with none selected, how to select one.
     */
    function hint(target) {
        const p = container.querySelector('.target-hint');
        if (!p)
            return;
        const f = target.features[selected];
        if (!f) {
            p.replaceChildren('Click a row or its bar on the chart to select it, for its knobs on the chart and what '
                + 'its kind asks. Hover a violation for what the fit shows.');
            return;
        }
        p.replaceChildren(el('strong', { text: f.kind }), ` [${f.from}, ${f.to}]: ${KIND_HINTS[f.kind]} Drag the `
            + 'knobs on the x axis to move its ends; click the row again (not in a field) or its bar to leave it.');
    }

    function refresh() {
        const target = working.get(ctx.key);
        const { result, reason } = scored(target);
        summarize(target, result, reason);
        hint(target);
        container.querySelectorAll('tr[data-index]').forEach(row => {
            const p = result ? result.penalties[Number(row.dataset.index)] : NaN;
            const cell = row.querySelector('.target-penalty');
            cell.textContent = Number.isFinite(p) ? p.toFixed(PENALTY_DIGITS) : '–';
            cell.classList.toggle('violated', p > 0);
            // what the fit shows there, violated or not: the number a range is set against
            cell.title = result?.readings[Number(row.dataset.index)] ?? '';
            const now = row.querySelector('.target-now');
            if (now) {
                const f = target.features[Number(row.dataset.index)];
                const s = ctx.region ? median(ctx.region.half) : NaN;
                let value = NaN;
                if (ctx.region && f.from < f.to) {
                    if (f.kind === 'bending')
                        value = bendingOf(ctx.region.grid, ctx.fit.g, f.from, f.to, s);
                    else if (f.kind === 'sharpest' && ctx.height > 0)
                        value = Math.abs(sharpestOf(ctx.region.grid, ctx.fit.g, f.from, f.to, ctx.height).turn);
                    else if (f.kind === 'bow')
                        value = bowOf(ctx.region.grid, ctx.fit.g, f.from, f.to, s).bow;
                }
                const shown = f.kind === 'sharpest' ? `${value.toFixed(TURN_DIGITS)}°` : value.toFixed(BOW_DIGITS);
                now.textContent = Number.isFinite(value) ? ` now ${shown}` : '';
            }
        });
        const save = container.querySelector('.target-save');
        if (save)
            save.textContent = dirty(ctx.key) ? 'Save •' : 'Save';
        marks(target, result);
    }

    function summarize(target, result, reason) {
        const head = container.querySelector('.target-score');
        const list = container.querySelector('.target-violations');
        list.replaceChildren();
        container.querySelector('.target-bending').textContent = result ? bendingText() : '';
        container.querySelector('.target-yardstick').textContent = result ? yardstickText() : '';
        const state = `${target.reviewed ? 'reviewed' : 'a draft, not reviewed'}${dirty(ctx.key) ? ', unsaved changes' : ''}`;
        if (!result) {
            head.replaceChildren(el('strong', { text: 'Target not scored' }), ` (${state}): ${reason}.`);
            return;
        }
        const violated = result.items.length;
        // the score is a root mean square: the sum of the squares and what it is divided by are shown, so that
        // the list below, each violation as counted and its weight, gives it back
        const squares = result.squares.toFixed(PENALTY_DIGITS + 1);
        const share = `the root mean square of the violations by weight, √(${squares} / `
            + `${Number(result.weight.toFixed(PENALTY_DIGITS))}), the squares of the violations times their `
            + 'weights over the total weight';
        head.replaceChildren(el('strong', { text: `Target score ${result.score.toFixed(SCORE_DIGITS)}` }),
            ` (0 best, 1 worst) for the fit drawn, at these settings (${state}): `
            + (result.leaves ? `the fit leaves the region, which counts as missing the whole target; its features `
                + `alone have ${share}` : share)
            + `; ${violated} of ${target.features.length} features violated`
            + `${result.skipped ? `; ${result.skipped} not judged (bend counts need shaped bends)` : ''}.`);
        for (const item of result.items)
            list.append(el('li', { text: `${item.counted.toFixed(PENALTY_DIGITS)}  ${item.statement}` }));
    }

    /**
     * The implicit target beside the region: how much of the phase-1 fit's bending the fit drawn keeps
     * (bendingShare), with the two bendings it is the ratio of, so that the share can be checked.
     */
    function bendingText() {
        // read once per fit: an edit of the target leaves the fit as it is, and the reading scans the grid for
        // every slope (O(G²)), too much to repeat on every move of a dragged knob
        if (bendingRead.g !== ctx.fit.g)
            bendingRead = { g: ctx.fit.g, kept: bendingShare(ctx.region, ctx.fit.g) };
        const { kept } = bendingRead;
        const floored = kept.reference < BENDING_FLOOR
            ? `, which counts as ${BENDING_FLOOR}: less is not told from none` : '';
        return `Bending kept ${kept.share.toFixed(BOW_DIGITS)} of the phase-1 fit's: the fit bends `
            + `${kept.fit.toFixed(BOW_DIGITS)} half-widths over the whole x range, the phase-1 fit `
            + `${kept.reference.toFixed(BOW_DIGITS)}${floored}. 0 is a straight line. It is read for every fit and `
            + 'is not part of the score.';
    }

    /** Which region the heights are in: always the yardstick, whatever region is on show. */
    function yardstickText() {
        const where = ctx.shownIsYardstick ? 'the region on show'
            : 'not the region on show, which the fit is made in and must stay inside';
        return `Half-widths here are those of the yardstick every score is read in, ${YARDSTICK_LABEL}: ${where}.`;
    }

    function number(f, field, i, extra = {}) {
        return el('input', { type: 'number', step: 'any', value: f[field], 'data-field': field, ...extra,
            onchange: event => {
                const v = Number(event.target.value);
                if (event.target.value === '' || !Number.isFinite(v)) {
                    event.target.value = f[field];
                    return;
                }
                f[field] = v;
                selected = i;
                refresh();
            } });
    }

    /**
     * A feature's scale: empty is 1, left out of the file; anything but a number above 0 is put back. Its spinner
     * steps by decades from 1 when empty (stepping.js).
     */
    function scaleInput(f, i) {
        return decadeSteps(el('input', { type: 'number', step: 'any', min: 0, value: f.scale ?? null, placeholder: 1,
            'data-field': 'scale', 'aria-label': 'Scale', class: 'target-scale', onchange: event => {
                const v = Number(event.target.value);
                if (event.target.value === '')
                    delete f.scale;
                else if (Number.isFinite(v) && v > 0)
                    f.scale = v;
                else {
                    event.target.value = f.scale ?? '';
                    return;
                }
                selected = i;
                refresh();
            } }), SCALE_STEP_MIN);
    }

    function featureRow(target, f, i) {
        const kind = el('select', { 'aria-label': 'Kind', onchange: event => {
            target.features[i] = shapedFor(f, event.target.value, ctx);
            selected = i;
            render();
        } }, KINDS.map(k => el('option', { value: k, text: k, selected: k === f.kind })));
        const extra = [];
        if (f.kind === 'band') {
            extra.push(el('label', { text: 'y from ' }, [number(f, 'lo', i)]),
                el('label', { text: ' to ' }, [number(f, 'hi', i)]));
        }
        if (f.kind === 'bow' || f.kind === 'bending' || f.kind === 'sharpest') {
            const sized = f.kind !== 'bow'; // a size, 0 or more: it has no direction
            const name = { bow: 'Bow', bending: 'Bending', sharpest: 'Sharpest bend' }[f.kind];
            const turned = f.kind === 'sharpest'; // degrees, not half-widths
            // either end may be left empty (open), not both: an emptied box that would leave none is put back;
            // so is a size below 0, and a sharpest bend's limit over 180° or upper limit of 0 (no bend at all is a
            // straight)
            const end = field => el('input', { type: 'number', step: 'any', value: f[field] ?? null,
                min: sized ? 0 : null, max: turned ? TURN_MOST : null, placeholder: 'any', 'data-field': field,
                'aria-label': `${name} at ${field === 'lo' ? 'least' : 'most'} `
                    + `(${turned ? 'degrees' : 'half-widths'})`,
                onchange: event => {
                    const v = Number(event.target.value);
                    const other = field === 'lo' ? 'hi' : 'lo';
                    if (event.target.value === '' && f[other] !== undefined)
                        delete f[field];
                    else if (event.target.value === '' || !Number.isFinite(v) || (sized && v < 0)
                        || (turned && (v > TURN_MOST || (field === 'hi' && v === 0))))
                        event.target.value = f[field] ?? '';
                    else
                        f[field] = v;
                    selected = i;
                    refresh();
                } });
            const now = {
                bow: 'The fit\'s bow on this stretch now, in half-widths: its average second derivative there as a '
                    + 'height (see the violation\'s tooltip for the rate)',
                bending: 'The fit\'s bending on this stretch now, in half-widths: all its slope\'s changes there, '
                    + 'whichever way, as the same height as a bow (see the violation\'s tooltip for the bow)',
                sharpest: 'The fit\'s sharpest bend on this stretch now, in degrees: the most it turns over any '
                    + `piece of its curve ${100 * SHARP_WINDOW}% of the frame's width long, in a frame as wide as `
                    + 'the x range and as tall as the data\'s y range (see the violation\'s tooltip for where)',
            }[f.kind];
            extra.push(el('label', { text: `${name.toLowerCase()}${turned ? ' (°)' : ''} from ` }, [end('lo')]),
                el('label', { text: ' to ' }, [end('hi')]), el('span', { class: 'target-now', title: now }));
        }
        if (f.kind === 'max' || f.kind === 'min') {
            // without an area the feature is read over the whole x range: the boxes show that as placeholders
            const whole = areaOf({}, ctx.region.grid);
            const end = k => el('input', { type: 'number', step: 'any', value: f.area ? f.area[k] : null,
                placeholder: whole[k], 'data-field': `area${k}`,
                'aria-label': k === 0 ? 'Area from (x)' : 'Area to (x)',
                onchange: event => {
                    const v = Number(event.target.value);
                    if (event.target.value === '' || !Number.isFinite(v)) {
                        event.target.value = f.area ? f.area[k] : '';
                        return;
                    }
                    const area = [...areaOf(f, ctx.region.grid)];
                    area[k] = v;
                    f.area = area;
                    selected = i;
                    render();
                } });
            extra.push(el('label', { text: 'area from ' }, [end(0)]), el('label', { text: ' to ' }, [end(1)]));
        }
        if (f.kind === 'bends') {
            const count = k => el('input', { type: 'number', min: 0, step: 1, value: f.count[k],
                onchange: event => {
                    f.count[k] = Math.max(0, Math.round(Number(event.target.value) || 0));
                    event.target.value = f.count[k];
                    refresh();
                } });
            extra.push(el('label', { text: 'at least ' }, [count(0)]), el('label', { text: ' at most ' }, [count(1)]));
        }
        return el('tr', { 'data-index': i, class: i === selected ? 'selected' : '', onclick: event => {
            if (event.target.closest('button'))
                return;
            // the selected row clicked again, but not in one of its fields, leaves it
            if (i === selected && event.target.closest('input, select, label'))
                return;
            selected = i === selected ? -1 : i;
            // the row stays as it is, so a click into one of its inputs keeps the focus
            container.querySelectorAll('tr[data-index]').forEach(row => row.classList.toggle('selected',
                Number(row.dataset.index) === selected));
            refresh();
        } }, [
            el('td', {}, [kind]),
            el('td', {}, [number(f, 'from', i, { 'aria-label': 'From (x)' })]),
            el('td', {}, [number(f, 'to', i, { 'aria-label': 'To (x)' })]),
            el('td', { class: 'target-extra' }, extra),
            el('td', {}, [number(f, 'weight', i, { min: 0, 'aria-label': 'Weight' })]),
            el('td', {}, [scaleInput(f, i)]),
            el('td', { class: 'target-penalty' }),
            el('td', {}, [el('button', { type: 'button', text: '×', title: 'Delete this feature',
                'aria-label': 'Delete this feature', onclick: () => {
                    target.features.splice(i, 1);
                    // the selection stays on its feature, or goes with it
                    selected = i === selected ? -1 : selected - (i < selected ? 1 : 0);
                    render();
                } })]),
        ]);
    }

    function editor(target) {
        const { grid } = ctx.region;
        const range = grid[grid.length - 1] - grid[0];
        const rows = target.features.map((f, i) => featureRow(target, f, i));
        return el('div', { class: 'target-editor' }, [
            el('table', {}, [
                el('thead', {}, [el('tr', {}, ['kind', 'from (x)', 'to (x)', '', 'weight', 'scale', 'violation', '']
                    .map(text => el('th', { text, title: TABLE_TIPS[text] ?? null })))]),
                el('tbody', {}, rows),
            ]),
            el('p', { class: 'target-hint' }),
            el('div', { class: 'target-actions' }, [
                el('button', { type: 'button', text: 'Add a feature', onclick: () => {
                    target.features.push({ kind: 'flat', from: roundTo(grid[0] + NEW_FROM * range, range),
                        to: roundTo(grid[0] + NEW_TO * range, range), weight: 1 });
                    selected = target.features.length - 1;
                    render();
                } }),
                el('label', {}, [el('input', { type: 'checkbox', checked: target.reviewed, onchange: event => {
                    target.reviewed = event.target.checked;
                    refresh();
                } }), ' reviewed']),
                el('label', { title: 'How much this data set counts beside the others when scores are combined '
                    + '(1 when left empty). It does not change this data set\'s own score.', text: 'data set weight ' },
                [decadeSteps(el('input', { type: 'number', min: 0, step: 'any', value: target.weight ?? null,
                    placeholder: 1, class: 'target-weight', onchange: event => {
                        const v = Number(event.target.value);
                        if (event.target.value === '')
                            delete target.weight;
                        else if (Number.isFinite(v) && v >= 0)
                            target.weight = v;
                        else
                            event.target.value = target.weight ?? '';
                        refresh();
                    } }), 0)]),
                el('label', { class: 'target-note', text: 'note ' }, [el('input', { type: 'text',
                    value: target.note ?? '', onchange: event => {
                        target.note = event.target.value;
                        refresh();
                    } })]),
                el('button', { type: 'button', class: 'target-save', text: 'Save',
                    onclick: () => save(target, ctx) }),
                el('button', { type: 'button', text: 'Revert', title: 'Back to the target as last saved',
                    onclick: () => {
                        const text = saved.get(ctx.key);
                        if (text)
                            working.set(ctx.key, JSON.parse(text));
                        else
                            working.delete(ctx.key);
                        selected = -1;
                        message = '';
                        render();
                    } }),
                ...stepButtons(),
            ]),
        ]);
    }

    /**
     * The buttons to the data sets before and after this one in the picker's order (opts.neighbors), for going
     * through the targets in turn; leaving one saves its changes as the picker does (autoSave). None without
     * opts.neighbors, and one at an end of the list is disabled.
     */
    function stepButtons() {
        if (!opts.neighbors || !opts.go)
            return [];
        const { previous, next } = opts.neighbors();
        const step = (entry, text, which) => {
            const name = entry ? `${which[0].toUpperCase()}${which.slice(1)} data set: ${entry.label}`
                : `No ${which} data set`;
            return el('button', { type: 'button', text, class: `target-step target-${which}`, disabled: !entry,
                'aria-label': name, title: name, onclick: () => opts.go(entry.source) });
        };
        return [el('span', { class: 'target-steps' }, [step(previous, '←', 'previous'), step(next, '→', 'next')])];
    }

    /**
     * Writes a target to its file. at: the data set it belongs to ({dir, id, key, region}), which by the time an
     * automatic save is made is no longer the one on show. auto: saved because its data set was left, so a failure
     * keeps the changes here and downloads nothing.
     */
    async function save(target, at, auto = false) {
        const { dir, id, key } = at;
        const how = auto ? `${key}.json had changes when its data set was left: ` : '';
        try {
            if (!at.region)
                throw new Error('it has no fit to check its stretches against');
            const { grid } = at.region;
            validateTarget(target, grid[0], grid[grid.length - 1]);
        }
        catch (err) {
            message = `${how}not saved: ${err.message ?? err}${auto ? '. The changes are kept in this page.' : ''}`;
            render();
            return;
        }
        const text = formatTarget(target);
        let failure = '';
        try {
            const response = await fetch(`${key}.json`, { method: 'PUT', body: text,
                headers: { 'Content-Type': 'application/json' } });
            if (!response.ok)
                failure = `HTTP ${response.status}`;
        }
        catch (err) {
            failure = err.message ?? String(err);
        }
        if (failure && auto) {
            message = `${how}not saved (${failure}). The changes are kept in this page.`;
        }
        else if (failure) {
            // a server that does not take writes (any but tools/serve.py): the file, to put there by hand
            const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
            const a = el('a', { href: url, download: `${id}.json` });
            a.click();
            setTimeout(() => URL.revokeObjectURL(url), 0);
            message = `This server did not save it (${failure}); downloaded ${id}.json to put in ${dir} `
                + `(and add "${id}" to ${dir}${TARGET_INDEX}).`;
        }
        else {
            saved.set(key, text);
            indexes.get(dir).add(id);
            message = auto ? `Saved ${key}.json, changed before its data set was left.` : `Saved ${key}.json.`;
        }
        // an automatic save says so on whatever is on show now
        if (auto || ctx?.key === key)
            render();
    }

    /**
     * Saves the target of a data set being left if it was changed here: one that has a file, or a new one with at
     * least a feature (an empty target just added is not worth a file).
     */
    function autoSave(at) {
        if (!opts.editable || !at?.key || !dirty(at.key))
            return;
        const target = working.get(at.key);
        if (saved.get(at.key) === null && target.features.length === 0)
            return;
        save(target, at, true);
    }

    function render() {
        container.replaceChildren();
        if (!ctx || ctx.id === null || !saved.has(ctx.key)) {
            container.hidden = true;
            chart.setTargets(null);
            return;
        }
        const target = working.get(ctx.key);
        if (!target) {
            container.hidden = !opts.editable;
            chart.setTargets(null);
            if (opts.editable) {
                container.append(el('p', { class: 'target-score' }, ['No target for this data set. ',
                    el('button', { type: 'button', text: 'Add a target', disabled: !ctx.region,
                        title: ctx.region ? 'Start a target for this data set' : `Needs a fit: ${ctx.reason}`,
                        onclick: () => {
                            working.set(ctx.key, { id: ctx.id, reviewed: false, note: '',
                                view: `${opts.appUrl}#source=${encodeURIComponent(ctx.source)}`, features: [] });
                            selected = -1;
                            render();
                        } }), ' ', ...stepButtons()]));
            }
            return;
        }
        container.hidden = false;
        const canEdit = opts.editable && ctx.region;
        container.append(el('div', { class: 'target-head' }, [el('p', { class: 'target-score' })]),
            el('ul', { class: 'target-violations' }), el('p', { class: 'target-bending' }),
            el('p', { class: 'target-yardstick' }));
        if (editing && canEdit)
            container.append(editor(target));
        if (message)
            container.append(el('p', { class: 'target-message', role: 'status', text: message }));
        message = '';
        refresh();
    }

    async function show(next) {
        const turn = ++shown;
        const dir = next?.local ? LOCAL_TARGET_DIR : TARGET_DIR;
        const key = next && next.id !== null ? dir + next.id : null;
        if (key !== (ctx?.key ?? null)) {
            autoSave(ctx);
            selected = -1;
        }
        ctx = next && { ...next, dir, key };
        if (ctx && ctx.id !== null && !saved.has(ctx.key)) {
            render(); // hidden while the target is read
            await load(ctx);
            if (turn !== shown)
                return;
        }
        render();
    }

    return { show };
}
