import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SIGNALS, TEST_SIGNALS, designPoints, signalValues, signalFunction, signalX, simulate,
} from '../src/core/signals.js';

function sd(v) {
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

test('design points are i/n, i = 1..n', () => {
    const t = designPoints(4);
    assert.deepEqual(Array.from(t), [0.25, 0.5, 0.75, 1]);
});

test('Donoho–Johnstone signals are rescaled to sd 7 (tol 1e-9)', () => {
    for (const name of ['blocks', 'bumps', 'heavisine', 'doppler'])
        assert.ok(Math.abs(sd(signalValues(name, 1024)) - 7) < 1e-9, name);
});

test('unscaled signals evaluate the formula directly', () => {
    const t = designPoints(500);
    const f = signalValues('sine', 500);
    for (let i = 0; i < 500; i++)
        assert.ok(Math.abs(f[i] - Math.sin(4 * Math.PI * t[i])) < 1e-15);
    const box = signalValues('box', 1000);
    // b((t − 1/2)/0.01) = 1 for t ∈ [0.49, 0.51]: points 490..510 (1-based) → 21 points
    assert.equal(box.reduce((a, b) => a + b, 0), 21);
});

test('Blocks has the documented jump at t = 0.10 (raw scale)', () => {
    const f = signalValues('blocks', 1000, null);
    // 0-based index 98 is t = 0.099 (before), index 100 is t = 0.101 (after)
    assert.ok(Math.abs(f[100] - f[98] - 4) < 1e-12);
});

test('Step is three equal flat spans at 0, 1 and ½, edges belonging to the span they start', () => {
    const f = signalValues('step', 600); // t = i/600: the edges 1/3 and 2/3 are design points (200, 400)
    assert.equal(f[198], 0); // t = 199/600
    assert.equal(f[199], 1); // t = 1/3
    assert.equal(f[398], 1);
    assert.equal(f[399], 0.5); // t = 2/3
    assert.equal(f[599], 0.5);
    assert.deepEqual([0, 1, 0.5].map(v => f.filter(u => u === v).length), [199, 200, 201]);
});

test('the Cleveland curve is three pieces on thirds of t, meeting at 5, and is defined between and beyond them', () => {
    const TOL = 1e-6; // the digits of the example file this signal replaces
    const f = signalFunction('cleveland-curve', 150);
    // the file's f where piece k is at z: 5 − √(1 − z), 5 + sin(2πz), 5 + z²/2
    for (const [k, z, value] of [[0, 0, 4], [0, 1 / 49, 4.010257], [0, 48 / 49, 4.857143], [1, 12 / 49, 5.999486],
        [1, 37 / 49, 4.000514], [2, 1 / 49, 5.000208], [2, 1, 5.5]])
        assert.ok(Math.abs(f((k + z) / 3) - value) < TOL, `piece ${k} at z = ${z}`);
    // continuous at the seams, from either side
    for (const seam of [1 / 3, 2 / 3]) {
        for (const t of [seam - 1e-12, seam, seam + 1e-12])
            assert.ok(Math.abs(f(t) - 5) < 1e-5, `at ${t}`);
    }
    // finite on a fine grid and just outside [0, 1], where a check grid's rounding may ask
    for (let j = -1; j <= 3001; j++)
        assert.ok(Number.isFinite(f(j / 3000)), `at ${j / 3000}`);
    // at the design points for an n that is no multiple of 3
    const values = signalValues('cleveland-curve', 200);
    assert.ok(values.every(Number.isFinite));
    assert.equal(values[199], 5.5);
    assert.equal(SIGNALS['cleveland-curve'].n, 150);
    assert.equal(SIGNALS['cleveland-curve'].sigma, 0.2);
});

test('Blocks, Bumps and Doppler are not in the app\'s menu but still simulate (tests and tools)', () => {
    for (const name of ['blocks', 'bumps', 'doppler']) {
        assert.equal(SIGNALS[name], undefined);
        assert.ok(TEST_SIGNALS[name]);
        assert.equal(simulate(name, 64, 1, 1).y.length, 64);
    }
});

test('simulate is deterministic in the seed and noise has the requested sd (tol 5%)', () => {
    const a = simulate('noise', 4000, 0.3, 17);
    const b = simulate('noise', 4000, 0.3, 17);
    const c = simulate('noise', 4000, 0.3, 18);
    assert.deepEqual(a.y, b.y);
    assert.notDeepEqual(a.y, c.y);
    assert.ok(Math.abs(sd(a.y) / 0.3 - 1) < 0.05);
});

test('every built-in signal simulates finite data at its defaults', () => {
    for (const [name, spec] of Object.entries(SIGNALS)) {
        const { x, f, y } = simulate(name, spec.n, spec.sigma, 1);
        assert.equal(y.length, spec.n);
        assert.ok(y.every(Number.isFinite) && f.every(Number.isFinite) && x.every(Number.isFinite), name);
    }
});

test('signalFunction matches signalValues at the design points, with and without rescaling', () => {
    const TOL = 1e-12; // relative
    for (const name of ['sine', 'blocks', 'heavisine', 'ramp']) {
        const n = 300;
        const f = signalFunction(name, n);
        const values = signalValues(name, n);
        const t = designPoints(n);
        for (let i = 0; i < n; i++)
            assert.ok(Math.abs(f(t[i]) - values[i]) <= TOL * Math.max(1, Math.abs(values[i])), `${name} at ${i}`);
    }
});

test('the exam pass rates are 1 or 0 by hours of study, drawn with a logistic probability; σ is not read', () => {
    const spec = SIGNALS['exam-pass'];
    const n = spec.n;
    const { x, f, y } = simulate('exam-pass', n, spec.sigma, 1);
    // hours, evenly spaced on the signal's own range: 0.5 + 6·i/n, i = 1..n
    assert.equal(x.length, 200);
    assert.ok(Math.abs(x[0] - 0.53) < 1e-12 && x[n - 1] === 6.5 && Math.abs(x[99] - 3.5) < 1e-12);
    assert.deepEqual(Array.from(signalX('exam-pass', n)), Array.from(x));
    assert.ok(y.every(v => v === 0 || v === 1));
    // the truth as a function of hours: ½ at 3 hours, the log odds rising by 3 an hour, and f at the data's x
    const at = signalFunction('exam-pass', n);
    assert.ok(Math.abs(at(3) - 0.5) < 1e-12);
    assert.ok(Math.abs(Math.log(at(4) / (1 - at(4))) - 3) < 1e-9);
    assert.ok(Math.abs(Math.log(at(2.5) / (1 - at(2.5))) + 1.5) < 1e-9);
    // 10% to 90% within 1.46 hours: 2·ln 9/3
    assert.ok(Math.abs(at(3 - Math.log(9) / 3) - 0.1) < 1e-12 && Math.abs(at(3 + Math.log(9) / 3) - 0.9) < 1e-12);
    for (let i = 0; i < n; i++)
        assert.ok(Math.abs(at(x[i]) - f[i]) < 1e-12);
    assert.ok(f[0] < 0.001 && f[n - 1] > 0.9999);
    // one draw per seed, whatever σ is; another seed is another draw
    assert.deepEqual(Array.from(simulate('exam-pass', n, 5, 1).y), Array.from(y));
    assert.notDeepEqual(Array.from(simulate('exam-pass', n, 0, 2).y), Array.from(y));
    // the share that passes is the mean probability, within 4 Bernoulli standard errors over 4000 students
    const many = simulate('exam-pass', 4000, 0, 3);
    const passed = many.y.reduce((a, b) => a + b, 0) / 4000;
    const mean = many.f.reduce((a, b) => a + b, 0) / 4000;
    const se = Math.sqrt(many.f.reduce((a, p) => a + p * (1 - p), 0)) / 4000;
    assert.ok(Math.abs(passed - mean) < 4 * se, `${passed} against ${mean} ± ${se}`);
    // it is last in the menu, so the signals before it keep their places among the gallery's spare panes
    assert.equal(Object.keys(SIGNALS).at(-1), 'exam-pass');
});

test('a signal without an x range has its design points and its truth in t, as before', () => {
    assert.deepEqual(Array.from(signalX('ramp', 4)), [0.25, 0.5, 0.75, 1]);
    assert.deepEqual(Array.from(simulate('ramp', 4, 0.2, 1).x), [0.25, 0.5, 0.75, 1]);
    assert.equal(signalFunction('ramp', 500)(0.5), 0.5);
    assert.throws(() => signalX('nope', 4), RangeError);
    // Gaussian noise still reads σ
    assert.notDeepEqual(Array.from(simulate('ramp', 50, 0.2, 1).y), Array.from(simulate('ramp', 50, 0.4, 1).y));
});
