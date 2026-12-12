// Targets: what a good fit shows on each data set, written down so that settings can be scored against it.
//
// A target (targets/<id>.json) is a list of features, each a statement about the fitted curve on one stretch of
// x, with a weight: see src/core/targets.js, which reads curves and scores fits against targets. Here are the
// files, their drafting and the command line.
//
// Drafts are prefilled from the fit under shaped bends at the app's defaults (DRAFT_KNOBS), so a draft scores 0
// there by construction and says nothing until it is corrected: a target counts as a judgment only once its
// "reviewed" is true. Drafting never overwrites a reviewed target.
//
// The data sets in localdata/ (this machine only, ignored by git) have targets too, kept beside them in
// localdata/targets/ so that nothing about unpublished data is committed. Here such a data set is local:<id>, as
// in the app's links, and its file's own id is the bare one. Scoring leaves them out, so that a score can be
// made again from the repository alone, unless they are asked for: --with-local, or a local:<id> in --data, for a
// check on this machine, whose number says that it has them. Drafting includes them (--no-local leaves them
// out): a data set staged there needs its target. See wantsLocalData.
//
// Usage: node tools/targets.mjs draft [--data nile-flow,step,local:x] [--force] [--no-local]
//        node tools/targets.mjs score [--data nile-flow,step] [--reviewed] [--seeds 1,2,3] [--set logRatio=-2.3]
//            [--with-local] [--own-n]
//   draft: write targets/<id>.json for data sets without one (--force: also replace targets not yet reviewed),
//       and targets/index.json, the list of ids the app reads; the same in localdata/targets/ for local data;
//   score: the fit at the app's defaults against each target, each data set 0 to 1 (scoreTarget), and the mean
//       and the worst over the reviewed targets, which is what a search over the settings minimizes: the drafts
//       describe the fit at the defaults, so they would hold any search there, and are shown apart.
//       --reviewed: reviewed targets only; --seeds: seeds of the simulated signals, a signal's score being its
//       mean over them; --set: settings to score in place of the defaults (KNOB_DEFAULTS' names), with the
//       defaults' scores beside them. Each data set's bending share is printed beside its score (how much of the
//       phase-1 fit's bending the fit keeps, core/targets.js bendingShare): it is not part of the score, and
//       the mean score is printed with --bending-weight (default BENDING_WEIGHT) times the mean bending share
//       on top, what a search minimizes.

import { readFileSync, writeFileSync, existsSync, mkdirSync, readdirSync } from 'node:fs';
import { SIGNALS } from '../src/core/signals.js';
import { readDataset, datasetId } from '../src/core/datasets.js';
import {
    loadDataSets, defaultRegion, regionAt, regionKey, isYardstick, fitAt, signature, knobApplies, KNOB_DEFAULTS,
    KNOB_VALUES,
} from './screen-knobs.mjs';
import {
    curveTurns, levelRuns, valueAt, median, scoreTarget, combineScores, formatTarget, frameHeight, bendingShare,
    yardstickRegion, TURN_RISE, CHANGE_RISE,
} from '../src/core/targets.js';

export * from '../src/core/targets.js';

// The weight of the bending share in what a search minimizes, unless --bending-weight gives another: the mean
// score + this × the mean bending share. Scores are 0 to 1 and so, about, is the share. On the 39 reviewed targets
// of 2026-12-06 a weight near 0.05 only broke ties between settings that scored alike, and from 0.25 to 0.45 the
// bending outweighed what the best settings of a covering array gained on the targets; 0.2 is just below that.
export const BENDING_WEIGHT = 0.2;
// The bending share a fit that failed counts as in a data set's and a setting's mean: as much as the phase-1 fit,
// as its score is 1. A number, so that the means stay numbers; the run's own cells are empty.
const FAILED_BENDING = 1;
// Regions kept per data set and seed, by their knobs (regionKey), beside the one at the defaults: a region takes
// some 7 times a fit's time, and a search comes back to the same few. The oldest goes first.
const REGION_CACHE = 32;

