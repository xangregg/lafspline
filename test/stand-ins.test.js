// The simulated stand-ins (src/core/standins.js), which are signals: every draw of one has the same x range, its
// truth is the mean of its draws, and its truth shows every feature of its target but those its review lets it
// miss (TRUTH_MISSES). The last is read in the half-widths of the region at the defaults, so a change of the
// default region can move it: then the target is what to look at, not the truth.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scoreTarget, frameHeight } from '../src/core/targets.js';
import { defaultRegion } from '../tools/screen-knobs.mjs';
import { readTarget } from '../tools/targets.mjs';
import { simulate, signalFunction, signalX, signalValues, readsSigma, SIGNALS } from '../src/core/signals.js';
import { STAND_IN_SIGNALS } from '../src/core/standins.js';

const STAND_INS = Object.keys(STAND_IN_SIGNALS);
const SEEDS = [1, 2, 3, 4, 5];

test('the five stand-ins are signals with a draw of their own, a truth in x and no σ', () => {
    assert.deepEqual(STAND_INS, ['yield-plateau', 'age-groups', 'level-fall', 'share-rise', 'crowded-top']);
    for (const name of STAND_INS) {
        const spec = SIGNALS[name];
        assert.equal(spec, STAND_IN_SIGNALS[name]);
        assert.equal(readsSigma(name), false);
        assert.doesNotMatch(spec.label, /simulated/); // the Simulated section says it
        assert.match(spec.says.recipe, /A stand-in: .* none of its measurements$/);
        const { x, f, y } = simulate(name, spec.n, spec.sigma, 1);
        assert.equal(x.length, spec.n);
        assert.equal(y.length, spec.n);
        // the same by seed, whatever σ; other by another seed
        assert.deepEqual(Array.from(simulate(name, spec.n, 7, 1).y), Array.from(y));
        assert.notDeepEqual(Array.from(simulate(name, spec.n, spec.sigma, 2).y), Array.from(y));
        // f and the truth the app draws are the signal's truth at the drawn x
        const truth = signalFunction(name, spec.n);
        assert.equal(truth, spec.truth);
        for (let i = 0; i < x.length; i++)
            assert.equal(f[i], spec.truth(x[i]));
        assert.deepEqual(Array.from(signalX(name, spec.n, 1)), Array.from(x));
        assert.throws(() => signalX(name, spec.n), RangeError);
        assert.throws(() => signalValues(name, spec.n), RangeError);
    }
});

test('every draw of a stand-in has the same x range, whatever the seed and the n', () => {
    for (const name of STAND_INS) {
        const spec = SIGNALS[name];
        const [lo, hi] = spec.x;
        for (const n of [10, 37, spec.n, 3 * spec.n]) {
            for (const seed of [1, 2, 3, 11, 2027]) {
                const { x, y } = simulate(name, n, spec.sigma, seed);
                assert.equal(x.length, n, `${name} n ${n}`);
                assert.equal(x[0], lo, `${name} n ${n} seed ${seed}`);
                assert.equal(x[n - 1], hi, `${name} n ${n} seed ${seed}`);
                for (let i = 1; i < n; i++)
                    assert.ok(x[i] >= x[i - 1], `${name}: sorted`);
                assert.ok(y.every(Number.isFinite));
            }
        }
    }
    assert.deepEqual(SIGNALS['yield-plateau'].x, [5, 95]);
    assert.deepEqual(SIGNALS['age-groups'].x, [22, 72]);
    assert.deepEqual(SIGNALS['level-fall'].x, [1, 50]);
    assert.deepEqual(SIGNALS['share-rise'].x, [1, 90]);
    assert.deepEqual(SIGNALS['crowded-top'].x, [10, 100]);
});

