// tools/screen-knobs.mjs: its copy of the app's defaults, the plateau and level-share helpers, and one screen
// against the signature the app shows for the Nile at its defaults.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
    KNOB_DEFAULTS, KNOB_VALUES, REGION_DEFAULTS, REGION_KNOBS, SCREEN_KNOBS, SCREEN_BASE, BOOT_B_SMALL, BOOT_B_LARGE,
    BOOT_SMALL_N, BAND_B, AN_B, AN_LAMBDA, AN_MAX_SEGMENTS, METHOD_KNOBS, plateau, flatShare, loadDataSets,
    defaultRegion, regionAt, fitAt, signature, screenRegion, knobApplies, effectiveKnobs, settingKey, regionKey,
} from '../tools/screen-knobs.mjs';
import {
    FEATURE_SCALE_START, PENALTIES, UNDERSMOOTH_VALUES, REGIONS, FAMILIES, AN_SHARE_START,
    AN_MAX_SEGMENTS as APP_AN_MAX_SEGMENTS,
} from '../src/ui/urlstate.js';
import { WEIGHTS } from '../src/core/bootstrap.js';
import { SHAPE_DEFAULTS, LEVELING_DEFAULTS, STRAIGHTENING_DEFAULTS } from '../src/core/fit.js';
import { PIECES_DEFAULTS } from '../src/core/pieces.js';

// The default region until 2026-12-09, the bootstrap band at a feature scale of 8%: the tests whose numbers were
// read in it, and are not about what the default is, name it and keep them.
const BOOT_08 = Object.freeze({ region: 'boot', featureScale: 0.08 });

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
    // the P-spline band, Bayesian, at a feature scale of 6%, since 2026-12-09 (the bootstrap band at 8% before)
    has('region: \'band\',');
    has('covariance: \'bayes\',');
    assert.equal(FEATURE_SCALE_START, 0.06);
    assert.deepEqual([KNOB_DEFAULTS.region, KNOB_DEFAULTS.covariance, KNOB_DEFAULTS.featureScale],
        ['band', 'bayes', 0.06]);
    has('lambdaMode: \'scale\',');
    has('penalty: \'leveled\',');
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
    // flat and sloped pieces (PLAN §1.4i): their own a/ε, φ and ℓ
    has(`pieceRatio: ${KNOB_DEFAULTS.pieceRatio},`);
    has('pieceFlat: PIECES_DEFAULTS.flat,');
    has('pieceLength: PIECES_DEFAULTS.length,');
    assert.deepEqual([KNOB_DEFAULTS.pieceFlat, KNOB_DEFAULTS.pieceLength],
        [PIECES_DEFAULTS.flat, PIECES_DEFAULTS.length]);
    // leveled differences: the feature scale, the data term, the leveling and the straightening are in main.js,
    // where searches on the reviewed targets left them; the longest span is the fitter's default
    for (const knob of ['fitScale', 'dataWeight', 'leveling', 'levelSpan', 'straightening', 'straightSpan',
        'straightTolerance'])
        has(`${knob}: ${KNOB_DEFAULTS[knob]},`);
    has('levelSpanTo: LEVELING_DEFAULTS.spanTo,');
    assert.equal(KNOB_DEFAULTS.levelSpanTo, LEVELING_DEFAULTS.spanTo);
    // the fitter's own straightening is off: the app's and the tools' is theirs
    assert.equal(STRAIGHTENING_DEFAULTS.amount, 0);
    assert.ok(KNOB_DEFAULTS.straightening > 0);
    // the taper at the ends of x was taken out: neither the app nor the tools have a setting named for it
    for (const knob of ['taperReach', 'taperStraight', 'taperFlat', 'taperLevel']) {
        assert.equal(knob in KNOB_DEFAULTS, false, knob);
        assert.equal(knob in KNOB_VALUES, false, knob);
        assert.equal(main.includes(knob), false, knob);
    }
    assert.deepEqual([...KNOB_VALUES.undersmooth].sort(), [...UNDERSMOOTH_VALUES].sort());
    // which region and what each has of its own: the app's three regions that are not there for comparison, Aₙ
    // with τ calibrated and without the family of every interval, which large data sets are refused
    has(`region: '${KNOB_DEFAULTS.region}',`);
    has(`covariance: '${KNOB_DEFAULTS.covariance}',`);
    has(`family: '${KNOB_DEFAULTS.family}',`);
    has('anShare: AN_SHARE_START,');
    has('calibrate: true,');
    has(`const BAND_B = ${BAND_B};`);
    has(`const AN_B = ${AN_B};`);
    has(`const AN_LAMBDA = ${AN_LAMBDA};`);
    assert.equal(KNOB_DEFAULTS.anShare, AN_SHARE_START);
    assert.equal(KNOB_DEFAULTS.bootWeights, REGION_DEFAULTS.weights);
    assert.equal(KNOB_DEFAULTS.diff, REGION_DEFAULTS.diff);
    assert.equal(AN_MAX_SEGMENTS, APP_AN_MAX_SEGMENTS);
    assert.deepEqual([...KNOB_VALUES.region].sort(),
        REGIONS.filter(region => region !== 'bootPct' && region !== 'bootCap').sort());
    assert.deepEqual(KNOB_VALUES.family, FAMILIES.filter(family => family !== 'all'));
    assert.deepEqual(KNOB_VALUES.bootWeights, WEIGHTS);
    assert.ok(METHOD_KNOBS.every(knob => REGION_KNOBS.includes(knob)));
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
    // and every one of them acts where the screen moves it from: the defaults under shaped bends, which are not
    // the default penalty (under leveled differences six of the eight would move nothing)
    assert.deepEqual(SCREEN_BASE, { ...KNOB_DEFAULTS, penalty: 'shaped' });
    assert.ok(SCREEN_KNOBS.every(knob => knobApplies(knob, SCREEN_BASE)));
    assert.equal(KNOB_DEFAULTS.penalty, 'leveled');
    assert.equal(SCREEN_KNOBS.filter(knob => !knobApplies(knob, KNOB_DEFAULTS)).length, 6);
});

