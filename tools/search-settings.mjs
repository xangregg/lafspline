// Search over the phase-2 settings for the ones the reviewed targets like best.
//
// What is minimized is the mean score of the reviewed targets (tools/targets.mjs scoreSettings: each data set 0 to
// 1, a signal by its mean over the seeds). The drafts are left out of it: they describe the fit at the defaults,
// score 0 there, and would hold any search where it starts. They are scored once at the result, beside the
// defaults, to show what the result does to the data sets nobody has judged yet.
//
// On top of it comes the reviewed targets' mean bending share times a weight (targets.mjs weighedScore,
// BENDING_WEIGHT unless --bending-weight gives another; 0 for the score alone): the share of the phase-1 fit's
// bending a fit keeps, the implicit target that a fit be no more ambitious than it needs to be. The share is in
// the tables whatever the weight.
//
// The search is a coordinate search on the screen's grids (screen-knobs.mjs KNOB_VALUES), from the defaults: each
// round scores every other value of every knob with the rest held, and takes the one move that lowers the score
// most; it stops when no move lowers it. That is simple and repeatable, and it fits the objective, which is flat
// over wide stretches of every knob (a fit changes in jumps) so that slopes say little. It finds a local optimum
// on these grids: a gain that needs two knobs moved at once is not found, nor a value between two grid values.
// On a plateau it stays where it is, so a knob the targets do not care about keeps its default.
//
// The regions are the app's defaults throughout (defaultRegion): the search moves the fit's settings only.
//
// Usage: node tools/search-settings.mjs [--data ozone-annual,step] [--seeds 1,2,3] [--knobs logRatio,flat]
//        [--set flat=0.2] [--rounds 20] [--gain 0.001] [--bending-weight 0.05] [--no-local] [--csv folder]
//   --data: the data sets (default: all with a target, those in localdata/ included as local:<id>; --no-local
//   leaves them out); --seeds: seeds of the simulated signals;
//   --knobs: the knobs moved (default: all of KNOB_VALUES); --set: where to start, in place of the defaults;
//   --rounds: moves at most; --gain: what a move must lower the score by (SEARCH_GAIN);
//   --bending-weight: the weight of the bending share in what is minimized (default BENDING_WEIGHT; 0: the
//   score alone).
//   --csv: also write the result as tables (searchTables), one CSV file each, into this folder: the report's
//   numbers at full precision, every feature at the defaults and at the result, violated or not, and every
//   setting the search scored with each data set's score there.

import { mkdirSync, writeFileSync } from 'node:fs';
import { SIGNALS } from '../src/core/signals.js';
import { KNOB_DEFAULTS, KNOB_VALUES } from './screen-knobs.mjs';
import {
    prepareTargets, scoreSettings, printScores, parseSettings, formatSettings, weighedScore, parseBendingWeight,
    LOCAL_PREFIX, BENDING_WEIGHT,
} from './targets.mjs';

// A move must lower the score by more than this (scores are 0 to 1): the last digit the report shows. Smaller
// gains are a fit shifting a hair inside a violation, not a feature won: on ozone alone a gain of 1e-6 moved four
// knobs for 0.0003 in all, and cost the 32 drafts 0.36 on average.
export const SEARCH_GAIN = 0.001;
export const MAX_ROUNDS = 20; // moves at most; each round scores every other value of every knob
const SCORE_DIGITS = 3; // decimals of a score in the report
const APP_URL = 'http://localhost:8002/';
// the knobs a link to the app can carry (src/ui/urlstate.js); the rounding limit is not a setting of the app
const LINK_KNOBS = Object.freeze(['logRatio', 'flat', 'bendLength', 'extremumCost', 'inflectionCost', 'epsilon',
    'logKappa']);

/** A setting as a cache key: the knobs by name, so the order they were written in does not matter. */
function keyOf(knobs) {
    return Object.keys(knobs).sort().map(name => `${name}=${knobs[name]}`).join(',');
}

