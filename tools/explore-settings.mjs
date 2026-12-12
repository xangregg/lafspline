// Scores a design: many settings of the knobs, of the fit and of its region, given as a table, each on every data
// set with a target.
//
// The search (search-settings.mjs) moves one knob at a time, so what it scores lies along the knobs' axes through
// a few settings. That finds a local optimum and says nothing of what the knobs do together, or of the odd
// corners: a fit that fails, leaves the region or changes in a jump when two knobs are both far from their
// defaults. A design fills the space instead: a covering array, a space-filling design or a random sample, made
// elsewhere and read here as a CSV file with a column per knob. Nothing is minimized: every setting is scored as
// the search would score it (tools/targets.mjs scoreSettings) and written out, a row per setting, data set and
// seed, to explore in a statistics package. Each run's bending share is written too (how much of the phase-1
// fit's bending the fit keeps), and each setting's mean of it, so that any weight on it can be tried in the table.
//
// Some knobs do not act at every setting (screen-knobs.mjs knobApplies: the shape costs without shaped bends, q
// without the power penalty, leveled differences' knobs without them and a/ε and the share toward flat with them,
// the feature scale or the undersmoothing without the choice of λ it goes with). A
// design gives them values all the same; two of its settings that differ only in such knobs are one setting,
// scored once, and each row of the table names its knobs that do not act (inert).
//
// A setting takes seconds (every data set and seed is fitted), so they are scored on worker threads
// (explore-worker.mjs), handed out one at a time. The data sets are prepared once and copied to the workers. A
// setting with region knobs off the defaults needs its own regions, which take some 7 times the fits' time: a
// worker keeps those it has made, and is handed the settings whose regions it has before any other. Each
// finished setting is appended to <out>/settings.jsonl, so a run that is stopped goes on where it was when it is
// started again with the same design, data sets and targets (a change in those is refused: mixed scores would
// pass for one run).
//
// Usage: node tools/explore-settings.mjs --design <file.csv> --out <folder> [--levels] [--jobs 4]
//        [--add bendLength=0.02,extremumCost=1.5]... [--bending-weight 0.05] [--data ozone-annual,step]
//        [--seeds 1,2,3] [--with-local] [--own-n]
//   --design: a CSV file with a header line, a column per knob (those left out stay at their defaults) and, if
//   wanted, a column `setting` numbering the rows (else they are numbered from 1); a knob that is a name (penalty,
//   lambdaMode) has the name in its cells;
//   --levels: the design gives each knob's level, 1 for the first value of its grid (screen-knobs.mjs
//   KNOB_VALUES), not the value itself; every level of every knob in the design must occur, so that a design
//   made for other grids is refused;
//   --add: one more setting, as --set of the scoring writes it; may be repeated. The defaults are always added;
//   --bending-weight: the report lists the settings lowest by the mean score + this weight × the mean bending
//   share, as a search would rank them (default: the search's, BENDING_WEIGHT; 0: by the score); the tables are
//   the same whatever it is;
//   --jobs: worker threads; --out: the folder for settings.jsonl and settings.csv (under localdata/ when local
//   data sets are scored: git ignores it); --data, --seeds, --with-local: as for the scores (the local data sets
//   only when asked for).

import { Worker } from 'node:worker_threads';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, appendFileSync, existsSync, mkdirSync } from 'node:fs';
import { KNOB_DEFAULTS, KNOB_VALUES, knobApplies, settingKey, regionKey } from './screen-knobs.mjs';
import {
    prepareTargets, parseSettings, formatSettings, parseBendingWeight, inertNote, LOCAL_PREFIX, BENDING_WEIGHT,
    wantsLocalData,
} from './targets.mjs';
import { RUN_COLUMNS, runCells, knobCell, writeTables } from './search-settings.mjs';
import { SCORING } from '../src/core/targets.js';

