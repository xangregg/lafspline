// The covering array of the knobs' grids (tools/covering-design.mjs): what it must cover given the knobs'
// nesting, that it does, and that the design tool reads what it writes.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { coveringDesign, uncovered, designText, decidingKnobs, DEFAULT_KNOBS } from '../tools/covering-design.mjs';
import { readDesign } from '../tools/explore-settings.mjs';
import { KNOB_DEFAULTS, KNOB_VALUES, knobApplies, settingKey } from '../tools/screen-knobs.mjs';

const ALL = Object.keys(KNOB_VALUES);

test('the combinations asked for are those whose knobs can act together', () => {
    assert.deepEqual(decidingKnobs(ALL), ['penalty', 'lambdaMode', 'region']);
    assert.deepEqual(decidingKnobs([...DEFAULT_KNOBS]), ['penalty', 'lambdaMode']);
    assert.deepEqual(decidingKnobs(['flat', 'epsilon', 'logKappa']), []);

    // pairs of penalty (5), q (5, under power alone) and epsilon (5): q with penalty only at power, 5; penalty
    // with epsilon 25; q with epsilon 25
    const pairs = coveringDesign({ knobs: ['penalty', 'q', 'epsilon'], strength: 2 });
    assert.equal(pairs.combinations, 5 + 25 + 25);
    assert.deepEqual(uncovered(pairs.settings, pairs.knobs, 2), { missing: [], asked: 55 });

    // triples with logKappa (5) beside them: power × q × epsilon 25, power × q × logKappa 25, penalty × epsilon ×
    // logKappa 125, q × epsilon × logKappa 125; the last needs 125 rows under power, the others' 100 beside them
    const triples = coveringDesign({ knobs: ['penalty', 'q', 'epsilon', 'logKappa'], strength: 3 });
    assert.equal(triples.combinations, 25 + 25 + 125 + 125);
    assert.deepEqual(uncovered(triples.settings, triples.knobs, 3), { missing: [], asked: 300 });

    // leveled differences take their ambition from the fit's feature scale: it acts under them alone and a/ε
    // under every other penalty, so the two are never paired. logRatio (13) with the 4 other penalties, fitScale
    // (9) with leveled
    const scales = coveringDesign({ knobs: ['penalty', 'logRatio', 'fitScale'], strength: 2 });
    assert.equal(scales.combinations, 4 * 13 + 9);
    assert.deepEqual(uncovered(scales.settings, scales.knobs, 2), { missing: [], asked: 61 });
    assert.ok(scales.settings.every(knobs => knobs.penalty === 'leveled'
        ? knobs.logRatio === KNOB_DEFAULTS.logRatio
        : knobs.fitScale === KNOB_DEFAULTS.fitScale));
    assert.ok(triples.settings.length >= 200, `${triples.settings.length} rows`);
    assert.equal(triples.settings.filter(knobs => knobs.penalty === 'power').length >= 125, true);

    // a feature scale and an undersmoothing never act together: no pair of the two, in a design that has both
    const region = coveringDesign({ knobs: ['lambdaMode', 'featureScale', 'undersmooth'], strength: 2 });
    assert.equal(region.combinations, 7 + 4 * 4); // each with the choice of λ it goes with
});