// Drafting.
const MIN_FLAT = 0.05; // level stretches shorter than this, once pulled in, are not drafted as flat
const MIN_SECTION = 0.02; // nor are rising or falling stretches shorter than this
const DRAFT_MARGIN = 0.02; // a drafted flat stretch is pulled in by this at each end, so a step may shift a little
const TURN_WINDOW = 0.05; // a drafted turn may sit this far to either side of where the default fit has it
const ROUND_DIGITS = 3; // x values are written to this many significant digits of the x range
const BENDS_WEIGHT = 0.25; // drafted weight of the bend count: tidiness, well below any feature of the curve
const TARGET_DIR = new URL('../targets/', import.meta.url);
const TARGET_INDEX = 'index.json'; // in TARGET_DIR; also written by tools/serve.py when the app saves a target
const LOCAL_DIR = new URL('../localdata/', import.meta.url); // data sets of this machine only (CSV files)
const LOCAL_TARGETS = 'targets/'; // in LOCAL_DIR: their targets, ignored by git with them
const LOCAL_TARGET_DIR = new URL(LOCAL_TARGETS, LOCAL_DIR);
export const LOCAL_PREFIX = 'local:'; // a local data set's id here and its source in the app's links
const APP_URL = 'http://localhost:8002/';
const SEED_MARK = '#'; // loadDataSets names a signal at one of several seeds step#2
const SCORE_DIGITS = 3; // decimals of a score, which is 0 to 1
// The setting a draft is made from: the defaults, under shaped bends. They were the default penalty until
// 2026-12-07; a draft is still made from their fit, whose pieces are exactly straight and level and whose bends
// are counted, which a draft's bend count needs. Under leveled differences, the default since, a fit is smooth
// and counts nothing.
export const DRAFT_KNOBS = Object.freeze({ ...KNOB_DEFAULTS, penalty: 'shaped' });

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
    const local = id.startsWith(LOCAL_PREFIX);
    const source = local || SIGNALS[id] ? id : `example:${id}`;
    return {
        id: local ? id.slice(LOCAL_PREFIX.length) : id,
        reviewed: false,
        note: '',
        view: `${APP_URL}#source=${encodeURIComponent(source)}`,
        draftedFrom: `the fit under shaped bends at the app's defaults: ${signature(fit)} `
            + '(bends·extremes·inflections·steps)',
        features,
    };
}
/**
 * The file of a data set's target: in targets/, or for local:<id> in the targets/ of the local data's directory.
 *
 * @param {string} id
 * @param {URL} [localDir]  localdata/
 * @returns {URL}
 */
export function targetUrl(id, localDir = LOCAL_DIR) {
    if (id.startsWith(LOCAL_PREFIX))
        return new URL(`${LOCAL_TARGETS}${id.slice(LOCAL_PREFIX.length)}.json`, localDir);
    return new URL(`${id}.json`, TARGET_DIR);
}

/**
 * The data sets in a directory of local CSV files, as loadDataSets gives the bundled ones, each named local:<id>.
 * A file the app would not list (its name, or its contents) is left out and named in skipped, with why.
 *
 * @param {{data: Set<string>|null}} opts  data: the names wanted (local:<id>), or null for all
 * @param {URL} [dir]  localdata/
 * @returns {{sets: {id: string, x: Float64Array, y: Float64Array}[], skipped: string[]}}
 */
export function loadLocalDataSets(opts, dir = LOCAL_DIR) {
    const sets = [];
    const skipped = [];
    if (!existsSync(dir))
        return { sets, skipped };
    for (const file of readdirSync(dir).filter(name => name.endsWith('.csv')).sort()) {
        const bare = datasetId(file);
        const id = `${LOCAL_PREFIX}${bare}`;
        if (bare !== null && opts.data && !opts.data.has(id))
            continue;
        if (bare === null) {
            skipped.push(`${file}: the name must be lower-case letters, digits and hyphens, ending in .csv`);
            continue;
        }
        const d = readDataset(readFileSync(new URL(file, dir), 'utf8'));
        if (d.errors.length)
            skipped.push(`${file}: ${d.errors.join('; ')}`);
        else
            sets.push({ id, x: d.x, y: d.y });
    }
    return { sets, skipped };
}

/**
 * A data set's target, or null without one.
 *
 * @param {string} id
 * @param {URL} [localDir]  localdata/, for local:<id>
 * @returns {object|null}
 */
export function readTarget(id, localDir) {
    const url = targetUrl(id, localDir);
    if (!existsSync(url))
        return null;
    return JSON.parse(readFileSync(url, 'utf8'));
}