export const DEFAULT_JOBS = 4; // worker threads
const LOG_FILE = 'settings.jsonl';
const PROGRESS_EVERY = 60; // seconds between progress lines
const SCORE_DIGITS = 3; // decimals of a score in the report
const BEST_SHOWN = 10; // settings listed in the report, best first
// Region settings a worker is taken to hold (targets.mjs REGION_CACHE keeps as many per data set and seed, the
// oldest going first): the settings whose regions a worker has are handed to it before others.
const WORKER_REGIONS = 32;

/** A setting as a key: its knobs by name, those that do not act there at their defaults (settingKey). */
const keyOf = settingKey;

/**
 * A design read from CSV text: a header line, then a line per setting, a column per knob. Knobs without a column
 * stay at their defaults. A knob that is a number has numbers in its cells, one that is a name (penalty,
 * lambdaMode) one of its grid's names. With levels, every cell is the 1-based number of a value on the knob's
 * grid, and the levels of each knob in the design must be exactly those of its grid: a design made for a grid
 * with another number of values would otherwise be read against the wrong values without a sign of it.
 *
 * @param {string} text
 * @param {{levels?: boolean}} [opts]
 * @returns {{knobs: string[], settings: {setting: number, source: string, knobs: typeof KNOB_DEFAULTS,
 *     levels: Object<string, number>}[]}}  knobs: those the design has a column for; a setting's levels: the
 *     1-based place of each of its values on the knob's grid, where it is on the grid
 */
export function readDesign(text, opts = {}) {
    const lines = text.split(/\r?\n/).map(line => line.trim()).filter(line => line.length > 0);
    if (lines.length < 2)
        throw new Error('the design needs a header line and at least one setting');
    const header = lines[0].split(',').map(name => name.trim());
    const names = header.filter(name => name !== 'setting');
    const unknown = names.filter(name => !(name in KNOB_DEFAULTS));
    if (unknown.length > 0 || names.length === 0 || new Set(header).size !== header.length) {
        throw new Error(`the design's columns must be knobs (${Object.keys(KNOB_DEFAULTS).join(', ')}), each once, `
            + `and may include setting; found ${header.join(', ')}`);
    }
    // a name's cell is read as it is, unless the design gives levels
    const named = name => !opts.levels && typeof KNOB_DEFAULTS[name] === 'string';
    const settings = lines.slice(1).map((line, k) => {
        const texts = line.split(',').map(cell => cell.trim());
        const cells = texts.map((text, j) => (named(header[j]) ? text : Number(text)));
        if (cells.length !== header.length || !cells.every((cell, j) => named(header[j]) || Number.isFinite(cell)))
            throw new Error(`the design's line ${k + 2} must have a number per column: ${line}`);
        const knobs = { ...KNOB_DEFAULTS };
        let setting = k + 1;
        header.forEach((name, j) => {
            if (name === 'setting')
                setting = cells[j];
            else if (named(name) && !KNOB_VALUES[name].includes(cells[j])) {
                throw new Error(`the design's line ${k + 2}: ${name} ${cells[j] || '(empty)'}, which is one of `
                    + `${KNOB_VALUES[name].join(', ')}`);
            }
            else if (!opts.levels)
                knobs[name] = cells[j];
            else if (Number.isInteger(cells[j]) && cells[j] >= 1 && cells[j] <= KNOB_VALUES[name].length)
                knobs[name] = KNOB_VALUES[name][cells[j] - 1];
            else {
                throw new Error(`the design's line ${k + 2}: level ${cells[j]} of ${name}, whose grid has levels 1 `
                    + `to ${KNOB_VALUES[name].length}`);
            }
        });
        return { setting, source: 'design', knobs, levels: levelsOf(knobs) };
    });
    if (opts.levels) {
        for (const name of names) {
            const seen = new Set(settings.map(s => s.levels[name]));
            if (seen.size !== KNOB_VALUES[name].length) {
                throw new Error(`the design uses ${seen.size} levels of ${name}, whose grid has `
                    + `${KNOB_VALUES[name].length}: was it made for other grids?`);
            }
        }
    }
    if (new Set(settings.map(s => s.setting)).size !== settings.length)
        throw new Error('the design\'s setting numbers must differ');
    return { knobs: names, settings };
}

