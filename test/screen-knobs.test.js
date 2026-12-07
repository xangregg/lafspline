// tools/screen-knobs.mjs: its copy of the app's defaults, the plateau and level-share helpers, and one screen
// against the signature the app shows for the Nile at its defaults.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    KNOB_DEFAULTS, KNOB_VALUES, REGION_DEFAULTS, REGION_KNOBS, SCREEN_KNOBS, BOOT_B_SMALL, BOOT_B_LARGE,
    BOOT_SMALL_N, plateau, flatShare, loadDataSets, defaultRegion, regionAt, fitAt, signature, screenRegion,
    knobApplies, effectiveKnobs, settingKey, regionKey,
} from '../tools/screen-knobs.mjs';
import { FEATURE_SCALE_START, PENALTIES, UNDERSMOOTH_VALUES } from '../src/ui/urlstate.js';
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
    // the penalty, the region's coverage and its choice of λ
    has(`penalty: '${KNOB_DEFAULTS.penalty}',`);
    has(`q: ${KNOB_DEFAULTS.q},`);
    has(`lambdaMode: '${KNOB_DEFAULTS.lambdaMode}',`);
    has('featureScale: FEATURE_SCALE_START,');
    has('undersmooth: 1 / 4,');
    assert.equal(KNOB_DEFAULTS.undersmooth, 1 / 4);
    assert.equal(KNOB_DEFAULTS.alpha, REGION_DEFAULTS.alpha);
    assert.equal(KNOB_DEFAULTS.featureScale, FEATURE_SCALE_START);
    assert.deepEqual([...KNOB_VALUES.penalty].sort(), [...PENALTIES].sort());
    assert.deepEqual([...KNOB_VALUES.undersmooth].sort(), [...UNDERSMOOTH_VALUES].sort());
});

test('each knob\'s values hold its default once, numbers in ascending order and names each once', () => {
    assert.deepEqual(Object.keys(KNOB_VALUES), Object.keys(KNOB_DEFAULTS));
    for (const [knob, values] of Object.entries(KNOB_VALUES)) {
        assert.equal(values.filter(v => v === KNOB_DEFAULTS[knob]).length, 1, knob);
        assert.ok(values.every(v => typeof v === typeof KNOB_DEFAULTS[knob]), knob);
        assert.equal(new Set(values).size, values.length, knob);
        for (let k = 1; k < values.length && typeof values[0] === 'number'; k++)
            assert.ok(values[k] > values[k - 1], knob);
    }
    // the screen moves the fit's number knobs, and none of the region's
    assert.ok(SCREEN_KNOBS.every(knob => typeof KNOB_DEFAULTS[knob] === 'number' && !REGION_KNOBS.includes(knob)));
});

test('a knob that does not act at a setting does not tell two settings apart', () => {
    const shaped = { ...KNOB_DEFAULTS };
    const sparse = { ...KNOB_DEFAULTS, penalty: 'sparse' };
    const gcv = { ...KNOB_DEFAULTS, lambdaMode: 'gcv' };
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, shaped)), ['q', 'undersmooth']);
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, sparse)),
        ['bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit', 'q', 'undersmooth']);
    assert.ok(knobApplies('q', { ...KNOB_DEFAULTS, penalty: 'power' }));
    assert.ok(knobApplies('undersmooth', gcv) && !knobApplies('featureScale', gcv));
    // the same setting, whatever the knobs that do not act there say, and in whatever order it is written
    assert.equal(settingKey({ ...sparse, bendLength: 0.1, q: 0.5 }), settingKey(sparse));
    assert.notEqual(settingKey({ ...sparse, flat: 0.3 }), settingKey(sparse));
    assert.notEqual(settingKey({ ...shaped, bendLength: 0.1 }), settingKey(shaped));
    assert.equal(settingKey(Object.fromEntries(Object.entries(shaped).reverse())), settingKey(shaped));
    assert.deepEqual(effectiveKnobs({ ...gcv, featureScale: 0.2 }), gcv);
    // a region's key holds its knobs alone
    assert.equal(regionKey({ ...gcv, featureScale: 0.2, flat: 0.5, penalty: 'power' }), regionKey(gcv));
    assert.notEqual(regionKey({ ...gcv, undersmooth: 1 }), regionKey(gcv));
    assert.notEqual(regionKey({ ...shaped, alpha: 0.95 }), regionKey(shaped));
});