test('a knob that does not act at a setting does not tell two settings apart', () => {
    const shaped = { ...KNOB_DEFAULTS, penalty: 'shaped' };
    const sparse = { ...KNOB_DEFAULTS, penalty: 'sparse' };
    const gcv = { ...KNOB_DEFAULTS, lambdaMode: 'gcv' };
    const LEVELED = ['fitScale', 'dataWeight', 'leveling', 'levelSpan', 'levelSpanTo', 'straightening',
        'straightSpan', 'straightTolerance'];
    const PIECES = ['pieceRatio', 'pieceFlat', 'pieceLength'];
    // in the P-spline band with λ by feature scale: not the undersmoothing, nor the other regions' own knobs
    const OTHERS = ['undersmooth', 'bootWeights', 'family', 'anShare'];
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, shaped)),
        ['q', ...LEVELED, ...PIECES, ...OTHERS]);
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, sparse)),
        ['bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit', 'q', ...LEVELED, ...PIECES, ...OTHERS]);
    // leveled differences read their own knobs, and neither a/ε nor the share toward flat
    const leveled = { ...KNOB_DEFAULTS };
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, leveled)),
        ['logRatio', 'flat', 'bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit', 'q', ...PIECES,
            ...OTHERS]);
    // flat and sloped pieces read their own three, and neither ε (their a is ε·10^pieceRatio, so ε scales the
    // pull and the costs alike) nor κ (their region is hard)
    const pieces = { ...KNOB_DEFAULTS, penalty: 'pieces' };
    assert.deepEqual(Object.keys(KNOB_DEFAULTS).filter(knob => !knobApplies(knob, pieces)),
        ['logRatio', 'flat', 'bendLength', 'extremumCost', 'inflectionCost', 'roundingLimit', 'epsilon', 'logKappa',
            'q', ...LEVELED, ...OTHERS]);
    assert.equal(settingKey({ ...pieces, epsilon: 1, logKappa: 3 }), settingKey(pieces));
    assert.notEqual(settingKey({ ...pieces, pieceLength: 0.3 }), settingKey(pieces));
    assert.equal(settingKey({ ...leveled, logRatio: -3, flat: 0.5 }), settingKey(leveled));
    assert.notEqual(settingKey({ ...leveled, fitScale: 0.2 }), settingKey(leveled));
    assert.equal(settingKey({ ...shaped, fitScale: 0.16, leveling: 1 }), settingKey(shaped));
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