/**
 * Coordinate search on grids, by best improvement: each round scores every other grid value of every knob with
 * the rest held, and makes the one move that lowers the objective most, until no move lowers it by more than
 * SEARCH_GAIN or maxRounds moves are made. Taking the best move of a round, not the first, makes the result
 * independent of the order of the knobs. Among moves that lower it equally, the one that goes least far along its
 * grid is taken (then the knob first by name), and a setting no better than the current one is never moved to, so
 * the search stays put on a plateau. Each setting is scored once. O(rounds × total grid values) evaluations.
 *
 * @param {function(Object<string, number>): number} objective  lower is better; NaN counts as the worst
 * @param {Object<string, number>} start  every setting the objective needs, moved or not
 * @param {Object<string, number[]>} grids  the knobs moved and their values; start's value is added where missing
 * @param {{maxRounds?: number, gain?: number, onMove?: function(object): void}} [opts]  onMove: called with each
 *     move as it is made
 * @returns {{knobs: Object<string, number>, score: number, startScore: number,
 *     moves: {knob: string, from: number, to: number, score: number, evaluations: number}[], converged: boolean,
 *     evaluations: number, profile: Object<string, {value: number, score: number}[]>, edges: string[]}}
 *     knobs: the result; moves: in order, with the score after each and the settings scored so far; converged:
 *     false when maxRounds stopped it; evaluations: distinct settings scored; profile: each knob's score across
 *     its grid at the result, the rest held; edges: the knobs that ended at an end of their grid
 */
export function searchGrid(objective, start, grids, opts = {}) {
    const maxRounds = opts.maxRounds ?? MAX_ROUNDS;
    const gain = opts.gain ?? SEARCH_GAIN;
    const values = {};
    for (const [knob, grid] of Object.entries(grids))
        values[knob] = [...new Set([...grid, start[knob]])].sort((a, b) => a - b);
    const cache = new Map();
    const score = knobs => {
        const key = keyOf(knobs);
        if (!cache.has(key)) {
            const v = objective(knobs);
            cache.set(key, Number.isNaN(v) ? Infinity : v);
        }
        return cache.get(key);
    };
    /** Every knob's scores across its grid at a setting: one round's evaluations, and the result's profile. */
    const sweep = at => {
        const profile = {};
        for (const knob of Object.keys(values))
            profile[knob] = values[knob].map(value => ({ value, score: score({ ...at, [knob]: value }) }));
        return profile;
    };
    let current = { ...start };
    let best = score(current);
    const startScore = best;
    const moves = [];
    let converged = false;
    let profile = sweep(current);
    while (moves.length < maxRounds) {
        let move = null;
        for (const knob of Object.keys(values).sort()) {
            const here = values[knob].indexOf(current[knob]);
            profile[knob].forEach((cell, k) => {
                if (!(cell.score < best - gain))
                    return;
                const far = Math.abs(k - here);
                // better by more than the gain, or as good and nearer: knobs come by name, so an equal one is kept
                if (!move || cell.score < move.score - gain
                    || (Math.abs(cell.score - move.score) <= gain && far < move.far))
                    move = { knob, to: cell.value, score: cell.score, far };
            });
        }
        if (!move) {
            converged = true;
            break;
        }
        const made = { knob: move.knob, from: current[move.knob], to: move.to, score: move.score };
        current = { ...current, [move.knob]: move.to };
        best = move.score;
        profile = sweep(current);
        moves.push({ ...made, evaluations: cache.size });
        opts.onMove?.(moves[moves.length - 1]);
    }
    const edges = Object.keys(values).filter(knob => values[knob].length > 1
        && (current[knob] === values[knob][0] || current[knob] === values[knob][values[knob].length - 1]));
    return { knobs: current, score: best, startScore, moves, converged, evaluations: cache.size, profile, edges };
}

// What the tables with a row per setting, data set and seed say of a run: its score, how much of the phase-1 fit's
// bending its fit keeps, its fit's counts and how the fit went (scoreSettings: a fit that failed has no bending,
// counts or diagnostics, and those cells are empty)
export const RUN_COLUMNS = Object.freeze(['data_set', 'kind', 'seed', 'score', 'bending_share', 'bending_fit',
    'bending_phase1', 'bends', 'extremes', 'inflections', 'steps', 'violated', 'leaves', 'failed', 'clamped',
    'settled', 'max_ratio', 'ed', 'flat_share', 'ms']);

