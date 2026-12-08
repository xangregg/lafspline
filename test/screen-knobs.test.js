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
import { SHAPE_DEFAULTS, TAPER_DEFAULTS } from '../src/core/fit.js';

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
    // tapered differences: the feature scale, the data term, the reach and the spans inside are in main.js, where
    // a search on the reviewed targets left them; the rest of the taper is the fitter's defaults
    for (const knob of ['fitScale', 'dataWeight', 'taperReach', 'taperInner', 'taperSpan'])
        has(`${knob}: ${KNOB_DEFAULTS[knob]},`);
    for (const [knob, key] of Object.entries({ taperStraight: 'straight', taperFlat: 'flat', taperLevel: 'level',
        taperSpanTo: 'spanTo' })) {
        has(`${knob}: TAPER_DEFAULTS.${key},`);
        assert.equal(KNOB_DEFAULTS[knob], TAPER_DEFAULTS[key], knob);
    }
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
    const TAPER = ['fitScale', 'dataWeight', 'taperReach', 'taperStraight', 'taperFlat', 'taperLevel', 'taperInner',
        'taperSpan', 'taperSpanTo'];
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, shaped)),
        ['q', ...TAPER, 'undersmooth']);
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, sparse)),
        ['bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit', 'q', ...TAPER, 'undersmooth']);
    // tapered differences read their own knobs, and neither a/ε nor the share toward flat
    const tapered = { ...KNOB_DEFAULTS, penalty: 'tapered' };
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, tapered)),
        ['logRatio', 'flat', 'bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit', 'q', 'undersmooth']);
    assert.equal(settingKey({ ...tapered, logRatio: -3, flat: 0.5 }), settingKey(tapered));
    assert.notEqual(settingKey({ ...tapered, fitScale: 0.16 }), settingKey(tapered));
    assert.equal(settingKey({ ...shaped, fitScale: 0.16, taperInner: 1 }), settingKey(shaped));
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