/** The 1-based place of each knob's value on its grid; a value off the grid has none. */
function levelsOf(knobs) {
    const levels = {};
    for (const name of Object.keys(KNOB_VALUES)) {
        const at = KNOB_VALUES[name].indexOf(knobs[name]);
        if (at >= 0)
            levels[name] = at + 1;
    }
    return levels;
}

/**
 * A setting's scores, reduced to what the tables are made from and what is worth keeping to make others later:
 * no sentences (readings, statements), every number.
 *
 * @param {ReturnType<typeof import('./targets.mjs').scoreSettings>} scores
 * @returns {{mean: number, bending: number, worst: {id: string, score: number}|null, rows: {id: string,
 *     score: number, bending: number, runs: {label: string, score: number, scoreOwn: number, leaves: boolean,
 *     bending: object|null, region: object|null, shape: object|null, fit: object|null, violations: number[],
 *     penalties: number[]}[]}[]}}  mean, worst: of the reviewed data sets' scores; bending: the mean of their
 *     bending shares
 */
export function compactScores(scores) {
    return { mean: scores.reviewed.mean, bending: scores.bending.reviewed, worst: scores.reviewed.worst,
        rows: scores.rows.map(row => ({ id: row.id, score: row.score, bending: row.bending,
            runs: row.runs.map(run => ({ label: run.label, score: run.score, scoreOwn: run.scoreOwn,
                leaves: run.leaves, bending: run.bending, region: run.region, shape: run.shape, fit: run.fit,
                violations: run.violations,
                penalties: run.penalties })) })) };
}

/**
 * Scores settings on worker threads. Each worker gets a copy of the prepared data sets and is sent one setting at
 * a time, the next when it answers, so a slow setting holds up one worker only. O(settings) fits of every data
 * set and seed; a setting already in `done` is not scored again, and of settings with the same key (keyOf: they
 * differ only in knobs that do not act there) one is scored, for all of them.
 *
 * A worker keeps the regions it has made (targets.mjs regionFor), so it is sent a setting whose regions it has,
 * else one whose regions no worker has, else any: settings that share their region knobs mostly go to one worker,
 * and their regions are made once. The order the settings are scored in does not change their scores.
 *
 * @param {ReturnType<typeof prepareTargets>['sets']} sets
 * @param {{knobs: typeof KNOB_DEFAULTS}[]} settings
 * @param {{jobs?: number, done?: Map<string, object>, onDone?: function(number, object, boolean): void}} [opts]
 *     done: results by a setting's key (keyOf), from an earlier run; onDone: called with a setting's index and
 *     result as each is ready, and whether it was scored now (once per key: not for a setting that shares
 *     another's result)
 * @returns {Promise<object[]>}  compactScores' result for each setting, in the settings' order, each with the
 *     seconds it took
 */
