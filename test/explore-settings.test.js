// Scoring a design of settings (tools/explore-settings.mjs): reading the design, and the same scores from worker
// threads as from scoring in place.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    readDesign, runDesign, designTable, compactScores, fingerprint, readLog,
} from '../tools/explore-settings.mjs';
import { RUN_COLUMNS, runCells, csvText } from '../tools/search-settings.mjs';
import { prepareTargets, scoreSettings } from '../tools/targets.mjs';
import { KNOB_DEFAULTS, KNOB_VALUES } from '../tools/screen-knobs.mjs';

test('a design is read as values, or as levels of the grids; knobs without a column stay at their defaults', () => {
    const values = readDesign('setting,bendLength,flat\n7,0.02,0.3\n9,0.033,0.15\n');
    assert.deepEqual(values.knobs, ['bendLength', 'flat']);
    assert.deepEqual(values.settings.map(s => s.setting), [7, 9]);
    assert.deepEqual(values.settings[0].knobs, { ...KNOB_DEFAULTS, bendLength: 0.02, flat: 0.3 });
    assert.equal(values.settings[0].source, 'design');
    // a value on the grid has its level, one off the grid has none; the knobs left out have their defaults'
    assert.equal(values.settings[0].levels.bendLength, KNOB_VALUES.bendLength.indexOf(0.02) + 1);
    assert.equal(values.settings[1].levels.bendLength, undefined);
    assert.equal(values.settings[1].levels.epsilon, KNOB_VALUES.epsilon.indexOf(KNOB_DEFAULTS.epsilon) + 1);

    // levels: 1 is the grid's first value; the rows are numbered from 1 without a setting column
    const count = KNOB_VALUES.epsilon.length;
    const lines = KNOB_VALUES.epsilon.map((_, k) => `${k + 1},${count - k}`);
    const levels = readDesign(`epsilon,logKappa\r\n${lines.join('\r\n')}\r\n`, { levels: true });
    assert.equal(KNOB_VALUES.logKappa.length, count, 'the test wants two grids of one length');
    assert.deepEqual(levels.settings.map(s => s.setting), lines.map((_, k) => k + 1));
    levels.settings.forEach((s, k) => {
        assert.equal(s.knobs.epsilon, KNOB_VALUES.epsilon[k]);
        assert.equal(s.knobs.logKappa, KNOB_VALUES.logKappa[count - 1 - k]);
        assert.deepEqual([s.levels.epsilon, s.levels.logKappa], [k + 1, count - k]);
        assert.equal(s.knobs.flat, KNOB_DEFAULTS.flat);
    });
});

test('a design that cannot be read as asked is refused', () => {
    assert.throws(() => readDesign('bendLength\n'), /header line and at least one setting/);
    assert.throws(() => readDesign('bendLength,stiffness\n0.02,1\n'), /columns must be knobs/);
    assert.throws(() => readDesign('bendLength,bendLength\n0.02,0.03\n'), /columns must be knobs/);
    assert.throws(() => readDesign('setting\n1\n'), /columns must be knobs/);
    assert.throws(() => readDesign('bendLength,flat\n0.02\n'), /line 2 must have a number per column/);
    assert.throws(() => readDesign('bendLength\n0.02\nshort\n'), /line 3 must have a number per column/);
    assert.throws(() => readDesign('setting,bendLength\n1,0.02\n1,0.03\n'), /setting numbers must differ/);
    // as levels: a value that is no level, a level past the grid's end, and a design that leaves levels out
    // (one made for a shorter grid would be read against the wrong values)
    assert.throws(() => readDesign('bendLength\n0.02\n', { levels: true }), /level 0.02 of bendLength/);
    const past = KNOB_VALUES.epsilon.length + 1;
    assert.throws(() => readDesign(`epsilon\n${past}\n`, { levels: true }), new RegExp(`level ${past} of epsilon`));
    assert.throws(() => readDesign('epsilon\n1\n2\n', { levels: true }), /uses 2 levels of epsilon/);
});

