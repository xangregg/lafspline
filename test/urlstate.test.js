import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stateToHash, hashToState, packText, unpackText, signalDefaults, MAX_N,
    FEATURE_SCALE_START } from '../src/ui/urlstate.js';
import { SIGNALS } from '../src/core/signals.js';

// Mirrors the initial state in src/ui/main.js.
const DEFAULTS = {
    source: 'ramp', n: SIGNALS.ramp.n, sigma: SIGNALS.ramp.sigma, seed: 1, showTruth: true, userText: '',
    xCol: null, yCol: null, region: 'band', family: 'blocks', anShare: 0.05, calibrate: true, tau: 3, boxes: 'tightest',
    alpha: 0.95, covariance: 'bayes', bootWeights: 'matched', lambdaMode: 'gcv', logLambda: 0, undersmooth: 1 / 16,
    nseg: null, diff: 2, penalty: 'quadratic', ambitionFrom: 'ratio', logRatio: -2, ambition: 0, flat: 0,
    bendLength: 0.05, extremumCost: 2, inflectionCost: 1, localMoves: false, flatWidth: 0,
    extremeTurns: false, fitScale: 0.13, dataWeight: 0, leveling: 0.25, levelSpan: 0.1, levelSpanTo: 0,
    straightening: 0, straightSpan: 0.05, straightTolerance: 0, pieceFlat: 0.2, pieceLength: 0.1, pieceRatio: 0,
    logKappa: 4, epsilon: 0.1, showData: true, showCenter: true, showBand: true, showFit: true,
    featureScale: 0.1, view: 'single', anchors: [], lower: null, upper: null,
    panes: ['example:nile-flow', 'sine', 'box', 'step', 'example:ozone-annual', 'ramp'],
};

test('defaults give an empty hash and an empty hash gives the defaults', async () => {
    assert.deepEqual(await stateToHash(DEFAULTS, DEFAULTS), { hash: '', dataOmitted: 0 });
    const { state, rejected } = await hashToState('', DEFAULTS);
    assert.deepEqual(state, DEFAULTS);
    assert.deepEqual(rejected, []);
});

test('the region a link names none of is the app\'s default; the default before is written out', async () => {
    // the app's defaults for the region since 2026-12-09 (main.js state): the P-spline band, Bayesian, λ by a
    // feature scale of 6%; the bootstrap band at 8% before
    assert.equal(FEATURE_SCALE_START, 0.06);
    const defaults = { ...DEFAULTS, region: 'band', lambdaMode: 'scale', featureScale: FEATURE_SCALE_START };
    // a link written before, when it left out what was the default then, shows the P-spline band at 6%
    const old = await hashToState('#alpha=0.95&penalty=shaped', defaults);
    assert.deepEqual([old.state.region, old.state.covariance, old.state.featureScale], ['band', 'bayes', 0.06]);
    assert.deepEqual(old.rejected, []);
    // and the bootstrap band at 8% is a link with both fields, which reads back as it was written
    const boot = { ...defaults, region: 'boot', featureScale: 0.08 };
    const { hash } = await stateToHash(boot, defaults);
    assert.equal(hash, '#region=boot&featureScale=0.08');
    assert.deepEqual((await hashToState(hash, defaults)).state, boot);
    assert.deepEqual(await stateToHash(defaults, defaults), { hash: '', dataOmitted: 0 });
});

test('changed settings round-trip and only they are written', async () => {
    const st = {
        ...DEFAULTS, source: 'sine', n: 300, sigma: SIGNALS.sine.sigma, seed: 42, alpha: 0.9, covariance: 'sandwich',
        undersmooth: 1 / 4, nseg: 25, diff: 3, penalty: 'sparse', ambitionFrom: 'star', ambition: -2.5, flat: 0.3,
        logKappa: 6,
        epsilon: 0.05,
    };
    const { hash } = await stateToHash(st, DEFAULTS);
    // σ is the sine's own default, so it is not written
    // the settings first, the source and its simulation after them
    assert.equal(hash, '#alpha=0.9&covariance=sandwich&undersmooth=4&nseg=25&diff=3&penalty=sparse'
        + '&ambitionFrom=star&ambition=-2.5&flat=0.3&logKappa=6&epsilon=0.05&source=sine&n=300&seed=42');
    const back = await hashToState(hash, DEFAULTS);
    assert.deepEqual(back.state, st);
    assert.deepEqual(back.rejected, []);
});