/**
 * The ids with a target, as targets/index.json lists them for the app (which must not ask for a missing file).
 *
 * @param {URL} [dir]  targets/, or localdata/targets/ for the local data sets' (bare ids)
 */
export function targetIndex(dir = TARGET_DIR) {
    const ids = readdirSync(dir).filter(name => name.endsWith('.json') && name !== TARGET_INDEX)
        .map(name => name.slice(0, -'.json'.length)).sort();
    return JSON.stringify(ids, null, 4) + '\n';
}

/**
 * Whether a run includes the data sets in localdata/. Scoring, the search and the scoring of a design leave them
 * out unless asked, so that their numbers can be made again from the repository alone; asked is --with-local, or
 * a local:<id> named in --data. Drafting takes them unless told not to (fallback).
 *
 * @param {boolean|null} flag  true for --with-local, false for --no-local, null with neither
 * @param {Set<string>|null} data  the names of --data, or null for all
 * @param {boolean} [fallback]  with no flag and no local name
 * @returns {boolean}
 */
export function wantsLocalData(flag, data, fallback = false) {
    const named = [...(data ?? [])].filter(id => id.startsWith(LOCAL_PREFIX));
    if (flag === false && named.length > 0)
        throw new Error(`--no-local with ${named.join(', ')} in --data: one or the other`);
    return flag ?? (named.length > 0 || fallback);
}

/**
 * The command line's options.
 *
 * @param {string[]} argv  the arguments after the script's name: the command (draft or score), then its options
 * @returns {object}  localData: whether the data sets of localdata/ are taken (wantsLocalData)
 */
export function parseArgs(argv) {
    const opts = { command: argv[0], data: null, seeds: [1], force: false, reviewed: false, set: null,
        localData: null, sizes: true, bendingWeight: BENDING_WEIGHT };
    if (opts.command !== 'draft' && opts.command !== 'score') {
        throw new Error('usage: node tools/targets.mjs draft|score [--data ids] [--force] [--reviewed] '
            + '[--seeds 1,2,3] [--set knob=value,...] [--bending-weight w] [--with-local] [--no-local] '
            + '[--own-n]');
    }
    for (let i = 1; i < argv.length; i++) {
        if (argv[i] === '--data')
            opts.data = new Set(argv[++i].split(','));
        else if (argv[i] === '--force')
            opts.force = true;
        else if (argv[i] === '--no-local')
            opts.localData = false;
        else if (argv[i] === '--with-local')
            opts.localData = true;
        else if (argv[i] === '--own-n')
            opts.sizes = false;
        else if (argv[i] === '--reviewed')
            opts.reviewed = true;
        else if (argv[i] === '--seeds')
            opts.seeds = argv[++i].split(',').map(Number);
        else if (argv[i] === '--set')
            opts.set = parseSettings(argv[++i]);
        else if (argv[i] === '--bending-weight')
            opts.bendingWeight = parseBendingWeight(argv[++i]);
        else
            throw new Error(`unknown argument ${argv[i]}`);
    }
    opts.localData = wantsLocalData(opts.localData, opts.data, opts.command === 'draft');
    return opts;
}

/**
 * logRatio=-2.3,flat=0.2,penalty=sparse as an object, each name one of KNOB_DEFAULTS'. A knob that is a number
 * takes any number, Infinity too (a rounding limit that does not limit), so what formatSettings writes can be
 * read back; a knob that is a name (penalty, lambdaMode) takes one of its grid's.
 *
 * @param {string} text
 * @returns {Partial<typeof KNOB_DEFAULTS>}
 */
export function parseSettings(text) {
    const settings = {};
    for (const part of text.split(',')) {
        const [name, value] = part.split('=');
        if (!(name in KNOB_DEFAULTS) || value === undefined || value === '')
            throw new Error(`--set ${part}: name=value, the name one of ${Object.keys(KNOB_DEFAULTS).join(', ')}`);
        if (typeof KNOB_DEFAULTS[name] === 'string') {
            if (!KNOB_VALUES[name].includes(value))
                throw new Error(`--set ${part}: ${name} is one of ${KNOB_VALUES[name].join(', ')}`);
            settings[name] = value;
        }
        else if (Number.isNaN(Number(value)))
            throw new Error(`--set ${part}: ${name} is a number`);
        else
            settings[name] = Number(value);
    }
    return settings;
}

