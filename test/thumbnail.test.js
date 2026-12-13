// Thumbnails: the pixel mapping and the curve's simplification (src/core/thumbnail.js), and data/thumbnails.json
// against what tools/make-thumbnails.mjs writes today. Distances are in px of the thumbnail.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    thumbnail, thumbnailFrame, thumbnailPoints, thumbnailCurve, THUMB_WIDTH, THUMB_HEIGHT, THUMB_PAD, CURVE_TOL,
    CURVE_DIGITS,
} from '../src/core/thumbnail.js';
import { SIGNALS, simulate, startSeed, START_SEED } from '../src/core/signals.js';
import { readDataset } from '../src/core/datasets.js';
import {
    bundledSources, buildThumbnails, thumbnailsText, staleThumbnails, STALE_TOL,
} from '../tools/make-thumbnails.mjs';
import { defaultRegion, fitAt, KNOB_DEFAULTS } from '../tools/screen-knobs.mjs';

const DATA_DIR = new URL('../data/', import.meta.url);
const LEFT = THUMB_PAD;
const RIGHT = THUMB_WIDTH - THUMB_PAD;
const TOP = THUMB_PAD;
const BOTTOM = THUMB_HEIGHT - THUMB_PAD;
// a kept corner is a given point rounded to CURVE_DIGITS in x and in y: half a unit each way, along the diagonal
const ROUNDING = Math.SQRT2 * 0.5 * 10 ** -CURVE_DIGITS;
const NEAR = CURVE_TOL + 2 * ROUNDING; // a given point from the polyline, at most (both ends of a piece rounded)

/** The distance from a point to a polyline (x₀, y₀, x₁, y₁, …). */
function distanceTo(line, x, y) {
    let best = Infinity;
    for (let k = 0; k + 3 < line.length; k += 2) {
        const [ax, ay, bx, by] = line.slice(k, k + 4);
        const length2 = (bx - ax) ** 2 + (by - ay) ** 2;
        const t = length2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * (bx - ax) + (y - ay) * (by - ay)) / length2)) : 0;
        best = Math.min(best, Math.hypot(x - ax - t * (bx - ax), y - ay - t * (by - ay)));
    }
    return best;
}

function pairs(flat) {
    const out = [];
    for (let k = 0; k < flat.length; k += 2)
        out.push([flat[k], flat[k + 1]]);
    return out;
}

test('observations go to the pixels of the frame, y down, each pixel once and in order', () => {
    const frame = thumbnailFrame([0, 10], [100, 200]);
    assert.deepEqual(frame, { xl: 0, xr: 10, yl: 100, yr: 200 });
    // the frame's corners are the margin's: the lowest y at the bottom
    assert.deepEqual(thumbnailPoints([0, 10], [100, 200], frame), [LEFT, BOTTOM, RIGHT, TOP]);
    assert.deepEqual(thumbnailPoints([5], [150], frame), [(LEFT + RIGHT) / 2, (TOP + BOTTOM) / 2]);
    // observations that share a pixel are one point; the order is x, then y, whatever the data's
    const x = [10, 0, 0.01, 5, 5, 0];
    const y = [200, 100, 100.1, 200, 100, 200];
    assert.deepEqual(pairs(thumbnailPoints(x, y, frame)),
        [[LEFT, TOP], [LEFT, BOTTOM], [48, TOP], [48, BOTTOM], [RIGHT, TOP]]);
    // many observations: every pixel inside the margin, whole numbers, none twice
    const many = Array.from({ length: 5000 }, (_, i) => i);
    const wave = many.map(i => Math.sin(i / 40) * (1 + i / 5000));
    const points = pairs(thumbnailPoints(many, wave, thumbnailFrame(many, wave)));
    assert.ok(points.length > 200 && points.length < 5000);
    assert.equal(new Set(points.map(p => p.join())).size, points.length);
    for (const [px, py] of points) {
        assert.ok(Number.isInteger(px) && px >= LEFT && px <= RIGHT);
        assert.ok(Number.isInteger(py) && py >= TOP && py <= BOTTOM);
    }
    // every observation is in a point's pixel: none is sampled away
    const frameMany = thumbnailFrame(many, wave);
    const held = new Set(points.map(p => p.join()));
    for (let i = 0; i < many.length; i += 7) {
        const px = Math.round(LEFT + (many[i] - frameMany.xl) / (frameMany.xr - frameMany.xl) * (RIGHT - LEFT));
        const py = Math.round(BOTTOM - (wave[i] - frameMany.yl) / (frameMany.yr - frameMany.yl) * (BOTTOM - TOP));
        assert.ok(held.has(`${px},${py}`), `observation ${i}`);
    }
});

