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
    // it is after the signals that were there before it, which keep their places among the gallery's spare panes,
    // and the signals with drawn x and changing noise are after it
    assert.deepEqual(Object.keys(SIGNALS).slice(-5), ['exam-pass', 'sine-skewed', 'ramp-gap', 'line-fan',
        'plateau-sparse']);
});

test('a signal without an x range has its design points and its truth in t, as before', () => {
    assert.deepEqual(Array.from(signalX('ramp', 4)), [0.25, 0.5, 0.75, 1]);
    assert.deepEqual(Array.from(simulate('ramp', 4, 0.2, 1).x), [0.25, 0.5, 0.75, 1]);
    assert.equal(signalFunction('ramp', 500)(0.5), 0.5);
    assert.throws(() => signalX('nope', 4), RangeError);
    // Gaussian noise still reads σ
    assert.notDeepEqual(Array.from(simulate('ramp', 50, 0.2, 1).y), Array.from(simulate('ramp', 50, 0.4, 1).y));
});

// The signals with x drawn by the seed (place) and noise that changes along x (spread).
const DRAWN = ['sine-skewed', 'ramp-gap', 'plateau-sparse'];
const SPREAD = ['line-fan', 'plateau-sparse'];

test('a signal without drawn x or a spread draws what it did before these were added', () => {
    // draws of three signals at seed 1, as the module before the change gave them (commit cfaf08c, 2026-12-09)
    const ramp = simulate('ramp', 500, 0.2, 1);
    assert.deepEqual(Array.from(ramp.x.slice(0, 3)), [0.002, 0.004, 0.006]);
    assert.deepEqual(Array.from(ramp.y.slice(0, 3)), [0.006405322322174187, -0.2592596420681369,
        -0.41886414140745376]);
    assert.deepEqual(Array.from(simulate('heavisine', 1024, 1, 1).y.slice(0, 2)), [0.14767018194481266,
        -1.065009903903633]);
    assert.equal(Array.from(simulate('exam-pass', 200, 0, 1).y.slice(60, 90)).join(''),
        '010010110010111000000000111110');
    for (const [name, spec] of Object.entries(SIGNALS)) {
        if (spec.place)
            continue;
        // x is the even design in the signal's range, whatever the seed
        assert.deepEqual(Array.from(simulate(name, 50, spec.sigma, 1).x), Array.from(signalX(name, 50)), name);
        assert.deepEqual(Array.from(simulate(name, 50, spec.sigma, 2).x), Array.from(signalX(name, 50)), name);
    }
    // the line with growing noise has the line's even x and the line's own draws, scaled: the same Z
    const line = simulate('line', 200, 0.25, 7);
    const fan = simulate('line-fan', 200, 0.25, 7);
    assert.deepEqual(Array.from(fan.x), Array.from(line.x));
    for (let i = 0; i < 200; i++) {
        const z = (line.y[i] - line.f[i]) / 0.25;
        assert.ok(Math.abs(fan.y[i] - fan.f[i] - 0.25 * SIGNALS['line-fan'].spread(line.x[i]) * z) < 1e-12);
    }
});

test('a signal with drawn x has them by the seed, sorted, with f and the truth read at them', () => {
    for (const name of DRAWN) {
        const spec = SIGNALS[name];
        assert.equal(spec.sd, null, name); // the rescaling is over even design points: not for drawn x
        const { x, f, y } = simulate(name, spec.n, spec.sigma, 1);
        assert.equal(x.length, spec.n);
        for (let i = 1; i < x.length; i++)
            assert.ok(x[i] >= x[i - 1], `${name}: sorted`);
        assert.ok(x[0] >= 0 && x[x.length - 1] <= 1);
        // the same seed gives the same x and y, another seed other x; σ does not move the x
        assert.deepEqual(Array.from(simulate(name, spec.n, spec.sigma, 1).x), Array.from(x));
        assert.deepEqual(Array.from(simulate(name, spec.n, spec.sigma, 1).y), Array.from(y));
        assert.notDeepEqual(Array.from(simulate(name, spec.n, spec.sigma, 2).x), Array.from(x));
        assert.deepEqual(Array.from(simulate(name, spec.n, 3 * spec.sigma, 1).x), Array.from(x));
        // signalX gives them with the seed, and refuses without it
        assert.deepEqual(Array.from(signalX(name, spec.n, 1)), Array.from(x));
        assert.throws(() => signalX(name, spec.n), RangeError);
        assert.throws(() => signalValues(name, spec.n), RangeError);
        // f is the curve at the drawn x, and so is the truth the app draws
        const truth = signalFunction(name, spec.n);
        for (let i = 0; i < x.length; i++) {
            assert.equal(f[i], spec.f(x[i]), `${name} at ${i}`);
            assert.equal(truth(x[i]), f[i], `${name} at ${i}`);
        }
    }
});