test('where the stand-ins\' x fall: three groups with gaps, every period, most plots and units low', () => {
    const groups = simulate('age-groups', 31, 0, 3).x; // 11, 10 and 10 people
    assert.equal(groups.filter(v => v >= 22 && v <= 30).length, 11);
    assert.equal(groups.filter(v => v >= 43 && v <= 53).length, 10);
    assert.equal(groups.filter(v => v >= 60 && v <= 72).length, 10);
    for (const n of [50, 250, 251, 1000]) {
        const periods = simulate('level-fall', n, 0, 4).x;
        const counts = new Map();
        for (const p of periods)
            counts.set(p, (counts.get(p) ?? 0) + 1);
        assert.deepEqual([...counts.keys()], Array.from({ length: 50 }, (_, i) => i + 1), `n ${n}`); // every period
        const [least, most] = [Math.min(...counts.values()), Math.max(...counts.values())];
        // at 250 the weights 4, 5, 6 give about 4 to 6 a period
        assert.ok(least >= Math.floor(n / 50 * 0.75) && most <= Math.ceil(n / 50 * 1.3), `n ${n}: ${least}–${most}`);
    }
    const few = simulate('level-fall', 10, 0, 4).x; // under 50: one score in each of n periods, end to end
    assert.deepEqual(Array.from(few), [1, 6, 12, 17, 23, 28, 34, 39, 45, 50]);
    const TOL = 0.02; // of a share over 20,000 draws
    const plots = simulate('yield-plateau', 20000, 0, 5).x;
    // an exponential of mean 25 above 5, cut at 95: half the plots below 5 + 25·ln(2/(1 + e^(−3.6))) = 21.7
    assert.ok(Math.abs(plots.filter(v => v < 21.7).length / 20000 - 0.5) < TOL);
    const units = simulate('share-rise', 20000, 0, 5).x;
    // a Beta(2, 4) share: its median is 31.4%, and the cut at 1 and 90 takes under 0.2% of the draws
    assert.ok(Math.abs(units.filter(v => v < 31.4).length / 20000 - 0.5) < TOL);
    // crowded at the top: 40% within 2 points of 100, 0.4·0.05^(1/3) = 14.7% within 0.1 of it; the rest 2 points
    // and an exponential of mean 15 below, half of them under 98 − 15·ln 2 = 87.6 (the cut at 10 takes under 0.2%)
    const crowd = simulate('crowded-top', 20000, 0, 5).x;
    const shareOf = test => crowd.filter(test).length / 20000;
    assert.ok(Math.abs(shareOf(v => v >= 98) - 0.4) < TOL);
    assert.ok(Math.abs(shareOf(v => v >= 99.9) - 0.4 * Math.cbrt(0.05)) < TOL);
    assert.ok(Math.abs(shareOf(v => v < 98 - 15 * Math.LN2) - 0.3) < TOL);
});