/**
 * A run's cells for RUN_COLUMNS.
 *
 * @param {string} id  the data set
 * @param {ReturnType<typeof scoreSettings>['rows'][0]['runs'][0]} run
 * @returns {object}  bending_share: the fit's bending over the whole x range as a share of the phase-1 fit's
 *     (bendingShare), which is not part of the score; bending_fit, bending_phase1: the two bendings, median
 *     half-widths; clamped: 1 when the ambition asked for was above the top of its range, so that the fit is
 *     the one at the top, whatever logRatio and epsilon were; settled: 0 when the fitter's search stopped
 *     before its support stopped changing; max_ratio: the fit's largest distance from the region's center, in
 *     half-widths there; ed: effective dimension; flat_share: share of the x range the fit is level on; ms: the
 *     fit's time, which depends on the machine and what else it was doing
 */
export function runCells(id, run) {
    const flag = v => (v === undefined ? undefined : (v ? 1 : 0));
    return { data_set: id, kind: id.startsWith(LOCAL_PREFIX) ? 'local' : (SIGNALS[id] ? 'signal' : 'example'),
        seed: run.label, score: run.score, bending_share: run.bending?.share, bending_fit: run.bending?.fit,
        bending_phase1: run.bending?.reference, bends: run.shape?.bends, extremes: run.shape?.extremes,
        inflections: run.shape?.inflections, steps: run.shape?.steps,
        violated: run.penalties.filter(p => p > 0).length, leaves: run.leaves ? 1 : 0, failed: run.shape ? 0 : 1,
        clamped: flag(run.fit?.clamped), settled: flag(run.fit?.settled), max_ratio: run.fit?.maxRatio,
        ed: run.fit?.ed, flat_share: run.fit?.flatShare, ms: run.fit?.ms };
}

/**
 * Every setting a search scored, as a table with one row per setting, data set and seed: the setting's number in
 * the order scored (1: the start), a column per knob with its value there, the score of that data set and seed
 * and the counts of its fit, with how the fit went (runCells). So how a data set answers to a knob can be read,
 * which the search's own numbers (the mean over the data sets) do not show. setting_score and setting_bending
 * are the setting's means over the reviewed data sets, the same on each of its rows: a search minimizes
 * setting_score + its bending weight × setting_bending.
 *
 * A search scores the start, then every other value of every knob around it, and the same around each setting
 * it moves to. differs_from_start and differs_from_result name the knobs a setting has otherwise than there
 * (separated by a space, empty for the setting itself): the rows with one knob in differs_from_result are that
 * knob's profile at the result, per data set and seed. A knob's value that is not a finite number (a rounding
 * limit of Infinity, which --set can give) is empty in its column, and a knob that takes one has a <knob>_label
 * column beside it.
 *
 * @param {{knobs: Object<string, number>, scores: ReturnType<typeof scoreSettings>}[]} scored  the settings in
 *     the order they were scored, the start first, each with its scores (of the data sets searched on)
 * @param {Object<string, number>} result  the settings the search ended at
 * @returns {{columns: string[], rows: object[]}}
 */
export function settingsTable(scored, result) {
    const names = Object.keys(KNOB_DEFAULTS);
    const labeled = names.filter(knob => scored.some(({ knobs }) => !Number.isFinite(knobs[knob])));
    const differs = (knobs, from) => names.filter(knob => knobs[knob] !== from[knob]).join(' ');
    const start = scored.length > 0 ? scored[0].knobs : result;
    const rows = scored.flatMap(({ knobs, scores }, k) => {
        const from = differs(knobs, start);
        const to = differs(knobs, result);
        const setting = { setting: k + 1, setting_score: Number.isFinite(scores.reviewed.mean)
            ? scores.reviewed.mean : '', setting_bending: Number.isFinite(scores.bending.reviewed)
            ? scores.bending.reviewed : '', is_start: from === '' ? 1 : 0, is_result: to === '' ? 1 : 0,
            differs_from_start: from, differs_from_result: to };
        for (const knob of names)
            setting[knob] = Number.isFinite(knobs[knob]) ? knobs[knob] : '';
        for (const knob of labeled)
            setting[`${knob}_label`] = String(knobs[knob]);
        return scores.rows.flatMap(row => row.runs.map(run => ({ ...setting, ...runCells(row.id, run) })));
    });
    return { columns: ['setting', 'setting_score', 'setting_bending', 'is_start', 'is_result', 'differs_from_start',
        'differs_from_result', ...names, ...labeled.map(knob => `${knob}_label`), ...RUN_COLUMNS], rows };
}