test('display toggles round-trip', async () => {
    const st = { ...DEFAULTS, showCenter: false, showBand: false };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#showCenter=0&showBand=0');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
});

test('Aₙ settings round-trip', async () => {
    const st = { ...DEFAULTS, region: 'An', family: 'quarter', calibrate: false, tau: 2.5, boxes: 'all' };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#region=An&family=quarter&calibrate=0&tau=2.5&boxes=all');
    const back = await hashToState(hash, DEFAULTS);
    assert.deepEqual(back.state, st);
    assert.deepEqual((await hashToState('#region=Bn&family=some&tau=0&boxes=x', DEFAULTS)).rejected.sort(),
        ['boxes', 'family', 'region', 'tau']);
});

test('bootstrap band settings round-trip; unknown weights are rejected', async () => {
    const st = { ...DEFAULTS, region: 'boot', bootWeights: 'dirichlet' };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#region=boot&bootWeights=dirichlet');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    assert.deepEqual((await hashToState('#bootWeights=poisson', DEFAULTS)).rejected, ['bootWeights']);
});

test('flat and sloped pieces round-trip; their costs out of range are rejected', async () => {
    const st = { ...DEFAULTS, penalty: 'pieces', pieceFlat: 0.5, pieceLength: 0.3, pieceRatio: -0.5 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#penalty=pieces&pieceFlat=0.5&pieceLength=0.3&pieceRatio=-0.5');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    assert.deepEqual((await hashToState('#pieceFlat=-1&pieceLength=0&pieceRatio=9', DEFAULTS)).rejected,
        ['pieceFlat', 'pieceLength', 'pieceRatio']);
});

test('rounded bends round-trip; a bend length or cost out of range is rejected', async () => {
    const st = { ...DEFAULTS, penalty: 'shaped', bendLength: 0.08, extremumCost: 0, inflectionCost: 3.5 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#penalty=shaped&bendLength=0.08&extremumCost=0&inflectionCost=3.5');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    assert.deepEqual((await hashToState('#bendLength=0.5&extremumCost=-1', DEFAULTS)).rejected,
        ['bendLength', 'extremumCost']);
});

test('the shaped bends\' prototypes round-trip, and stay out of a link when off', async () => {
    const st = { ...DEFAULTS, localMoves: true, flatWidth: 0.75, extremeTurns: true };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#localMoves=1&flatWidth=0.75&extremeTurns=1');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    // the power has either sign
    assert.equal((await hashToState('#flatWidth=-0.5', DEFAULTS)).state.flatWidth, -0.5);
    assert.deepEqual((await hashToState('#flatWidth=-4', DEFAULTS)).rejected, ['flatWidth']);
    assert.equal((await stateToHash(DEFAULTS, DEFAULTS)).hash, '');
});