test('a combination counts only in a row where its knobs act', () => {
    // every bend length with every epsilon under shaped bends, and every epsilon under the other penalties
    const names = ['penalty', 'bendLength', 'epsilon'];
    const settings = [];
    for (const epsilon of KNOB_VALUES.epsilon) {
        for (const bendLength of KNOB_VALUES.bendLength)
            settings.push({ ...KNOB_DEFAULTS, penalty: 'shaped', bendLength, epsilon });
        for (const penalty of ['sparse', 'power', 'quadratic', 'leveled'])
            settings.push({ ...KNOB_DEFAULTS, penalty, epsilon });
    }
    assert.deepEqual(uncovered(settings, names, 2), { missing: [], asked: 9 + 25 + 45 });

    // regression of the nesting: the one row with bend length 0.15 and epsilon 1, moved to a penalty without
    // bends, still holds the two numbers, and no longer covers them
    const moved = settings.map(knobs => (knobs.penalty === 'shaped' && knobs.bendLength === 0.15 && knobs.epsilon === 1
        ? { ...knobs, penalty: 'sparse' }
        : knobs));
    assert.deepEqual(uncovered(moved, names, 2).missing, [{ bendLength: 0.15, epsilon: 1 }]);

    // regression: a knob outside the design stays at its default and lets nothing act. q never acts without the
    // penalty in the design, which is then leveled differences, the default: only their feature scale with
    // epsilon is asked for (the check once tried every penalty)
    const plain = KNOB_VALUES.fitScale.flatMap(fitScale => KNOB_VALUES.epsilon.map(epsilon => ({ ...KNOB_DEFAULTS,
        fitScale, epsilon })));
    assert.deepEqual(uncovered(plain, ['q', 'fitScale', 'epsilon'], 2), { missing: [], asked: 9 * 5 });

    // and a row taken out is missed
    const fewer = settings.filter(knobs => !(knobs.penalty === 'quadratic' && knobs.epsilon === 0.3));
    assert.deepEqual(uncovered(fewer, names, 2).missing, [{ penalty: 'quadratic', epsilon: 0.3 }]);
});

test('pairs of all the knobs: covered, one setting a row, the same for a seed, read back by the design tool', () => {
    // a design that names no knobs has all but which region and each region's own, as before those were knobs
    const design = coveringDesign({ strength: 2, candidates: 20 });
    const { settings } = design;
    const NAMES = ALL.filter(name => !['region', 'bootWeights', 'covariance', 'diff', 'family', 'anShare']
        .includes(name));
    assert.deepEqual(design.knobs, NAMES);
    assert.deepEqual([...DEFAULT_KNOBS], NAMES);
    const check = uncovered(settings, NAMES, 2);
    assert.equal(check.missing.length, 0);
    assert.equal(check.asked, design.combinations);
    // no fewer rows than the two longest grids ask for, and not many more (flat and sloped pieces' three knobs,
    // added on 2026-12-13, took it from under 400 to 483)
    assert.ok(settings.length >= 13 * 9 && settings.length < 500, `${settings.length} rows`);

    // a knob that does not act in a row has its default there, so no two rows are one setting
    for (const knobs of settings) {
        for (const name of ALL) {
            if (!knobApplies(name, knobs))
                assert.equal(knobs[name], KNOB_DEFAULTS[name]);
        }
    }
    assert.equal(new Set(settings.map(knobs => settingKey(knobs))).size, settings.length);

    assert.deepEqual(coveringDesign({ strength: 2, candidates: 20 }).settings, settings);
    assert.notDeepEqual(coveringDesign({ strength: 2, candidates: 20, seed: 2 }).settings, settings);

    const text = designText(settings, NAMES);
    assert.equal(text.split('\n')[0], `setting,${NAMES.join(',')}`);
    const read = readDesign(text, { levels: true });
    assert.deepEqual(read.knobs, NAMES);
    assert.deepEqual(read.settings.map(s => s.knobs), settings);
    assert.deepEqual(read.settings.map(s => s.setting), settings.map((_, k) => k + 1));
});

test('triples of nested knobs are covered; a design of some knobs leaves the others at their defaults', () => {
    const names = ['penalty', 'q', 'inflectionCost', 'epsilon', 'lambdaMode', 'featureScale', 'undersmooth'];
    const design = coveringDesign({ knobs: names, strength: 3, candidates: 20 });
    const check = uncovered(design.settings, names, 3);
    assert.equal(check.missing.length, 0);
    assert.equal(check.asked, design.combinations);
    for (const knobs of design.settings) {
        for (const name of ALL.filter(other => !names.includes(other)))
            assert.equal(knobs[name], KNOB_DEFAULTS[name]);
    }
    const read = readDesign(designText(design.settings, names), { levels: true });
    assert.deepEqual(read.settings.map(s => s.knobs), design.settings);
});