test('a range of no length is drawn in the middle, and no observations are refused', () => {
    const level = thumbnailFrame([1, 2, 3], [7, 7, 7]);
    assert.deepEqual(pairs(thumbnailPoints([1, 2, 3], [7, 7, 7], level)).map(p => p[1]), [36, 36, 36]);
    const one = thumbnailFrame([4], [7]);
    assert.deepEqual(thumbnailPoints([4], [7], one), [48, 36]);
    assert.throws(() => thumbnailFrame([], []), RangeError);
    assert.throws(() => thumbnailFrame([1, 2], [1]), RangeError);
    assert.throws(() => thumbnailCurve([1, 2], [1], level), RangeError);
});

test('a curve is simplified to few corners that stay within the tolerance of every point given', () => {
    const frame = { xl: 0, xr: 1, yl: -1, yr: 1 };
    const gx = Array.from({ length: 2001 }, (_, i) => i / 2000);
    // a straight line is its two ends
    assert.deepEqual(thumbnailCurve(gx, gx.map(t => 2 * t - 1), frame), [LEFT, BOTTOM, RIGHT, TOP]);
    assert.deepEqual(thumbnailCurve([0, 1], [-1, 1], frame), [LEFT, BOTTOM, RIGHT, TOP]);
    assert.deepEqual(thumbnailCurve([0.5], [0], frame), [48, 36]);
    assert.deepEqual(thumbnailCurve([], [], frame), []);
    const shapes = {
        sine: t => Math.sin(4 * Math.PI * t),
        // a jump between two neighbors of the grid, and a spike 3 grid steps wide (0.14 px)
        step: t => (t < 0.4 ? -0.5 : 0.5),
        spike: t => (Math.abs(t - 0.7) < 0.00075 ? 1 : -1),
        steep: t => Math.tanh(400 * (t - 0.5)),
    };
    for (const [name, f] of Object.entries(shapes)) {
        const gy = gx.map(f);
        const curve = thumbnailCurve(gx, gy, frame);
        assert.ok(curve.length / 2 <= 80, `${name}: ${curve.length / 2} corners`);
        assert.deepEqual(curve.slice(0, 2), [LEFT, Number((BOTTOM - (gy[0] + 1) / 2 * (BOTTOM - TOP)).toFixed(1))]);
        assert.equal(curve[curve.length - 2], RIGHT);
        for (const v of curve)
            assert.equal(v, Number(v.toFixed(CURVE_DIGITS)));
        let worst = 0;
        for (let i = 0; i < gx.length; i++) {
            worst = Math.max(worst, distanceTo(curve, LEFT + gx[i] * (RIGHT - LEFT),
                BOTTOM - (gy[i] + 1) / 2 * (BOTTOM - TOP)));
        }
        assert.ok(worst <= NEAR, `${name}: a point given is ${worst.toFixed(3)} px from the curve`);
    }
    // the spike is not lost: the curve reaches the top of the frame
    assert.equal(Math.min(...pairs(thumbnailCurve(gx, gx.map(shapes.spike), frame)).map(p => p[1])), TOP);
    assert.ok(thumbnailCurve(gx, gx.map(shapes.sine), frame).length / 2 >= 20);
});