export function runDesign(sets, settings, opts = {}) {
    const results = new Array(settings.length);
    const queue = [];
    const sharing = new Map(); // by key: the settings waiting for the one in the queue
    settings.forEach((setting, index) => {
        const key = keyOf(setting.knobs);
        const known = opts.done?.get(key);
        if (known) {
            results[index] = known;
            opts.onDone?.(index, known, false);
        }
        else if (sharing.has(key))
            sharing.get(key).push(index);
        else {
            sharing.set(key, []);
            queue.push(index);
        }
    });
    if (queue.length === 0)
        return Promise.resolve(results);
    const jobs = Math.min(opts.jobs ?? DEFAULT_JOBS, queue.length);
    const atDefaults = regionKey(KNOB_DEFAULTS); // every worker has these regions from the start
    return new Promise((resolve, reject) => {
        const workers = [];
        const held = new Map(); // worker → the region keys it is taken to hold, oldest first
        let left = queue.length;
        let failed = false;
        const stop = () => Promise.all(workers.map(worker => worker.terminate()));
        const next = worker => {
            if (queue.length === 0)
                return;
            const mine = held.get(worker);
            const regions = queue.map(index => regionKey(settings[index].knobs));
            let at = regions.findIndex(key => key === atDefaults || mine.includes(key));
            if (at < 0)
                at = regions.findIndex(key => !workers.some(other => held.get(other).includes(key)));
            if (at < 0)
                at = 0;
            const [index] = queue.splice(at, 1);
            if (regions[at] !== atDefaults && !mine.includes(regions[at])) {
                mine.push(regions[at]);
                if (mine.length > WORKER_REGIONS)
                    mine.shift();
            }
            worker.postMessage({ index, knobs: settings[index].knobs });
        };
        for (let k = 0; k < jobs; k++) {
            const worker = new Worker(new URL('./explore-worker.mjs', import.meta.url), { workerData: { sets } });
            workers.push(worker);
            held.set(worker, []);
        }
        for (const worker of workers) {
            worker.on('message', ({ index, result }) => {
                results[index] = result;
                opts.onDone?.(index, result, true);
                for (const other of sharing.get(keyOf(settings[index].knobs))) {
                    results[other] = result;
                    opts.onDone?.(other, result, false);
                }
                left--;
                if (left === 0)
                    stop().then(() => resolve(results));
                else
                    next(worker);
            });
            worker.on('error', err => {
                if (failed)
                    return;
                failed = true;
                stop().then(() => reject(err));
            });
            next(worker);
        }
    });
}

/**
 * Which of the settings is the defaults: by its key, not by where it came from, since a design may hold the
 * defaults as one of its own rows (they are then not added a second time).
 *
 * @param {{knobs: typeof KNOB_DEFAULTS}[]} settings
 * @returns {number}  its index, −1 when none is
 */
export function defaultsIndex(settings) {
    const key = keyOf(KNOB_DEFAULTS);
    return settings.findIndex(setting => keyOf(setting.knobs) === key);
}

/**
 * A scored design as a table, one row per setting, data set and seed, like the search's settings table (its
 * columns of the same name mean the same): the setting's number in the design, where it came from (source:
 * design, defaults or added), setting_score (the mean over the reviewed data sets, a signal's score its mean over
 * the seeds, each data set by its target's weight: the same on every row of a setting), setting_bending (the
 * mean of their bending shares, combined the same way: a search with a bending weight minimizes setting_score +
 * weight × setting_bending), inert (the knobs that do not act at the setting, whose values there say nothing:
 * knobApplies), a column per knob with its value (a name for penalty and lambdaMode) and one with its level on
 * the knob's grid (empty off the grid), and the run (runCells).
 *
 * @param {ReturnType<typeof readDesign>['settings']} settings
 * @param {Awaited<ReturnType<typeof runDesign>>} results
 * @returns {{columns: string[], rows: object[]}}
 */
export function designTable(settings, results) {
    const names = Object.keys(KNOB_DEFAULTS);
    const rows = settings.flatMap((setting, k) => {
        const cells = { setting: setting.setting, source: setting.source,
            setting_score: Number.isFinite(results[k].mean) ? results[k].mean : '',
            setting_bending: Number.isFinite(results[k].bending) ? results[k].bending : '',
            inert: names.filter(name => !knobApplies(name, setting.knobs)).join(' ') };
        for (const name of names) {
            cells[name] = knobCell(setting.knobs[name]);
            cells[`${name}_level`] = setting.levels[name];
        }
        return results[k].rows.flatMap(row => row.runs.map(run => ({ ...cells, ...runCells(row.id, run) })));
    });
    return { columns: ['setting', 'source', 'setting_score', 'setting_bending', 'inert', ...names,
        ...names.map(name => `${name}_level`), ...RUN_COLUMNS], rows };
}