test('each region has its own knobs, and those of the others do not tell two settings apart', () => {
    const an = { ...KNOB_DEFAULTS, region: 'An' };
    const band = { ...KNOB_DEFAULTS, region: 'band' };
    const boot = { ...KNOB_DEFAULTS, region: 'boot' };
    const acting = knobs => REGION_KNOBS.filter(knob => knobApplies(knob, knobs));
    assert.deepEqual(acting(boot), ['alpha', 'lambdaMode', 'featureScale', 'region', 'bootWeights', 'diff']);
    assert.deepEqual(acting(band), ['alpha', 'lambdaMode', 'featureScale', 'region', 'covariance', 'diff']);
    assert.deepEqual(acting(KNOB_DEFAULTS), acting(band)); // the default region
    assert.deepEqual(acting({ ...band, lambdaMode: 'aic' }),
        ['alpha', 'lambdaMode', 'undersmooth', 'region', 'covariance', 'diff']);
    assert.deepEqual(acting(an), ['alpha', 'region', 'family', 'anShare']);
    // regression: under Aₙ the choice of λ does not act, and neither does what goes with a choice written there.
    // A rule that read the choice of λ alone kept the undersmoothing of an Aₙ setting written with λ by GCV, and
    // the two settings, one region and one fit, were scored apart
    const written = { ...an, lambdaMode: 'gcv', undersmooth: 1, featureScale: 0.2, diff: 3, covariance: 'sandwich',
        bootWeights: 'dirichlet' };
    assert.deepEqual(acting(written), acting(an));
    assert.deepEqual(effectiveKnobs(written), an);
    assert.equal(settingKey(written), settingKey(an));
    assert.equal(regionKey(written), regionKey(an));
    assert.notEqual(regionKey({ ...an, family: 'quarter' }), regionKey(an));
    assert.notEqual(regionKey({ ...an, anShare: 0.04 }), regionKey(an));
    assert.notEqual(regionKey({ ...an, alpha: 0.95 }), regionKey(an));
    // the bands' own: the weights do not act in the P-spline band, nor the covariance in the bootstrap band
    assert.equal(regionKey({ ...band, bootWeights: 'dirichlet', family: 'every' }), regionKey(band));
    assert.notEqual(regionKey({ ...band, covariance: 'sandwich' }), regionKey(band));
    assert.equal(regionKey({ ...boot, covariance: 'sandwich', anShare: 0 }), regionKey(boot));
    assert.notEqual(regionKey({ ...boot, bootWeights: 'dirichlet' }), regionKey(boot));
    assert.notEqual(regionKey({ ...boot, diff: 3 }), regionKey(boot));
    assert.notEqual(regionKey(band), regionKey(boot));
    assert.equal(regionKey(band), regionKey(KNOB_DEFAULTS));
});

// The leveled knobs at the defaults of 2026-12-12 before the broad scan (PLAN §1.4h), for the readouts the app
// showed at them
const NEW_DEFAULTS = Object.freeze({ leveling: 0.15, straightening: 0.05, straightSpan: 0.1, straightTolerance: 0.1 });
// The knobs the broad scan of 2026-12-12 moved (targets/README.md), as they were before it: every readout below
// from before it was read at these
const BEFORE_SCAN = Object.freeze({ epsilon: 0.01, logKappa: 3.5, fitScale: 0.13, dataWeight: 0, leveling: 0.15,
    straightening: 0.05, straightSpan: 0.1 });
// The data term as the broad scan left it, on for a day (2026-12-12 to 2026-12-13; off before and since)
const SCAN_DATA_TERM = Object.freeze({ dataWeight: 0.01 });