test('a stand-in\'s truth is the mean of its draws, and its noise is what its recipe says', () => {
    const mean = v => v.reduce((a, b) => a + b, 0) / v.length;
    const sdOf = v => Math.sqrt(mean(v.map(r => r * r)));
    const n = 40000;
    // the share's rate: Gaussian with sd 5 everywhere
    const share = simulate('share-rise', n, 0, 6);
    const shareResidual = Array.from(share.y, (v, i) => v - share.f[i]);
    assert.ok(Math.abs(mean(shareResidual)) < 0.1); // se 0.025
    assert.ok(Math.abs(sdOf(shareResidual) / 5 - 1) < 0.02);
    // the yield: sd 800 at high levels and 2300 at the start, the mean on the truth where no draw is cut at 0
    const yieldSim = simulate('yield-plateau', n, 0, 6);
    const high = [];
    const low = [];
    for (let i = 0; i < n; i++) {
        if (yieldSim.x[i] > 80)
            high.push(yieldSim.y[i] - yieldSim.f[i]);
        else if (yieldSim.x[i] < 6)
            low.push(yieldSim.y[i] - yieldSim.f[i]);
    }
    assert.ok(high.length > 500 && low.length > 500);
    assert.ok(Math.abs(mean(high)) < 5 * 830 / Math.sqrt(high.length));
    assert.ok(sdOf(high) > 800 && sdOf(high) < 800 + 1500 * Math.exp(-75 / 20) * 1.15);
    assert.ok(Math.abs(sdOf(low) / 2265 - 1) < 0.1); // 800 + 1500·e^(−0.5/20), the lower tail cut at 0 a little
    assert.ok(yieldSim.y.every(v => v >= 0));
    // the scores: lognormal with mean 1 about the truth, the sd of the log 0.25 before the fall
    const scores = simulate('level-fall', n, 0, 6);
    const ratios = [];
    const logs = [];
    for (let i = 0; i < n; i++) {
        ratios.push(scores.y[i] / scores.f[i]);
        if (scores.x[i] <= 27)
            logs.push(Math.log(scores.y[i] / 100));
    }
    assert.ok(Math.abs(mean(ratios) - 1) < 0.015);
    assert.ok(Math.abs(Math.sqrt(mean(logs.map(v => (v - mean(logs)) ** 2))) / 0.25 - 1) < 0.03);
    assert.ok(scores.y.every(v => v > 0));
    // the groups: each at its mean with its own sd
    const groups = simulate('age-groups', 30000, 0, 6);
    for (const [from, to, level, sd] of [[22, 30, 0.75, 0.18], [43, 53, 0.45, 0.05], [60, 72, 0.45, 0.05]]) {
        const here = Array.from(groups.y).filter((_, i) => groups.x[i] >= from && groups.x[i] <= to);
        assert.equal(here.length, 10000);
        assert.ok(Math.abs(mean(here) - level) < 5 * sd / 100);
        assert.ok(Math.abs(sdOf(here.map(v => v - level)) / sd - 1) < 0.04);
    }
    assert.ok(Math.abs(SIGNALS['age-groups'].truth(36.5) - 0.6) < 1e-12); // a line across the gap
    // the crowded top: 1.5 far below 100 and 3 at it; lognormal with mean 1 about the truth, the sd of its log
    // 0.25 at 1.5 and 0.4 at 3, so the spread grows with the rate
    const truth = SIGNALS['crowded-top'].truth;
    assert.equal(truth(100), 3);
    assert.ok(Math.abs(truth(10) - 1.5) < 1e-3 && Math.abs(truth(90) - (1.5 + 1.5 / Math.E)) < 1e-12);
    const crowd = simulate('crowded-top', n, 0, 6);
    const logsAt = (from, to) => Array.from(crowd.y).flatMap((v, i) => (crowd.x[i] >= from && crowd.x[i] <= to
        ? [Math.log(v / crowd.f[i])] : []));
    const sdLog = v => Math.sqrt(mean(v.map(r => (r - mean(v)) ** 2)));
    const atTop = logsAt(99.9, 100);
    const atLow = logsAt(10, 60);
    assert.ok(atTop.length > 3000 && atLow.length > 1000, `${atTop.length}, ${atLow.length}`);
    assert.ok(Math.abs(sdLog(atTop) / 0.4 - 1) < 0.04); // σ 0.398 to 0.4 there
    assert.ok(Math.abs(sdLog(atLow) / 0.25 - 1) < 0.05); // 0.25 to 0.253
    assert.ok(Math.abs(mean(Array.from(crowd.y, (v, i) => v / crowd.f[i])) - 1) < 0.01);
    assert.ok(crowd.y.every(v => v > 0));
});

// Features of a stand-in's target its truth misses by the review's choice, each with the most it may count (of 1)
// at seeds 1 to 5, so that a miss that grows is still caught. The crowded top's last 1.1 of x, called level in the
// review of 2026-12-11 after its rise (to 98.9): the truth still rises over it, by 0.31 to 0.40 local half-widths
// (0.29 to 0.37 counted since flat's tolerance was halved, 2026-12-11; 0.26 to 0.35 before). Two level stretches
// the truth nearly holds, called level by the review of 2026-12-12 with a scale on each, as the data at their n
// are too few to show the truth's drift: the yield plateau's [50, 94.03] at scale 5, where the true curve still
// rises, by 0.025 to 0.050 counted, and level-fall's [44.7, 50] at scale 2, 0.045 to 0.069; and the crowded
// top's [10, 70] at scale 5, which the truth misses at two seeds of five by 0.071 to 0.085.
const TRUTH_MISSES = {
    'crowded-top': [{ kind: 'flat', from: 98.9, to: 100, most: 0.4 }, { kind: 'flat', from: 10, to: 70, most: 0.1 }],
    'yield-plateau': [{ kind: 'flat', from: 50, to: 94.03, most: 0.06 }],
    'level-fall': [{ kind: 'flat', from: 44.7, to: 50, most: 0.08 }],
};