test('the densities are what the labels say: most x near 0, and none where the ramp rises', () => {
    const TOL = 0.02; // of a share, over 20,000 draws: more than 5 standard errors of any share here
    const n = 20000;
    const share = (x, lo, hi) => x.filter(v => v >= lo && v < hi).length / x.length;
    const skewed = simulate('sine-skewed', n, 0.2, 5).x;
    assert.ok(Math.abs(share(skewed, 0, 0.25) - 0.5) < TOL); // x = U²: half below ¼
    assert.ok(Math.abs(share(skewed, 0.81, 1.01) - 0.1) < TOL); // and a tenth above 0.81
    const gap = simulate('ramp-gap', n, 0.2, 5).x;
    assert.equal(share(gap, 0.35, 0.65), 0);
    assert.ok(Math.abs(share(gap, 0, 0.35) - 0.5) < TOL);
    assert.ok(Math.abs(share(gap, 0, 0.175) - 0.25) < TOL); // uniform on each side
    assert.ok(Math.abs(share(gap, 0.825, 1.01) - 0.25) < TOL);
    // the ramp goes from under 3% to over 97% inside the gap: no observation is on the rise
    const ramp = signalFunction('ramp-gap', n);
    assert.ok(ramp(0.35) < 0.03 && ramp(0.65) > 0.97);
});

test('a spread scales the noise along x, and σ is the sd where the spread is 1', () => {
    // relative, of an sd over the draws in a bin: about 2,000 at even x (1.6% standard error) and 1,000 at the
    // sparse end of drawn x (2.2%)
    const TOL = 0.07;
    const sdOf = v => {
        const mean = v.reduce((a, b) => a + b, 0) / v.length;
        return Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / (v.length - 1));
    };
    for (const name of SPREAD) {
        const spec = SIGNALS[name];
        const sigma = 0.3;
        const { x, f, y } = simulate(name, 40000, sigma, 11);
        const residual = Array.from(y, (v, i) => v - f[i]);
        for (const [lo, hi] of [[0, 0.05], [0.475, 0.525], [0.95, 1.01]]) {
            const here = residual.filter((_, i) => x[i] >= lo && x[i] < hi);
            const middle = Math.min(1, (lo + hi) / 2);
            assert.ok(here.length > 200, `${name}: ${here.length} draws in [${lo}, ${hi})`);
            assert.ok(Math.abs(sdOf(here) / (sigma * spec.spread(middle)) - 1) < TOL,
                `${name} near ${middle}: sd ${sdOf(here)} against ${sigma * spec.spread(middle)}`);
        }
        // the standardized residuals are standard normal draws: sd 1 over all of them
        assert.ok(Math.abs(sdOf(residual.map((r, i) => r / (sigma * spec.spread(x[i])))) - 1) < 0.02, name);
        // σ scales all of it
        const twice = simulate(name, 2000, 2 * sigma, 11);
        const once = simulate(name, 2000, sigma, 11);
        for (let i = 0; i < 2000; i += 97)
            assert.ok(Math.abs((twice.y[i] - twice.f[i]) - 2 * (once.y[i] - once.f[i])) < 1e-12);
    }
    // the line's noise is 0.2σ at 0, σ at the middle and 1.8σ at 1; the plateau's 0.5σ to 2.5σ
    assert.deepEqual([0, 0.5, 1].map(SIGNALS['line-fan'].spread), [0.2, 1, 1.8]);
    assert.deepEqual([0, 1].map(SIGNALS['plateau-sparse'].spread), [0.5, 2.5]);
});

test('each of the four says in a formula what it draws, and has the curve of its even signal', () => {
    for (const name of DRAWN)
        assert.ok(SIGNALS[name].says.x.includes('U'), name);
    for (const name of SPREAD)
        assert.ok(SIGNALS[name].says.noise.includes('σ'), name);
    for (const t of [0.1, 0.37, 0.5, 0.9]) {
        assert.equal(SIGNALS['sine-skewed'].f(t), SIGNALS.sine.f(t));
        assert.equal(SIGNALS['ramp-gap'].f(t), SIGNALS.ramp.f(t));
        assert.equal(SIGNALS['line-fan'].f(t), SIGNALS.line.f(t));
    }
    assert.ok(Math.abs(SIGNALS['plateau-sparse'].f(0.5) - 0.918) < 1e-3);
});