/**
 * What a run of the tool depends on besides the settings, as a short hash: the data sets, their seeds, their
 * targets, the sizes of their grids, how the features are scored (SCORING), which knobs a setting has (a
 * setting scored before a knob existed has no value for it, nor what the tables say of its runs since) and the
 * region knobs' defaults, which make the region every fit is measured with. A log of finished settings is used
 * again only under the same one.
 */
export function fingerprint(sets) {
    const what = sets.map(set => [set.id, set.target, set.runs.map(run => [run.label, run.region.grid.length,
        run.height])]);
    return createHash('sha256').update(JSON.stringify([SCORING, Object.keys(KNOB_DEFAULTS),
        regionKey(KNOB_DEFAULTS), what])).digest('hex').slice(0, 16);
}

/**
 * The settings already scored, from a run's log: a line of JSON per setting, written as each was done. A last line
 * cut off when the run was stopped is left out (that setting is scored again) and closed with a line end, so
 * that the next line written is not lost with it.
 *
 * @param {string} file  the log; it need not exist
 * @param {string} print  the run's fingerprint: a log written under another one is refused
 * @returns {Map<string, object>}  each setting's result by its key (keyOf)
 */
export function readLog(file, print) {
    const done = new Map();
    if (!existsSync(file))
        return done;
    const text = readFileSync(file, 'utf8');
    // a line cut off when the run was stopped is closed, or the next setting's line would be lost with it
    if (text.length > 0 && !text.endsWith('\n'))
        appendFileSync(file, '\n');
    for (const line of text.split('\n').filter(part => part.length > 0)) {
        let entry;
        try {
            entry = JSON.parse(line);
        }
        catch {
            continue; // a line cut off when the run was stopped: that setting is scored again
        }
        if (entry.fingerprint !== print) {
            throw new Error(`${file} holds settings scored on other data sets, seeds or targets, or by an `
                + 'earlier scoring or with other knobs: use another folder, or delete the file');
        }
        done.set(entry.key, entry.result);
    }
    return done;
}

/**
 * The command line's options.
 *
 * @param {string[]} argv  the arguments after the script's name
 * @returns {object}  localData: whether the data sets of localdata/ are taken (wantsLocalData)
 */
export function parseArgs(argv) {
    const opts = { design: null, out: null, levels: false, jobs: DEFAULT_JOBS, add: [], data: null, seeds: [1],
        localData: null, sizes: true, bendingWeight: BENDING_WEIGHT };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--design')
            opts.design = argv[++i];
        else if (argv[i] === '--out')
            opts.out = argv[++i];
        else if (argv[i] === '--levels')
            opts.levels = true;
        else if (argv[i] === '--jobs')
            opts.jobs = Number(argv[++i]);
        else if (argv[i] === '--add')
            opts.add.push(parseSettings(argv[++i]));
        else if (argv[i] === '--bending-weight')
            opts.bendingWeight = parseBendingWeight(argv[++i]);
        else if (argv[i] === '--data')
            opts.data = new Set(argv[++i].split(','));
        else if (argv[i] === '--own-n')
            opts.sizes = false;
        else if (argv[i] === '--seeds')
            opts.seeds = argv[++i].split(',').map(Number);
        else if (argv[i] === '--no-local')
            opts.localData = false;
        else if (argv[i] === '--with-local')
            opts.localData = true;
        else
            throw new Error(`unknown argument ${argv[i]}`);
    }
    if (!opts.design || !opts.out)
        throw new Error('--design <file.csv> and --out <folder> are needed');
    if (!(Number.isInteger(opts.jobs) && opts.jobs >= 1))
        throw new Error('--jobs: a whole number, 1 or more');
    opts.localData = wantsLocalData(opts.localData, opts.data);
    return opts;
}