test('the Nile in the P-spline band and in Aₙ, and the ramp in Aₙ, as the app shows them', () => {
    const [nile, ramp] = loadDataSets({ data: new Set(['nile-flow', 'ramp']), seeds: [1] });
    const yardstick = defaultRegion(nile.x, nile.y);
    // the app's readouts (2026-12-09) under leveled differences, the fit's otherwise at the defaults: the fit's
    // effective dimension and, for Aₙ, its calibrated τ and the number of its intervals. The Nile's 100
    // observations hold a feature scale of 6% and one of 8% at the same λ (thumb.js scaleLambda's floor by n), so
    // the P-spline band at the defaults is the one read at 8% before they changed
    const cases = [
        [nile, { region: 'band' }, 2.527],
        [nile, { region: 'band', featureScale: 0.08 }, 2.527],
        [nile, { region: 'band', covariance: 'sandwich', lambdaMode: 'gcv' }, 2.927],
        [nile, { region: 'boot', bootWeights: 'dirichlet', diff: 3 }, 2.418],
        [nile, { region: 'An' }, 3.115, 2.021, 52],
        [nile, { region: 'An', family: 'quarter', anShare: 0.04, alpha: 0.95 }, 2.804, 3.242, 181],
        [nile, { region: 'An', family: 'every', anShare: 0 }, 2.670, 3.170, 581],
        // the ramp on the even design from 0 to 1 (2026-12-10; 3.753 on the paper's i/n before it), with noise of
        // its own (2026-12-11, signals.js drawSeed; 3.749 with the seed as given)
        [ramp, { region: 'An', family: 'every', anShare: 0 }, 3.768, 2.680, 3999],
        // at the leveling of 0.2, the default on 2026-12-12 (the app, that day); the rest were read at 0.25, all
        // without the straightening
        [nile, { region: 'band', leveling: 0.2 }, 2.999],
        [ramp, { region: 'An', family: 'every', anShare: 0, leveling: 0.2 }, 3.950, 2.680, 3999],
        // at the defaults since later that day: the leveling at 0.15 with the straightening (the app, that day)
        [nile, { region: 'band', ...NEW_DEFAULTS }, 2.710],
        [ramp, { region: 'An', family: 'every', anShare: 0, ...NEW_DEFAULTS }, 3.845, 2.680, 3999],
        // at the defaults since the broad scan (the app, that day), the data term's observations given
        [nile, { ...KNOB_DEFAULTS, ...SCAN_DATA_TERM, region: 'band' }, 2.262],
        [ramp, { ...KNOB_DEFAULTS, ...SCAN_DATA_TERM, region: 'An', family: 'every', anShare: 0 }, 3.712, 2.680,
            3999],
        // and with the data term off again (2026-12-13)
        [nile, { ...KNOB_DEFAULTS, region: 'band' }, 2.259],
        [ramp, { ...KNOB_DEFAULTS, region: 'An', family: 'every', anShare: 0 }, 3.666, 2.680, 3999],
    ];
    for (const [data, set, ed, tau, intervals] of cases) {
        const knobs = { ...KNOB_DEFAULTS, ...BEFORE_SCAN, leveling: 0.25, straightening: 0, ...set };
        const region = regionAt(data.x, data.y, knobs);
        const on = data === nile ? yardstick : defaultRegion(data.x, data.y);
        const fit = fitAt(region, knobs, { yardstick: on, data: { x: data.x, y: data.y } });
        assert.ok(Math.abs(fit.ed - ed) < 5e-4, `${JSON.stringify(set)}: ED ${fit.ed}`);
        assert.equal(fit.settled, true);
        // the curve the scoring reads is on the default band's check grid, whatever the region
        assert.equal(fit.g.length, on.grid.length);
        if (tau === undefined) {
            assert.deepEqual(region.grid, on.grid);
            continue;
        }
        assert.equal(region.kind, 'An');
        assert.equal(region.center.length, intervals);
        assert.ok(Math.abs(region.region.params.tau - tau) < 5e-4, `τ ${region.region.params.tau}`);
        // Aₙ's boxes are not points of a curve: the fit is read from its coefficients, and stays inside its boxes
        assert.ok(fit.maxRatio < 1 && !fit.leaves);
        assert.throws(() => fitAt(region, knobs), /read on a band's grid/);
    }
    // a calibration sample depends on the intervals alone: kept by them, it gives the same region at any coverage
    const nulls = new Map();
    const an = { ...KNOB_DEFAULTS, region: 'An' };
    regionAt(nile.x, nile.y, an, nulls);
    assert.deepEqual([...nulls.keys()], ['blocks|0.08']);
    const kept = regionAt(nile.x, nile.y, { ...an, alpha: 0.95 }, nulls);
    assert.equal(nulls.size, 1);
    assert.deepEqual(kept.half, regionAt(nile.x, nile.y, { ...an, alpha: 0.95 }).half);
    assert.ok(kept.half[0] > regionAt(nile.x, nile.y, an).half[0]);
    assert.throws(() => regionAt(nile.x, nile.y, { ...an, region: 'bootPct' }), /region bootPct: one of boot, band, An/);
    assert.throws(() => regionAt(nile.x, nile.y, { ...an, family: 'all' }), /family all: one of/);
});

test('the Nile under each penalty, and in a region at other knobs, as the app shows them', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const boot = { ...KNOB_DEFAULTS, ...BEFORE_SCAN, ...BOOT_08 };
    const region = regionAt(nile.x, nile.y, boot);
    const at = penalty => fitAt(region, { ...boot, penalty });
    // the app's readouts in the bootstrap band at 8%, the default region then (2026-12-06): the largest
    // |g − c|/h and the effective dimension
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
    // and at the defaults since 2026-12-09, the P-spline band at 6%, under shaped bends (the app, that day)
    const band = defaultRegion(nile.x, nile.y);
    // and at those since the broad scan of 2026-12-12, whose ε and κ move it little here
    for (const [from, ratio] of [[BEFORE_SCAN, 0.6746], [{}, 0.67466]]) {
        const shaped = fitAt(band, { ...KNOB_DEFAULTS, ...from, penalty: 'shaped' });
        assert.ok(Math.abs(shaped.maxRatio - ratio) < 5e-5, `largest ratio ${shaped.maxRatio}`);
        assert.ok(Math.abs(shaped.ed - 1.999) < 5e-4, `ED ${shaped.ed}`);
    }
    assert.equal(band.params.covariance, 'bayes');
    assert.ok(Math.abs(band.params.ed - 22.04) < 5e-3, `the region's ED ${band.params.ed}`);
    // the region at the defaults is regionAt's, to the last bit, and its knobs change it on the same check grid
    assert.deepEqual(regionAt(nile.x, nile.y, { ...KNOB_DEFAULTS }).half, band.half);
    assert.deepEqual(band.grid, region.grid);
    assert.notDeepEqual(band.half, region.half);
    for (const from of [KNOB_DEFAULTS, boot]) {
        const narrow = regionAt(nile.x, nile.y, from);
        const wide = regionAt(nile.x, nile.y, { ...from, alpha: 0.99 });
        assert.deepEqual(wide.grid, narrow.grid);
        assert.ok(wide.half.every((h, j) => h > narrow.half[j]));
        const gcv = regionAt(nile.x, nile.y, { ...from, lambdaMode: 'gcv' });
        assert.equal(gcv.params.lambdaSource, 'gcv');
        assert.equal(gcv.params.undersmooth, KNOB_DEFAULTS.undersmooth);
        assert.notDeepEqual(gcv.half, narrow.half);
        // a feature scale says nothing under GCV
        assert.deepEqual(regionAt(nile.x, nile.y, { ...from, lambdaMode: 'gcv', featureScale: 0.3 }).half, gcv.half);
    }
});