test('each region\'s knobs are covered in its rows, a design with values of its own is written as values', () => {
    // the choice of λ acts in the two bands, each of its companions with it there; the intervals in Aₙ alone
    const names = ['region', 'lambdaMode', 'featureScale', 'undersmooth', 'covariance', 'family', 'anShare',
        'fitScale'];
    const grids = { featureScale: [0.06, 0.08], anShare: [0, 0.08], fitScale: [0.1, 0.13, 0.16] };
    const design = coveringDesign({ knobs: names, strength: 2, candidates: 20, grids });
    const check = uncovered(design.settings, names, 2, grids);
    assert.equal(check.missing.length, 0);
    assert.equal(check.asked, design.combinations);
    // region × fitScale 9, region × the others it has: lambdaMode 2 × 5, featureScale 2 × 2, undersmooth 2 × 4,
    // covariance 2, family 3, anShare 2
    const pairsWithRegion = 9 + 10 + 4 + 8 + 2 + 3 + 2;
    assert.ok(check.asked > pairsWithRegion);
    for (const knobs of design.settings) {
        assert.ok(grids.fitScale.includes(knobs.fitScale));
        for (const name of names) {
            if (!knobApplies(name, knobs))
                assert.equal(knobs[name], KNOB_DEFAULTS[name], `${name} under ${knobs.region}, ${knobs.lambdaMode}`);
            else if (grids[name])
                assert.ok(grids[name].includes(knobs[name]), `${name} = ${knobs[name]}`);
        }
    }
    // regression: the choice of λ decides and does not itself act under Aₙ, where the rows once differed in it alone
    assert.ok(design.settings.filter(knobs => knobs.region === 'An').every(knobs => knobs.lambdaMode === 'scale'));
    assert.equal(new Set(design.settings.map(knobs => settingKey(knobs))).size, design.settings.length);
    for (const region of KNOB_VALUES.region)
        assert.ok(design.settings.some(knobs => knobs.region === region), region);
    // a pair that never acts together is not asked for: a family with a covariance, an Aₙ share with a choice of λ
    assert.equal(design.settings.some(knobs => knobs.family !== 'blocks' && knobs.covariance !== 'bayes'), false);

    // as values, read back without --levels
    const text = designText(design.settings, names, { values: true });
    const read = readDesign(text);
    assert.deepEqual(read.settings.map(s => s.knobs), design.settings);
    // a knob that does not act in a row has its default there, so the values given must hold it
    assert.throws(() => coveringDesign({ knobs: names, strength: 2, grids: { fitScale: [0.1, 0.13] } }),
        /values given for fitScale .* its default \(0\.16\) among them/);
    assert.throws(() => coveringDesign({ knobs: names, strength: 2, grids: { epsilon: [0.01, 0.03] } }),
        /values given for epsilon must be those of a knob in the design/);
    assert.throws(() => coveringDesign({ knobs: names, strength: 2, grids: { region: ['boot', 'bootPct'] } }),
        /values given for region/);
});

test('what cannot be made is refused', () => {
    // q acts under the power penalty, which a design without the penalty never has
    assert.throws(() => coveringDesign({ knobs: ['q', 'fitScale', 'epsilon'] }), /q would never act/);
    // nor do shaped bends' knobs, or a/ε and the share toward flat, since the default penalty is leveled
    // differences (2026-12-07): a design of them has the penalty in it
    assert.throws(() => coveringDesign({ knobs: ['flat', 'bendLength', 'epsilon'] }),
        /flat, bendLength would never act/);
    assert.equal(coveringDesign({ knobs: ['penalty', 'flat', 'bendLength', 'epsilon'], strength: 2 }).strength, 2);
    assert.throws(() => coveringDesign({ strength: 4 }), /strength 4/);
    assert.throws(() => coveringDesign({ knobs: ['flat', 'epsilon'] }), /at least 3/);
    assert.throws(() => coveringDesign({ knobs: ['flat', 'epsilon', 'nope'] }), /at least 3/);
    assert.throws(() => coveringDesign({ candidates: 0 }), /candidates/);
});
