// Writes data/thumbnails.json: every example and every signal of the app's menu as a small picture, its
// observations and the fit at the app's defaults, in the pixels of the picture (src/core/thumbnail.js), for a
// picker that shows them all at once. One file, so that the picker asks for it once and neither reads forty data
// files nor fits them when it opens. A thumbnail is what choosing its data set shows first: the data as bundled,
// a signal at its own n and σ and the seed the app starts at, and the fit at KNOB_DEFAULTS in the region at the
// defaults, as the targets' tools make it.
//
// The file is keyed by the app's names for its sources (example:<id>, a signal's key). It goes stale when a data
// file, a default or the fitter changes: npm test fails then (test/thumbnail.test.js), and this writes it again.
// The observations' pixels are compared exactly and the curve within STALE_TOL, since a fit is iterated and its
// last digits may differ between machines.
//
// The data sets in localdata/ get theirs in localdata/thumbnails.json, keyed local:<id>, which git ignores with
// the rest of that directory; nothing about them is in the committed file.
//
// Usage: node tools/make-thumbnails.mjs [--check]   (--check: exit 1 if data/thumbnails.json is out of date,
//        write nothing)

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { readDataset } from '../src/core/datasets.js';
import { simulate, SIGNALS } from '../src/core/signals.js';
import { thumbnail, THUMB_WIDTH, THUMB_HEIGHT, CURVE_TOL, THUMB_SEED } from '../src/core/thumbnail.js';
import { defaultRegion, fitAt, KNOB_DEFAULTS } from './screen-knobs.mjs';
import { loadLocalDataSets } from './targets.mjs';

const DATA_DIR = new URL('../data/', import.meta.url);
const LOCAL_DIR = new URL('../localdata/', import.meta.url);
const FILE = 'thumbnails.json';
const EXAMPLE_PREFIX = 'example:'; // as in the app's links
export { THUMB_SEED }; // src/core/thumbnail.js has it, for the app's picker, which draws a signal's points at it
export const STALE_TOL = 2 * CURVE_TOL; // px: a written curve this near a fresh one is the same curve (two
// simplifications of one curve are within CURVE_TOL and a rounding of it each, 0.39 px together)
const ABOUT = 'points: the pixels that hold an observation, each once, x then y; fit: the fit at the app\'s '
    + 'defaults as a polyline, x then y, or null without one (why); px from the top left, y down. Written by '
    + 'tools/make-thumbnails.mjs (npm run data:thumbnails); see src/core/thumbnail.js';

/**
 * The bundled sources of the app's menu, in its order: the examples of data/index.json, then the signals.
 *
 * @returns {{key: string, x: Float64Array, y: Float64Array}[]}  key: example:<id> or a signal's key
 */
export function bundledSources() {
    const sources = [];
    for (const entry of JSON.parse(readFileSync(new URL('index.json', DATA_DIR), 'utf8'))) {
        const d = readDataset(readFileSync(new URL(entry.file, DATA_DIR), 'utf8'));
        if (d.errors.length)
            throw new Error(`${entry.id}: ${d.errors.join('; ')}`);
        sources.push({ key: `${EXAMPLE_PREFIX}${entry.id}`, x: d.x, y: d.y });
    }
    for (const [name, signal] of Object.entries(SIGNALS)) {
        const sim = simulate(name, signal.n, signal.sigma, THUMB_SEED);
        sources.push({ key: name, x: sim.x, y: sim.y });
    }
    return sources;
}

/**
 * A data set's thumbnail with the fit at the app's defaults. Where no region can be made (a RangeError: no
 * spread to make a band from), the observations alone, with why.
 *
 * @param {Float64Array} x  sorted
 * @param {Float64Array} y
 * @returns {{points: number[], fit: number[]|null, why?: string}}
 */
export function thumbnailAtDefaults(x, y) {
    let curve;
    try {
        const region = defaultRegion(x, y);
        curve = { x: region.grid, y: fitAt(region, KNOB_DEFAULTS, { data: { x, y } }).g };
    }
    catch (e) {
        if (!(e instanceof RangeError))
            throw e;
        return { ...thumbnail(x, y), why: e.message };
    }
    return thumbnail(x, y, curve);
}

/**
 * @param {{key: string, x: Float64Array, y: Float64Array}[]} sources
 * @returns {Record<string, ReturnType<typeof thumbnailAtDefaults>>}  by key, in the sources' order
 */
export function buildThumbnails(sources) {
    return Object.fromEntries(sources.map(({ key, x, y }) => [key, thumbnailAtDefaults(x, y)]));
}

/**
 * The file's text: JSON, a thumbnail per line, so that a change to one data set is one line of a diff.
 *
 * @param {Record<string, object>} thumbnails
 * @returns {string}
 */