/**
 * A search's result as tables, for a statistics package: what the report prints, at full precision, and beside it
 * what the report leaves out, every feature of every target at the defaults and at the result, violated or not.
 * One row per:
 * - moves: step of the search (0: the start), with the knob moved and the score after it (what was minimized:
 *   with a bending weight, the mean score and the weighted bending share together);
 * - knobs: knob, with its default and its result;
 * - profile: value of a knob's grid, with the score there at the result, the other knobs held;
 * - data-sets: data set, with its score and its bending share at the defaults and at the result (a signal's:
 *   the means over its seeds);
 * - runs: data set and seed, with both scores, both bending shares and the counts of both fits;
 * - features: feature of a target, per data set and seed, with its violation as measured, its penalty (capped,
 *   times its weight) and what the fit shows, at both settings;
 * - settings (when scored is given): setting the search scored, data set and seed (settingsTable).
 * A value that is not a finite number (a rounding limit of Infinity, a failed fit's NaN) is left empty in a
 * numeric column, so that the column stays numeric; knobs and profile keep the value as text beside it (_label).
 *
 * @param {ReturnType<typeof searchGrid>} result
 * @param {ReturnType<typeof prepareTargets>['sets']} sets  the data sets scored, drafts included
 * @param {ReturnType<typeof scoreSettings>} atResult  their scores at result.knobs
 * @param {ReturnType<typeof scoreSettings>} atDefaults  and at the defaults
 * @param {Parameters<typeof settingsTable>[0]} [scored]  every setting the search scored, with its scores
 * @returns {Object<string, {columns: string[], rows: object[]}>}  by table name; a row has a value per column
 */