test('a thumbnail frames the curve with the data, and has no fit without a curve', () => {
    const x = [0, 1, 2];
    const y = [0, 1, 0];
    assert.deepEqual(thumbnail(x, y), { points: [LEFT, BOTTOM, 48, TOP, RIGHT, BOTTOM], fit: null });
    // a curve that goes above the data takes the top, and the data move down
    const t = thumbnail(x, y, { x: [0, 2], y: [2, 2] });
    assert.deepEqual(t.fit, [LEFT, TOP, RIGHT, TOP]);
    assert.deepEqual(t.points, [LEFT, BOTTOM, 48, 36, RIGHT, BOTTOM]);
});

// Regression guard for the picker's data: a data file, a default or the fitter changed and the thumbnails did not.
test('data/thumbnails.json is up to date: every example and signal of the menu, at the app\'s defaults', () => {
    const written = JSON.parse(readFileSync(new URL('thumbnails.json', DATA_DIR), 'utf8'));
    const sources = bundledSources();
    const index = JSON.parse(readFileSync(new URL('index.json', DATA_DIR), 'utf8'));
    assert.deepEqual(sources.map(s => s.key), [...index.map(e => `example:${e.id}`), ...Object.keys(SIGNALS)]);
    const fresh = buildThumbnails(sources);
    assert.deepEqual(staleThumbnails(written, fresh), [], 'run npm run data:thumbnails');
    assert.equal(written.width, THUMB_WIDTH);
    assert.equal(written.height, THUMB_HEIGHT);
    for (const [key, t] of Object.entries(written.thumbnails)) {
        assert.ok(t.fit && t.fit.length >= 4, `${key} has a fit`);
        assert.ok(t.points.length >= 6, `${key} has points`);
        // nothing of the data sets kept on one machine is in the committed file
        assert.ok(!key.startsWith('local:'), key);
    }
    // the text is JSON with a thumbnail per line
    const text = thumbnailsText(fresh);
    assert.deepEqual(JSON.parse(text).thumbnails, JSON.parse(JSON.stringify(fresh)));
    assert.equal(text.split('\n').length, sources.length + 8);
});

test('the Nile\'s thumbnail is its data and its fit at the defaults, mapped by hand', () => {
    const written = JSON.parse(readFileSync(new URL('thumbnails.json', DATA_DIR), 'utf8'));
    const nile = written.thumbnails['example:nile-flow'];
    const d = readDataset(readFileSync(new URL('nile-flow.csv', DATA_DIR), 'utf8'));
    // 100 years, 1871 to 1970, a flow of 456 to 1370: one pixel each, since no two years share a column
    assert.equal(nile.points.length / 2, 100);
    const toX = year => LEFT + (year - 1871) / (1970 - 1871) * (RIGHT - LEFT);
    const toY = flow => BOTTOM - (flow - 456) / (1370 - 456) * (BOTTOM - TOP);
    assert.deepEqual(nile.points.slice(0, 2), [Math.round(toX(d.x[0])), Math.round(toY(d.y[0]))]);
    assert.ok(pairs(nile.points).some(([px, py]) => px === LEFT + 0 && py === Math.round(toY(1120))));
    assert.ok(pairs(nile.points).some(([, py]) => py === TOP) && pairs(nile.points).some(([, py]) => py === BOTTOM));
    const region = defaultRegion(d.x, d.y);
    const g = fitAt(region, KNOB_DEFAULTS, { data: { x: d.x, y: d.y } }).g;
    let worst = 0;
    for (let i = 0; i < g.length; i++)
        worst = Math.max(worst, distanceTo(nile.fit, toX(region.grid[i]), toY(g[i])));
    assert.ok(worst <= NEAR + STALE_TOL, `the fit is ${worst.toFixed(3)} px from the curve written`);
    // the drop near 1898: the curve is higher (a smaller y) at the start than at the end, by a fifth of the frame
    assert.ok(nile.fit[nile.fit.length - 1] - nile.fit[1] > (BOTTOM - TOP) / 5);
});