export function thumbnailsText(thumbnails) {
    const lines = Object.entries(thumbnails).map(([key, t]) => `${JSON.stringify(key)}: ${JSON.stringify(t)}`);
    return `{\n"about": ${JSON.stringify(ABOUT)},\n"width": ${THUMB_WIDTH},\n"height": ${THUMB_HEIGHT},\n`
        + `"thumbnails": {\n${lines.join(',\n')}\n}\n}\n`;
}

/** The distance from a point to a polyline (x₀, y₀, x₁, y₁, …), px. */
function distanceTo(line, x, y) {
    let best = Math.hypot(x - line[0], y - line[1]);
    for (let k = 2; k < line.length; k += 2) {
        const ax = line[k - 2];
        const ay = line[k - 1];
        const dx = line[k] - ax;
        const dy = line[k + 1] - ay;
        const length2 = dx * dx + dy * dy;
        const t = length2 > 0 ? Math.min(1, Math.max(0, ((x - ax) * dx + (y - ay) * dy) / length2)) : 0;
        best = Math.min(best, Math.hypot(x - ax - t * dx, y - ay - t * dy));
    }
    return best;
}

/** The largest distance from a polyline's corners to another polyline, px. */
function farthest(from, to) {
    let worst = 0;
    for (let k = 0; k < from.length; k += 2)
        worst = Math.max(worst, distanceTo(to, from[k], from[k + 1]));
    return worst;
}

/**
 * How a written file differs from fresh thumbnails: the size, the sources, a data set's pixels (exactly) and its
 * curve (the corners of each within STALE_TOL of the other; O(corners²), a few dozen each).
 *
 * @param {{width: number, height: number, thumbnails: Record<string, object>}} written  the file, parsed
 * @param {Record<string, object>} fresh  buildThumbnails'
 * @returns {string[]}  what is out of date, a line each; empty when nothing is
 */
export function staleThumbnails(written, fresh) {
    const stale = [];
    if (written.width !== THUMB_WIDTH || written.height !== THUMB_HEIGHT)
        stale.push(`the size is ${written.width} × ${written.height}, not ${THUMB_WIDTH} × ${THUMB_HEIGHT}`);
    const keys = Object.keys(fresh);
    if (JSON.stringify(Object.keys(written.thumbnails)) !== JSON.stringify(keys))
        stale.push('the sources, or their order, are not the menu\'s');
    for (const key of keys) {
        const was = written.thumbnails[key];
        const now = fresh[key];
        if (!was)
            continue;
        if (JSON.stringify(was.points) !== JSON.stringify(now.points))
            stale.push(`${key}: the observations' pixels differ`);
        else if ((was.fit === null) !== (now.fit === null))
            stale.push(`${key}: ${now.fit === null ? `no fit now (${now.why})` : 'a fit now'}`);
        else if (now.fit !== null) {
            const apart = Math.max(farthest(was.fit, now.fit), farthest(now.fit, was.fit));
            if (apart > STALE_TOL)
                stale.push(`${key}: the fit's curve is ${apart.toFixed(2)} px from the one written`);
        }
    }
    return stale;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const url = new URL(FILE, DATA_DIR);
    const fresh = buildThumbnails(bundledSources());
    if (process.argv.includes('--check')) {
        const stale = existsSync(url) ? staleThumbnails(JSON.parse(readFileSync(url, 'utf8')), fresh)
            : ['there is no file'];
        if (stale.length) {
            console.error(`data/${FILE} is out of date: run npm run data:thumbnails\n${stale.join('\n')}`);
            process.exit(1);
        }
        console.log(`data/${FILE} is up to date (${Object.keys(fresh).length} thumbnails)`);
    }
    else {
        const text = thumbnailsText(fresh);
        writeFileSync(url, text);
        const without = Object.entries(fresh).filter(([, t]) => t.fit === null);
        console.log(`wrote data/${FILE}: ${Object.keys(fresh).length} thumbnails of ${THUMB_WIDTH} × ${THUMB_HEIGHT} `
            + `px, ${(Buffer.byteLength(text) / 1024).toFixed(1)} KB`
            + (without.length ? `; without a fit: ${without.map(([key, t]) => `${key} (${t.why})`).join(', ')}` : ''));
        const local = loadLocalDataSets({ data: null }, LOCAL_DIR).sets;
        if (local.length) {
            const thumbnails = buildThumbnails(local.map(({ id, x, y }) => ({ key: id, x, y })));
            writeFileSync(new URL(FILE, LOCAL_DIR), thumbnailsText(thumbnails));
            console.log(`wrote localdata/${FILE}: ${local.length} thumbnails (this machine only)`);
        }
    }
}