test('tapered differences: the Nile as the app shows it, with the data term\'s observations', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const region = defaultRegion(nile.x, nile.y);
    const tapered = { ...KNOB_DEFAULTS, penalty: 'tapered' };
    const data = { x: nile.x, y: nile.y };
    // the app's readouts (2026-12-07): the largest |g − c|/h and the effective dimension, at the defaults and at
    // a setting with every tapered knob but two off its default
    const other = { ...tapered, fitScale: 0.16, dataWeight: 0.1, taperReach: 0.15, taperStraight: 2, taperFlat: 1,
        taperInner: 0.1, taperSpan: 0.15, taperSpanTo: 0.25 };
    for (const [knobs, ratio, ed] of [[tapered, 0.9575, 2.762], [other, 1.0000, 3.432]]) {
        const fit = fitAt(region, knobs, { data });
        assert.ok(Math.abs(fit.maxRatio - ratio) < 5e-5, `largest ratio ${fit.maxRatio}`);
        assert.ok(Math.abs(fit.ed - ed) < 5e-4, `ED ${fit.ed}`);
        assert.equal(fit.leaves, false);
        assert.equal(fit.settled, true);
        assert.equal(fit.clamped, false);
        // a smooth curve: nothing is counted, and it does not say where its bends are
        assert.equal(signature(fit), 'smooth');
        assert.equal(fit.bendAt, undefined);
    }
    // the knobs that do not act there change nothing, and each tapered knob changes the fit
    const at = fitAt(region, tapered, { data });
    assert.deepEqual(fitAt(region, { ...tapered, logRatio: -4, flat: 0.5, bendLength: 0.1, q: 0.5 }, { data }).g, at.g);
    for (const [knob, value] of Object.entries({ fitScale: 0.16, dataWeight: 0.1, taperReach: 0.15, taperInner: 0.1,
        taperSpan: 0.3, taperSpanTo: 0.4, epsilon: 0.03 }))
        assert.notDeepEqual(fitAt(region, { ...tapered, [knob]: value }, { data }).g, at.g, knob);
    // the weight outside the region acts where a fit reaches the region's edge: not at the defaults, whose fit
    // stays inside (0.9575), and at the other setting
    assert.deepEqual(fitAt(region, { ...tapered, logKappa: 3 }, { data }).g, at.g);
    assert.notDeepEqual(fitAt(region, { ...other, logKappa: 3 }, { data }).g, fitAt(region, other, { data }).g);
    // the ends' three costs act where there is a reach, which the defaults have none of
    const reached = { ...tapered, taperReach: 0.15 };
    for (const [knob, value] of Object.entries({ taperStraight: 10, taperFlat: 10, taperLevel: 2 })) {
        assert.deepEqual(fitAt(region, { ...tapered, [knob]: value }, { data }).g, at.g, knob);
        assert.notDeepEqual(fitAt(region, { ...reached, [knob]: value }, { data }).g,
            fitAt(region, reached, { data }).g, knob);
    }
    // the two prototypes (PLAN §1.4g) are no knobs: a study passes them as proto.taper. Off, the fit is as it
    // was; the app's readouts at the study's setting (2026-12-07): largest ratio 1.0001, ED 1.957, 2 of the
    // second differences charged linearly, level before the drop and after it
    assert.deepEqual(fitAt(region, tapered, { data, taper: { bend: 0, travel: 0 } }).g, at.g);
    assert.equal(at.linearBends, null);
    const study = { ...tapered, fitScale: 0.4, dataWeight: 0.1, taperReach: 0.15, taperStraight: 2, taperFlat: 1,
        taperInner: 0, taperSpan: 0.2 };
    const proto = fitAt(region, study, { data, taper: { bend: 0.12, travel: 0.25 } });
    assert.ok(Math.abs(proto.maxRatio - 1.0001) < 5e-5, `largest ratio ${proto.maxRatio}`);
    assert.ok(Math.abs(proto.ed - 1.957) < 5e-4, `ED ${proto.ed}`);
    assert.equal(proto.linearBends, 2);
    assert.equal(proto.settled, true);
    assert.equal(proto.levelStretches.length, 2);
    assert.ok(proto.levelStretches[0][0] === 0 && proto.levelStretches[1][1] === 1);
    for (const taper of [{ bend: 0.12 }, { travel: 0.25 }])
        assert.notDeepEqual(fitAt(region, study, { data, taper }).g, fitAt(region, study, { data }).g);
    // the data term needs the observations: without them a weight above 0 is refused, and none is fitted
    assert.throws(() => fitAt(region, tapered), /need the observations/);
    assert.throws(() => fitAt(region, tapered, { data: {} }), /need the observations/);
    assert.equal(fitAt(region, { ...tapered, dataWeight: 0 }).leaves, false);
    // a feature scale beyond the top of the range is clamped, as an a/ε is
    assert.equal(fitAt(region, { ...tapered, fitScale: 100 }, { data }).clamped, true);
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

test('level stretches inside a rise or a fall are read with the rise each stands in for', () => {
    const [dog, colorado] = ['dog-ages', 'colorado-lees-ferry-peaks'].map(id => {
        const [set] = loadDataSets({ data: new Set([id]), seeds: [1] });
        return defaultRegion(set.x, set.y);
    });
    // at the defaults dog ages' fit is level over about 1.25 to 1.63 years, inside the rise, where the region is
    // nearly twice as wide as at its median; the stretch stands in for 0.28 half-widths of rise
    const now = fitAt(dog, KNOB_DEFAULTS);
    assert.equal(signature(now), '3·0·2·2');
    assert.equal(now.terraces.length, 1);
    assert.ok(Math.abs(now.terraces[0].x0 - 1.2517) < 1e-3 && Math.abs(now.terraces[0].x1 - 1.6313) < 1e-3);
    assert.ok(Math.abs(now.terraces[0].rise - 0.28) < 0.01, `${now.terraces[0].rise}`);
    // Colorado's peaks after the dam: level over 1969.5 to 1982.2 between two falls, standing in for 1.5
    // half-widths
    const held = fitAt(colorado, KNOB_DEFAULTS);
    assert.equal(held.terraces.length, 1);
    assert.ok(Math.abs(held.terraces[0].rise - 1.49) < 0.01, `${held.terraces[0].rise}`);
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