export function searchTables(result, sets, atResult, atDefaults, scored) {
    const number = v => (Number.isFinite(v) ? v : '');
    const moves = [{ step: 0, knob: '', from: '', to: '', score: result.startScore, settings_scored: '' },
        ...result.moves.map((move, k) => ({ step: k + 1, knob: move.knob, from: number(move.from),
            to: number(move.to), from_label: String(move.from), to_label: String(move.to), score: move.score,
            settings_scored: move.evaluations }))];
    const knobs = Object.keys(KNOB_DEFAULTS).map(knob => ({ knob, default_label: String(KNOB_DEFAULTS[knob]),
        result_label: String(result.knobs[knob]), default: number(KNOB_DEFAULTS[knob]),
        result: number(result.knobs[knob]), changed: result.knobs[knob] !== KNOB_DEFAULTS[knob] ? 1 : 0,
        moved: knob in result.profile ? 1 : 0, at_grid_end: result.edges.includes(knob) ? 1 : 0 }));
    const profile = Object.entries(result.profile).flatMap(([knob, cells]) => cells.map(cell => ({ knob,
        value_label: String(cell.value), value: number(cell.value), score: number(cell.score),
        at_result: cell.value === result.knobs[knob] ? 1 : 0,
        at_default: cell.value === KNOB_DEFAULTS[knob] ? 1 : 0 })));

    const both = [['defaults', atDefaults], ['result', atResult]];
    const dataSets = [];
    const runs = [];
    const features = [];
    sets.forEach((set, i) => {
        const kind = set.id.startsWith(LOCAL_PREFIX) ? 'local' : (SIGNALS[set.id] ? 'signal' : 'example');
        const common = { data_set: set.id, kind, reviewed: set.target.reviewed ? 1 : 0 };
        dataSets.push({ ...common, target_weight: set.target.weight ?? 1, seeds: set.runs.length,
            features: set.target.features.length,
            feature_weight: set.target.features.reduce((a, f) => a + (f.weight ?? 1), 0),
            score_defaults: atDefaults.rows[i].score, score_result: atResult.rows[i].score,
            change: atResult.rows[i].score - atDefaults.rows[i].score,
            bending_defaults: atDefaults.rows[i].bending, bending_result: atResult.rows[i].bending });
        set.runs.forEach((run, r) => {
            const row = { ...common, seed: run.label };
            for (const [name, at] of both) {
                const scored = at.rows[i].runs[r];
                Object.assign(row, { [`score_${name}`]: scored.score,
                    [`bending_share_${name}`]: scored.bending?.share, [`bends_${name}`]: scored.shape?.bends,
                    [`extremes_${name}`]: scored.shape?.extremes, [`inflections_${name}`]: scored.shape?.inflections,
                    [`steps_${name}`]: scored.shape?.steps,
                    [`violated_${name}`]: scored.penalties.filter(p => p > 0).length,
                    [`leaves_${name}`]: scored.leaves ? 1 : 0, [`failed_${name}`]: scored.shape ? 0 : 1 });
            }
            row.change = row.score_result - row.score_defaults;
            runs.push(row);
            const { grid } = run.region;
            set.target.features.forEach((f, k) => {
                const feature = { ...common, seed: run.label, feature: k + 1, feature_kind: f.kind, from: f.from,
                    to: f.to, length_share: (f.to - f.from) / (grid[grid.length - 1] - grid[0]), lo: f.lo, hi: f.hi,
                    count_least: f.count?.[0], count_most: f.count?.[1], area_from: f.area?.[0],
                    area_to: f.area?.[1], weight: f.weight ?? 1 };
                for (const [name, at] of both) {
                    const scored = at.rows[i].runs[r];
                    Object.assign(feature, { [`violation_${name}`]: number(scored.violations[k]),
                        [`penalty_${name}`]: number(scored.penalties[k]), [`reading_${name}`]: scored.readings[k] });
                }
                // empty when either fit failed or the feature was not judged
                const change = key => (feature[`${key}_result`] === '' || feature[`${key}_defaults`] === '' ? ''
                    : feature[`${key}_result`] - feature[`${key}_defaults`]);
                feature.violation_change = change('violation');
                feature.penalty_change = change('penalty');
                features.push(feature);
            });
        });
    });
    const per = suffixes => ['defaults', 'result'].flatMap(name => suffixes.map(suffix => `${suffix}_${name}`));
    return {
        moves: { columns: ['step', 'knob', 'from', 'to', 'from_label', 'to_label', 'score', 'settings_scored'],
            rows: moves },
        knobs: { columns: ['knob', 'default_label', 'result_label', 'default', 'result', 'changed', 'moved',
            'at_grid_end'], rows: knobs },
        profile: { columns: ['knob', 'value_label', 'value', 'score', 'at_result', 'at_default'], rows: profile },
        'data-sets': { columns: ['data_set', 'kind', 'reviewed', 'target_weight', 'seeds', 'features',
            'feature_weight', 'score_defaults', 'score_result', 'change', 'bending_defaults', 'bending_result'],
        rows: dataSets },
        runs: { columns: ['data_set', 'kind', 'reviewed', 'seed', 'score_defaults', 'score_result', 'change',
            ...per(['bending_share', 'bends', 'extremes', 'inflections', 'steps', 'violated', 'leaves',
                'failed'])], rows: runs },
        features: { columns: ['data_set', 'kind', 'reviewed', 'seed', 'feature', 'feature_kind', 'from', 'to',
            'length_share', 'lo', 'hi', 'count_least', 'count_most', 'area_from', 'area_to', 'weight',
            'violation_defaults', 'violation_result', 'violation_change', 'penalty_defaults', 'penalty_result',
            'penalty_change', 'reading_defaults', 'reading_result'], rows: features },
        ...(scored ? { settings: settingsTable(scored, result.knobs) } : {}),
    };
}

/**
 * A table as CSV text (RFC 4180): a header line, then a line per row. A value with a comma, a quote or a line
 * break is quoted, its quotes doubled; undefined, null and NaN are empty.
 *
 * @param {string[]} columns
 * @param {object[]} rows  a row's value for a column is a number, a string or missing
 * @returns {string}
 */
export function csvText(columns, rows) {
    const cell = v => {
        if (v === undefined || v === null || (typeof v === 'number' && Number.isNaN(v)))
            return '';
        const text = String(v);
        return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
    };
    return [columns.join(','), ...rows.map(row => columns.map(column => cell(row[column])).join(','))].join('\n')
        + '\n';
}

/**
 * Writes tables as <name>.csv into a folder, which is made if it is not there.
 *
 * @param {string} dir
 * @param {ReturnType<typeof searchTables>} tables
 * @returns {{file: string, rows: number}[]}  what was written
 */