test('leveled differences: the straightening is read from its knobs, and is on at the defaults', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const region = defaultRegion(nile.x, nile.y);
    // with the data term off, which needs the observations (on at the defaults from 2026-12-12 to 2026-12-13)
    const fitAt0 = (r, knobs) => fitAt(r, { ...knobs, dataWeight: 0 });
    const off = { ...KNOB_DEFAULTS, straightening: 0, straightSpan: 0.05, straightTolerance: 0 };
    assert.notDeepEqual(fitAt0(region, KNOB_DEFAULTS).g, fitAt0(region, off).g);
    const plain = fitAt0(region, off);
    // a span says nothing without an amount: the fit is the plain one, to the last bit
    assert.deepEqual(fitAt0(region, { ...off, straightSpan: 0.2 }).g, plain.g);
    const straightened = fitAt0(region, { ...off, straightening: 0.01 });
    assert.notDeepEqual(straightened.g, plain.g);
    assert.equal(straightened.settled, true);
    assert.equal(straightened.leaves, false);
    assert.notDeepEqual(fitAt0(region, { ...off, straightening: 0.01, straightSpan: 0.1 }).g, straightened.g);
    assert.deepEqual(fitAt0(region, { ...off, straightTolerance: 0.2 }).g, plain.g);
    assert.notDeepEqual(fitAt0(region, { ...off, straightening: 0.01, straightTolerance: 0.2 }).g,
        straightened.g);
});