/**
 * Settings as --set reads them: the knobs that differ from the defaults ('' when none does).
 *
 * @param {typeof KNOB_DEFAULTS} knobs
 * @returns {string}
 */
export function formatSettings(knobs) {
    return Object.keys(KNOB_DEFAULTS).filter(name => knobs[name] !== KNOB_DEFAULTS[name])
        .map(name => `${name}=${knobs[name]}`).join(',');
}

/**
 * What to say of the knobs a --set or an --add names that do not act at its setting ('' when all do): the default
 * penalty is leveled differences, so shaped bends' knobs, a/ε and the share toward flat named without their
 * penalty move nothing, and the setting scored would be the defaults' without a word. So would a region's own
 * knob named without its region (a covariance in the bootstrap band, a choice of λ under Aₙ).
 *
 * @param {Partial<typeof KNOB_DEFAULTS>} set  the knobs named
 * @returns {string}
 */
export function inertNote(set) {
    const knobs = { ...KNOB_DEFAULTS, ...set };
    const idle = Object.keys(set).filter(name => !knobApplies(name, knobs));
    if (idle.length === 0)
        return '';
    return `${idle.join(', ')} ${idle.length === 1 ? 'does' : 'do'} not act at this setting (penalty `
        + `${knobs.penalty}, region ${knobs.region}, lambdaMode ${knobs.lambdaMode}): the fit is as without `
        + `${idle.length === 1 ? 'it' : 'them'}`;
}

/** A target's features on one line, for reading the drafts without opening the files. */
function summarize(target) {
    return target.features.map(f => (f.kind === 'bends' ? `bends ≤ ${f.count[1]}` : `${f.kind} ${f.from}–${f.to}`))
        .join('; ');
}

function draft(opts) {
    mkdirSync(TARGET_DIR, { recursive: true });
    const kept = [];
    const local = opts.localData ? loadLocalDataSets(opts) : { sets: [], skipped: [] };
    if (local.sets.length)
        mkdirSync(LOCAL_TARGET_DIR, { recursive: true });
    for (const { id, x, y } of [...loadDataSets({ ...opts, seeds: [1], sizes: false }), ...local.sets]) {
        const existing = readTarget(id);
        if (existing && (existing.reviewed || !opts.force)) {
            kept.push(`${id}${existing.reviewed ? ' (reviewed)' : ''}`);
            continue;
        }
        const region = defaultRegion(x, y);
        const fit = fitAt(region, DRAFT_KNOBS);
        // a draft's heights are in the yardstick's half-widths, as its scores are
        const yardstick = isYardstick(KNOB_DEFAULTS) ? region : yardstickRegion(x, y);
        const target = draftTarget(id, yardstick, fit);
        // a draft must describe the fit it came from; if it does not, the drafting rules and the scoring disagree
        const check = scoreTarget(target, yardstick, fit, frameHeight(y));
        if (check.total > 0)
            throw new Error(`${id}: its own draft scores ${check.total}: ${check.items[0].statement}`);
        writeFileSync(targetUrl(id), formatTarget(target));
        console.log(`${id.padEnd(32)}${summarize(target)}`);
    }
    writeFileSync(new URL(TARGET_INDEX, TARGET_DIR), targetIndex());
    if (existsSync(LOCAL_TARGET_DIR))
        writeFileSync(new URL(TARGET_INDEX, LOCAL_TARGET_DIR), targetIndex(LOCAL_TARGET_DIR));
    if (kept.length)
        console.log(`\nkept as they are: ${kept.join(', ')}`);
    for (const why of local.skipped)
        console.log(`localdata/${why}`);
}

/**
 * The data sets that have a target, each with its data and its region at the app's defaults: the part of scoring
 * that does not depend on the settings, done once so that many settings can be scored (scoreSettings). A
 * simulated signal has one region per seed, all judged by the signal's one target. Beside the region at the
 * defaults, each has the yardstick every fit is measured with, whatever region it was made in (scoreSettings;
 * core/targets.js YARDSTICK): one region when the defaults' is the yardstick.
 *
 * @param {{data: Set<string>|null, seeds: number[], reviewed?: boolean, localData?: boolean, localDir?: URL}} opts
 *     reviewed: reviewed targets only; localData: the local data sets too (local:<id>), from localDir (localdata/)
 * @returns {{sets: {id: string, target: object, runs: {label: string, x: Float64Array, y: Float64Array,
 *     region: object, yardstick: object, height: number}[]}[], missing: string[]}}  a run's x and y: its data,
 *     for the regions at other settings; region: at the defaults; yardstick: what its fits are scored in;
 *     height: the data's y range (frameHeight), the frame of a sharpest bend. runs: one per seed of a signal
 *     (label: the seed, '' with one seed or for an example); missing: data sets without a target
 */