test('settings scored on worker threads score as they do in place, whatever the number of workers', async () => {
    const { sets } = prepareTargets({ data: new Set(['nile-flow', 'step']), seeds: [1, 2] });
    const design = readDesign('setting,bendLength,extremumCost\n1,0.02,1.5\n2,0.1,0\n3,0.05,4\n');
    const settings = [...design.settings,
        { setting: 4, source: 'defaults', knobs: { ...KNOB_DEFAULTS }, levels: design.settings[0].levels }];
    // a fit's time is the one thing that differs from run to run
    const timeless = results => JSON.parse(JSON.stringify(results, (name, value) =>
        (name === 'ms' || name === 'seconds' ? undefined : value)));
    const inPlace = settings.map(s => compactScores(scoreSettings(sets, s.knobs)));
    const order = [];
    const one = await runDesign(sets, settings, { jobs: 1, onDone: (index, result, fresh) => order.push(fresh) });
    const two = await runDesign(sets, settings, { jobs: 2 });
    assert.deepEqual(timeless(one), timeless(inPlace));
    assert.deepEqual(timeless(two), timeless(inPlace));
    assert.deepEqual(order, [true, true, true, true]);
    assert.ok(one.every(result => result.seconds > 0));
    assert.ok(inPlace.some(result => result.mean !== inPlace[0].mean), 'the settings should not all score alike');

    // a setting already scored is not scored again: it is taken by its knobs, in whatever order they are written
    const key = Object.keys(KNOB_DEFAULTS).sort().map(name => `${name}=${settings[1].knobs[name]}`).join(',');
    const told = [];
    const again = await runDesign(sets, settings.slice(0, 2), { jobs: 2, done: new Map([[key, { mean: -1 }]]),
        onDone: (index, result, fresh) => told.push([index, fresh]) });
    assert.equal(again[1].mean, -1);
    assert.deepEqual(timeless([again[0]]), timeless([inPlace[0]]));
    assert.deepEqual(told.sort((a, b) => a[0] - b[0]), [[0, true], [1, false]]);

    // the table: a row per setting, data set and seed, the setting's score the mean on each of its rows
    const table = designTable(settings, one);
    const runs = sets.reduce((a, set) => a + set.runs.length, 0);
    assert.equal(table.rows.length, settings.length * runs);
    for (const name of ['setting', 'source', 'setting_score', 'setting_bending', 'bendLength', 'bendLength_level',
        'bending_share', ...RUN_COLUMNS])
        assert.ok(table.columns.includes(name), name);
    settings.forEach((s, k) => {
        const rows = table.rows.filter(row => row.setting === s.setting);
        assert.equal(rows.length, runs);
        assert.ok(rows.every(row => row.setting_score === inPlace[k].mean && row.source === s.source
            && row.bendLength === s.knobs.bendLength && row.extremumCost === s.knobs.extremumCost));
        assert.deepEqual(rows.map(row => row.score), inPlace[k].rows.flatMap(row => row.runs.map(run => run.score)));
        assert.ok(rows.every(row => row.failed === 0 && row.settled !== undefined && row.ed > 0));
        // the bending shares: each run's, and their mean over the data sets on every row of the setting
        assert.ok(rows.every(row => row.setting_bending === inPlace[k].bending && row.bending_share > 0));
        assert.deepEqual(rows.map(row => row.bending_share),
            inPlace[k].rows.flatMap(row => row.runs.map(run => run.bending.share)));
    });
    // a fit that failed has no bending: its cells are empty, not 0
    const failed = runCells('step', { label: '1', score: 1, leaves: false, bending: null, shape: null, fit: null,
        penalties: [NaN] });
    assert.deepEqual([failed.failed, failed.bending_share, failed.bending_fit], [1, undefined, undefined]);
    assert.equal(csvText(['failed', 'bending_share'], [failed]), 'failed,bending_share\n1,\n');
    assert.deepEqual([...new Set(table.rows.map(row => row.data_set))].sort(), ['nile-flow', 'step']);
});

test('the fingerprint of a run changes with a target, a seed or a data set', () => {
    const { sets } = prepareTargets({ data: new Set(['nile-flow', 'step']), seeds: [1] });
    const print = fingerprint(sets);
    assert.match(print, /^[0-9a-f]{16}$/);
    assert.equal(fingerprint(structuredClone(sets)), print);
    const edited = structuredClone(sets);
    edited[0].target.features[0].weight = (edited[0].target.features[0].weight ?? 1) + 1;
    assert.notEqual(fingerprint(edited), print);
    assert.notEqual(fingerprint(sets.slice(0, 1)), print);
    const { sets: seeded } = prepareTargets({ data: new Set(['nile-flow', 'step']), seeds: [2] });
    assert.notEqual(fingerprint(seeded), print);
});

test('a log cut off mid-line loses that setting only, not the one written after it', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lafspline-explore-'));
    try {
        const file = join(dir, 'settings.jsonl');
        assert.equal(readLog(file, 'abc').size, 0, 'no log yet');
        const line = (key, mean) => `${JSON.stringify({ fingerprint: 'abc', key, result: { mean } })}\n`;
        // two settings done, and a third cut off when the run was stopped
        writeFileSync(file, line('a', 1) + line('b', 2) + line('c', 3).slice(0, 20));
        const done = readLog(file, 'abc');
        assert.deepEqual([...done.keys()], ['a', 'b']);
        assert.equal(done.get('b').mean, 2);
        // regression: the next line written was glued to the cut one and lost with it on the run after
        appendFileSync(file, line('d', 4));
        assert.deepEqual([...readLog(file, 'abc').keys()], ['a', 'b', 'd']);
        assert.ok(readFileSync(file, 'utf8').endsWith(line('d', 4)));
        // a whole log is left as it is, and one written for other data sets, seeds or targets is refused
        const before = readFileSync(file, 'utf8');
        readLog(file, 'abc');
        assert.equal(readFileSync(file, 'utf8'), before);
        assert.throws(() => readLog(file, 'xyz'), /scored on other data sets, seeds or targets/);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
});
