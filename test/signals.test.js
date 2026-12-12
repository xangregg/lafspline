import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    SIGNALS, TEST_SIGNALS, designPoints, paperPoints, signalValues, signalFunction, signalX, simulate, readsSigma,
    negativeBinomial, drawSeed,
} from '../src/core/signals.js';
import { createRng } from '../src/core/rng.js';

function sd(v) {
    const m = v.reduce((a, b) => a + b, 0) / v.length;
    return Math.sqrt(v.reduce((a, b) => a + (b - m) ** 2, 0) / (v.length - 1));
}

test('design points are evenly spaced from 0 to 1 with both ends, at every n; the paper\'s are i/n', () => {
    assert.deepEqual(Array.from(designPoints(5)), [0, 0.25, 0.5, 0.75, 1]);
    for (const n of [2, 3, 83, 500, 3000]) {
        const t = designPoints(n);
        assert.equal(t[0], 0, `n ${n}`);
        assert.equal(t[n - 1], 1, `n ${n}`);
    }
    assert.deepEqual(Array.from(designPoints(1)), [0]);
    assert.deepEqual(Array.from(paperPoints(4)), [0.25, 0.5, 0.75, 1]);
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
    const box = signalValues('box', 1001);
    // b((t − 1/2)/0.01) = 1 for t ∈ [0.49, 0.51]: at t = i/1000, i = 490..510 → 21 points
    assert.equal(box.reduce((a, b) => a + b, 0), 21);
});

test('Blocks has the documented jump at t = 0.10 (raw scale)', () => {
    const f = signalValues('blocks', 1001, null);
    // t = i/1000: index 99 is t = 0.099 (before), index 101 is t = 0.101 (after)
    assert.ok(Math.abs(f[101] - f[99] - 4) < 1e-12);
});

