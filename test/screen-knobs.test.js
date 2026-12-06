// tools/screen-knobs.mjs: its copy of the app's defaults, the plateau and level-share helpers, and one screen
// against the signature the app shows for the Nile at its defaults.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    KNOB_DEFAULTS, KNOB_VALUES, REGION_DEFAULTS, BOOT_B_SMALL, BOOT_B_LARGE, BOOT_SMALL_N, plateau, flatShare, loadDataSets, defaultRegion, screenRegion,
} from '../tools/screen-knobs.mjs';
import { FEATURE_SCALE_START } from '../src/ui/urlstate.js';
import { SHAPE_DEFAULTS } from '../src/core/fit.js';

test('the screen\'s defaults are the app\'s', () => {
    // main.js imports d3, so its state is read as text
    const main = readFileSync(new URL('../src/ui/main.js', import.meta.url), 'utf8');
    const has = line => assert.ok(main.includes(line), `main.js no longer has "${line}"`);
    has(`logRatio: ${KNOB_DEFAULTS.logRatio},`);
    has(`flat: ${KNOB_DEFAULTS.flat},`);
    has(`epsilon: ${KNOB_DEFAULTS.epsilon},`);
    has(`logKappa: ${KNOB_DEFAULTS.logKappa},`);
    has(`alpha: ${REGION_DEFAULTS.alpha},`);
    has(`bootWeights: '${REGION_DEFAULTS.weights}',`);
    has(`diff: ${REGION_DEFAULTS.diff},`);
    has(`const BAND_SEED = ${REGION_DEFAULTS.seed};`);
    has(`const BOOT_B_SMALL = ${BOOT_B_SMALL};`);
    has(`const BOOT_B_LARGE = ${BOOT_B_LARGE};`);
    has(`const BOOT_SMALL_N = ${BOOT_SMALL_N};`);
    has('region: \'boot\',');
    has('lambdaMode: \'scale\',');
    has('penalty: \'shaped\',');
    has('ambitionFrom: \'ratio\',');
    has(`bendLength: ${KNOB_DEFAULTS.bendLength},`);
    has('extremumCost: SHAPE_DEFAULTS.extremum,');
    has(`inflectionCost: ${KNOB_DEFAULTS.inflectionCost},`);
    assert.equal(KNOB_DEFAULTS.extremumCost, SHAPE_DEFAULTS.extremum);
    assert.equal(REGION_DEFAULTS.scale, FEATURE_SCALE_START);
    assert.equal(KNOB_DEFAULTS.roundingLimit, SHAPE_DEFAULTS.roundingLimit);
});

test('each knob\'s values hold its default once, in ascending order', () => {
    for (const [knob, values] of Object.entries(KNOB_VALUES)) {
        assert.equal(values.filter(v => v === KNOB_DEFAULTS[knob]).length, 1, knob);
        for (let k = 1; k < values.length; k++)
            assert.ok(values[k] > values[k - 1], knob);
    }
});

test('plateau: the stretch of same signatures around the default', () => {
    const cells = [false, true, true, true, false, true].map((same, k) => ({ value: k, same }));
    assert.deepEqual(plateau(cells, 2), { lo: 1, hi: 3, loOpen: false, hiOpen: false });
    const open = [true, true, false].map((same, k) => ({ value: k, same }));
    assert.deepEqual(plateau(open, 1), { lo: 0, hi: 1, loOpen: true, hiOpen: false });
});

test('flatShare: level on the first half, rising on the second', () => {
    const grid = Float64Array.from({ length: 101 }, (_, j) => j / 100);
    const g = grid.map(x => Math.max(0, x - 0.5));
    assert.ok(Math.abs(flatShare(grid, g, 1) - 0.5) < 1e-12);
});

test('the Nile at the defaults: 2 bends, 1 inflection, 1 step, as the app shows', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const screen = screenRegion(defaultRegion(nile.x, nile.y), ['flat']);
    assert.equal(screen.base.signature, '2·0·1·1');
    assert.equal(screen.base.leaves, false);
    const cells = screen.knobs.flat;
    assert.equal(cells.length, KNOB_VALUES.flat.length);
    const at = KNOB_VALUES.flat.indexOf(KNOB_DEFAULTS.flat);
    assert.equal(cells[at].delta, 0);
    assert.equal(cells[0].steps, 0); // nothing toward flat: no steps are counted
});