test('the Nile under each penalty, and in a region at other knobs, as the app shows them', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const region = defaultRegion(nile.x, nile.y);
    const at = penalty => fitAt(region, { ...KNOB_DEFAULTS, penalty });
    // the app's readouts at the defaults (2026-12-06): the largest |g − c|/h and the effective dimension
    const shown = { shaped: [0.7666, 1.999], sparse: [0.7665, 1.999], power: [1.0001, 3.442],
        quadratic: [1.0003, 2.866] };
    for (const [penalty, [ratio, ed]] of Object.entries(shown)) {
        const fit = at(penalty);
        assert.ok(Math.abs(fit.maxRatio - ratio) < 5e-5, `${penalty}: largest ratio ${fit.maxRatio}`);
        assert.ok(Math.abs(fit.ed - ed) < 5e-4, `${penalty}: ED ${fit.ed}`);
        assert.equal(fit.leaves, false, penalty);
    }
    // what each penalty counts: only shaped bends say where their bends are
    assert.equal(signature(at('shaped')), '2·0·1·1');
    assert.equal(signature(at('sparse')), '2·–·–·1');
    assert.equal(signature(at('quadratic')), 'smooth');
    assert.ok(at('shaped').bendAt.length === 2 && at('sparse').bendAt === undefined);
    assert.throws(() => fitAt(region, { ...KNOB_DEFAULTS, penalty: 'cubic' }), /penalty cubic/);
    // the region at the defaults is regionAt's, to the last bit, and its knobs change it on the same check grid
    assert.deepEqual(regionAt(nile.x, nile.y, { ...KNOB_DEFAULTS }).half, region.half);
    const wide = regionAt(nile.x, nile.y, { ...KNOB_DEFAULTS, alpha: 0.99 });
    assert.deepEqual(wide.grid, region.grid);
    assert.ok(wide.half.every((h, j) => h > region.half[j]));
    const gcv = regionAt(nile.x, nile.y, { ...KNOB_DEFAULTS, lambdaMode: 'gcv' });
    assert.equal(gcv.params.lambdaSource, 'gcv');
    assert.equal(gcv.params.undersmooth, KNOB_DEFAULTS.undersmooth);
    assert.notDeepEqual(gcv.half, region.half);
    // a feature scale says nothing under GCV
    assert.deepEqual(regionAt(nile.x, nile.y, { ...KNOB_DEFAULTS, lambdaMode: 'gcv', featureScale: 0.3 }).half,
        gcv.half);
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

test('the terrace prototype joins dog ages\' step inside the rise and leaves a level stretch the region holds', () => {
    const [dog, colorado, bikes] = ['dog-ages', 'colorado-lees-ferry-peaks', 'bike-sharing-temperature'].map(id => {
        const [set] = loadDataSets({ data: new Set([id]), seeds: [1] });
        return defaultRegion(set.x, set.y);
    });
    // regression: at the defaults the fit is level over about 1.25 to 1.63, inside the rise, where the region is
    // nearly twice as wide as at its median; the stretch stands in for 0.28 half-widths of rise
    const now = fitAt(dog, KNOB_DEFAULTS);
    assert.equal(signature(now), '3·0·2·2');
    assert.equal(now.terraces.length, 1);
    assert.ok(Math.abs(now.terraces[0].x0 - 1.2517) < 1e-3 && Math.abs(now.terraces[0].x1 - 1.6313) < 1e-3);
    assert.ok(Math.abs(now.terraces[0].rise - 0.28) < 0.01, `${now.terraces[0].rise}`);
    assert.deepEqual(fitAt(dog, KNOB_DEFAULTS, { terrace: 0 }).g, now.g);
    // with the prototype the rise is one piece: a single bend where it levels off, no inflection, inside the region
    const joined = fitAt(dog, KNOB_DEFAULTS, { terrace: 1 });
    assert.equal(signature(joined), '1·0·0·1');
    assert.equal(joined.terraces.length, 0);
    assert.equal(joined.leaves, false);
    // Colorado's peaks after the dam: level over 1969.5 to 1982.2 between two falls, standing in for 1.5
    // half-widths, above the threshold and left as it is
    const held = fitAt(colorado, KNOB_DEFAULTS);
    assert.equal(held.terraces.length, 1);
    assert.ok(Math.abs(held.terraces[0].rise - 1.49) < 0.01, `${held.terraces[0].rise}`);
    assert.deepEqual(fitAt(colorado, KNOB_DEFAULTS, { terrace: 1 }).g, held.g);
    // a join is kept only when the cost falls: the bike rentals' step near 16 degrees reads 0.69, under the
    // threshold, so its joins are tried, and it stays (joined, the fit touches or leaves the region)
    const tried = fitAt(bikes, KNOB_DEFAULTS);
    assert.ok(tried.terraces.some(tr => Math.abs(tr.rise - 0.69) < 0.01), JSON.stringify(tried.terraces));
    const kept = fitAt(bikes, KNOB_DEFAULTS, { terrace: 1 });
    assert.ok(kept.terraceTried > 0, `${kept.terraceTried}`);
    assert.deepEqual(kept.g, tried.g);
});

test('the share toward flat by the region\'s width takes dog ages\' step out of the rise and keeps Colorado\'s', () => {
    const [dog, colorado] = ['dog-ages', 'colorado-lees-ferry-peaks'].map(id => {
        const [set] = loadDataSets({ data: new Set([id]), seeds: [1] });
        return defaultRegion(set.x, set.y);
    });
    // regression: dog ages' default fit is level over 1.25 to 1.63 years inside the rise, where the region is
    // nearly twice its median width. With the weights (power 0.75) the rise has no level stretch and no
    // inflection: three bends that all turn the same way, and the fit stays inside the region
    assert.equal(fitAt(dog, KNOB_DEFAULTS).terraces.length, 1);
    const weighted = fitAt(dog, KNOB_DEFAULTS, { flatWidth: 0.75 });
    assert.equal(signature(weighted), '3·0·0·1');
    assert.equal(weighted.terraces.length, 0);
    assert.equal(weighted.leaves, false);
    assert.deepEqual(fitAt(dog, KNOB_DEFAULTS, { flatWidth: 0 }).g, fitAt(dog, KNOB_DEFAULTS).g);
    // Colorado's level stretch after the dam lies where the region is about its median width: the same fit
    const held = fitAt(colorado, KNOB_DEFAULTS);
    assert.deepEqual(fitAt(colorado, KNOB_DEFAULTS, { flatWidth: 0.75 }).g, held.g);
    // the other sign, more level where the region is wide: dog ages' step stays, in another fit inside the region
    const more = fitAt(dog, KNOB_DEFAULTS, { flatWidth: -0.5 });
    assert.equal(more.terraces.length, 1);
    assert.equal(more.leaves, false);
    assert.notDeepEqual(more.g, fitAt(dog, KNOB_DEFAULTS).g);
});