test('a written file is out of date when its size, sources, pixels or a curve differ, not within the tolerance', () => {
    const fresh = { a: { points: [3, 3, 9, 9], fit: [3, 3, 93, 69] }, b: { points: [3, 3], fit: null, why: 'none' } };
    const file = t => ({ width: THUMB_WIDTH, height: THUMB_HEIGHT, thumbnails: structuredClone(t) });
    assert.deepEqual(staleThumbnails(file(fresh), fresh), []);
    const other = file(fresh);
    other.width = 120;
    assert.match(staleThumbnails(other, fresh)[0], /the size is 120 × 72/);
    assert.match(staleThumbnails(file({ a: fresh.a }), fresh)[0], /the sources/);
    assert.match(staleThumbnails(file({ b: fresh.b, a: fresh.a }), fresh)[0], /the sources/);
    const moved = file(fresh);
    moved.thumbnails.a.points[3] = 10;
    assert.deepEqual(staleThumbnails(moved, fresh), ['a: the observations\' pixels differ']);
    const near = file(fresh);
    near.thumbnails.a.fit = [3, 3 + 0.9 * STALE_TOL, 93, 69];
    assert.deepEqual(staleThumbnails(near, fresh), []);
    const far = file(fresh);
    far.thumbnails.a.fit = [3, 3, 48, 36 + 3 * STALE_TOL, 93, 69];
    assert.match(staleThumbnails(far, fresh)[0], /^a: the fit's curve is \d\.\d\d px from the one written$/);
    const gone = file(fresh);
    gone.thumbnails.a.fit = null;
    assert.deepEqual(staleThumbnails(gone, fresh), ['a: a fit now']);
    const came = file(fresh);
    came.thumbnails.b.fit = [3, 3, 9, 9];
    assert.deepEqual(staleThumbnails(came, fresh), ['b: no fit now (none)']);
});

// how far a draw's true curve strays from the center of the band at the defaults: the largest |f − c|/h
function truthOff(name, seed) {
    const spec = SIGNALS[name];
    const { x, y } = simulate(name, spec.n, spec.sigma, seed);
    const band = defaultRegion(x, y);
    const [lo, hi] = spec.x ?? [0, 1];
    return Math.max(...band.grid.map((gx, j) => Math.abs(spec.f((gx - lo) / (hi - lo)) - band.center[j])
        / band.half[j]));
}

test('the exam pass rates start at a seed of their own, the median of seeds 1 to 12, and their thumbnail too', () => {
    // regression (2026-12-12): at seed 1 the exam's thumbnail showed its most unlucky draw of seeds 1 to 12, the
    // true curve 1.77 half-widths off the band's center (the others 0.76 to 1.47); its own seed is their median by
    // that measure, which no fit enters (the lower of the middle two)
    const SEEDS = 12;
    const off = Array.from({ length: SEEDS }, (_, k) => ({ seed: k + 1, off: truthOff('exam-pass', k + 1) }));
    const sorted = [...off].sort((a, b) => a.off - b.off);
    assert.equal(sorted.at(-1).seed, START_SEED);
    assert.ok(Math.abs(off[0].off - 1.77) < 0.005, `seed 1: ${off[0].off}`);
    assert.equal(startSeed('exam-pass'), sorted[SEEDS / 2 - 1].seed);
    assert.equal(startSeed('exam-pass'), 11);
    // every other signal starts at seed 1, and an example data set has no seed
    assert.deepEqual(Object.keys(SIGNALS).filter(name => startSeed(name) !== START_SEED), ['exam-pass']);
    assert.equal(startSeed('example:nile-flow'), START_SEED);
    // the thumbnail is the draw at that seed: the one the app starts the signal at
    const { x, y } = simulate('exam-pass', SIGNALS['exam-pass'].n, 0, 11);
    const source = bundledSources().find(s => s.key === 'exam-pass');
    assert.deepEqual([source.x, source.y], [x, y]);
});