export function prepareTargets(opts) {
    const byId = new Map();
    const missing = new Set();
    const local = opts.localData ? loadLocalDataSets(opts, opts.localDir) : { sets: [] };
    for (const { id: name, x, y } of [...loadDataSets(opts), ...local.sets]) {
        const [id, seed = ''] = name.split(SEED_MARK);
        if (missing.has(id))
            continue;
        if (!byId.has(id)) {
            const target = readTarget(id, opts.localDir);
            if (!target) {
                missing.add(id);
                continue;
            }
            byId.set(id, { id, target, runs: [] });
        }
        const set = byId.get(id);
        if (opts.reviewed && !set.target.reviewed)
            continue;
        const yardstick = yardstickRegion(x, y);
        const region = isYardstick(KNOB_DEFAULTS) ? yardstick : defaultRegion(x, y);
        set.runs.push({ label: seed, x, y, region, yardstick, height: frameHeight(y) });
    }
    return { sets: [...byId.values()].filter(set => set.runs.length > 0), missing: [...missing] };
}

/**
 * A run's region at a setting: the one at the defaults, or one made for the setting's region knobs and kept with
 * the run (REGION_CACHE of them), reduced to what a fit and its scoring read. A region that cannot be made
 * (RangeError: no spread to make a band from) is kept as that, and thrown again each time it is asked for.
 *
 * @param {ReturnType<typeof prepareTargets>['sets'][0]['runs'][0]} run
 * @param {typeof KNOB_DEFAULTS} knobs
 * @returns {object}  run.region, or {grid, center, half, target, rows, params: {xl, xr, nseg, fit, ed}}
 */
export function regionFor(run, knobs) {
    const key = regionKey(knobs);
    if (key === regionKey(KNOB_DEFAULTS))
        return run.region;
    if (isYardstick(knobs))
        return run.yardstick;
    run.regions ??= new Map();
    run.nulls ??= new Map(); // Aₙ's calibration samples for this x, by its intervals (regionAt)
    let entry = run.regions.get(key);
    if (!entry) {
        try {
            const { kind, grid, center, half, target, rows, params } = regionAt(run.x, run.y, knobs, run.nulls);
            entry = { region: { kind, grid, center, half, target, rows,
                params: { xl: params.xl, xr: params.xr, nseg: params.nseg, fit: params.fit, ed: params.ed } } };
        }
        catch (err) {
            if (!(err instanceof RangeError))
                throw err;
            entry = { error: err };
        }
        run.regions.set(key, entry);
        if (run.regions.size > REGION_CACHE)
            run.regions.delete(run.regions.keys().next().value);
    }
    if (entry.error)
        throw entry.error;
    // a band made in another basis could not be measured with the yardstick: no knob does that today. Aₙ is not on
    // a check grid at all: its fit is read as a curve on the yardstick's (fitAt's proto.yardstick)
    const { grid } = run.yardstick;
    if (entry.region.kind !== 'An'
        && (entry.region.grid.length !== grid.length || entry.region.grid.some((v, j) => v !== grid[j])))
        throw new Error(`the region at ${key} is on another check grid than the yardstick's`);
    return entry.region;
}

