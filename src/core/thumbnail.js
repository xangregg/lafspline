// A data set as a thumbnail: its observations, and a curve if there is one, in the pixels of a small picture, for
// a picker that shows many data sets at once. tools/make-thumbnails.mjs writes them for the examples and the
// signals, with the fit at the app's defaults as the curve (data/thumbnails.json); the page can make one from
// the observations alone for a data set that has none written.
//
// What a thumbnail is and is not. Its points are the pixels that hold at least one observation, each once: every
// observation is drawn, none is sampled, and observations that share a pixel show as one dot, so density is not
// shown. Its frame is the data's x range and the range of y over the data and the curve, with a margin: the
// app's chart also covers the region and rounds its y axis to round numbers, so the two are framed alike, not
// the same. The curve is simplified, staying within CURVE_TOL of the one given, and written to CURVE_DIGITS.
//
// Coordinates are SVG's: x to the right, y down, in px from the top left corner.

export const THUMB_WIDTH = 96; // px
export const THUMB_HEIGHT = 72; // px
export const THUMB_PAD = 3; // px, the margin around the frame, so that a dot or a line at its edge is drawn whole
export const CURVE_TOL = 0.25; // px: how far (in y, at any x) the simplified curve may be from the one given
export const CURVE_DIGITS = 1; // decimals of a px a curve's coordinates are written to
// the seed a simulated signal's thumbnail is drawn at: the one the app starts a signal at (src/ui/main.js)
export const THUMB_SEED = 1;

/**
 * @typedef {object} ThumbFrame  what the thumbnail shows: these ranges fill it but for its margin
 * @property {number} xl
 * @property {number} xr
 * @property {number} yl
 * @property {number} yr
 */

function rangeOf(values, lo = Infinity, hi = -Infinity) {
    for (const v of values) {
        if (v < lo)
            lo = v;
        if (v > hi)
            hi = v;
    }
    return [lo, hi];
}

/**
 * The frame of a data set's thumbnail: the range of its x, and of its y with the curve's.
 *
 * @param {ArrayLike<number>} x  at least one observation
 * @param {ArrayLike<number>} y
 * @param {ArrayLike<number>|null} [curveY]  the curve's values, which the frame covers too
 * @returns {ThumbFrame}
 */
export function thumbnailFrame(x, y, curveY = null) {
    if (!(x.length >= 1) || x.length !== y.length)
        throw new RangeError('a thumbnail needs observations, as many x as y');
    const [xl, xr] = rangeOf(x);
    const [yl, yr] = rangeOf(curveY ?? [], ...rangeOf(y));
    return { xl, xr, yl, yr };
}

/** A value's place in px along one side: the middle when the range has no length. */
function place(v, lo, hi, from, to) {
    return hi > lo ? from + (v - lo) / (hi - lo) * (to - from) : (from + to) / 2;
}

function pixelX(v, frame) {
    return place(v, frame.xl, frame.xr, THUMB_PAD, THUMB_WIDTH - THUMB_PAD);
}

function pixelY(v, frame) {
    return place(v, frame.yl, frame.yr, THUMB_HEIGHT - THUMB_PAD, THUMB_PAD);
}

/**
 * The pixels that hold an observation, each once, in order of x and then of y.
 *
 * @param {ArrayLike<number>} x
 * @param {ArrayLike<number>} y
 * @param {ThumbFrame} frame
 * @returns {number[]}  px, whole numbers: x₀, y₀, x₁, y₁, …
 */
export function thumbnailPoints(x, y, frame) {
    const cells = new Set();
    for (let i = 0; i < x.length; i++)
        cells.add(Math.round(pixelX(x[i], frame)) * THUMB_HEIGHT + Math.round(pixelY(y[i], frame)));
    const points = [];
    for (const cell of [...cells].sort((a, b) => a - b))
        points.push(Math.floor(cell / THUMB_HEIGHT), cell % THUMB_HEIGHT);
    return points;
}

/**
 * A curve as a polyline of few points. Simplified by the swinging door: from a kept point, the next points are
 * left out for as long as one straight line to the latest of them passes within CURVE_TOL (in y) of every point
 * left out; then the point before is kept and the door opens again from it. One pass, O(n), and the bound holds
 * for every point given, where dropping points by their spacing would lose a narrow feature. A distance in y is
 * at least the distance to the line, so the polyline is within CURVE_TOL of each point however steep it is;
 * the rounding of what is kept adds half a unit of CURVE_DIGITS each way.
 *
 * @param {ArrayLike<number>} gx  increasing
 * @param {ArrayLike<number>} gy  the curve at gx
 * @param {ThumbFrame} frame
 * @returns {number[]}  px, to CURVE_DIGITS: x₀, y₀, x₁, y₁, …
 */
export function thumbnailCurve(gx, gy, frame) {
    const n = gx.length;
    if (n !== gy.length)
        throw new RangeError('a curve has as many x as y');
    const px = Float64Array.from(gx, v => pixelX(v, frame));
    const py = Float64Array.from(gy, v => pixelY(v, frame));
    const kept = [];
    let anchor = 0;
    let lo = -Infinity;
    let hi = Infinity;
    for (let i = 1; i < n; i++) {
        const slope = (py[i] - py[anchor]) / (px[i] - px[anchor]);
        // a point straight above its anchor (no slope) closes the door too: no line reaches it
        if (!(slope >= lo && slope <= hi)) {
            kept.push(anchor);
            anchor = i - 1;
            lo = -Infinity;
            hi = Infinity;
        }
        const dx = px[i] - px[anchor];
        if (dx > 0) {
            lo = Math.max(lo, (py[i] - CURVE_TOL - py[anchor]) / dx);
            hi = Math.min(hi, (py[i] + CURVE_TOL - py[anchor]) / dx);
        }
        else {
            kept.push(anchor);
            anchor = i;
            lo = -Infinity;
            hi = Infinity;
        }
    }
    if (n > 0)
        kept.push(anchor);
    if (n > 1 && anchor !== n - 1)
        kept.push(n - 1);
    const curve = [];
    for (const i of kept) {
        const cx = Number(px[i].toFixed(CURVE_DIGITS));
        const cy = Number(py[i].toFixed(CURVE_DIGITS));
        const last = curve.length - 2;
        if (last < 0 || curve[last] !== cx || curve[last + 1] !== cy)
            curve.push(cx, cy);
    }
    return curve;
}

/**
 * A data set's thumbnail.
 *
 * @param {ArrayLike<number>} x
 * @param {ArrayLike<number>} y
 * @param {{x: ArrayLike<number>, y: ArrayLike<number>}|null} [curve]  a curve to draw over the points (x
 *     increasing), or null for the points alone
 * @returns {{points: number[], fit: number[]|null}}  thumbnailPoints' and thumbnailCurve's
 */
export function thumbnail(x, y, curve = null) {
    const frame = thumbnailFrame(x, y, curve ? curve.y : null);
    return { points: thumbnailPoints(x, y, frame), fit: curve ? thumbnailCurve(curve.x, curve.y, frame) : null };
}