test('a given λ and no undersmoothing round-trip; auto segments are not written', async () => {
    const st = { ...DEFAULTS, lambdaMode: 'given', logLambda: 3.5, undersmooth: 1 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#lambdaMode=given&logLambda=3.5&undersmooth=1');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    assert.equal((await hashToState('#nseg=auto', DEFAULTS)).state.nseg, null);
});

test('choosing a signal brings its own σ and n', async () => {
    const { state } = await hashToState('#source=exp5', DEFAULTS);
    assert.equal(state.n, Math.min(SIGNALS.exp5.n, MAX_N));
    assert.equal(state.sigma, SIGNALS.exp5.sigma);
    assert.deepEqual(signalDefaults('heavisine'),
        { n: Math.min(SIGNALS.heavisine.n, MAX_N), sigma: SIGNALS.heavisine.sigma, seed: 1 });
    assert.equal(signalDefaults('user'), null);
    // signals taken out of the menu (Blocks, Bumps, Doppler): an old link falls back to the default source
    const old = await hashToState('#source=blocks', DEFAULTS);
    assert.equal(old.state.source, DEFAULTS.source);
    assert.deepEqual(old.rejected, ['source']);
    // a signal whose name has a hyphen (the Cleveland curve, once an example data set) goes through a link
    const cleveland = await hashToState('#source=cleveland-curve', DEFAULTS);
    assert.deepEqual(cleveland.rejected, []);
    assert.deepEqual([cleveland.state.source, cleveland.state.n, cleveland.state.sigma], ['cleveland-curve', 150, 0.2]);
    const { hash } = await stateToHash(cleveland.state, DEFAULTS);
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, cleveland.state);
    // the exam pass rates, an example data set until 2026-12-09: the signal goes through a link at its own n,
    // and has no σ to write, whatever the state holds; the example's old link is a source that is not here,
    // which the app shows the default for, with a note (main.js dropMissingSource)
    const exam = await hashToState('#source=exam-pass', DEFAULTS);
    assert.deepEqual(exam.rejected, []);
    assert.deepEqual([exam.state.source, exam.state.n, exam.state.sigma], ['exam-pass', 200, 0]);
    assert.equal((await stateToHash(exam.state, DEFAULTS)).hash, '#source=exam-pass');
    assert.equal((await stateToHash({ ...exam.state, sigma: 0.3, n: 400 }, DEFAULTS)).hash, '#source=exam-pass&n=400');
    // nor has a signal that draws counts
    const counts = await hashToState('#source=decline-flat', DEFAULTS);
    assert.equal((await stateToHash({ ...counts.state, sigma: 0.3 }, DEFAULTS)).hash, '#source=decline-flat');
    // a signal whose noise changes along x still has its σ
    const fan = await hashToState('#source=line-fan', DEFAULTS);
    assert.equal((await stateToHash({ ...fan.state, sigma: 0.3 }, DEFAULTS)).hash, '#source=line-fan&sigma=0.3');
    assert.equal((await hashToState('#source=example%3Aexam-pass-simulated', DEFAULTS)).state.source,
        'example:exam-pass-simulated');
    assert.deepEqual(signalDefaults('exam-pass'), { n: 200, sigma: 0, seed: 11 });
});

test('a signal with a seed of its own starts there, and a link writes the seed only where it is another', async () => {
    // the exam pass rates start at seed 11 (2026-12-12; signals.js startSeed): a link that names no seed, an
    // older one among them, opens it there, and the seed is written only when it is not 11
    const exam = await hashToState('#source=exam-pass', DEFAULTS);
    assert.equal(exam.state.seed, 11);
    assert.equal((await stateToHash(exam.state, DEFAULTS)).hash, '#source=exam-pass');
    const one = await hashToState('#source=exam-pass&seed=1', DEFAULTS);
    assert.equal(one.state.seed, 1);
    assert.equal((await stateToHash(one.state, DEFAULTS)).hash, '#source=exam-pass&seed=1');
    // every other signal at seed 1, as before, whatever seed the defaults hold
    assert.equal((await hashToState('#source=ramp', { ...DEFAULTS, seed: 5 })).state.seed, 1);
    assert.equal((await stateToHash({ ...DEFAULTS, seed: 1 }, DEFAULTS)).hash, '');
    assert.equal((await stateToHash({ ...DEFAULTS, seed: 11 }, DEFAULTS)).hash, '#seed=11');
});