/**
 * The scores of one choice of settings on prepared data sets. A data set's score is its target's (scoreTarget: 0
 * to 1, 1 for a fit that leaves the region), the mean over its seeds for a signal; a fit that fails scores 1.
 * The reviewed targets are combined into the number a search minimizes (combineScores); the drafts, which describe
 * the fit at the defaults, are combined apart.
 *
 * The fit is made in the region at the setting's own region knobs (regionFor) and must stay inside that one. Its
 * features and its bending are measured with the yardstick (core/targets.js YARDSTICK), whatever the setting: a
 * target's limits are in half-widths, and those of the setting's own region would make a wide region's fit look
 * better for no other reason than that its unit is larger (over the knobs' grids the median half-width runs from
 * some 0.6 to 1.3 times the default's), and a region that nearly closes on a level stretch magnify its drift.
 * Until 2026-12-12 the yardstick was the region at the defaults, which it then was and is fixed as. scoreOwn is
 * the score in the setting's own half-widths, which the app showed at those settings until then.
 *
 * @param {ReturnType<typeof prepareTargets>['sets']} sets
 * @param {typeof KNOB_DEFAULTS} knobs
 * @param {Parameters<typeof fitAt>[2]} [proto]  fitShaped's prototypes (fitAt), for studies: none of the tools
 *     passes one
 * @returns {{rows: {id: string, reviewed: boolean, weight: number, score: number, bending: number,
 *     runs: {label: string, score: number, signature: string, items: {statement: string, penalty: number}[],
 *     violations: number[], penalties: number[], readings: string[], leaves: boolean, scoreOwn: number,
 *     region: {halfRatio: number, ed: number}|null,
 *     bending: ReturnType<typeof bendingShare>|null,
 *     shape: {bends: number, extremes: number, inflections: number, steps: number}|null,
 *     fit: {clamped: boolean, settled: boolean, maxRatio: number, ed: number, flatShare: number,
 *     ms: number}|null}[]}[], reviewed: ReturnType<typeof combineScores>,
 *     drafts: ReturnType<typeof combineScores>, bending: {reviewed: number, drafts: number}}}
 *     a run's bending: how much of the phase-1 fit's bending its fit keeps (bendingShare), which is not part of
 *     its score; a row's: the mean of its runs' shares, a failed fit counting as FAILED_BENDING; the result's:
 *     the means over the reviewed data sets and over the drafts, combined as the scores are (NaN without any).
 *     A run's violations, penalties and readings are scoreTarget's, one per feature of the target, violated or
 *     not (NaN and '' for a fit that failed, whose bending, shape, region and fit are null, as when its region
 *     could not be made); shape: the fit's counts, as in its signature, without those its penalty does not count
 *     (fitAt); region: the setting's region beside the yardstick, halfRatio its median half-width
 *     over the yardstick's, ed its P-spline's effective dimension; fit: how the fit went (fitAt): clamped, the
 *     ambition asked for was above the top of its range, so the fit is the one at the top whatever the knobs
 *     asked; settled, the search's support stopped changing;
 *     maxRatio, its largest distance from the region's center in half-widths there; ed, its effective
 *     dimension; flatShare, the share of the x range it is level on; ms, the time it took
 */
export function scoreSettings(sets, knobs, proto = {}) {
    // a setting written before a knob existed would make its region and its fit at whatever the fitter falls
    // back on, and pass for a setting scored
    const missing = Object.keys(KNOB_DEFAULTS).filter(name => knobs[name] === undefined);
    if (missing.length > 0)
        throw new Error(`a setting needs every knob; it has no ${missing.join(', ')}`);
    const rows = sets.map(({ id, target, runs }) => {
        const failed = (label, err) => ({ label, score: 1, signature: 'failed',
            items: [{ statement: `the fit failed: ${err.message ?? err}`, penalty: NaN }],
            violations: target.features.map(() => NaN), penalties: target.features.map(() => NaN),
            readings: target.features.map(() => ''), leaves: false, scoreOwn: 1, bending: null, region: null,
            shape: null, fit: null });
        const scored = runs.map(run => {
            const { label, yardstick, height } = run;
            let region;
            try {
                region = regionFor(run, knobs);
            }
            catch (err) {
                // a region that cannot be made fails the run; anything else (another check grid) stops the scoring
                if (!(err instanceof RangeError))
                    throw err;
                return failed(label, err);
            }
            try {
                // the observations, for leveled differences' data term
                const fit = fitAt(region, knobs, { ...proto, data: { x: run.x, y: run.y }, yardstick });
                const result = scoreTarget(target, yardstick, fit, height);
                // Aₙ has no half-widths along x to measure with, nor a phase-1 fit: no score of its own, no
                // width beside the default's and no effective dimension
                const an = region.kind === 'An';
                let scoreOwn = result.score;
                if (an)
                    scoreOwn = NaN;
                else if (region !== yardstick)
                    scoreOwn = scoreTarget(target, region, fit, height).score;
                return { label, score: result.score, signature: signature(fit), items: result.items,
                    violations: result.violations, penalties: result.penalties, readings: result.readings,
                    leaves: result.leaves, scoreOwn, bending: bendingShare(yardstick, fit.g),
                    region: { halfRatio: an ? NaN : median(region.half) / median(yardstick.half),
                        ed: an ? NaN : region.params.ed },
                    shape: { bends: fit.bends, extremes: fit.extremes,
                        inflections: fit.inflections, steps: fit.steps },
                    fit: { clamped: fit.clamped, settled: fit.settled, maxRatio: fit.maxRatio, ed: fit.ed,
                        flatShare: fit.flatShare, ms: fit.ms } };
            }
            catch (err) {
                return failed(label, err);
            }
        });
        return { id, reviewed: target.reviewed, weight: target.weight ?? 1,
            score: scored.reduce((a, run) => a + run.score, 0) / scored.length,
            bending: scored.reduce((a, run) => a + (run.bending?.share ?? FAILED_BENDING), 0) / scored.length,
            runs: scored };
    });
    // the bending shares are combined as the scores are, so that the two means add up to what a search minimizes
    const bending = list => combineScores(list.map(row => ({ id: row.id, score: row.bending, weight: row.weight })))
        .mean;
    return { rows, reviewed: combineScores(rows.filter(row => row.reviewed)),
        drafts: combineScores(rows.filter(row => !row.reviewed)),
        bending: { reviewed: bending(rows.filter(row => row.reviewed)),
            drafts: bending(rows.filter(row => !row.reviewed)) } };
}