test('leveled differences: the Nile as the app shows it, with the data term\'s observations', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const data = { x: nile.x, y: nile.y };
    // at the defaults, in the P-spline band at 6%: the largest |g − c|/h and the effective dimension, as the app
    // showed them with the leveling at 0.25 (2026-12-09) and at 0.2 (2026-12-12), without the straightening, at
    // the defaults later that day, at those of the broad scan (the data term on), and with the data term off again
    for (const [set, ratio, ed] of [[{ ...BEFORE_SCAN, leveling: 0.25, straightening: 0 }, 0.8951, 2.527],
        [{ ...BEFORE_SCAN, leveling: 0.2, straightening: 0 }, 0.8613, 2.999],
        [{ ...BEFORE_SCAN, ...NEW_DEFAULTS }, 0.8332, 2.710], [SCAN_DATA_TERM, 0.8756, 2.262],
        [{}, 0.8770, 2.259]]) {
        const now = fitAt(defaultRegion(nile.x, nile.y), { ...KNOB_DEFAULTS, ...set }, { data });
        assert.ok(Math.abs(now.maxRatio - ratio) < 5e-5, `largest ratio ${now.maxRatio}`);
        assert.ok(Math.abs(now.ed - ed) < 5e-4, `ED ${now.ed}`);
        assert.deepEqual([now.leaves, now.settled, signature(now)], [false, true, 'smooth']);
    }
    // every knob the scan moved is off its value before it but the data term, which is back at 0
    for (const [knob, value] of Object.entries({ ...NEW_DEFAULTS, ...BEFORE_SCAN }))
        assert.equal(KNOB_DEFAULTS[knob] === value, !(knob in BEFORE_SCAN) || knob === 'dataWeight', knob);
    assert.deepEqual([KNOB_DEFAULTS.epsilon, KNOB_DEFAULTS.logKappa, KNOB_DEFAULTS.fitScale, KNOB_DEFAULTS.dataWeight,
        KNOB_DEFAULTS.leveling, KNOB_DEFAULTS.straightening, KNOB_DEFAULTS.straightSpan],
        [0.1, 5, 0.16, 0, 0.2, 0.15, 0.2]);
    // the rest in the bootstrap band at 8%, the default region when these were read
    const region = regionAt(nile.x, nile.y, { ...KNOB_DEFAULTS, ...BOOT_08 });
    const leveled = { ...KNOB_DEFAULTS, ...BEFORE_SCAN, ...BOOT_08, penalty: 'leveled', leveling: 0.25,
        straightening: 0 };
    // the app's readouts (2026-12-07): the largest |g − c|/h and the effective dimension, at the fit's defaults
    // of that day (the leveling at 0.25) and at a setting with every leveled knob off its default
    const other = { ...leveled, fitScale: 0.16, dataWeight: 0.1, leveling: 0.1, levelSpan: 0.15,
        levelSpanTo: 0.25 };
    for (const [knobs, ratio, ed] of [[leveled, 0.9693, 2.755], [other, 1.0001, 5.514]]) {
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
    // the knobs that do not act there change nothing, and each leveled knob changes the fit
    const at = fitAt(region, leveled, { data });
    assert.deepEqual(fitAt(region, { ...leveled, logRatio: -4, flat: 0.5, bendLength: 0.1, q: 0.5 }, { data }).g, at.g);
    for (const [knob, value] of Object.entries({ fitScale: 0.16, dataWeight: 0.1, leveling: 0.1, levelSpan: 0.3,
        levelSpanTo: 0.4 }))
        assert.notDeepEqual(fitAt(region, { ...leveled, [knob]: value }, { data }).g, at.g, knob);
    // with no data term every cost is in units of ε, so ε acts through κ/ε alone, where a fit reaches the
    // region's edge: not at the defaults, whose fit stays inside (to rounding: 1e-11 half-widths measured); with
    // a data term it sets the share of the pull that goes to the center
    const moved = fitAt(region, { ...leveled, epsilon: 0.03 }, { data });
    for (let j = 0; j < at.g.length; j++)
        assert.ok(Math.abs(moved.g[j] - at.g[j]) < 1e-9 * region.half[j], `epsilon at grid point ${j}`);
    const weighed = { ...leveled, dataWeight: 0.01 };
    assert.notDeepEqual(fitAt(region, { ...weighed, epsilon: 0.03 }, { data }).g, fitAt(region, weighed, { data }).g);
    // the weight outside the region acts where a fit reaches the region's edge: not at the defaults, whose fit
    // stays inside (0.9693), and at the other setting
    assert.deepEqual(fitAt(region, { ...leveled, logKappa: 3 }, { data }).g, at.g);
    assert.notDeepEqual(fitAt(region, { ...other, logKappa: 3 }, { data }).g, fitAt(region, other, { data }).g);
    // the taper at the ends of x was taken out, with its four knobs: a setting that still names one is fitted as
    // if it did not
    for (const [knob, value] of Object.entries({ taperReach: 0.4, taperStraight: 10, taperFlat: 10, taperLevel: 2 }))
        assert.deepEqual(fitAt(region, { ...leveled, [knob]: value }, { data }).g, at.g, knob);
    // the data term needs the observations: without them a weight above 0 is refused, and none, the default,
    // is fitted
    assert.throws(() => fitAt(region, weighed), /need the observations/);
    assert.throws(() => fitAt(region, weighed, { data: {} }), /need the observations/);
    assert.deepEqual(fitAt(region, leveled).g, at.g);
    // a feature scale beyond the top of the range is clamped, as an a/ε is
    assert.equal(fitAt(region, { ...leveled, fitScale: 100 }, { data }).clamped, true);
});

