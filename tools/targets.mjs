// Targets: what a good fit shows on each data set, written down so that settings can be scored against it.
//
// A target (targets/<id>.json) is a list of features, each a statement about the fitted curve on one stretch of
// x, with a weight: see src/core/targets.js, which reads curves and scores fits against targets. Here are the
// files, their drafting and the command line.
//
// Drafts are prefilled from the fit at the app's defaults, so a draft scores 0 at the defaults by construction
// and says nothing until it is corrected: a target counts as a judgment only once its "reviewed" is true. Drafting
// never overwrites a reviewed target.
//
// Usage: node tools/targets.mjs draft [--data nile-flow,step] [--force]
//        node tools/targets.mjs score [--data nile-flow,step] [--reviewed]
//   draft: write targets/<id>.json for data sets without one (--force: also replace targets not yet reviewed),
//       and targets/index.json, the list of ids the app reads;
//   score: the fit at the app's defaults against each target (--reviewed: reviewed targets only).

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { SIGNALS } from '../src/core/signals.js';
import { loadDataSets, defaultRegion, fitAt, signature, KNOB_DEFAULTS } from './screen-knobs.mjs';
import {
    curveTurns, levelRuns, valueAt, median, scoreTarget, formatTarget, TURN_RISE, CHANGE_RISE,
} from '../src/core/targets.js';

export * from '../src/core/targets.js';

// Drafting.
const MIN_FLAT = 0.05; // level stretches shorter than this, once pulled in, are not drafted as flat
const MIN_SECTION = 0.02; // nor are rising or falling stretches shorter than this
const DRAFT_MARGIN = 0.02; // a drafted flat stretch is pulled in by this at each end, so a step may shift a little
const TURN_WINDOW = 0.05; // a drafted turn may sit this far to either side of where the default fit has it
const ROUND_DIGITS = 3; // x values are written to this many significant digits of the x range
const BENDS_WEIGHT = 0.25; // drafted weight of the bend count: tidiness, well below any feature of the curve
const TARGET_DIR = new URL('../targets/', import.meta.url);
const TARGET_INDEX = 'index.json'; // in TARGET_DIR; also written by tools/serve.py when the app saves a target
const APP_URL = 'http://localhost:8002/';

/**
 * A draft target from a fit: what that fit shows, loosened a little so a nearby fit shows it too. It is a
 * description of the fit it came from, not a judgment, until someone reviews it. Every feature gets weight 1 but
 * the bend count (BENDS_WEIGHT), which allows any number up to the fit's own.
 *
 * @param {string} id
 * @param {{grid: Float64Array, half: Float64Array}} region
 * @param {ReturnType<typeof fitAt>} fit
 * @returns {object}  a target (see the top of the file), reviewed: false
 */
export function draftTarget(id, region, fit) {
    const { grid } = region;
    const s = median(region.half);
    const x0 = grid[0];
    const x1 = grid[grid.length - 1];
    const range = x1 - x0;
    const unit = 10 ** (Math.floor(Math.log10(range)) - ROUND_DIGITS + 1);
    const round = x => Number((Math.round(x / unit) * unit).toPrecision(12));
    const inside = x => Math.min(Math.max(x, x0), x1);
    const features = [];
    const runs = [];
    for (const run of levelRuns(grid, fit.g, s)) {
        // the ends of the x range stay where they are: there is no step beyond them to make room for
        const from = run.from === 0 ? x0 : round(grid[run.from] + DRAFT_MARGIN * range);
        const to = run.to === grid.length - 1 ? x1 : round(grid[run.to] - DRAFT_MARGIN * range);
        if (to - from >= MIN_FLAT * range) {
            features.push({ kind: 'flat', from, to, weight: 1 });
            runs.push(run);
        }
    }
    const turns = curveTurns(fit.g, TURN_RISE * s);
    turns.forEach((t, k) => {
        // a turn on a drafted flat stretch is the edge of a level top or bottom: the stretch and the rise and fall
        // beside it say so already
        if (runs.some(run => t.index >= run.from && t.index <= run.to))
            return;
        const from = inside(round(grid[t.index] - TURN_WINDOW * range));
        const to = inside(round(grid[t.index] + TURN_WINDOW * range));
        // its local area: as far as the turns on either side of it (turns alternate, so those are of the other
        // kind), or the end of the x range, and at least the stretch
        const before = k > 0 ? grid[turns[k - 1].index] : x0;
        const after = k < turns.length - 1 ? grid[turns[k + 1].index] : x1;
        features.push({ kind: t.kind, from, to, area: [Math.min(inside(round(before)), from),
            Math.max(inside(round(after)), to)], weight: 1 });
    });
    // what lies between the flat stretches and the turns' windows rises or falls: there is no turn there
    const taken = features.map(f => [f.from, f.to]).sort((a, b) => a[0] - b[0]);
    let from = x0;
    for (const [start, end] of [...taken, [x1, x1]]) {
        if (start - from >= MIN_SECTION * range) {
            const rise = valueAt(grid, fit.g, start) - valueAt(grid, fit.g, from);
            if (Math.abs(rise) > CHANGE_RISE * s)
                features.push({ kind: rise > 0 ? 'up' : 'down', from, to: start, weight: 1 });
        }
        from = Math.max(from, end);
    }
    features.sort((a, b) => a.from - b.from || a.to - b.to);
    features.push({ kind: 'bends', from: x0, to: x1, count: [0, fit.bends], weight: BENDS_WEIGHT });
    const source = SIGNALS[id] ? id : `example:${id}`;
    return {
        id,
        reviewed: false,
        note: '',
        view: `${APP_URL}#source=${encodeURIComponent(source)}`,
        draftedFrom: `the fit at the app's defaults: ${signature(fit)} (bends·extremes·inflections·steps)`,
        features,
    };
}
/** The file of a data set's target. */
export function targetUrl(id) {
    return new URL(`${id}.json`, TARGET_DIR);
}