export function writeTables(dir, tables) {
    mkdirSync(dir, { recursive: true });
    return Object.entries(tables).map(([name, { columns, rows }]) => {
        const file = `${dir.replace(/\/$/, '')}/${name}.csv`;
        writeFileSync(file, csvText(columns, rows));
        return { file, rows: rows.length };
    });
}

function parseArgs(argv) {
    const opts = { data: null, seeds: [1], knobs: Object.keys(KNOB_VALUES), set: {}, rounds: MAX_ROUNDS,
        gain: SEARCH_GAIN, localData: true, csv: null, bendingWeight: BENDING_WEIGHT };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--data')
            opts.data = new Set(argv[++i].split(','));
        else if (argv[i] === '--seeds')
            opts.seeds = argv[++i].split(',').map(Number);
        else if (argv[i] === '--knobs')
            opts.knobs = argv[++i].split(',');
        else if (argv[i] === '--set')
            opts.set = parseSettings(argv[++i]);
        else if (argv[i] === '--rounds')
            opts.rounds = Number(argv[++i]);
        else if (argv[i] === '--gain')
            opts.gain = Number(argv[++i]);
        else if (argv[i] === '--bending-weight')
            opts.bendingWeight = parseBendingWeight(argv[++i]);
        else if (argv[i] === '--no-local')
            opts.localData = false;
        else if (argv[i] === '--csv')
            opts.csv = argv[++i];
        else
            throw new Error(`unknown argument ${argv[i]}`);
    }
    if (opts.csv !== null && !opts.csv)
        throw new Error('--csv: a folder to write the tables into');
    for (const knob of opts.knobs) {
        if (!(knob in KNOB_VALUES))
            throw new Error(`--knobs ${knob}: one of ${Object.keys(KNOB_VALUES).join(', ')}`);
    }
    if (!(opts.rounds >= 1))
        throw new Error('--rounds: a number, 1 or more');
    if (!(opts.gain >= 0))
        throw new Error('--gain: a number, 0 or more');
    return opts;
}

/**
 * A link to the app at these settings, and the knobs it cannot carry.
 *
 * @param {typeof KNOB_DEFAULTS} knobs
 * @returns {{url: string, left: string[]}}  url: the settings that differ from the defaults, without a data set;
 *     left: the differing knobs that are not settings of the app
 */