test('each stand-in\'s truth shows every feature of its target at seeds 1 to 5, in the region at the defaults', () => {
    for (const name of STAND_INS) {
        const spec = SIGNALS[name];
        const target = readTarget(name);
        const known = TRUTH_MISSES[name] ?? [];
        const listed = (f, k) => f.kind === k.kind && f.from === k.from && f.to === k.to;
        // a listed miss is still in the target, or the list has gone stale
        for (const k of known)
            assert.ok(target.features.some(f => listed(f, k)), `${name}: no ${k.kind} [${k.from}, ${k.to}]`);
        for (const seed of SEEDS) {
            const { x, y } = simulate(name, spec.n, spec.sigma, seed);
            const region = defaultRegion(x, y);
            const g = Float64Array.from(region.grid, spec.truth);
            // the truth's bends are its corners, for a target that counts bends
            const result = scoreTarget(target, region, { g, bendAt: spec.corners }, frameHeight(y));
            const missed = result.items.filter(item => !known.some(k => listed(target.features[item.index], k)
                && item.counted <= k.most));
            assert.deepEqual(missed.map(item => item.statement), [], `${name} seed ${seed}`);
            assert.equal(result.skipped, 0);
        }
    }
});

// Regression: the exam pass rates' curve rose through the stretches its target calls level (a slope of 1.5 in the
// log odds per hour), so the truth scored 0.08 to 0.10 against a reviewed target, missing three features, and a
// search was drawn away from it. At a slope of 3 it missed one, the first level stretch, by a little (0.013 to
// 0.018; at 5 it misses none, and was not kept: signals.js EXAM_SLOPE). Like the stand-ins' test above, this is
// read in the half-widths of the region at today's defaults. Those scores were the mean of the violations; by the
// root mean square (since 2026-12-11) the same miss read 0.029 to 0.044, and the limit, 0.02, went up in step.
// Since the review of 2026-12-11 the first level stretch ends at 1.32, not 1.96, and the truth meets every level
// stretch and band; it misses one feature, the lower limit of the sharpest bend over [1.77, 2.72] (17.9° against
// 20°), and scores 0.033 at each seed. Since the review of 2026-12-12 both level stretches have a scale of 3, and
// the truth, which still rises a little through them, misses the first by 0.025 to 0.043 and the second by 0.005
// at one seed: a miss the review accepts, as the data are too few to show it, held to EXAM_FLAT_MOST. The score
// is 0.035 to 0.038.
const EXAM_TRUTH_SCORE = 0.045; // the true curve's score against its target, at most
const EXAM_FLAT_MOST = 0.06; // the most a level stretch the truth rises through may count (of 1)
test('the exam pass rates\' true curve shows its level stretches, at seeds 1 to 5', () => {
    const target = readTarget('exam-pass');
    assert.equal(target.reviewed, true);
    const level = target.features.filter(f => f.kind === 'flat').map(f => [f.from, f.to]);
    assert.deepEqual(level, [[0.59, 1.32], [4.99, 6.49]]);
    const spec = SIGNALS['exam-pass'];
    const truth = signalFunction('exam-pass', spec.n);
    for (const seed of [1, 2, 3, 4, 5]) {
        const { x, y } = simulate('exam-pass', spec.n, spec.sigma, seed);
        const region = defaultRegion(x, y);
        // a smooth curve has no corners to count as bends
        const result = scoreTarget(target, region, { g: region.grid.map(truth), bendAt: [] }, frameHeight(y));
        const missed = result.items.map(item => item.statement).join('; ');
        assert.ok(result.score <= EXAM_TRUTH_SCORE, `seed ${seed}: ${result.score}: ${missed}`);
        // no band missed and a level stretch missed by little: the regression was a curve that rose through them
        assert.ok(result.items.every(item => target.features[item.index].kind !== 'band'
            && (target.features[item.index].kind !== 'flat' || item.counted <= EXAM_FLAT_MOST)),
            `seed ${seed}: ${missed}`);
        assert.equal(result.skipped, 0);
    }
});