test('invalid and unknown values are ignored and reported', async () => {
    const { state, rejected } = await hashToState(
        '#source=nope&n=1&alpha=2&covariance=hc3&undersmooth=3&nseg=2&diff=4&ambition=9&flat=-0.1&logKappa=0'
        + '&epsilon=x&zzz=1&seed=7&penalty=l1',
        DEFAULTS);
    assert.deepEqual(state, { ...DEFAULTS, seed: 7 });
    assert.deepEqual(rejected.sort(), ['alpha', 'ambition', 'covariance', 'diff', 'epsilon', 'flat', 'logKappa', 'n',
        'nseg', 'penalty', 'source', 'undersmooth', 'zzz']);
});

test('pasted data round-trips compressed; simulated-only keys are not written for user data', async () => {
    const text = 'age,correct\n' + Array.from({ length: 100 }, (_, i) => `${17 + (i % 30)},${(i * 7) % 13}`).join('\n');
    const st = { ...DEFAULTS, source: 'user', userText: text, xCol: 0, yCol: 1, seed: 9 };
    const { hash, dataOmitted } = await stateToHash(st, DEFAULTS);
    assert.equal(dataOmitted, 0);
    assert.ok(!hash.includes('seed='));
    assert.ok(hash.length < text.length, `compressed hash ${hash.length} vs text ${text.length}`);
    const back = await hashToState(hash, DEFAULTS);
    assert.equal(back.state.userText, text);
    assert.equal(back.state.xCol, 0);
    assert.equal(back.state.yCol, 1);
});

test('data too long for a link is left out and reported', async () => {
    let seed = 1;
    const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const text = Array.from({ length: 4000 }, () => `${rand()},${rand()}`).join('\n');
    const { hash, dataOmitted } = await stateToHash({ ...DEFAULTS, source: 'user', userText: text }, DEFAULTS);
    assert.equal(dataOmitted, text.length);
    assert.ok(!hash.includes('data='));
});

test('packText/unpackText round-trip Unicode; malformed data is rejected', async () => {
    const s = 'x,y\n1,σ̂ = 3.145 → Aₙ\n';
    assert.equal(await unpackText(await packText(s)), s);
    const { rejected } = await hashToState('#source=user&data=!!notbase64', DEFAULTS);
    assert.deepEqual(rejected, ['data']);
});

test('unpackText stops at its byte limit: a small link cannot inflate without bound', async () => {
    const bomb = await packText('0'.repeat(2 << 20)); // 2 MB of zeros packs to a few kB
    assert.ok(bomb.length < 8000, `packed ${bomb.length} chars`);
    await assert.rejects(unpackText(bomb), RangeError);
    assert.equal((await unpackText(bomb, 3 << 20)).length, 2 << 20);
    const { state, rejected } = await hashToState(`#source=user&data=${bomb}`, DEFAULTS);
    assert.deepEqual(rejected, ['data']);
    assert.notEqual(state.userText?.length, 2 << 20);
});