test('flat and sloped pieces: the Nile\'s one sharp drop, their own knobs, and no fit in Aₙ', () => {
    const [nile] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const region = defaultRegion(nile.x, nile.y);
    const pieces = { ...KNOB_DEFAULTS, penalty: 'pieces' };
    // as the app shows it (2026-12-13, a/ε 10^−1.6, φ 0.25): flat, a drop from 1897.61 to 1899 (at a/ε 1 it was
    // one grid step, 1898.84 to 1899: the pull now places its start), flat; two joins, counted as bends
    const fit = fitAt(region, pieces);
    assert.equal(signature(fit), '2·–·–·–');
    assert.equal(fit.ed, 2);
    assert.ok(fit.flatShare > 0.98 && !fit.leaves && !fit.clamped && fit.settled, `flat ${fit.flatShare}`);
    assert.ok(fit.maxRatio < 0.7, `largest ratio ${fit.maxRatio}`);
    // the drop: the stretch where g falls, and how far
    const falling = [];
    for (let j = 1; j < fit.g.length; j++) {
        if (fit.g[j] < fit.g[j - 1])
            falling.push(j);
    }
    const from = region.grid[falling[0] - 1];
    const to = region.grid[falling[falling.length - 1]];
    assert.ok(from >= 1897 && from < 1898 && to === 1899, `drop from ${from} to ${to}`);
    assert.ok(fit.g[falling[0] - 1] - fit.g[falling[falling.length - 1]] > 200, 'a drop of more than 200');
    // ε scales the pull and the pieces' costs alike, and κ has no part in a hard region
    assert.deepEqual(fitAt(region, { ...pieces, epsilon: 1, logKappa: 3 }).g, fit.g);
    assert.notDeepEqual(fitAt(region, { ...pieces, pieceRatio: -2 }).g, fit.g);
    // Aₙ's boxes are not points: refused, as in the app, so a setting there scores as a failed fit
    const an = regionAt(nile.x, nile.y, { ...pieces, region: 'An' });
    assert.throws(() => fitAt(an, pieces, { yardstick: region }), /need a band/);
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

test('the screen\'s base, the Nile under shaped bends: 2 bends, 1 inflection, 1 step, as the app shows', () => {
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
        return regionAt(set.x, set.y, { ...KNOB_DEFAULTS, ...BOOT_08 });
    });
    // in the bootstrap band at 8% (the default region until 2026-12-09) and
    // under shaped bends (the default penalty until 2026-12-07) dog ages' fit is level over about 1.25 to 1.63
    // years, inside the rise, where the region is nearly twice as wide as at its median; the stretch stands in
    // for 0.28 half-widths of rise
    const now = fitAt(dog, SCREEN_BASE);
    assert.equal(signature(now), '3·0·2·2');
    assert.equal(now.terraces.length, 1);
    assert.ok(Math.abs(now.terraces[0].x0 - 1.2517) < 1e-3 && Math.abs(now.terraces[0].x1 - 1.6313) < 1e-3);
    assert.ok(Math.abs(now.terraces[0].rise - 0.28) < 0.01, `${now.terraces[0].rise}`);
    // Colorado's peaks after the dam: level over 1969.5 to 1982.2 between two falls, standing in for 1.5
    // half-widths
    const held = fitAt(colorado, SCREEN_BASE);
    assert.equal(held.terraces.length, 1);
    assert.ok(Math.abs(held.terraces[0].rise - 1.49) < 0.01, `${held.terraces[0].rise}`);
});