/**
 * What a search minimizes: the reviewed targets' mean score, and their mean bending share times a weight on top
 * (the implicit target of core/targets.js bendingShare). At a weight of 0 it is the mean score itself, to the
 * last bit.
 *
 * @param {ReturnType<typeof scoreSettings>} scores
 * @param {number} [bendingWeight]  0 or more (BENDING_WEIGHT when left out)
 * @returns {number}
 */
export function weighedScore(scores, bendingWeight = BENDING_WEIGHT) {
    if (!(bendingWeight > 0))
        return scores.reviewed.mean;
    return scores.reviewed.mean + bendingWeight * scores.bending.reviewed;
}

/**
 * --bending-weight's value: a number, 0 or more.
 *
 * @param {string} text
 * @returns {number}
 */
export function parseBendingWeight(text) {
    const weight = Number(text);
    if (text === undefined || text === '' || !(weight >= 0) || !Number.isFinite(weight))
        throw new Error('--bending-weight: a number, 0 or more');
    return weight;
}

/**
 * Prints the scores of settings on every data set, with their violated features, and the two combined lines.
 *
 * @param {ReturnType<typeof scoreSettings>} at
 * @param {ReturnType<typeof scoreSettings>|null} base  the defaults' scores on the same sets, to print beside
 *     them with the change, so a data set made worse shows; null to leave them out
 * @param {{reviewed?: boolean, missing?: string[], bendingWeight?: number, localLeftOut?: number}} [opts]
 *     reviewed: the drafts were left out; bendingWeight: the weight of the bending share in what a search
 *     minimizes, which is printed under the scores (BENDING_WEIGHT when left out; at 0 it is the mean score, and
 *     the line is left out); localLeftOut: how many data sets of localdata/ were not scored, to say so
 */