export function appLink(knobs) {
    const changed = Object.keys(KNOB_DEFAULTS).filter(name => knobs[name] !== KNOB_DEFAULTS[name]);
    const carried = changed.filter(name => LINK_KNOBS.includes(name));
    return { url: `${APP_URL}#${carried.map(name => `${name}=${knobs[name]}`).join('&')}`,
        left: changed.filter(name => !LINK_KNOBS.includes(name)) };
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    const fmt = v => (Number.isFinite(v) ? v.toFixed(SCORE_DIGITS) : 'none');
    const began = performance.now();
    const { sets, missing } = prepareTargets(opts);
    const reviewed = sets.filter(set => set.target.reviewed);
    if (reviewed.length === 0) {
        // without one the mean is not a number, nothing compares below it, and the start would pass for an optimum
        console.error('No reviewed target among these data sets: there is nothing to search for. Review a target '
            + '(set "reviewed": true in targets/<id>.json, or tick it in the app\'s editor) and run this again.');
        process.exit(1);
    }
    const start = { ...KNOB_DEFAULTS, ...opts.set };
    const grids = Object.fromEntries(opts.knobs.map(knob => [knob, KNOB_VALUES[knob]]));
    console.log(`# Search over the settings: ${reviewed.length} reviewed target${reviewed.length === 1 ? '' : 's'} `
        + `(${reviewed.map(set => set.id).join(', ')})`
        + (opts.seeds.length > 1 ? `, signals at seeds ${opts.seeds.join(', ')}` : ''));
    console.log(`Knobs moved: ${opts.knobs.join(', ')}. Start: ${formatSettings(start) || 'the defaults'}. A move `
        + `must lower the score by more than ${opts.gain}.`);
    if (opts.bendingWeight > 0) {
        console.log(`Minimized: the mean score + ${opts.bendingWeight} × the mean bending share (how much of the `
            + 'phase-1 fit\'s bending a fit keeps). "score" below, of a move, the start, the result and a knob\'s '
            + 'grid, is that sum; the targets\' own scores are in the table at the end.');
    }
    if (reviewed.length === 1) {
        console.log(`One target only: the result is what suits ${reviewed[0].id}, not a general setting. The table `
            + 'at the end shows what it does to the other data sets.');
    }
    // every setting scored, kept for the tables: the search asks for each once
    const scored = [];
    const objective = knobs => {
        const scores = scoreSettings(reviewed, knobs);
        if (opts.csv)
            scored.push({ knobs: { ...knobs }, scores });
        return weighedScore(scores, opts.bendingWeight);
    };
    const result = searchGrid(objective, start, grids, { maxRounds: opts.rounds, gain: opts.gain, onMove: move => {
        console.log(`move ${move.knob} ${move.from} → ${move.to}: score ${fmt(move.score)} `
            + `(${move.evaluations} settings scored)`);
    } });
    console.log(`start ${fmt(result.startScore)} → result ${fmt(result.score)}: `
        + (result.converged ? `no further move lowers the score, after ${result.moves.length} `
            + `move${result.moves.length === 1 ? '' : 's'}` : `stopped at the limit of ${opts.rounds} moves, NOT `
            + 'converged (raise --rounds)')
        + `; ${result.evaluations} settings scored.`);

    console.log('\n## Result');
    console.log(`${'knob'.padEnd(16)}${'default'.padStart(9)}${'result'.padStart(9)}`);
    for (const knob of Object.keys(KNOB_DEFAULTS)) {
        const moved = result.knobs[knob] !== KNOB_DEFAULTS[knob];
        console.log(`${knob.padEnd(16)}${String(KNOB_DEFAULTS[knob]).padStart(9)}`
            + `${String(result.knobs[knob]).padStart(9)}${moved ? '  changed' : ''}`
            + `${result.edges.includes(knob) ? '  at the end of its grid: the best may lie beyond' : ''}`
            + `${opts.knobs.includes(knob) ? '' : '  not moved'}`);
    }

    console.log('\n## Each knob across its grid at the result, the others held ([ ]: the result)');
    for (const [knob, cells] of Object.entries(result.profile)) {
        console.log(`${knob.padEnd(16)}${cells.map(cell => (cell.value === result.knobs[knob]
            ? `[${cell.value}: ${fmt(cell.score)}]` : `${cell.value}: ${fmt(cell.score)}`)).join('  ')}`);
    }

    console.log('\n## Every target at the result, beside the defaults');
    const atResult = scoreSettings(sets, result.knobs);
    const atDefaults = scoreSettings(sets, KNOB_DEFAULTS);
    printScores(atResult, atDefaults, { missing, bendingWeight: opts.bendingWeight });

    console.log('\n## Notes');
    console.log('- A local optimum on these grids: a gain that needs two knobs moved at once is not found, nor a '
        + 'value between two grid values.');
    console.log('- Only reviewed targets were searched on. The drafts describe the fit at the defaults, so a change '
        + 'in their scores says the fit changed there, not that it got worse.');
    console.log('- The regions are the app\'s defaults throughout.');
    const settings = formatSettings(result.knobs);
    if (settings) {
        const link = appLink(result.knobs);
        console.log(`- To score these settings again: npm run targets:score -- --set ${settings}`
            + (opts.bendingWeight === BENDING_WEIGHT ? '' : ` --bending-weight ${opts.bendingWeight}`));
        console.log(`- In the app (add &source=… for a data set): ${link.url}`
            + (link.left.length ? ` . Not in the link, because the app has no such setting: ${link.left.join(', ')}.`
                : ''));
    }
    else {
        console.log('- The result is the defaults: no move on these grids lowers the reviewed targets\' score by '
            + `more than ${opts.gain}.`);
    }
    if (opts.csv) {
        const written = writeTables(opts.csv, searchTables(result, sets, atResult, atDefaults, scored));
        console.log(`\n## Tables\n${written.map(({ file, rows }) => `${file} (${rows} rows)`).join('\n')}`);
        if (sets.some(set => set.id.startsWith(LOCAL_PREFIX))) {
            console.log('They include the local data sets: keep them out of git (a folder under localdata/ is '
                + 'ignored).');
        }
    }
    console.log(`\n${((performance.now() - began) / 1000).toFixed(0)} s.`);
}

if (import.meta.url === `file://${process.argv[1]}`)
    main();