test('the share toward flat by the region\'s width takes dog ages\' step out of the rise and keeps Colorado\'s', () => {
    const [dog, colorado] = ['dog-ages', 'colorado-lees-ferry-peaks'].map(id => {
        const [set] = loadDataSets({ data: new Set([id]), seeds: [1] });
        return regionAt(set.x, set.y, { ...KNOB_DEFAULTS, ...BOOT_08 });
    });
    // regression, in the bootstrap band at 8% (the default region until 2026-12-09): dog ages' fit under shaped
    // bends is level over 1.25 to 1.63 years inside the rise, where the
    // region is nearly twice its median width. With the weights (power 0.75) the rise has no level stretch and
    // no inflection: three bends that all turn the same way, and the fit stays inside the region
    assert.equal(fitAt(dog, SCREEN_BASE).terraces.length, 1);
    const weighted = fitAt(dog, SCREEN_BASE, { flatWidth: 0.75 });
    assert.equal(signature(weighted), '3·0·0·1');
    assert.equal(weighted.terraces.length, 0);
    assert.equal(weighted.leaves, false);
    assert.deepEqual(fitAt(dog, SCREEN_BASE, { flatWidth: 0 }).g, fitAt(dog, SCREEN_BASE).g);
    // Colorado's level stretch after the dam lies where the region is about its median width: the same fit
    const held = fitAt(colorado, SCREEN_BASE);
    assert.deepEqual(fitAt(colorado, SCREEN_BASE, { flatWidth: 0.75 }).g, held.g);
    // the other sign, more level where the region is wide: dog ages' step stays, in another fit inside the region
    const more = fitAt(dog, SCREEN_BASE, { flatWidth: -0.5 });
    assert.equal(more.terraces.length, 1);
    assert.equal(more.leaves, false);
    assert.notDeepEqual(more.g, fitAt(dog, SCREEN_BASE).g);
});