test('Step is three equal flat spans at 0, 1 and ½, edges belonging to the span they start', () => {
    const f = signalValues('step', 601); // t = i/600, i = 0..600: the edges 1/3 and 2/3 are design points
    assert.equal(f[199], 0); // t = 199/600
    assert.equal(f[200], 1); // t = 1/3
    assert.equal(f[399], 1);
    assert.equal(f[400], 0.5); // t = 2/3
    assert.equal(f[600], 0.5);
    assert.deepEqual([0, 1, 0.5].map(v => f.filter(u => u === v).length), [200, 200, 201]);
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

test('each signal and size has noise of its own at a seed (drawSeed), and sharedSeed gives the old draws', () => {
    // Regression (2026-12-11): with the seed as given, every signal on the even design had the same Z at a seed,
    // and a smaller n had the first of a larger n's, so the suite's data sets at seeds 1 to 5 were 5 draws of
    // noise. Z is read as (y − f)/σ.
    const z = (name, n, seed, opts) => {
        const { f, y } = simulate(name, n, 0.2, seed, opts);
        return Array.from(y, (v, i) => (v - f[i]) / 0.2);
    };
    const corr = (a, b) => {
        const m = Math.min(a.length, b.length);
        let ab = 0;
        let aa = 0;
        let bb = 0;
        for (let i = 0; i < m; i++) {
            ab += a[i] * b[i];
            aa += a[i] * a[i];
            bb += b[i] * b[i];
        }
        return ab / Math.sqrt(aa * bb);
    };
    const CORR_TOL = 0.2; // |correlation| of independent draws of 167 to 500 normals: sd about 0.05 to 0.08
    for (const [a, b] of [['line', 'ramp'], ['sine', 'step'], ['line', 'noise']]) {
        assert.ok(Math.abs(corr(z(a, 500, 1), z(b, 500, 1))) < CORR_TOL, `${a} and ${b}`);
        assert.ok(corr(z(a, 500, 1, { sharedSeed: true }), z(b, 500, 1, { sharedSeed: true })) > 1 - 1e-12);
    }
    // n = 167 is not the first 167 of n = 500's Z
    assert.ok(Math.abs(corr(z('sine', 167, 1), z('sine', 500, 1))) < CORR_TOL);
    assert.ok(corr(z('sine', 167, 1, { sharedSeed: true }), z('sine', 500, 1, { sharedSeed: true })) > 1 - 1e-12);
    // the hash depends on the signal, n and seed, and sharedSeed or paper keeps the seed as given
    assert.notEqual(drawSeed('line', 500, 1), drawSeed('ramp', 500, 1));
    assert.notEqual(drawSeed('line', 500, 1), drawSeed('line', 167, 1));
    assert.notEqual(drawSeed('line', 500, 1), drawSeed('line', 500, 2));
    assert.equal(drawSeed('line', 500, 1, { sharedSeed: true }), 1);
    assert.equal(drawSeed('line', 500, 1, { paper: true }), 1);
    // a drawn signal's x follow the same seed in signalX and simulate
    assert.deepEqual(Array.from(signalX('line-noisy', 500, 3)), Array.from(simulate('line-noisy', 500, 1, 3).x));
    assert.deepEqual(Array.from(signalX('line-noisy', 500, 3, { sharedSeed: true })),
        Array.from(simulate('line-noisy', 500, 1, 3, { sharedSeed: true }).x));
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
    // hours, evenly spaced on the signal's own range with both its ends: 0.5 + 6·i/(n − 1), i = 0..n − 1
    assert.equal(x.length, 200);
    assert.ok(x[0] === 0.5 && x[n - 1] === 6.5 && Math.abs(x[100] - (0.5 + 600 / 199)) < 1e-12);
    assert.equal(simulate('exam-pass', 33, spec.sigma, 1).x[0], 0.5); // the same range at any n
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
    // it is after the signals that were there before it, which keep their places among the gallery's spare panes;
    // the signals with drawn x and changing noise are after it, and the stand-ins last
    assert.deepEqual(Object.keys(SIGNALS).slice(-14), ['exam-pass', 'sine-skewed', 'ramp-gap', 'line-fan',
        'plateau-sparse', 'arch-edges', 'decline-flat', 'line-noisy', 'line-thin-middle', 'yield-plateau',
        'age-groups', 'level-fall', 'share-rise', 'crowded-top']);
});

test('a signal without an x range has its design points and its truth in t, as before', () => {
    assert.deepEqual(Array.from(signalX('ramp', 5)), [0, 0.25, 0.5, 0.75, 1]);
    assert.deepEqual(Array.from(simulate('ramp', 5, 0.2, 1).x), [0, 0.25, 0.5, 0.75, 1]);
    assert.equal(signalFunction('ramp', 500)(0.5), 0.5);
    assert.throws(() => signalX('nope', 4), RangeError);
    // Gaussian noise still reads σ
    assert.notDeepEqual(Array.from(simulate('ramp', 50, 0.2, 1).y), Array.from(simulate('ramp', 50, 0.4, 1).y));
});

// The signals with x drawn by the seed (place) and noise that changes along x (spread).
const DRAWN = ['sine-skewed', 'ramp-gap', 'plateau-sparse', 'arch-edges', 'decline-flat', 'line-noisy',
    'line-thin-middle'];
const SPREAD = ['line-fan', 'plateau-sparse'];

test('a signal without drawn x or a spread draws what it did before these were added', () => {
    // draws of two signals at seed 1 on the paper's design, as the module gave them before signals could draw
    // their x (commit cfaf08c, 2026-12-09): the even design has moved since, to 0 to 1, and its noise has not
    const ramp = simulate('ramp', 500, 0.2, 1, { paper: true });
    assert.deepEqual(Array.from(ramp.x.slice(0, 3)), [0.002, 0.004, 0.006]);
    assert.deepEqual(Array.from(ramp.y.slice(0, 3)), [0.006405322322174187, -0.2592596420681369,
        -0.41886414140745376]);
    assert.deepEqual(Array.from(simulate('heavisine', 1024, 1, 1, { paper: true }).y.slice(0, 2)),
        [0.14767018194481266, -1.065009903903633]);
    // the same Z on the even design from 0 to 1: y − f is what it was
    const even = simulate('ramp', 500, 0.2, 1, { sharedSeed: true });
    assert.deepEqual(Array.from(even.x.slice(0, 2)), [0, 1 / 499]);
    for (let i = 0; i < 500; i += 50)
        assert.ok(Math.abs((even.y[i] - even.f[i]) - (ramp.y[i] - ramp.f[i])) < 1e-12);
    for (const [name, spec] of Object.entries(SIGNALS)) {
        if (spec.place || spec.draw)
            continue;
        // x is the even design in the signal's range, whatever the seed
        assert.deepEqual(Array.from(simulate(name, 50, spec.sigma, 1).x), Array.from(signalX(name, 50)), name);
        assert.deepEqual(Array.from(simulate(name, 50, spec.sigma, 2).x), Array.from(signalX(name, 50)), name);
    }
    // the line with growing noise has the line's even x and, at a seed as given (sharedSeed), the line's own
    // draws, scaled: the same Z
    const line = simulate('line', 200, 0.25, 7, { sharedSeed: true });
    const fan = simulate('line-fan', 200, 0.25, 7, { sharedSeed: true });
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
        // one x range on every draw: the lowest placed at 0 and the highest at 1, whatever the seed and the n
        for (const [m, seed] of [[spec.n, 1], [spec.n, 2], [50, 3], [17, 4]]) {
            const drawn = simulate(name, m, spec.sigma, seed).x;
            assert.ok(drawn[0] === 0 && drawn[m - 1] === 1, `${name} n ${m} seed ${seed}`);
        }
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

test('the densities are what the labels say: most x near 0, none where the ramp rises, few in a line\'s middle', () => {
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
    // the very noisy line: uniform x
    const noisy = simulate('line-noisy', n, 1, 5).x;
    for (const lo of [0, 0.25, 0.5, 0.75])
        assert.ok(Math.abs(share(noisy, lo, lo + 0.25) - 0.25) < TOL, `line-noisy from ${lo}`);
    // the thin-middle line: a tenth of x on [0.3, 0.7], a sixth of the edges' density, uniform on each piece
    const thin = simulate('line-thin-middle', n, 0.25, 5).x;
    assert.ok(Math.abs(share(thin, 0.3, 0.7) - 0.1) < TOL);
    assert.ok(Math.abs(share(thin, 0.3, 0.5) - 0.05) < TOL);
    assert.ok(Math.abs(share(thin, 0, 0.15) - 0.225) < TOL);
    assert.ok(Math.abs(share(thin, 0.85, 1.01) - 0.225) < TOL);
    // and its line has no gap: some x in every tenth of the middle at its own n and seed 1
    const own = simulate('line-thin-middle', 500, 0.25, 1).x;
    for (let lo = 0.3; lo < 0.69; lo += 0.04)
        assert.ok(share(own, lo, lo + 0.04) > 0, `line-thin-middle has x in [${lo}, ${lo + 0.04})`);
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

test('each says in a formula what it draws, and the first four have the curve of their even signal', () => {
    for (const name of DRAWN)
        assert.ok(SIGNALS[name].says.x.includes('U'), name);
    for (const name of [...SPREAD, 'arch-edges']) {
        // a factor that the note multiplies Z by: σ times one parenthesis, with nothing after it (a regression:
        // one had a definition after it, and the note read "f = 0.05 + h·Z")
        assert.match(SIGNALS[name].says.noise, /^σ·\(.*\)$/, name);
    }
    for (const t of [0.1, 0.37, 0.5, 0.9]) {
        assert.equal(SIGNALS['sine-skewed'].f(t), SIGNALS.sine.f(t));
        assert.equal(SIGNALS['ramp-gap'].f(t), SIGNALS.ramp.f(t));
        assert.equal(SIGNALS['line-fan'].f(t), SIGNALS.line.f(t));
    }
    assert.ok(Math.abs(SIGNALS['plateau-sparse'].f(0.5) - 0.918) < 1e-3);
});

test('the arch is a quadratic with few x and more noise at its edges', () => {
    const spec = SIGNALS['arch-edges'];
    assert.deepEqual([0, 0.25, 0.5, 1].map(spec.f), [0, 0.75, 1, 0]);
    assert.deepEqual([0, 0.5, 1].map(spec.spread), [2, 0.5, 2]);
    const TOL = 0.01; // of a share, over 20,000 draws: more than 5 standard errors of the shares here
    const n = 20000;
    const { x, f, y } = simulate('arch-edges', n, 0.15, 5);
    const share = (lo, hi) => x.filter(v => v >= lo && v < hi).length / n;
    // the triangular density, 2t² below t ≤ ½: 2% below 0.1 and above 0.9, and three quarters from 0.25 to 0.75
    assert.ok(Math.abs(share(0, 0.1) - 0.02) < TOL);
    assert.ok(Math.abs(share(0.9, 1.01) - 0.02) < TOL);
    assert.ok(Math.abs(share(0.25, 0.75) - 0.75) < TOL);
    assert.ok(Math.abs(share(0, 0.5) - 0.5) < TOL);
    assertSpread('arch-edges', x, f, y, 0.15, [[0, 0.15], [0.45, 0.55], [0.85, 1.01]]);
});

test('the decline is counts: whole numbers from 0, their mean the curve, level just above zero from 0.7', () => {
    const spec = SIGNALS['decline-flat'];
    assert.equal(spec.f(0), 62);
    for (const t of [0.7, 0.8, 0.9, 1])
        assert.equal(spec.f(t), 2); // level from 0.7: three quarters of the 0.4 it was level over at first
    assert.ok(spec.f(0.69) > 2 && spec.f(0.69) < 2.02); // and met with no jump
    // x sparse at both edges, by the arch's density, and no σ to read
    assert.equal(spec.place, SIGNALS['arch-edges'].place);
    assert.equal(spec.says.x, SIGNALS['arch-edges'].says.x);
    assert.equal(readsSigma('decline-flat'), false);
    assert.equal(readsSigma('exam-pass'), false);
    assert.equal(readsSigma('ramp'), true);
    assert.equal(readsSigma('line-fan'), true);
    const n = 40000;
    const { x, f, y } = simulate('decline-flat', n, 0, 5);
    assert.deepEqual(Array.from(simulate('decline-flat', n, 3, 5).y), Array.from(y)); // whatever σ
    assert.notDeepEqual(Array.from(simulate('decline-flat', 200, 0, 2).y), Array.from(y.slice(0, 200)));
    assert.ok(y.every(v => Number.isInteger(v) && v >= 0));
    const share = (lo, hi) => x.filter(v => v >= lo && v < hi).length / n;
    assert.ok(Math.abs(share(0, 0.1) - 0.02) < 0.005 && Math.abs(share(0.9, 1.01) - 0.02) < 0.005);
    assert.ok(Math.abs(share(0.7, 1.01) - 0.18) < 0.01); // the level stretch has 18% of the x
    // in each stretch: the mean count against the mean of f, within 5 of its standard errors, and the variance
    // about the curve against the negative binomial's, f + f²/8, within TOL
    const TOL = 0.1; // relative, of a variance over 2,000 draws or more (a count's kurtosis is well above 3)
    for (const [lo, hi] of [[0, 0.2], [0.28, 0.33], [0.7, 1.01]]) {
        const at = [];
        for (let i = 0; i < n; i++) {
            if (x[i] >= lo && x[i] < hi)
                at.push(i);
        }
        const mean = v => v.reduce((p, q) => p + q, 0) / v.length;
        const expected = mean(at.map(i => f[i] + f[i] ** 2 / spec.size));
        const se = Math.sqrt(expected / at.length);
        assert.ok(Math.abs(mean(at.map(i => y[i])) - mean(at.map(i => f[i]))) < 5 * se, `mean in [${lo}, ${hi})`);
        const seen = mean(at.map(i => (y[i] - f[i]) ** 2));
        assert.ok(Math.abs(seen / expected - 1) < TOL, `variance in [${lo}, ${hi}): ${seen} against ${expected}`);
    }
    // more spread than a Poisson count where the mean is high (sd 23 against 7.9 at the start), near it where low
    assert.ok(Math.abs(Math.sqrt(62 + 62 ** 2 / spec.size) - 23.3) < 0.1);
    assert.ok(Math.abs(Math.sqrt(2 + 2 ** 2 / spec.size) - 1.58) < 0.01);
});

test('a negative binomial count: mean and variance as stated, zero at mean zero, one uniform per unit of size', () => {
    const inner = createRng(12345);
    const rng = { calls: 0, uniform() { this.calls++; return inner.uniform(); } };
    const draws = Array.from({ length: 50000 }, () => negativeBinomial(10, 4, rng));
    assert.equal(rng.calls, 4 * 50000);
    const mean = draws.reduce((a, b) => a + b, 0) / draws.length;
    const variance = draws.reduce((a, b) => a + (b - 10) ** 2, 0) / draws.length;
    assert.ok(Math.abs(mean - 10) < 0.15, `mean ${mean}`); // se 0.026
    assert.ok(Math.abs(variance / 35 - 1) < 0.06, `variance ${variance}`); // 10 + 100/4
    assert.ok(draws.every(v => Number.isInteger(v) && v >= 0));
    assert.equal(negativeBinomial(0, 4, rng), 0);
    assert.equal(negativeBinomial(5, 3, { uniform: () => 0 }), 0); // U = 0 is read as 1: no log of 0
});

// The residuals' sd in each stretch of x against σ times the root mean square of the spread at the x there, and
// the standardized residuals' sd against 1.
function assertSpread(name, x, f, y, sigma, bins) {
    // relative, of an sd over the draws in a bin: about 850 at the arch's edges (2.4% standard error)
    const TOL = 0.08;
    const spec = SIGNALS[name];
    const rms = v => Math.sqrt(v.reduce((a, b) => a + b * b, 0) / v.length);
    const residual = Array.from(y, (v, i) => v - f[i]);
    for (const [lo, hi] of bins) {
        const at = [];
        for (let i = 0; i < x.length; i++) {
            if (x[i] >= lo && x[i] < hi)
                at.push(i);
        }
        assert.ok(at.length > 300, `${name}: ${at.length} draws in [${lo}, ${hi})`);
        const expected = sigma * rms(at.map(i => spec.spread(x[i])));
        const seen = rms(at.map(i => residual[i]));
        assert.ok(Math.abs(seen / expected - 1) < TOL, `${name} in [${lo}, ${hi}): sd ${seen} against ${expected}`);
    }
    assert.ok(Math.abs(rms(residual.map((r, i) => r / (sigma * spec.spread(x[i])))) - 1) < 0.02, name);
}