/** The commit the tool ran at and whether the targets differ from it, for the report; empty outside a checkout. */
function checkout() {
    try {
        const run = args => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
        const dirty = run(['status', '--porcelain', '--', 'targets', 'src', 'tools']).trim().length > 0;
        return `commit ${run(['rev-parse', '--short', 'HEAD']).trim()}${dirty ? ', with uncommitted changes' : ''}`;
    }
    catch {
        return '';
    }
}

async function main() {
    const opts = parseArgs(process.argv.slice(2));
    const fmt = v => (Number.isFinite(v) ? v.toFixed(SCORE_DIGITS) : 'none');
    const began = performance.now();
    const design = readDesign(readFileSync(opts.design, 'utf8'), { levels: opts.levels });
    // the defaults and the settings added, numbered on from the design's largest number
    const settings = [...design.settings];
    // as written: two rows may be one setting once the knobs that do not act are set aside, but not the same row
    const asWritten = knobs => Object.keys(knobs).sort().map(name => `${name}=${knobs[name]}`).join(',');
    const seen = new Set(settings.map(s => asWritten(s.knobs)));
    if (seen.size !== settings.length)
        throw new Error('the design has the same setting more than once');
    let number = Math.max(...settings.map(s => s.setting));
    const extra = [['defaults', { ...KNOB_DEFAULTS }], ...opts.add.map(set => ['added', { ...KNOB_DEFAULTS, ...set }])];
    for (const set of opts.add.filter(added => inertNote(added)))
        console.log(`Note, of --add ${formatSettings({ ...KNOB_DEFAULTS, ...set })}: ${inertNote(set)}.`);
    for (const [source, knobs] of extra) {
        // the defaults are added unless the design has them, whatever its knobs that do not act there say
        const has = source === 'defaults' ? defaultsIndex(settings) >= 0 : seen.has(asWritten(knobs));
        if (!has) {
            seen.add(asWritten(knobs));
            settings.push({ setting: ++number, source, knobs, levels: levelsOf(knobs) });
        }
    }
    const distinct = new Set(settings.map(s => keyOf(s.knobs)));

    const { sets: all } = prepareTargets(opts);
    const sets = all.filter(set => set.target.reviewed);
    if (sets.length === 0)
        throw new Error('no reviewed target among these data sets: there is nothing to score against');
    const runs = sets.reduce((a, set) => a + set.runs.length, 0);
    const print = fingerprint(sets);
    mkdirSync(opts.out, { recursive: true });
    const log = `${opts.out.replace(/\/$/, '')}/${LOG_FILE}`;
    const done = readLog(log, print);
    const waiting = [...distinct].filter(key => !done.has(key)).length;
    console.log(`# A design scored: ${design.settings.length} settings from ${opts.design} (columns: `
        + `${design.knobs.join(', ')}${opts.levels ? '; as levels of the grids' : ''}) and `
        + `${settings.length - design.settings.length} more (the defaults, --add), on ${sets.length} reviewed `
        + `targets, ${runs} runs each${opts.seeds.length > 1 ? ` (signals at seeds ${opts.seeds.join(', ')})` : ''}.`);
    const local = sets.filter(set => set.id.startsWith(LOCAL_PREFIX)).length;
    if (local > 0) {
        console.log(`${local} of the targets ${local === 1 ? 'is' : 'are'} of local data sets (localdata/, this `
            + 'machine only, asked for): these tables cannot be made again from the repository.');
    }
    if (distinct.size < settings.length) {
        console.log(`${settings.length - distinct.size} of them differ from another only in knobs that do not act `
            + `there (the table's inert column), so ${distinct.size} are scored.`);
    }
    console.log('A fit is made in its setting\'s own region and measured with the yardstick, one fixed region '
        + '(score; score_own_region: in its own region). Nothing counts what a region claims.');
    console.log(`${checkout() || 'not in a checkout'}; data sets, seeds and targets ${print}. `
        + `${distinct.size - waiting} already in ${log}, `
        + (waiting > 0 ? `${waiting} to score on ${Math.min(opts.jobs, waiting)} worker threads.` : 'none to score.'));

    let scored = 0;
    let told = performance.now();
    // every result goes through JSON, as those read from the log have, so that a run that went on from a log
    // writes the tables a run in one go writes (JSON has no number that is not finite)
    const viaLog = result => JSON.parse(JSON.stringify(result));
    const scoredNow = await runDesign(sets, settings, { jobs: opts.jobs, done, onDone: (index, result, fresh) => {
        if (!fresh)
            return;
        appendFileSync(log, `${JSON.stringify({ fingerprint: print, key: keyOf(settings[index].knobs),
            setting: settings[index].setting, result })}\n`);
        scored++;
        if (performance.now() - told > PROGRESS_EVERY * 1000 || scored === waiting) {
            told = performance.now();
            const elapsed = (told - began) / 1000;
            console.log(`${scored} of ${waiting} scored after ${elapsed.toFixed(0)} s`
                + (scored < waiting ? `, about ${(elapsed / scored * (waiting - scored)).toFixed(0)} s to go` : ''));
        }
    } });
    const results = scoredNow.map(viaLog);

    const table = designTable(settings, results);
    const written = writeTables(opts.out, { settings: table });
    const count = test => table.rows.filter(test).length;
    console.log('\n## Runs');
    console.log(`${table.rows.length} runs: ${count(row => row.failed === 1)} failed, `
        + `${count(row => row.leaves === 1)} leave the region, ${count(row => row.settled === 0)} did not settle, `
        + `${count(row => row.clamped === 1)} clamped (the ambition asked for was above the top of its range, so `
        + 'the fit does not depend on logRatio and epsilon there, or under leveled differences on fitScale).');
    // ranked as a search would rank them: by the score, with the weighted bending share on top when asked
    const weight = opts.bendingWeight;
    const ranked = result => (weight > 0 ? result.mean + weight * result.bending : result.mean);
    const order = settings.map((setting, k) => ({ setting, result: results[k] }))
        .sort((a, b) => ranked(a.result) - ranked(b.result));
    const defaults = settings[defaultsIndex(settings)];
    const at = order.find(entry => entry.setting === defaults);
    console.log(`\n## Scores\nThe defaults score ${fmt(at.result.mean)} and keep ${fmt(at.result.bending)} of the `
        + 'phase-1 fit\'s bending (the mean bending share, which is not part of a score)'
        + (weight > 0 ? `: ${fmt(ranked(at.result))} with the bending at weight ${weight}, which the settings are `
            + 'ranked by here' : '')
        + `; ${order.filter(entry => ranked(entry.result) < ranked(at.result)).length} of the other `
        + `${settings.length - 1} settings are lower. The lowest (score, bending share${weight > 0 ? ', both' : ''}):`);
    for (const { setting, result } of order.slice(0, BEST_SHOWN)) {
        console.log(`${fmt(result.mean)}  ${fmt(result.bending)}${weight > 0 ? `  ${fmt(ranked(result))}` : ''}  `
            + `setting ${setting.setting} (${setting.source}): `
            + `${formatSettings(setting.knobs) || 'the defaults'}; worst ${result.worst?.id} `
            + `${fmt(result.worst?.score)}`);
    }
    console.log(`\n## Tables\n${written.map(({ file, rows }) => `${file} (${rows} rows)`).join('\n')}`);
    console.log(`${log}: a line per setting, with every feature's violation and penalty.`);
    if (sets.some(set => set.id.startsWith(LOCAL_PREFIX)))
        console.log('They include the local data sets: keep them out of git (a folder under localdata/ is ignored).');
    console.log(`\n${((performance.now() - began) / 1000).toFixed(0)} s.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    main().catch(err => {
        console.error(err.message ?? err);
        process.exit(1);
    });
}