export function printScores(at, base, opts = {}) {
    const fmt = v => v.toFixed(SCORE_DIGITS);
    const change = v => (Math.abs(v) < 0.5 * 10 ** -SCORE_DIGITS ? fmt(0) : (v > 0 ? '+' : '') + fmt(v));
    console.log(`${'data set'.padEnd(32)}${'target'.padEnd(10)}${'fit'.padEnd(10)}${'score'.padStart(7)}`
        + (base ? `${'defaults'.padStart(10)}${'change'.padStart(9)}` : '') + 'bending'.padStart(9));
    at.rows.forEach((row, k) => {
        const signatures = [...new Set(row.runs.map(run => run.signature))].join(' ');
        const before = base ? base.rows[k].score : NaN;
        console.log(`${row.id.padEnd(32)}${(row.reviewed ? 'reviewed' : 'draft').padEnd(10)}`
            + `${signatures.padEnd(10)} ${fmt(row.score).padStart(6)}`
            + (base ? `${fmt(before).padStart(10)}${change(row.score - before).padStart(9)}` : '')
            + fmt(row.bending).padStart(9)
            + (row.weight === 1 ? '' : `  weight ${row.weight}`)
            + (row.runs.length > 1 ? `  draws ${row.runs.map(run => `${run.label}: ${fmt(run.score)}`).join(', ')}`
                : ''));
        for (const run of row.runs) {
            for (const item of run.items) {
                console.log(`    ${Number.isFinite(item.penalty) ? item.penalty.toFixed(2).padStart(6) : '      '}  `
                    + `${run.label ? `seed ${run.label}: ` : ''}${item.statement}`);
            }
        }
    });
    const line = (name, combined, before) => {
        if (combined.count === 0)
            return `${name}: none`;
        return `${name} (${combined.count}): mean ${fmt(combined.mean)}`
            + (before ? ` (defaults ${fmt(before.mean)})` : '')
            + `, worst ${fmt(combined.worst.score)} ${combined.worst.id}`
            + (before ? ` (defaults ${fmt(before.worst.score)} ${before.worst.id})` : '');
    };
    console.log(`\nScores are 0 (every feature shown) to 1 (all missed, or the fit leaves the region).`);
    const weight = opts.bendingWeight ?? BENDING_WEIGHT;
    console.log(line(`reviewed targets${weight > 0 ? '' : ', what a search minimizes'}`, at.reviewed,
        base?.reviewed));
    if (!opts.reviewed)
        console.log(line('drafts, which describe the fit at the defaults', at.drafts, base?.drafts));
    // the implicit target: read for every fit, and no part of the scores above
    const kept = (name, key) => (Number.isFinite(at.bending[key]) ? `${name} ${fmt(at.bending[key])}`
        + (base ? ` (defaults ${fmt(base.bending[key])})` : '') : '');
    console.log('Bending is the share of the phase-1 fit\'s bending a fit keeps (0: a straight line), not part of '
        + `a score. Means: ${[kept('reviewed', 'reviewed'), opts.reviewed ? '' : kept('drafts', 'drafts')]
            .filter(Boolean).join(', ') || 'none'}.`);
    if (weight > 0 && at.reviewed.count > 0) {
        const sum = scores => `${fmt(scores.reviewed.mean)} + ${weight} × ${fmt(scores.bending.reviewed)} = `
            + fmt(weighedScore(scores, weight));
        console.log(`What a search minimizes, the reviewed targets' mean score with the bending at weight ${weight}`
            + `${weight === BENDING_WEIGHT ? '' : ' (--bending-weight)'}: ${sum(at)}`
            + `${base ? ` (defaults ${sum(base)})` : ''}.`);
    }
    const local = at.rows.filter(row => row.id.startsWith(LOCAL_PREFIX));
    if (local.length) {
        console.log(`${local.length} of the data sets ${local.length === 1 ? 'is' : 'are'} local (localdata/, this `
            + 'machine only, asked for with --with-local or by name), '
            + `${local.filter(row => row.reviewed).length} of them reviewed: these numbers cannot be made again `
            + 'from the repository.');
    }
    else if (opts.localLeftOut > 0) {
        console.log(`localdata/ has ${opts.localLeftOut} data set${opts.localLeftOut === 1 ? '' : 's'}, not scored `
            + '(--with-local scores them too, for a check on this machine).');
    }
    if (opts.missing?.length)
        console.log(`no target: ${opts.missing.join(', ')}`);
}

function score(opts) {
    const { sets, missing } = prepareTargets(opts);
    const at = scoreSettings(sets, { ...KNOB_DEFAULTS, ...opts.set });
    if (opts.set) {
        const note = inertNote(opts.set);
        console.log(`settings: ${Object.entries(opts.set).map(([k, v]) => `${k} = ${v}`).join(', ')}`
            + `${note ? `\nNote: ${note}.` : ''}\n`);
    }
    // with --set, the defaults' scores beside the settings', so a data set made worse shows
    // what is in localdata/ and was not asked for is counted, so that a score without it says what it left out
    const localLeftOut = !opts.localData && !opts.data ? loadLocalDataSets({ data: null }).sets.length : 0;
    printScores(at, opts.set ? scoreSettings(sets, KNOB_DEFAULTS) : null,
        { reviewed: opts.reviewed, missing, bendingWeight: opts.bendingWeight, localLeftOut });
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