test('bundled examples are kept in links by id; simulation settings are not written for them', async () => {
    const st = { ...DEFAULTS, source: 'example:nile-flow', seed: 7, logRatio: -1 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#logRatio=-1&source=example%3Anile-flow');
    const back = await hashToState(hash, DEFAULTS);
    assert.equal(back.state.source, 'example:nile-flow');
    assert.deepEqual(back.rejected, []);
    for (const bad of ['example:', 'example:Nile', 'example:a b', 'example:../x', 'local:../x', 'other:x'])
        assert.deepEqual((await hashToState(`#source=${encodeURIComponent(bad)}`, DEFAULTS)).rejected, ['source'], bad);
});

test('local data sets are kept in links by id, as bundled ones are', async () => {
    const st = { ...DEFAULTS, source: 'local:my-data' };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#source=local%3Amy-data');
    assert.equal((await hashToState(hash, DEFAULTS)).state.source, 'local:my-data');
});

test('the gallery round-trips with its panes; the panes stay out of a single-view link', async () => {
    const panes = ['example:nile-flow', 'local:my-data', 'heavisine', 'step'];
    const st = { ...DEFAULTS, source: 'example:ozone-annual', view: 'gallery', panes, seed: 7 };
    const { hash } = await stateToHash(st, DEFAULTS);
    // the seed is written for the gallery's simulated panes although the single view's source is a data file;
    // view and panes come last, so the settings ahead of them are easy to edit by hand
    assert.equal(hash,
        `#source=example%3Aozone-annual&seed=7&view=gallery&panes=${encodeURIComponent(panes.join(','))}`);
    const back = await hashToState(hash, DEFAULTS);
    assert.deepEqual(back.state, st);
    assert.deepEqual(back.rejected, []);
    assert.equal((await stateToHash({ ...st, view: 'single' }, DEFAULTS)).hash, '#source=example%3Aozone-annual');
    // the default panes, compared as written, are left out
    assert.equal((await stateToHash({ ...DEFAULTS, view: 'gallery', panes: [...DEFAULTS.panes] }, DEFAULTS)).hash,
        '#view=gallery');
});

test('a pane list with pasted data, an unknown source or an unsupported count is rejected', async () => {
    for (const list of ['sine,user,box,step', 'sine,nosuch,box,step', 'sine,box,step', 'sine,box,step,ramp,line']) {
        const { state, rejected } = await hashToState(`#view=gallery&panes=${encodeURIComponent(list)}`, DEFAULTS);
        assert.deepEqual(rejected, ['panes'], list);
        assert.deepEqual(state.panes, DEFAULTS.panes, list);
        assert.equal(state.view, 'gallery');
    }
    assert.deepEqual((await hashToState('#view=grid', DEFAULTS)).rejected, ['view']);
});

test('λ by feature scale round-trips; a scale out of range is rejected', async () => {
    const st = { ...DEFAULTS, lambdaMode: 'scale', featureScale: 0.15 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#lambdaMode=scale&featureScale=0.15');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    for (const bad of ['0', '1.5', 'x'])
        assert.deepEqual((await hashToState(`#featureScale=${bad}`, DEFAULTS)).rejected, ['featureScale']);
});

test('Aₙ\'s shortest interval round-trips; 0 keeps every interval; out of range is rejected', async () => {
    for (const anShare of [0, 0.12]) {
        const { hash } = await stateToHash({ ...DEFAULTS, region: 'An', anShare }, DEFAULTS);
        assert.equal(hash, `#region=An&anShare=${anShare}`);
        assert.equal((await hashToState(hash, DEFAULTS)).state.anShare, anShare);
    }
    assert.deepEqual((await hashToState('#anShare=0.6', DEFAULTS)).rejected, ['anShare']);
});

test('anchors and bounds round-trip; anchors are sorted; a repeated x or a malformed pair is rejected', async () => {
    const st = { ...DEFAULTS, anchors: [[0, 0], [16.5, -2e-3]], lower: 0, upper: 1 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.match(hash, /anchors=0_0\*16\.5_-0\.002/);
    assert.match(hash, /lower=0&upper=1/);
    const back = await hashToState(hash, DEFAULTS);
    assert.deepEqual(back.rejected, []);
    assert.deepEqual(back.state.anchors, [[0, 0], [16.5, -0.002]]);
    assert.equal(back.state.lower, 0);
    assert.equal(back.state.upper, 1);
    assert.deepEqual((await hashToState('#anchors=3_1*1_2', DEFAULTS)).state.anchors, [[1, 2], [3, 1]]);
    const bad = await hashToState('#anchors=1_2*1_3', DEFAULTS);
    assert.deepEqual(bad.rejected, ['anchors']);
    assert.deepEqual(bad.state.anchors, []);
    for (const raw of ['1_', '1', 'a_b', '1_2*'])
        assert.deepEqual((await hashToState(`#anchors=${raw}`, DEFAULTS)).rejected, ['anchors'], raw);
});

test('an anchor\'s slope round-trips as a third value', async () => {
    const st = { ...DEFAULTS, anchors: [[0, 0], [10, 1, 0], [12, 1.5, -0.25]] };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.match(hash, /anchors=0_0\*10_1_0\*12_1\.5_-0\.25/);
    const back = await hashToState(hash, DEFAULTS);
    assert.deepEqual(back.rejected, []);
    assert.deepEqual(back.state.anchors, st.anchors);
    for (const raw of ['1_2_', '1_2_3_4', '1_2_x'])
        assert.deepEqual((await hashToState(`#anchors=${raw}`, DEFAULTS)).rejected, ['anchors'], raw);
});

test('an older link\'s log₁₀ ε is read as ε; one outside today\'s range is dropped', async () => {
    const old = await hashToState('#logEpsilon=-1.5', DEFAULTS);
    assert.deepEqual(old.rejected, []);
    assert.ok(Math.abs(old.state.epsilon - 10 ** -1.5) < 1e-15);
    assert.equal((await hashToState('#logEpsilon=-2', DEFAULTS)).state.epsilon, 0.01);
    for (const raw of ['-3', 'x', ''])
        assert.deepEqual((await hashToState(`#logEpsilon=${raw}`, DEFAULTS)).rejected, ['logEpsilon'], raw);
    assert.ok(!(await stateToHash({ ...DEFAULTS, epsilon: 0.2 }, DEFAULTS)).hash.includes('logEpsilon'));
});

test('a gallery of twelve panes round-trips; other counts are rejected', async () => {
    const panes = ['example:nile-flow', 'sine', 'box', 'step', 'example:ozone-annual', 'ramp', 'heavisine', 'exp5',
        'noise', 'line', 'example:dog-ages', 'example:chess-recall'];
    const { hash } = await stateToHash({ ...DEFAULTS, view: 'gallery', panes }, DEFAULTS);
    const back = await hashToState(hash, DEFAULTS);
    assert.deepEqual(back.rejected, []);
    assert.deepEqual(back.state.panes, panes);
    const ten = await hashToState(`#view=gallery&panes=${panes.slice(0, 10).join(',')}`, DEFAULTS);
    assert.deepEqual(ten.rejected, ['panes']);
});

test('only the ambition knob in use is written, and an older link\'s ambition keeps its measure', async () => {
    // a/ε in use: decades from a* left over from the other knob stay out of the link
    const ratio = { ...DEFAULTS, logRatio: -1.5, ambition: -3 };
    assert.equal((await stateToHash(ratio, DEFAULTS)).hash, '#logRatio=-1.5');
    const star = { ...DEFAULTS, ambitionFrom: 'star', logRatio: -1.5, ambition: -3 };
    const { hash } = await stateToHash(star, DEFAULTS);
    assert.equal(hash, '#ambitionFrom=star&ambition=-3');
    assert.equal((await hashToState(hash, DEFAULTS)).state.ambitionFrom, 'star');
    // before the a/ε knob every link's ambition was decades from a*
    const old = await hashToState('#ambition=-3', DEFAULTS);
    assert.equal(old.state.ambitionFrom, 'star');
    assert.equal(old.state.ambition, -3);
    // an invalid one is dropped and leaves the measure alone
    const bad = await hashToState('#ambition=99', DEFAULTS);
    assert.equal(bad.state.ambitionFrom, 'ratio');
    assert.deepEqual(bad.rejected, ['ambition']);
    const both = await hashToState('#ambitionFrom=ratio&ambition=-3', DEFAULTS);
    assert.equal(both.state.ambitionFrom, 'ratio');
});

test('leveled differences: the penalty and its knobs round-trip, and values out of range are dropped', async () => {
    const st = { ...DEFAULTS, penalty: 'leveled', fitScale: 0.4, dataWeight: 0.05, leveling: 0.3, levelSpan: 0.15,
        levelSpanTo: 0.35 };
    const { hash } = await stateToHash(st, DEFAULTS);
    assert.equal(hash, '#penalty=leveled&fitScale=0.4&dataWeight=0.05&leveling=0.3&levelSpan=0.15&levelSpanTo=0.35');
    assert.deepEqual((await hashToState(hash, DEFAULTS)).state, st);
    // a negative weight on the data, a scale of 0, a negative leveling, and spans longer than half the range
    const bad = await hashToState('#penalty=leveled&dataWeight=-1&fitScale=0&leveling=-0.1&levelSpan=0.7'
        + '&levelSpanTo=0.8', DEFAULTS);
    assert.deepEqual(bad.state, { ...DEFAULTS, penalty: 'leveled' });
    assert.deepEqual(bad.rejected.sort(), ['dataWeight', 'fitScale', 'levelSpan', 'levelSpanTo', 'leveling']);
    // the straightening: a link carries its two fields, and refuses them out of range
    const straight = await stateToHash({ ...DEFAULTS, penalty: 'leveled', straightening: 0.01, straightSpan: 0.1 },
        DEFAULTS);
    assert.equal(straight.hash, '#penalty=leveled&straightening=0.01&straightSpan=0.1');
    assert.deepEqual((await hashToState(straight.hash, DEFAULTS)).state,
        { ...DEFAULTS, penalty: 'leveled', straightening: 0.01, straightSpan: 0.1 });
    const wrong = await hashToState('#penalty=leveled&straightening=-1&straightSpan=0.01&straightTolerance=-0.1',
        DEFAULTS);
    assert.deepEqual(wrong.rejected.sort(), ['straightSpan', 'straightTolerance', 'straightening']);
    const tolerance = await stateToHash({ ...DEFAULTS, penalty: 'leveled', straightTolerance: 0.2 }, DEFAULTS);
    assert.equal(tolerance.hash, '#penalty=leveled&straightTolerance=0.2');
    // the penalty was tapered differences until 2026-12-07: a link written then is read as today's, its
    // penalty and its three fields under their old names, and written back under the new ones
    const old = await hashToState('#penalty=tapered&fitScale=0.4&dataWeight=0.05&taperInner=0.3&taperSpan=0.15'
        + '&taperSpanTo=0.35', DEFAULTS);
    assert.deepEqual(old.state, st);
    assert.deepEqual(old.rejected, []);
    assert.equal((await stateToHash(old.state, DEFAULTS)).hash, hash);
    const oldBad = await hashToState('#penalty=tapered&taperInner=-0.1&taperSpan=0.7&taperSpanTo=x', DEFAULTS);
    assert.deepEqual(oldBad.state, { ...DEFAULTS, penalty: 'leveled' });
    assert.deepEqual(oldBad.rejected.sort(), ['taperInner', 'taperSpan', 'taperSpanTo']);
    // the four knobs of the taper at the ends of x were taken out: a link written with them, at their old
    // defaults or not, is read without them and says so, and keeps the fields it still has
    const ends = await hashToState('#penalty=tapered&taperReach=0.4&taperStraight=3&taperFlat=1&taperLevel=2'
        + '&taperInner=0.1', DEFAULTS);
    assert.deepEqual(ends.state, { ...DEFAULTS, penalty: 'leveled', leveling: 0.1 });
    assert.deepEqual(ends.rejected.sort(), ['taperFlat', 'taperLevel', 'taperReach', 'taperStraight']);
    // the two prototypes of PLAN §1.4g were taken out: a link written with them is read without them, and says so
    const gone = await hashToState('#penalty=tapered&taperTravel=0.25&taperBend=0.12', DEFAULTS);
    assert.deepEqual(gone.state, { ...DEFAULTS, penalty: 'leveled' });
    assert.deepEqual(gone.rejected.sort(), ['taperBend', 'taperTravel']);
});