/**
 * A data set's target, or null without one.
 *
 * @param {string} id
 * @returns {object|null}
 */
export function readTarget(id) {
    const url = targetUrl(id);
    if (!existsSync(url))
        return null;
    return JSON.parse(readFileSync(url, 'utf8'));
}

/** The ids with a target, as targets/index.json lists them for the app (which must not ask for a missing file). */
export function targetIndex() {
    const ids = readdirSync(TARGET_DIR).filter(name => name.endsWith('.json') && name !== TARGET_INDEX)
        .map(name => name.slice(0, -'.json'.length)).sort();
    return JSON.stringify(ids, null, 4) + '\n';
}

function parseArgs(argv) {
    const opts = { command: argv[0], data: null, seeds: [1], force: false, reviewed: false };
    if (opts.command !== 'draft' && opts.command !== 'score')
        throw new Error('usage: node tools/targets.mjs draft|score [--data ids] [--force] [--reviewed]');
    for (let i = 1; i < argv.length; i++) {
        if (argv[i] === '--data')
            opts.data = new Set(argv[++i].split(','));
        else if (argv[i] === '--force')
            opts.force = true;
        else if (argv[i] === '--reviewed')
            opts.reviewed = true;
        else
            throw new Error(`unknown argument ${argv[i]}`);
    }
    return opts;
}

/** A target's features on one line, for reading the drafts without opening the files. */
function summarize(target) {
    return target.features.map(f => (f.kind === 'bends' ? `bends ≤ ${f.count[1]}` : `${f.kind} ${f.from}–${f.to}`))
        .join('; ');
}

function draft(opts) {
    mkdirSync(TARGET_DIR, { recursive: true });
    const kept = [];
    for (const { id, x, y } of loadDataSets(opts)) {
        const existing = readTarget(id);
        if (existing && (existing.reviewed || !opts.force)) {
            kept.push(`${id}${existing.reviewed ? ' (reviewed)' : ''}`);
            continue;
        }
        const region = defaultRegion(x, y);
        const fit = fitAt(region, KNOB_DEFAULTS);
        const target = draftTarget(id, region, fit);
        // a draft must describe the fit it came from; if it does not, the drafting rules and the scoring disagree
        const check = scoreTarget(target, region, fit);
        if (check.total > 0)
            throw new Error(`${id}: its own draft scores ${check.total}: ${check.items[0].statement}`);
        writeFileSync(targetUrl(id), formatTarget(target));
        console.log(`${id.padEnd(32)}${summarize(target)}`);
    }
    writeFileSync(new URL(TARGET_INDEX, TARGET_DIR), targetIndex());
    if (kept.length)
        console.log(`\nkept as they are: ${kept.join(', ')}`);
}

function score(opts) {
    let total = 0;
    let scored = 0;
    const missing = [];
    for (const { id, x, y } of loadDataSets(opts)) {
        const target = readTarget(id);
        if (!target) {
            missing.push(id);
            continue;
        }
        if (opts.reviewed && !target.reviewed)
            continue;
        const region = defaultRegion(x, y);
        const fit = fitAt(region, KNOB_DEFAULTS);
        const result = scoreTarget(target, region, fit);
        total += result.total;
        scored++;
        console.log(`${id.padEnd(32)}${(target.reviewed ? 'reviewed' : 'draft').padEnd(10)}`
            + `${signature(fit).padEnd(10)}${result.total.toFixed(2).padStart(6)}`
            + `${fit.leaves ? '  leaves the region' : ''}`);
        for (const item of result.items)
            console.log(`    ${item.penalty.toFixed(2).padStart(6)}  ${item.statement}`);
    }
    console.log(`\n${scored} targets at the app's defaults: total ${total.toFixed(2)}`
        + (scored ? `, mean ${(total / scored).toFixed(2)}` : ''));
    if (missing.length)
        console.log(`no target: ${missing.join(', ')}`);
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    if (opts.command === 'draft')
        draft(opts);
    else
        score(opts);
}

if (import.meta.url === `file://${process.argv[1]}`)
    main();
