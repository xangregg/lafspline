import { test } from 'node:test';
import assert from 'node:assert/strict';
import loadHighs from 'highs';
import {
    fitIterated, buildQP, qpResult, phase2Objective, checkRegion, ambitionLambdas, regionSpec, leavingAmbition,
    maxAmbition, LEAVE_TOL, fitSparse, sparseLambdas, sparseMaxAmbition, fitShaped, shapedLambdas, fitPower,
    powerLambdas, coefficientTurns, supportMoves, taperedLambdas, taperedMaxAmbition, scaleAmbition, fitTapered,
    taperedObjective,
} from '../src/core/fit.js';
import { bandRegion } from '../src/core/band.js';
import { bootstrapBand } from '../src/core/bootstrap.js';
import { solveModel } from '../src/core/lp-solve.js';
import { selectLambda, evaluate, standardErrors, bsplineBasis, fitPSpline } from '../src/core/pspline.js';
import { simulate } from '../src/core/signals.js';
import { createRng, normals } from '../src/core/rng.js';
import { benchCases } from '../tools/bench-qp-cases.js';

const Q_CRIT = 3; // stand-in critical value: these tests need a region, not its coverage
const SEED = 20261102;

/** A region from a GCV P-spline fit, and a phase-2 spec on the same knots unless nseg is given. */
function makeSpec(signal, sigma, { n = 200, G = 200, nseg, ...rest } = {}) {
    const { x, y } = simulate(signal, n, sigma, SEED);
    const phase1 = selectLambda(x, y, { nseg: 20 });
    const xl = x[0];
    const xr = x[n - 1];
    const grid = Float64Array.from({ length: G }, (_, j) => xl + (xr - xl) * j / (G - 1));
    return {
        grid, xl, xr, nseg: nseg ?? 20, deg: 3,
        c: evaluate(phase1.fit, grid),
        h: standardErrors(phase1.fit, grid).map(v => Q_CRIT * v),
        kappa: 1e4, epsilon: 1e-2, lambda1: 0, lambda2: 1,
        ...rest,
    };
}

function maxDiffOverH(a, b, h) {
    let m = 0;
    for (let j = 0; j < a.length; j++)
        m = Math.max(m, Math.abs(a[j] - b[j]) / h[j]);
    return m;
}

test('iterated weights and the HiGHS QP find the same fit', async () => {
    // HiGHS's QP stops at its own tolerance; the iteration's answer is exact up to rounding.
    const G_TOL = 1e-4; // max |Δg|/h
    const highs = await loadHighs();
    for (const [signal, sigma, lambda1, lambda2] of [['heavisine', 1, 0, 1], ['blocks', 1, 0, 0.01],
        ['sine', 0.2, 100, 0], ['sine', 0.2, 0, 1e4]]) {
        const spec = makeSpec(signal, sigma, { nseg: 40, lambda1, lambda2 });
        const it = fitIterated(spec);
        const qp = qpResult(spec, solveModel(highs, buildQP(spec).model));
        assert.equal(it.converged, true, signal);
        assert.equal(qp.status, 'optimal', signal);
        assert.ok(maxDiffOverH(it.g, qp.g, spec.h) < G_TOL, `${signal}: ${maxDiffOverH(it.g, qp.g, spec.h)}`);
        assert.ok(it.objective <= qp.objective * (1 + 1e-9), `${signal}: S ${it.objective} vs QP ${qp.objective}`);
    }
});

test('the iteration converges where undamped active-set updates cycled (Blocks, low ambition)', () => {
    // Regression: the phase-0 risk-check case where full steps cycle until the iteration cap.
    const [{ spec }] = benchCases({ sizes: [[43, 200]], signals: ['blocks'], ambitions: [[0, 0.01]] });
    const undamped = fitIterated(spec, { lineSearch: false });
    assert.equal(undamped.converged, false);
    const it = fitIterated(spec);
    assert.equal(it.converged, true);
    assert.ok(it.damped > 0);
});

test('the converged fit is a minimum: no small move in any direction lowers S', () => {
    const TOL = 1e-10; // relative
    const DELTA = 1e-4; // step, relative to the coefficient scale
    const spec = makeSpec('heavisine', 1, { lambda2: 10 });
    const it = fitIterated(spec);
    const s0 = phase2Objective(spec, it.beta);
    assert.ok(Math.abs(s0 - it.objective) <= TOL * s0);
    const rng = createRng(5);
    const scale = Math.max(...it.beta.map(Math.abs));
    for (let trial = 0; trial < 50; trial++) {
        const v = normals(it.beta.length, rng);
        for (const sign of [1, -1]) {
            const moved = it.beta.map((b, k) => b + sign * DELTA * scale * v[k]);
            assert.ok(phase2Objective(spec, moved) >= s0 * (1 - TOL), `trial ${trial}`);
        }
    }
});

test('no ambition gives the center when the center is in the basis', () => {
    const G_TOL = 1e-6; // max |g − c|/h
    const spec = makeSpec('heavisine', 1, { lambda2: 0 });
    const it = fitIterated(spec);
    assert.ok(maxDiffOverH(it.g, spec.c, spec.h) < G_TOL);
    assert.equal(it.iterations, 1);
});

test('great ambition toward straight gives a straight line when one fits inside', () => {
    const LINE_TOL = 1e-6; // max |second difference of g| / median h
    const spec = makeSpec('line', 0.25, { lambda2: 1e10 });
    const it = fitIterated(spec);
    assert.equal(it.outside, 0);
    const sorted = Float64Array.from(spec.h).sort();
    const hMed = sorted[sorted.length >> 1];
    for (let j = 1; j + 1 < it.g.length; j++)
        assert.ok(Math.abs(it.g[j - 1] - 2 * it.g[j] + it.g[j + 1]) / hMed < LINE_TOL, `j = ${j}`);
});

test('a larger κ pulls the fit toward the region', () => {
    const ratios = [1e2, 1e4, 1e6, 1e8].map(kappa =>
        fitIterated(makeSpec('blocks', 1, { kappa, lambda2: 1e4 })).maxRatio);
    for (let i = 1; i < ratios.length; i++)
        assert.ok(ratios[i] < ratios[i - 1], ratios.join(', '));
    assert.ok(ratios[ratios.length - 1] < 1.001, `κ = 1e8: ${ratios[ratios.length - 1]}`);
});

test('checkRegion counts points outside', () => {
    const r = checkRegion([0, 2, -3, 1], [0, 0, 0, 0], [1, 1, 1, 1]);
    assert.equal(r.maxRatio, 3);
    assert.equal(r.outside, 2);
});

test('ε must be positive', () => {
    assert.throws(() => fitIterated(makeSpec('sine', 0.2, { epsilon: 0 })), RangeError);
});

/** A phase-1 band region (Monte Carlo kept small: these tests need a region, not its exact coverage). */
function makeRegion(signal, sigma, opts = {}) {
    const { x, y } = simulate(signal, opts.n ?? 200, sigma, SEED);
    return bandRegion(x, y, { B: 200, ...opts });
}

/** Weighted least squares of c on the polynomials of degree < order, weights 1/h², evaluated at the grid. */
function weightedPolynomial(grid, c, h, order) {
    // normal equations in t = (x − mid)/half-range, order ≤ 2
    const mid = (grid[0] + grid[grid.length - 1]) / 2;
    const half = (grid[grid.length - 1] - grid[0]) / 2;
    const M = [[0, 0], [0, 0]];
    const r = [0, 0];
    for (let j = 0; j < grid.length; j++) {
        const w = 1 / (h[j] * h[j]);
        const f = [1, (grid[j] - mid) / half];
        for (let a = 0; a < order; a++) {
            r[a] += w * f[a] * c[j];
            for (let b = 0; b < order; b++)
                M[a][b] += w * f[a] * f[b];
        }
    }
    let coef;
    if (order === 1) {
        coef = [r[0] / M[0][0], 0];
    }
    else {
        const det = M[0][0] * M[1][1] - M[0][1] * M[1][0];
        coef = [(r[0] * M[1][1] - r[1] * M[0][1]) / det, (M[0][0] * r[1] - M[1][0] * r[0]) / det];
    }
    return grid.map(x => coef[0] + coef[1] * (x - mid) / half);
}

test('ambition is invariant to the units of x and y', () => {
    const TOL = 1e-9; // max |Δg|/h, rounding only
    const X_SCALE = 1000;
    const X_SHIFT = 1950;
    const Y_SCALE = 1e-3;
    const spec = makeSpec('heavisine', 1, { lambda2: 0 });
    const a = 1e-4;
    const base = fitIterated({ ...spec, ...ambitionLambdas({ ambition: a, G: spec.grid.length, nseg: spec.nseg }) });
    const scaled = {
        ...spec,
        grid: spec.grid.map(v => X_SHIFT + X_SCALE * v),
        xl: X_SHIFT + X_SCALE * spec.xl,
        xr: X_SHIFT + X_SCALE * spec.xr,
        c: spec.c.map(v => Y_SCALE * v), h: spec.h.map(v => Y_SCALE * v),
    };
    const moved = fitIterated({ ...scaled, ...ambitionLambdas({ ambition: a, G: spec.grid.length, nseg: spec.nseg }) });
    assert.ok(maxDiffOverH(base.g, moved.g.map(v => v / Y_SCALE), spec.h) < TOL);
});

test('ambition means about the same fit for any number of segments and any check-grid density', () => {
    // Measured (sine, n = 200, a = a*·10^k for k = −6…0): ≤ 0.053 h from 20 to 80 segments, ≤ 0.009 h for a grid
    // 4 times denser.
    const SEGMENT_TOL = 0.1; // max |Δg|/h
    const GRID_TOL = 0.03;
    const region = makeRegion('sine', 0.2, { nseg: 20 });
    const dense = makeRegion('sine', 0.2, { nseg: 20, gridPerSegment: 16 });
    const star = leavingAmbition(regionSpec(region, { ambition: 0 })).ambition;
    const gridBasis = bsplineBasis(region.grid, region.params.xl, region.params.xr, 20, 3);
    for (const k of [-6, -3, 0]) {
        const a = star * 10 ** k;
        const base = fitIterated(regionSpec(region, { ambition: a }));
        const finer = fitIterated(regionSpec(region, { ambition: a, nseg: 80 }));
        assert.ok(maxDiffOverH(base.g, finer.g, region.half) < SEGMENT_TOL, `k = ${k}, 80 segments`);
        const onDense = fitIterated(regionSpec(dense, { ambition: a }));
        const g = Float64Array.from(region.grid, (_, j) => {
            let v = 0;
            for (let r = 0; r <= 3; r++)
                v += gridBasis.values[j * 4 + r] * onDense.beta[gridBasis.first[j] + r];
            return v;
        });
        assert.ok(maxDiffOverH(base.g, g, region.half) < GRID_TOL, `k = ${k}, dense grid`);
    }
});

test('a*: the fit stays inside up to it and leaves just above it', () => {
    for (const [signal, sigma] of [['sine', 0.2], ['blocks', 1], ['ramp', 0.2]]) {
        const region = makeRegion(signal, sigma);
        const star = leavingAmbition(regionSpec(region, { ambition: 0 }));
        assert.equal(star.capped, false, signal);
        assert.ok(star.fit.maxRatio <= 1 + LEAVE_TOL, signal);
        const at = fitIterated(regionSpec(region, { ambition: star.ambition }));
        assert.ok(at.maxRatio <= 1 + LEAVE_TOL, `${signal}: ${at.maxRatio}`);
        const above = fitIterated(regionSpec(region, { ambition: star.ambition * 10 ** 0.05 }));
        assert.ok(above.maxRatio > 1 + LEAVE_TOL, `${signal}: ${above.maxRatio}`);
    }
});

test('great ambition gives the weighted least-squares line or constant toward the center, when it fits', () => {
    // At the ambition cap λ is finite, so the fit is the limit only approximately; measured 2.5e-5 h (line) and
    // 7e-8 h (constant).
    const LIMIT_TOL = 1e-3; // max |g − p|/h
    const ED_TOL = 1e-3;
    for (const [signal, flat, order] of [['line', 0, 2], ['noise', 1, 1]]) {
        const region = makeRegion(signal, 0.25);
        const spec = regionSpec(region, { ambition: 0, flat });
        const star = leavingAmbition(spec);
        assert.equal(star.capped, true, signal);
        assert.ok(Math.abs(star.ambition / maxAmbition(spec) - 1) < 1e-12, signal);
        const fit = fitIterated(regionSpec(region, { ambition: star.ambition, flat }));
        assert.equal(fit.converged, true, signal);
        assert.equal(fit.outside, 0, signal);
        const p = weightedPolynomial(region.grid, region.center, region.half, order);
        assert.ok(maxDiffOverH(fit.g, p, region.half) < LIMIT_TOL, `${signal}: ${maxDiffOverH(fit.g, p, region.half)}`);
        assert.ok(Math.abs(fit.ed - order) < ED_TOL, `${signal}: ED ${fit.ed}`);
    }
});

test('effective dimension: K with no ambition, falling toward the penalty order while the fit stays inside', () => {
    // Once points leave, their weight κ raises the trace, so ED is monotone in a only while the sides stay fixed.
    // Without ambition only fit.js's penalty floor remains: measured K − 8.6e-9.
    const TOL = 1e-7;
    const spec = makeSpec('line', 0.25, { lambda2: 0 });
    assert.ok(Math.abs(fitIterated(spec).ed - (spec.nseg + 3)) < TOL);
    let previous = Infinity;
    for (const a of [1e-10, 1e-8, 1e-6, 1e-4]) {
        const fit = fitIterated({ ...spec, ...ambitionLambdas({ ambition: a, G: spec.grid.length, nseg: spec.nseg }) });
        assert.equal(fit.outside, 0);
        assert.ok(fit.ed < previous && fit.ed > 2, `a = ${a}: ED ${fit.ed}`);
        previous = fit.ed;
    }
});

/** A region given directly on a uniform grid over [0, 1]: center cf(x), constant half-width h. */
function syntheticSpec(cf, h, { G = 400, nseg = 40, flat = 0 } = {}) {
    const grid = Float64Array.from({ length: G }, (_, j) => j / (G - 1));
    return {
        grid, xl: 0, xr: 1, nseg, deg: 3, c: grid.map(cf), h: new Float64Array(G).fill(h),
        kappa: 1e4, epsilon: 1e-2, lambda1: 0, lambda2: 0, flat,
    };
}

const logistic = (x, at, width) => 1 / (1 + Math.exp(-(x - at) / width));

test('sparse ambition finds the bends of a piecewise-linear center and the steps of a stepped one', () => {
    // A join is placed at the coefficient in its middle, so its x is good to about half a segment (1/80 here).
    // Regression: with the zero threshold at δ_d alone, differences the capped weights could not push below it
    // under κ's pull all counted as free, and a* came back as one join of 41 differences (the center).
    const X_TOL = 1 / 80;
    const ED_TOL = 1e-3; // a pinned difference holds at the weight cap, not exactly
    const cases = [
        { cf: x => 3 * Math.abs(x - 0.3) - 5 * Math.max(0, x - 0.7), h: 0.05, flat: 0, order: 2, base: 2 },
        { cf: x => logistic(x, 0.3, 0.02) - logistic(x, 0.7, 0.02), h: 0.1, flat: 1, order: 1, base: 1 },
    ];
    for (const { cf, h, flat, order, base } of cases) {
        const spec = syntheticSpec(cf, h, { flat });
        const star = leavingAmbition(spec, { sparse: true });
        assert.equal(star.capped, false);
        const { fit } = star;
        assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `order ${order}: ${fit.maxRatio}`);
        assert.equal(fit.settled, true);
        const [pieces] = fit.pieces.orders;
        assert.equal(pieces.order, order);
        assert.equal(pieces.pieces, 3, `order ${order}`);
        assert.deepEqual(pieces.joins.map(j => Math.abs(j.x - 0.3) < X_TOL || Math.abs(j.x - 0.7) < X_TOL),
            [true, true], pieces.joins.map(j => j.x).join(', '));
        // the fit's parameters: the polynomial's, plus one per free difference
        const free = pieces.joins.reduce((a, j) => a + j.to - j.from + 1, 0);
        assert.ok(Math.abs(fit.ed - (base + free)) < ED_TOL, `order ${order}: ED ${fit.ed}, ${free} free`);
    }
});

test('sparse ambition: a line or a constant when one fits; capped then, and a* is the top', () => {
    for (const [cf, flat, ed] of [[x => 2 * x - 1, 0, 2], [() => 3, 1, 1]]) {
        const spec = syntheticSpec(cf, 0.1, { flat });
        const star = leavingAmbition(spec, { sparse: true });
        assert.equal(star.capped, true);
        assert.equal(star.ambition, star.top);
        assert.equal(star.fit.pieces.orders[0].pieces, 1);
        assert.equal(star.fit.pieces.orders[0].joins.length, 0);
        assert.ok(Math.abs(star.fit.ed - ed) < 1e-3, `ED ${star.fit.ed}`);
    }
});

test('sparse ambition at the top of its range gives the polynomial, even far outside the region', () => {
    // sparseMaxAmbition's claim: above it the polynomial is the L0 optimum.
    const spec = syntheticSpec(x => Math.sin(6 * x), 0.05);
    const top = fitSparse({ ...spec, ...sparseLambdas({ ambition: sparseMaxAmbition(spec), G: spec.grid.length }) });
    assert.equal(top.pieces.orders[0].joins.length, 0);
    assert.ok(top.maxRatio > 2, `max ratio ${top.maxRatio}`);
});

test('sparse ambition drops a join the region does not need (backward elimination)', () => {
    // Regression: on this ramp the reweighting settles on four straight pieces at every ambition from 1e-2 to
    // 10^1.5; three fit inside.
    const region = makeRegion('ramp', 0.1);
    const spec = { ...regionSpec(region, { ambition: 0 }), ...sparseLambdas({ ambition: 1, G: region.grid.length }) };
    const unpruned = fitSparse(spec, { prunePasses: 0 });
    const fit = fitSparse(spec);
    assert.equal(unpruned.pieces.orders[0].pieces, 4);
    assert.equal(fit.pieces.orders[0].pieces, 3);
    assert.equal(fit.pruned, 1);
    assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${fit.maxRatio}`);
});

test('sparse fits stay inside up to a* and leave just above it', () => {
    for (const [signal, sigma, flat] of [['sine', 0.2, 0], ['blocks', 1, 1]]) {
        const region = makeRegion(signal, sigma);
        const spec = regionSpec(region, { ambition: 0, flat });
        const star = leavingAmbition(spec, { sparse: true });
        assert.equal(star.capped, false, signal);
        const G = region.grid.length;
        const at = fitSparse({ ...spec, ...sparseLambdas({ ambition: star.ambition, flat, G }) });
        assert.ok(at.maxRatio <= 1 + LEAVE_TOL, `${signal}: ${at.maxRatio}`);
        const above = fitSparse({ ...spec, ...sparseLambdas({ ambition: star.ambition * 10 ** 0.05, flat, G }) });
        assert.ok(above.maxRatio > 1 + LEAVE_TOL, `${signal}: ${above.maxRatio}`);
    }
});

const NEUTRAL_SHAPE = { toFlat: 1, extremum: 0, inflection: 0, length: 0 };

test('rounded bends with neutral costs and no length are the sparse fit toward straight, exactly', () => {
    const region = makeRegion('sine', 0.2);
    const spec = regionSpec(region, { ambition: 0 });
    const G = region.grid.length;
    for (const ambition of [1, 100, 1e4]) {
        const plain = fitSparse({ ...spec, ...sparseLambdas({ ambition, G }) });
        const shaped = fitShaped({ ...spec, ...shapedLambdas({ ambition, G }), shape: NEUTRAL_SHAPE });
        assert.deepEqual(shaped.beta, plain.beta, `ambition ${ambition}`);
    }
});

test('a bend length spreads the sharp tops of a sine into wider, gentler bends', () => {
    // Measured (n = 200, 40 segments): at a*, the plain count's 5 bends are one second difference each, the largest
    // |D₂β| 2.48 median half-widths; with length 0.05, bends up to 2 differences wide and the largest 0.97.
    const SOFTER = 0.6; // largest |D₂β| with length 0.05 ÷ the plain count's, at most
    const region = makeRegion('sine', 0.2);
    const spec = regionSpec(region, { ambition: 0 });
    const s = Float64Array.from(region.half).sort()[region.half.length >> 1];
    const sharpest = beta => {
        let m = 0;
        for (let i = 2; i < beta.length; i++)
            m = Math.max(m, Math.abs(beta[i] - 2 * beta[i - 1] + beta[i - 2]) / s);
        return m;
    };
    const plain = leavingAmbition(spec, { sparse: true }).fit;
    const star = leavingAmbition({ ...spec, shape: { ...NEUTRAL_SHAPE, length: 0.05 } }, { shaped: true });
    const fit = star.fit;
    assert.equal(star.capped, false);
    assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${fit.maxRatio}`);
    assert.ok(Math.max(...plain.pieces.orders[0].joins.map(j => j.to - j.from + 1)) === 1);
    assert.ok(Math.max(...fit.bends.map(b => b.to - b.from + 1)) >= 2);
    assert.ok(sharpest(fit.beta) < SOFTER * sharpest(plain.beta), `${sharpest(fit.beta)} vs ${sharpest(plain.beta)}`);
    assert.equal(fit.extremes, 4);
});

/** The app's default region (bootstrap band, λ by GCV × 1/4) for a signal, with fewer replicates. */
function bootRegion(signal, sigma, n) {
    const { x, y } = simulate(signal, n, sigma, 1);
    return bootstrapBand(x, y, { weights: 'matched', seed: 1, B: 500, undersmooth: 0.25 });
}

/** The rounded-bends fit at a*·10^decades for a shape. */
function shapedAt(region, shape, decades) {
    const star = leavingAmbition({ ...regionSpec(region, { ambition: 0 }), shape }, { shaped: true });
    const a = Math.min(star.ambition * 10 ** decades, star.top);
    return fitShaped({ ...regionSpec(region, { ambition: a }), shape,
        ...shapedLambdas({ ambition: a, G: region.grid.length }) });
}

test('the rounding limit keeps the narrow box\'s tails flat: a forced sharp turn no longer sets a*', () => {
    // Regression: unlimited, the box's spike (narrower than the bend length) was the costliest turn, so it set a*;
    // at the default −4 decades the fit then followed the band's wiggles (9 bends, tails up to 0.108), and at a*
    // it tilted the straight tails to shrink the turn (0.269). Limited: one join for the box, tails within 0.041,
    // at both (measured, n = 500, B = 500).
    const TAILS = 0.06; // largest |g| more than 0.1 from the box, units of y (the box is 1 high, σ = 0.25)
    const region = bootRegion('box', 0.25, 500);
    const tails = g => g.reduce((m, v, j) => (Math.abs(region.grid[j] - 0.5) > 0.1 ? Math.max(m, Math.abs(v)) : m), 0);
    for (const decades of [-4, 0]) {
        const fit = shapedAt(region, undefined, decades);
        assert.ok(tails(fit.g) < TAILS, `${decades}: ${tails(fit.g)}`);
        assert.equal(fit.bends.length, 1, `${decades}`);
        assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${decades}: ${fit.maxRatio}`);
        const unlimited = shapedAt(region, { roundingLimit: Infinity }, decades);
        assert.ok(tails(unlimited.g) > 0.1, `${decades} unlimited: ${tails(unlimited.g)}`);
    }
});

test('the rounding limit leaves the turns rounding is for unchanged: a sine\'s rounded tops', () => {
    // A sine's tops cost about a quarter of the limit (0.04–0.05 of the center's range squared, against 0.2), so
    // e^(−R/C) barely lowers their weights: at the same ambition the fits agree to 0.0035 h (measured).
    const G_TOL = 0.01; // |Δg|/h
    const region = bootRegion('sine', 0.2, 500);
    const G = region.grid.length;
    const star = leavingAmbition({ ...regionSpec(region, { ambition: 0 }), shape: { roundingLimit: Infinity } },
        { shaped: true });
    const at = shape => fitShaped({ ...regionSpec(region, { ambition: star.ambition }), shape,
        ...shapedLambdas({ ambition: star.ambition, G }) });
    const limited = at(undefined);
    const unlimited = at({ roundingLimit: Infinity });
    const worst = limited.g.reduce((m, g, j) => Math.max(m, Math.abs(g - unlimited.g[j]) / region.half[j]), 0);
    assert.ok(worst < G_TOL, `${worst}`);
    assert.deepEqual(limited.bends.map(b => b.to - b.from + 1), unlimited.bends.map(b => b.to - b.from + 1));
    assert.ok(Math.max(...limited.bends.map(b => b.to - b.from + 1)) >= 4);
});

test('rounded bends report extremes and inflections; a bend that levels off is not an extremum', () => {
    const cases = [
        // slopes −3, 3, −2: a minimum and a maximum, and one change of bending direction between them
        { cf: x => 3 * Math.abs(x - 0.3) - 5 * Math.max(0, x - 0.7), bends: 2, extremes: 2, inflections: 1 },
        // rising, then level
        { cf: x => Math.min(2 * x, 0.8), bends: 1, extremes: 0, inflections: 0 },
    ];
    for (const { cf, bends, extremes, inflections } of cases) {
        const spec = { ...syntheticSpec(cf, 0.05), shape: NEUTRAL_SHAPE };
        const { fit } = leavingAmbition(spec, { shaped: true });
        assert.equal(fit.bends.length, bends);
        assert.equal(fit.extremes, extremes);
        assert.equal(fit.inflections, inflections);
    }
});

test('a flat share entirely toward flat: rounded bends are the count of steps (Step)', () => {
    // no second differences are penalized, so there is nothing to round: fitSparse with D₁, fit for fit
    const G_TOL = 1e-12; // units of y, rounding only
    const LEVEL_TOL = 0.06; // units of y, in each span's middle 80% (measured 0.028, 0.045, 0.003; σ = 0.25)
    const region = bootRegion('step', 0.25, 500);
    const G = region.grid.length;
    const spec = { ...regionSpec(region, { ambition: 0, flat: 1 }), flat: 1 };
    const star = leavingAmbition(spec, { shaped: true });
    assert.equal(star.ambition, leavingAmbition(spec, { sparse: true }).ambition);
    const at = { ...regionSpec(region, { ambition: star.ambition, flat: 1 }), flat: 1 };
    const shaped = fitShaped({ ...at, ...shapedLambdas({ ambition: star.ambition, flat: 1, G }) });
    const sparse = fitSparse({ ...at, ...sparseLambdas({ ambition: star.ambition, flat: 1, G }) });
    assert.ok(shaped.g.every((g, j) => Math.abs(g - sparse.g[j]) < G_TOL));
    assert.equal(shaped.bends.length, 0);
    assert.equal(shaped.pieces.orders[0].joins.length, 2);
    const spans = [[0, 1 / 3, 0], [1 / 3, 2 / 3, 1], [2 / 3, 1, 0.5]];
    for (const [lo, hi, level] of spans) {
        const off = shaped.g.reduce((m, g, j) => {
            const t = region.grid[j];
            return t > lo + 0.1 * (hi - lo) && t < hi - 0.1 * (hi - lo) ? Math.max(m, Math.abs(g - level)) : m;
        }, 0);
        assert.ok(off < LEVEL_TOL, `${level}: ${off}`);
    }
});

test('a flat share between 0 and 1: a step\'s corners are not rounded, and Step fits as the count does (50%)', () => {
    // Regression: with a step's corners rounded, and the search started only from its own reweighting, the steps
    // came out two differences wide and short, the levels 0.13 off (0.03–0.05 for the count), at −4 and at a*.
    // Now the start from the count's support wins, its corners pay no rounding, and the fit is the count's: two
    // steps one difference wide, each with its two corners, one bend of two differences.
    const G_TOL = 1e-9; // |Δg|/h, the same pinned refit
    const region = bootRegion('step', 0.25, 500);
    const G = region.grid.length;
    const flat = 0.5;
    const star = leavingAmbition({ ...regionSpec(region, { ambition: 0, flat }), flat }, { shaped: true });
    // the top of the range is where one free difference, the cheaper of a step (θ) and a bend (1 − θ), costs more
    // than the constant's region terms: with θ = ½ the same as fitSparse's (to rounding, relative)
    const sparseTop = sparseMaxAmbition({ ...regionSpec(region, { ambition: 0, flat }), flat });
    assert.ok(Math.abs(star.top / sparseTop - 1) < 1e-12, `${star.top} vs ${sparseTop}`);
    for (const decades of [-4, 0]) {
        const a = Math.min(star.ambition * 10 ** decades, star.top);
        const spec = { ...regionSpec(region, { ambition: a, flat }), flat };
        const fit = fitShaped({ ...spec, ...shapedLambdas({ ambition: a, flat, G }) });
        const count = fitSparse({ ...spec, ...sparseLambdas({ ambition: a, flat, G }) });
        assert.equal(fit.countStart, true, `${decades}`);
        assert.ok(fit.g.every((g, j) => Math.abs(g - count.g[j]) / region.half[j] < G_TOL), `${decades}`);
        assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${decades}: ${fit.maxRatio}`);
        assert.deepEqual(fit.pieces.orders.find(o => o.order === 1).joins.map(j => j.to - j.from + 1), [1, 1]);
        assert.deepEqual(fit.bends.map(b => b.to - b.from + 1), [2, 2], `${decades}`);
        assert.equal(fit.inflections, 2);
    }
});

test('a small flat share keeps a sine\'s bends rounded: only a step\'s corners skip rounding', () => {
    // a sine's slopes are long runs of free first differences, not steps, so its bends round as at 0% (measured
    // widths 6, 6, 8, 6 at −4 at both, n = 500, B = 500), and the count's start does not win
    const region = bootRegion('sine', 0.2, 500);
    const G = region.grid.length;
    const flat = 0.1;
    const star = leavingAmbition({ ...regionSpec(region, { ambition: 0, flat }), flat }, { shaped: true });
    const a = star.ambition * 1e-4;
    const fit = fitShaped({ ...regionSpec(region, { ambition: a, flat }), flat,
        ...shapedLambdas({ ambition: a, flat, G }) });
    assert.equal(fit.countStart, false);
    assert.ok(fit.bends.length >= 4 && fit.bends.every(b => b.to - b.from + 1 >= 4),
        fit.bends.map(b => b.to - b.from + 1).join(','));
});

test('rounded bends need an ambition penalty and valid costs', () => {
    const spec = syntheticSpec(x => x, 0.1);
    assert.throws(() => fitShaped({ ...spec, lambda1: 0, lambda2: 0 }), RangeError);
    assert.throws(() => fitShaped({ ...spec, lambda1: -1, lambda2: 1 }), RangeError);
    for (const shape of [{ toFlat: 0 }, { toFlat: 1.5 }, { extremum: -1 }, { length: -0.1 }, { roundingLimit: 0 }])
        assert.throws(() => fitShaped({ ...spec, lambda2: 1, shape }), RangeError, JSON.stringify(shape));
});

test('an extremum cost makes a fit level off where the region allows, instead of peaking and falling back', () => {
    // A rise to 0.8 at x = 0.4 that then sags by 0.18: with h = 0.1 a fit that rises and stays level fits inside
    const spec = syntheticSpec(x => (x < 0.4 ? 2 * x : 0.8 - 0.3 * (x - 0.4)), 0.1);
    const plain = leavingAmbition({ ...spec, shape: NEUTRAL_SHAPE }, { shaped: true }).fit;
    const { fit } = leavingAmbition({ ...spec, shape: { ...NEUTRAL_SHAPE, extremum: 2 } }, { shaped: true });
    assert.equal(plain.extremes, 1);
    assert.equal(fit.extremes, 0);
    assert.equal(fit.bends.length, 1);
    assert.equal(fit.shapeAccepted, 1);
    assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${fit.maxRatio}`);
});

test('extremum and inflection costs leave a forced shape alone, and remove what the region does not force', () => {
    // A rising line with a wiggle of amplitude 0.06 in a region of half-width 0.05: the wiggles are forced, but
    // the fit need not fall between them. Measured: extremes 6 → 0 with both costs, inflections 7 either way.
    const spec = syntheticSpec(x => x + 0.06 * Math.sin(10 * Math.PI * x), 0.05);
    const plain = leavingAmbition({ ...spec, shape: NEUTRAL_SHAPE }, { shaped: true }).fit;
    const { fit } = leavingAmbition({ ...spec, shape: { ...NEUTRAL_SHAPE, extremum: 2, inflection: 1 } },
        { shaped: true });
    assert.ok(plain.extremes >= 4, `plain: ${plain.extremes}`);
    assert.equal(fit.extremes, 0);
    assert.ok(fit.inflections >= plain.inflections - 1, `${fit.inflections} vs ${plain.inflections}`);
    assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${fit.maxRatio}`);
});

test('power penalty at q = 2 is the squared differences: the same fits and the same a*, with or without flat', () => {
    const region = makeRegion('sine', 0.3);
    const G = region.center.length;
    const nseg = region.params.nseg;
    const G_TOL = 1e-8; // |Δg|/h: the same banded system, solved once more with weights exactly 1
    for (const flat of [0, 0.5]) {
        for (const a of [1e-6, 1e-4, 1e-2]) {
            const quad = fitIterated(regionSpec(region, { ambition: a, flat }));
            const pow = fitPower({ ...regionSpec(region, { ambition: a, flat }), q: 2,
                ...powerLambdas({ ambition: a, q: 2, flat, G, nseg }) });
            const worst = quad.g.reduce((m, g, j) => Math.max(m, Math.abs(g - pow.g[j]) / region.half[j]), 0);
            assert.ok(worst < G_TOL, `flat ${flat}, a = ${a}: ${worst}`);
        }
        const spec = regionSpec(region, { ambition: 0, flat });
        const quadStar = leavingAmbition(spec);
        const powStar = leavingAmbition({ ...spec, q: 2 }, { power: true });
        // both searches bisect to 0.02 decades over the same top (powerMaxAmbition is maxAmbition at q = 2)
        assert.ok(Math.abs(Math.log10(powStar.ambition / quadStar.ambition)) <= 0.02 + 1e-9,
            `flat ${flat}: ${powStar.ambition} vs ${quadStar.ambition}`);
    }
});

test('power penalty: q ≤ 1 finds the bends of a piecewise-linear center; q > 1 spreads the turning', () => {
    const spec = syntheticSpec(x => 3 * Math.abs(x - 0.3) - 5 * Math.max(0, x - 0.7), 0.05);
    const X_TOL = 1 / 40; // a join is placed to about half a segment; q = 1 leaves two-difference joins
    const ED_TOL = 1e-2; // the line's 2 plus one per bend, with the remaining differences held at the weight cap
    for (const q of [1, 0.5, 0.25]) {
        const { fit, capped } = leavingAmbition({ ...spec, q }, { power: true });
        assert.equal(capped, false);
        assert.equal(fit.settled, true, `q ${q}`);
        assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `q ${q}: ${fit.maxRatio}`);
        const [pieces] = fit.pieces.orders;
        assert.equal(pieces.pieces, 3, `q ${q}`);
        assert.deepEqual(pieces.joins.map(j => Math.abs(j.x - 0.3) < X_TOL || Math.abs(j.x - 0.7) < X_TOL),
            [true, true], `q ${q}: ${pieces.joins.map(j => j.x).join(', ')}`);
        assert.ok(Math.abs(fit.ed - 4) < ED_TOL, `q ${q}: ED ${fit.ed}`);
    }
    // measured: q = 1.5 has one join of 30 differences, ED 7.0
    const { fit } = leavingAmbition({ ...spec, q: 1.5 }, { power: true });
    assert.ok(fit.ed > 5, `ED ${fit.ed}`);
});

test('power penalty toward flat: total variation (q = 1) levels both ends of a rise', () => {
    // a smooth rise from 0 to 1 between x = 0.3 and 0.7, level outside
    const spec = syntheticSpec(x => (x < 0.3 ? 0 : x > 0.7 ? 1 : 0.5 + 0.5 * Math.sin(Math.PI * (x - 0.5) / 0.4)),
        0.05, { flat: 1 });
    const ED_TOL = 0.1; // the constant's 1 plus about one for the rise (measured 2.06)
    const { fit, capped } = leavingAmbition({ ...spec, q: 1 }, { power: true });
    assert.equal(capped, false);
    assert.equal(fit.settled, true);
    assert.ok(fit.maxRatio <= 1 + LEAVE_TOL, `${fit.maxRatio}`);
    const [steps] = fit.pieces.orders;
    assert.equal(steps.order, 1);
    assert.equal(steps.pieces, 2);
    assert.equal(steps.joins.length, 1);
    assert.ok(Math.abs(steps.joins[0].x - 0.5) < 0.05, `${steps.joins[0].x}`);
    assert.ok(Math.abs(fit.ed - 2) < ED_TOL, `ED ${fit.ed}`);
    // without the share the same q has no flat pieces to report, only straight ones
    const straight = leavingAmbition({ ...spec, flat: 0, q: 1 }, { power: true }).fit;
    assert.deepEqual(straight.pieces.orders.map(o => o.order), [2]);
});

test('power penalty needs 0 < q ≤ 2', () => {
    const spec = { ...syntheticSpec(x => x, 0.1), lambda2: 1 };
    for (const q of [0, -1, 2.5, NaN])
        assert.throws(() => fitPower({ ...spec, q }), RangeError);
});

test('a target moves the center pull inside the region, not its edges', () => {
    // Without ambition the fit sits where ε pulls it; a target off the midpoint moves it there (inside the region),
    // while a target outside does not take the fit out: κ holds it at the edge.
    const TOL = 1e-3; // of h
    const h = 0.1;
    const spec = syntheticSpec(x => Math.sin(3 * x), h);
    const shifted = spec.c.map(v => v + 0.5 * h);
    const fit = fitIterated({ ...spec, target: shifted });
    assert.ok(maxDiffOverH(fit.g, shifted, spec.h) < TOL, `${maxDiffOverH(fit.g, shifted, spec.h)}`);
    const far = fitIterated({ ...spec, target: spec.c.map(v => v + 3 * h) });
    assert.ok(far.maxRatio < 1 + 10 / spec.kappa, `${far.maxRatio}`);
    assert.ok(far.maxRatio > 1 - TOL, `${far.maxRatio}`);
    assert.throws(() => fitIterated({ ...spec, target: new Float64Array(3) }), RangeError);
});

test('coefficientTurns: maxima and minima left by more than 0.05 on both sides', () => {
    assert.deepEqual(coefficientTurns(Float64Array.of(0, 1, 2, 3)), []);
    assert.deepEqual(coefficientTurns(Float64Array.of(0, 1, 0, 1)), [1, 2]);
    // a wiggle of 0.04 on the way up is no turn; a level top is reported where it starts
    assert.deepEqual(coefficientTurns(Float64Array.of(0, 1, 0.96, 2, 2, 1)), [3]);
    // level, then a spike: one turn, at its top
    assert.deepEqual(coefficientTurns(Float64Array.of(0, 0.01, 0, 1, 0, 0)), [3]);
    assert.deepEqual(coefficientTurns(Float64Array.of(0, 0.04, 0, 0.04, 0)), []);
});

test('extremesBy turns charges the narrow box\'s spike inside one bend; sides does not (regression)', () => {
    // Found by a local search over supports: with the spike's up and down in one bend of three differences, level
    // pieces on both sides, 'sides' sees no extremum, so the support undercuts the search's own fit by 45%.
    const { x, y } = simulate('box', 500, 0.25, 1);
    const region = bootstrapBand(x, y, { alpha: 0.9, weights: 'matched', seed: 1, B: 500, criterion: 'scale',
        scale: 0.08 });
    const G = region.grid.length;
    const a = 1e-3;
    const flat = 0.15;
    const spec = { ...regionSpec(region, { ambition: a, flat, epsilon: 0.1 }),
        ...shapedLambdas({ ambition: a, flat, G }) };
    assert.equal(spec.nseg, 40);
    const steps = new Uint8Array(42);
    steps.fill(1, 20, 22);
    const bends = new Uint8Array(41);
    bends.fill(1, 19, 22);
    const refit = extremesBy => fitShaped({ ...spec, shape: { extremesBy } },
        { startSupport: [steps, bends], prunePasses: 0, shapePasses: 0 });
    const sides = refit('sides');
    const turns = refit('turns');
    const height = Math.max(...sides.g) - sides.g[0];
    assert.ok(height > 0.3, `the spike is there: ${height}`);
    assert.equal(sides.bends.length, 1);
    assert.equal(sides.extremes, 0);
    assert.equal(turns.extremes, 1);
    // the same fit (the refit does not depend on the extremum cost), one extremum cost (2 plain bends) apart
    assert.ok(Math.abs(turns.l0 - sides.l0 - 2 * spec.lambda2) < 1e-9 * turns.l0, `${turns.l0} ${sides.l0}`);
    assert.throws(() => fitShaped({ ...spec, shape: { extremesBy: 'bends' } }), RangeError);
});

test('supportMoves: steps moved, slid, joined and carried to the ends; bends follow the steps', () => {
    // steps u[2..3] and u[6], with a bend at each of their ends
    const steps = Uint8Array.of(0, 0, 1, 1, 0, 0, 1, 0);
    const bends = Uint8Array.of(0, 1, 0, 1, 0, 1, 1);
    const moves = supportMoves(steps, bends).map(m => `${m.steps.join('')} ${m.bends.join('')}`);
    assert.equal(new Set(moves).size, moves.length);
    assert.ok(!moves.includes(`${steps.join('')} ${bends.join('')}`));
    for (const move of [
        '00010010 0011011', // the first step narrowed from the left
        '01100010 1110011', // slid left, keeping the kink it had at its old end
        '00111110 0100001', // the two joined as one straight slope
        '11110010 0001011', // the first carried on to the start of the range
        '00110011 0101010', // the last carried on to the end
    ])
        assert.ok(moves.includes(move), move);
    // consistent: a bend wherever exactly one of the two first differences is free, none where neither is
    for (const m of supportMoves(steps, bends)) {
        for (let k = 0; k < m.bends.length; k++) {
            if (m.steps[k] !== m.steps[k + 1])
                assert.equal(m.bends[k], 1);
            else if (m.steps[k] === 0)
                assert.equal(m.bends[k], 0);
        }
    }
});

test('localMoves finds the lower objectives the reweighting misses (regression: Step and the line)', () => {
    const at = (signal, logRatio) => {
        const { x, y } = simulate(signal, 500, 0.25, 1);
        const region = bootstrapBand(x, y, { alpha: 0.9, weights: 'matched', seed: 1, B: 500, criterion: 'scale',
            scale: 0.08 });
        const a = 0.1 * 10 ** logRatio;
        const flat = 0.15;
        const spec = { ...regionSpec(region, { ambition: a, flat, epsilon: 0.1 }),
            ...shapedLambdas({ ambition: a, flat, G: region.grid.length }) };
        return { found: fitShaped(spec), local: fitShaped(spec, { localMoves: true }) };
    };
    // Step at a/ε = 0.1: the reweighting spreads the second step over three differences and adds an extremum
    const step = at('step', -1);
    assert.equal(step.found.localMoves, 0);
    assert.equal(step.found.bends.length, 4);
    assert.equal(step.local.bends.length, 2);
    assert.equal(step.local.extremes, 0);
    assert.ok(step.local.l0 < 0.55 * step.found.l0, `${step.local.l0} ${step.found.l0}`);
    assert.ok(step.local.localMoves > 0 && step.local.localTried >= step.local.localMoves);
    assert.ok(step.local.maxRatio <= 1 + LEAVE_TOL);
    // the line at the app's a/ε = 0.01: a bend and a level end, where the line itself scores lower
    const line = at('line', -2);
    assert.equal(line.found.bends.length, 1);
    assert.equal(line.local.bends.length, 0);
    assert.ok(line.local.l0 < line.found.l0);
});

test('a level stretch inside a rise is read as a terrace on a support made by hand', () => {
    // the line with steps and bends, on a support made by hand: a slope, 5 pinned first differences, a slope
    const base = makeSpec('line', 0.25, { lambda1: 0.02, lambda2: 0.08 });
    const steps = new Uint8Array(22);
    steps.fill(1, 3, 8);
    steps.fill(1, 13, 18);
    const bends = Uint8Array.from({ length: 21 }, (_, k) => (steps[k] !== steps[k + 1] ? 1 : 0));
    const off = fitShaped(base, { startSupport: [steps, bends], prunePasses: 0, shapePasses: 0 });
    // the pinned differences 8..12, and where the cubic is level, 3 segments
    assert.equal(off.terraces.length, 1);
    const [tr] = off.terraces;
    const step = (base.xr - base.xl) / base.nseg;
    assert.deepEqual([tr.from, tr.to], [8, 12]);
    assert.ok(Math.abs(tr.x0 - (base.xl + 8 * step)) < 1e-12 && Math.abs(tr.x1 - tr.x0 - 3 * step) < 1e-12);
    // the reading, made again here: the mean of the two slopes per segment × 3 segments ÷ the half-width there
    const sorted = Float64Array.from(base.h).sort();
    const s = sorted[sorted.length >> 1];
    const slope = (from, to) => (off.beta[to + 1] - off.beta[from]) / (to - from + 1) / s;
    const near = Array.from(base.h).filter((_, j) => base.grid[j] >= tr.x0 - step && base.grid[j] <= tr.x1 + step)
        .sort((a, b) => a - b);
    const rise = (slope(3, 7) + slope(13, 17)) / 2 * 3 / (near[near.length >> 1] / s);
    assert.ok(tr.rise > 0 && Math.abs(tr.rise - rise) < 1e-9 * rise, `${tr.rise} ${rise}`);
    // fewer pinned differences than the degree leave the curve level nowhere: a change of slope, no terrace
    const short = Uint8Array.from(steps);
    short.fill(1, 8, 11);
    const dip = fitShaped(base, { startSupport: [short,
        Uint8Array.from({ length: 21 }, (_, k) => (short[k] !== short[k + 1] ? 1 : 0))], prunePasses: 0,
    shapePasses: 0 });
    assert.equal(dip.terraces.length, 0);
    // slopes that go opposite ways around a level stretch make a top, not a terrace
    // (the sine falls from t = 1/8 to 3/8 and rises to 5/8: a fall, 4 pinned differences at the bottom, a rise)
    const bottom = new Uint8Array(22);
    bottom.fill(1, 3, 7);
    bottom.fill(1, 11, 14);
    const trough = fitShaped(makeSpec('sine', 0.2, { lambda1: 0.02, lambda2: 0.08 }),
        { startSupport: [bottom, Uint8Array.from({ length: 21 }, (_, k) => (bottom[k] !== bottom[k + 1] ? 1 : 0))],
            prunePasses: 0, shapePasses: 0 });
    assert.deepEqual([Math.sign(trough.beta[7] - trough.beta[3]), Math.sign(trough.beta[14] - trough.beta[11])],
        [-1, 1]);
    assert.equal(trough.terraces.length, 0);
});

test('the share toward flat by the region\'s width: the weights, and the cost that uses them (a prototype)', () => {
    const lambda1 = 0.02;
    const base = makeSpec('line', 0.25, { lambda1, lambda2: 0.08 });
    const p = 0.75;
    // a support made by hand, refit as it is: a slope, 5 pinned first differences, a slope
    const steps = new Uint8Array(22);
    steps.fill(1, 3, 8);
    steps.fill(1, 13, 18);
    const bends = Uint8Array.from({ length: 21 }, (_, k) => (steps[k] !== steps[k + 1] ? 1 : 0));
    const at = flatWidth => fitShaped({ ...base, shape: { flatWidth } },
        { startSupport: [steps, bends], prunePasses: 0, shapePasses: 0 });
    const off = at(0);
    const on = at(p);
    assert.equal(off.stepWeights, null);
    // the weights, made again here: min(1, (half-width where the difference acts ÷ the median)^−p) for p > 0, the
    // half-width being the median of h at the grid points within a segment of x_l + (r − 1/2)·step (cubic)
    const sorted = Float64Array.from(base.h).sort();
    const s = sorted[sorted.length >> 1];
    const step = (base.xr - base.xl) / base.nseg;
    const u = Float64Array.from({ length: 22 }, (_, r) => {
        const x = Math.min(base.xr, Math.max(base.xl, base.xl + (r - 0.5) * step));
        const near = Array.from(base.h).filter((_, j) => Math.abs(base.grid[j] - x) <= step).sort((a, b) => a - b);
        return Math.min(1, (near[near.length >> 1] / s) ** -p);
    });
    assert.deepEqual(on.stepWeights, u);
    // the first fit's standard errors flare at the ends: less than 1 there, 1 where the region is narrow
    assert.ok(u[0] < 0.9 && u[21] < 0.9, `${u[0]} ${u[21]}`);
    assert.ok(u.filter(v => v === 1).length >= 5 && u.every(v => v > 0 && v <= 1));
    // a given support's refit pins the same differences whatever the weights, so the fit is the same and the
    // objective differs by the free differences' discount (to 1e-9: this support's refit leaves the region, and
    // its objective is about 2e5)
    assert.deepEqual(on.beta, off.beta);
    const discount = lambda1 * Array.from(steps).reduce((a, v, r) => a + v * (1 - u[r]), 0);
    assert.ok(discount > 1e-3, `${discount}`);
    assert.ok(Math.abs(off.l0 - on.l0 - discount) < 1e-9, `${off.l0 - on.l0} ${discount}`);
    // the search uses them too: its result's objective is the weighted one of its own support
    const searched = fitShaped({ ...base, shape: { flatWidth: p } });
    const again = fitShaped({ ...base, shape: { flatWidth: p } },
        { startSupport: searched.support, prunePasses: 0, shapePasses: 0 });
    assert.ok(Math.abs(again.l0 - searched.l0) < 1e-9, `${again.l0} ${searched.l0}`);
    // without a share toward flat there is nothing to weigh, and off the fit is the one before
    assert.equal(fitShaped({ ...base, lambda1: 0, shape: { flatWidth: p } }).stepWeights, null);
    assert.deepEqual(fitShaped({ ...base, shape: { flatWidth: 0 } }).beta, fitShaped(base).beta);
    // a power below 0 turns the weights over: more than 1 where the region is wider than its median (the ends),
    // 1 elsewhere, each the inverse of the weight at the opposite power; the objective is dearer by the surcharge
    const more = at(-p);
    assert.ok(more.stepWeights.every((v, r) => (u[r] === 1 ? v === 1 : v > 1 && Math.abs(v * u[r] - 1) < 1e-12)));
    assert.ok(more.stepWeights[0] > 1.1, `${more.stepWeights[0]}`);
    assert.deepEqual(more.beta, off.beta);
    const surcharge = lambda1 * Array.from(steps).reduce((a, v, r) => a + v * (more.stepWeights[r] - 1), 0);
    assert.ok(surcharge > 1e-3 && Math.abs(more.l0 - off.l0 - surcharge) < 1e-9, `${more.l0 - off.l0} ${surcharge}`);
    assert.throws(() => fitShaped({ ...base, shape: { flatWidth: NaN } }), RangeError);
    assert.throws(() => fitShaped({ ...base, shape: { flatWidth: Infinity } }), RangeError);
});

/** makeSpec with its observations as a data term of weight ω. */
function makeDataSpec(signal, sigma, weight, rest = {}) {
    const n = rest.n ?? 200;
    const { x, y } = simulate(signal, n, sigma, SEED);
    return { ...makeSpec(signal, sigma, rest), data: { x, y, weight } };
}

test('a data term far inside a wide region is the ordinary P-spline of the observations', () => {
    // With h constant and far wider than the data's spread no point is outside, and with ε negligible S·s² is
    // (G/n)·ω·‖y − Xβ‖² + λ₂‖D₂β‖²: the P-spline at λ = λ₂·n/(G·ω).
    const TOL = 1e-8; // max |Δg|, y units (the signal's range is about 2)
    const WIDE = 1e3; // half-width, y units
    const NSEG = 20;
    const { x, y } = simulate('sine', 200, 0.2, SEED);
    const base = makeSpec('sine', 0.2, { nseg: NSEG });
    for (const [weight, lambda2] of [[1, 3], [0.25, 40]]) {
        const spec = { ...base, c: base.c.map(() => 0), h: base.h.map(() => WIDE), epsilon: 1e-12, lambda2,
            data: { x, y, weight } };
        const it = fitIterated(spec);
        const lambda = lambda2 * x.length / (spec.grid.length * weight);
        const ps = evaluate(fitPSpline(x, y, { lambda, nseg: NSEG, diff: 2 }), spec.grid);
        assert.equal(it.converged, true);
        assert.equal(it.outside, 0);
        assert.ok(maxDiffOverH(it.g, ps, base.h.map(() => 1)) < TOL, `ω = ${weight}`);
    }
});

test('a data term: the fit is still the minimum, with points outside the region, and the QP agrees', async () => {
    const TOL = 1e-10; // relative
    const DELTA = 1e-4; // step, relative to the coefficient scale
    const G_TOL = 1e-4; // max |Δg|/h against HiGHS, its own tolerance
    const highs = await loadHighs();
    const base = makeDataSpec('heavisine', 1, 0.3, { nseg: 40 });
    const G = base.grid.length;
    const tapered = { ...base, ...taperedLambdas({ ambition: 1e-5, G, nseg: 40, taper: { reach: 0.2, straight: 5,
        flat: 2 } }) };
    for (const [name, spec] of [['uniform', { ...base, lambda2: 300 }], ['tapered', tapered]]) {
        const it = fitIterated(spec);
        assert.equal(it.converged, true, name);
        assert.ok(it.outside > 0, `${name}: the case needs points outside to test the sides`);
        const s0 = phase2Objective(spec, it.beta);
        assert.ok(Math.abs(s0 - it.objective) <= TOL * s0, name);
        const rng = createRng(5);
        const scale = Math.max(...it.beta.map(Math.abs));
        for (let trial = 0; trial < 50; trial++) {
            const v = normals(it.beta.length, rng);
            for (const sign of [1, -1]) {
                const moved = it.beta.map((b, k) => b + sign * DELTA * scale * v[k]);
                assert.ok(phase2Objective(spec, moved) >= s0 * (1 - TOL), `${name}, trial ${trial}`);
            }
        }
        const qp = qpResult(spec, solveModel(highs, buildQP(spec).model));
        assert.equal(qp.status, 'optimal', name);
        assert.ok(maxDiffOverH(it.g, qp.g, spec.h) < G_TOL, `${name}: ${maxDiffOverH(it.g, qp.g, spec.h)}`);
        assert.ok(it.objective <= qp.objective * (1 + 1e-9), name);
    }
});

test('a data term moves the fit from the center toward the observations, and changes nothing at weight 0', () => {
    const spec = makeSpec('heavisine', 1, { lambda2: 10 });
    const { x, y } = simulate('heavisine', 200, 1, SEED);
    const plain = fitIterated(spec);
    const zero = fitIterated({ ...spec, data: { x, y, weight: 0 } });
    assert.deepEqual(zero.beta, plain.beta);
    const basis = bsplineBasis(x, spec.xl, spec.xr, spec.nseg, 3);
    const rss = beta => {
        let sum = 0;
        for (let i = 0; i < x.length; i++) {
            let g = 0;
            for (let r = 0; r <= 3; r++)
                g += basis.values[i * 4 + r] * beta[basis.first[i] + r];
            sum += (y[i] - g) ** 2;
        }
        return sum;
    };
    const light = fitIterated({ ...spec, data: { x, y, weight: 0.01 } });
    const heavy = fitIterated({ ...spec, data: { x, y, weight: 1 } });
    assert.ok(rss(light.beta) < rss(plain.beta));
    assert.ok(rss(heavy.beta) < rss(light.beta));
});

test('a data term is in the units of the fit: invariant to the units of x and y', () => {
    const TOL = 1e-9; // max |Δg|/h, rounding only
    const X_SCALE = 1000;
    const X_SHIFT = 1950;
    const Y_SCALE = 1e-3;
    const spec = makeDataSpec('heavisine', 1, 0.05, { lambda2: 0 });
    const lambdas = taperedLambdas({ ambition: 1e-4, G: spec.grid.length, nseg: spec.nseg });
    const base = fitIterated({ ...spec, ...lambdas });
    const moved = fitIterated({
        ...spec, ...lambdas,
        grid: spec.grid.map(v => X_SHIFT + X_SCALE * v),
        xl: X_SHIFT + X_SCALE * spec.xl,
        xr: X_SHIFT + X_SCALE * spec.xr,
        c: spec.c.map(v => Y_SCALE * v), h: spec.h.map(v => Y_SCALE * v),
        data: { x: spec.data.x.map(v => X_SHIFT + X_SCALE * v), y: spec.data.y.map(v => Y_SCALE * v), weight: 0.05 },
    });
    assert.ok(maxDiffOverH(base.g, moved.g.map(v => v / Y_SCALE), spec.h) < TOL);
});

test('a data term is refused where supports are compared by the region alone, and when it is not valid', () => {
    const spec = makeDataSpec('sine', 0.2, 0.1);
    const G = spec.grid.length;
    assert.throws(() => fitSparse({ ...spec, ...sparseLambdas({ ambition: 1e-3, G }) }), RangeError);
    assert.throws(() => fitShaped({ ...spec, ...shapedLambdas({ ambition: 1e-3, G }) }), RangeError);
    assert.throws(() => fitPower({ ...spec, q: 1, ...powerLambdas({ ambition: 1e-3, q: 1, G, nseg: spec.nseg }) }),
        RangeError);
    assert.throws(() => fitIterated({ ...spec, data: { ...spec.data, weight: -1 } }), RangeError);
    assert.throws(() => fitIterated({ ...spec, data: { x: spec.data.x, y: spec.data.y.slice(1), weight: 1 } }),
        RangeError);
});

test('tapered differences: the weights by hand, and the ramp as what spans from an end add up to', () => {
    // 20 segments, reach 0.25 (5 segments), in segments u from the left end: ρ = (1 − u/5)₊. A weight is ρ
    // averaged over the difference's B-spline within the range: of degree 2 for a first difference (the first
    // one's is (1 − u)²/2 on [0, 1], a sixth of it), a hat for a second difference (the first one's half).
    const TOL = 1e-3; // the midpoint rule's
    const { lambda1, lambda2, w1, w2 } = taperedLambdas({ ambition: 2, G: 100, nseg: 20,
        taper: { reach: 0.25, straight: 6, flat: 3 } });
    assert.equal(lambda2, 2 * 100 * 20 ** 3);
    assert.ok(Math.abs(lambda1 - 2 * 3 * 100 * 20 / 0.25 ** 2) < 1e-9);
    assert.equal(w1.length, 22);
    assert.equal(w2.length, 21);
    const close = (a, b, what) => a.forEach((v, r) => assert.ok(Math.abs(v - b[r]) < TOL, `${what}[${r}]: ${v}`));
    // 1/6 − 1/120 and 5/6 − 13/120 at the end; 0.7, 0.5, 0.3 at the middles 1.5, 2.5, 3.5; then the ramp's foot,
    // which the averages round: 0.1 + 1/120 and 1/120
    close(Array.from(w1.slice(0, 8)), [19 / 120, 0.725, 0.7, 0.5, 0.3, 13 / 120, 1 / 120, 0], 'w1');
    // ρ̄ = 1/2 − 1/30 at the end, 0.8 … 0.2 at the middles 1 … 4, 1/30 at the foot; w2 = 1 + 5·ρ̄
    close(Array.from(w2.slice(0, 7)), [1 + 5 * 14 / 30, 5, 4, 3, 2, 1 + 5 / 30, 1], 'w2');
    close(Array.from(w1), Array.from(w1).reverse(), 'w1 mirrored');
    close(Array.from(w2), Array.from(w2).reverse(), 'w2 mirrored');
    // Spans [0, e] from the left end, e at 1000 places up to the reach, each charging the first differences
    // that act within it: where a difference lies whole inside the ramp, its share of the spans is its weight.
    const SPANS = 1000;
    for (let r = 2; r <= 4; r++) {
        const at = (r - 0.5) / 20;
        let held = 0;
        for (let k = 1; k <= SPANS; k++) {
            if (at < 0.25 * k / SPANS)
                held++;
        }
        assert.ok(Math.abs(held / SPANS - w1[r]) <= 1 / SPANS + TOL, `span share of difference ${r}`);
    }
});

test('tapered differences with no taper and no data term are the squared second differences', () => {
    const TOL = 1e-9; // max |Δg|/h, rounding only (weights of 1 against none)
    const spec = makeSpec('heavisine', 1);
    const G = spec.grid.length;
    for (const taper of [{ reach: 0 }, { reach: 0.2, straight: 1, flat: 0 }]) {
        const tapered = fitIterated({ ...spec, ...taperedLambdas({ ambition: 1e-4, G, nseg: spec.nseg, taper }) });
        const plain = fitIterated({ ...spec, ...ambitionLambdas({ ambition: 1e-4, G, nseg: spec.nseg }) });
        assert.ok(maxDiffOverH(tapered.g, plain.g, spec.h) < TOL);
    }
    assert.ok(Math.abs(taperedMaxAmbition({ ...spec, taper: { reach: 0 } }) / maxAmbition(spec) - 1) < 1e-12);
    assert.throws(() => taperedLambdas({ ambition: 1, G, nseg: 20, taper: { reach: 0.6 } }), RangeError);
    assert.throws(() => taperedLambdas({ ambition: 1, G, nseg: 20, taper: { straight: 0 } }), RangeError);
    assert.throws(() => taperedLambdas({ ambition: 1, G, nseg: 20, taper: { flat: -1 } }), RangeError);
});

test('tapered differences: the fit hardly depends on the number of segments (regression: the outermost weights)', () => {
    // Regression: with ρ taken at each difference's middle, the outermost differences, which act mostly beyond
    // the ends of x, were charged in full, more so with fewer segments: the line's fit moved by 0.22 h from 20 to
    // 80 segments at its a*, and the sine's by 0.16 h. Measured now: 0.025 h and 0.067 h (0.124 h three decades
    // below a*).
    const LINE_TOL = 0.05; // max |Δg|/h
    const SINE_TOL = 0.15;
    for (const [signal, sigma, tol] of [['line', 0.2, LINE_TOL], ['sine', 0.2, SINE_TOL]]) {
        const { x, y } = simulate(signal, 200, sigma, SEED);
        const region = bandRegion(x, y, { B: 200, nseg: 20 });
        const G = region.center.length;
        const data = { x, y, weight: 0.05 };
        const taper = { reach: 0.15, straight: 10, flat: 1, level: 0, inner: 0 }; // the squared terms alone
        const star = leavingAmbition({ ...regionSpec(region, { ambition: 0, data }), taper }, { tapered: true });
        assert.equal(star.capped, false, signal);
        const at = (ambition, nseg) => fitIterated({ ...regionSpec(region, { ambition: 0, data, nseg }),
            ...taperedLambdas({ ambition, G, nseg, taper }) });
        for (const k of [-3, 0]) {
            const a = star.ambition * 10 ** k;
            const moved = maxDiffOverH(at(a, 20).g, at(a, 80).g, region.half);
            assert.ok(moved < tol, `${signal}, k = ${k}: ${moved}`);
        }
    }
});

test('tapered differences: a* with a data term; the fit stays inside up to it and leaves just above it', () => {
    for (const [signal, sigma] of [['sine', 0.2], ['ramp', 0.2]]) {
        const { x, y } = simulate(signal, 200, sigma, SEED);
        const region = bandRegion(x, y, { B: 200 });
        const G = region.center.length;
        const spec = { ...regionSpec(region, { ambition: 0, data: { x, y, weight: 0.05 } }),
            taper: { reach: 0.15, straight: 10, flat: 3, level: 0, inner: 0 } };
        const star = leavingAmbition(spec, { tapered: true });
        assert.equal(star.capped, false, signal);
        assert.ok(star.ambition < taperedMaxAmbition(spec));
        const at = ambition => fitIterated({ ...spec, ...taperedLambdas({ ambition, G, nseg: spec.nseg,
            taper: spec.taper }) });
        assert.ok(at(star.ambition).maxRatio <= 1 + LEAVE_TOL, signal);
        assert.ok(at(star.ambition * 10 ** 0.05).maxRatio > 1 + LEAVE_TOL, signal);
    }
});

test('tapered differences: a cost on slopes at the ends shrinks the end slopes of a line and leaves its middle', () => {
    // Measured (line, n = 200, a = 1e-7, reach 0.2, E = 1): slope over the outer 10% of x 1.06, 0.98, 0.62, 0.28
    // at F = 0, 1, 10, 100, and 1.06 to 1.05 over the middle fifth. No end is exactly level.
    const MIDDLE_TOL = 0.02; // the middle's slope, relative
    const { x, y } = simulate('line', 200, 0.2, SEED);
    const region = bandRegion(x, y, { B: 200, nseg: 20 });
    const G = region.center.length;
    const { grid } = region;
    const span = grid[G - 1] - grid[0];
    const slope = (g, from, to) => {
        const j0 = grid.findIndex(v => v >= grid[0] + from * span);
        let j1 = G - 1;
        while (grid[j1] > grid[0] + to * span)
            j1--;
        return (g[j1] - g[j0]) / (grid[j1] - grid[j0]);
    };
    const fits = [0, 1, 10, 100].map(flat => fitIterated({ ...regionSpec(region, { ambition: 0 }),
        ...taperedLambdas({ ambition: 1e-7, G, nseg: 20, taper: { reach: 0.2, straight: 1, flat } }) }));
    const middle = slope(fits[0].g, 0.4, 0.6);
    for (let i = 1; i < fits.length; i++) {
        assert.ok(slope(fits[i].g, 0, 0.1) < slope(fits[i - 1].g, 0, 0.1), `left, ${i}`);
        assert.ok(slope(fits[i].g, 0.9, 1) < slope(fits[i - 1].g, 0.9, 1), `right, ${i}`);
        assert.ok(Math.abs(slope(fits[i].g, 0.4, 0.6) / middle - 1) < MIDDLE_TOL, `middle, ${i}`);
    }
    assert.ok(slope(fits[3].g, 0, 0.1) < 0.4 * middle);
    assert.ok(slope(fits[3].g, 0, 0.1) > 0.1 * middle); // shrunk, not level
});

/** A region of constant half-width 1 on [0, 1] around a center given as a function, for the unsquared spans. */
function spanSpec(center, taper, { nseg = 40, G = 201 } = {}) {
    const grid = Float64Array.from({ length: G }, (_, j) => j / (G - 1));
    return { grid, c: grid.map(center), h: new Float64Array(G).fill(1), xl: 0, xr: 1, nseg, deg: 3, kappa: 3000,
        epsilon: 0.01, lambda1: 0, lambda2: 0, taper };
}

test('unsquared spans: the cost by hand on a line and on a curve, whatever the number of segments', () => {
    // On a line of slope b every span of length t rises b·t, so with spans t_k = reach·k/count from both ends the
    // term is 2·μ·G·(1/count)·Σ_k b·t_k = μ·G·b·reach·(count + 1)/count, μ = ε·L·reach/3. On a curve the lumped
    // rise is compared with √(t·∫₀ᵗ g'²) of the spline itself. A reach of 0.33 ends its spans inside the cells of
    // the weights' quadrature (regression of a check that left those parts out and passed at 0.2).
    const LINE_TOL = 1e-9; // relative
    const CURVE_TOL = 0.02; // relative; measured 0.005 at 20 segments, 0.0013 at 40, 0.0003 at 80
    const LEVEL = 1.5;
    const SLOPE = 2.5;
    for (const [reach, nseg] of [[0.2, 20], [0.2, 40], [0.2, 80], [0.33, 20], [0.33, 40]]) {
        const taper = { reach, straight: 1, flat: 0, level: LEVEL, inner: 0 };
        const spec = spanSpec(() => 0, taper, { nseg });
        const G = spec.grid.length;
        const nb = nseg + 3;
        const count = Math.ceil(reach * nseg * 4);
        const mu = spec.epsilon * LEVEL * reach / 3;
        const cost = beta => taperedObjective(spec, beta, { ambition: 1e-6 })
            - taperedObjective({ ...spec, taper: { ...taper, level: 0 } }, beta, { ambition: 1e-6 });
        // B-spline coefficients of a line are the line at the Greville points, (k − 1)/nseg for a cubic
        const line = Float64Array.from({ length: nb }, (_, k) => SLOPE * (k - 1) / nseg);
        const expected = mu * G * SLOPE * reach * (count + 1) / count;
        assert.ok(Math.abs(cost(line) / expected - 1) < LINE_TOL, `line, ${reach}, ${nseg}: ${cost(line)}`);
        // a parabola: g = 3·x², g' = 6·x, √(t·∫₀ᵗ g'²) = √12·t² from the left end; from the right one g' = 6·(1 − u)
        // at a distance u, so ∫₀ᵗ g'² = 12·(1 − (1 − t)³)
        const fine = Float64Array.from({ length: 2001 }, (_, j) => j / 2000);
        const curve = fitPSpline(fine, fine.map(v => 3 * v * v), { lambda: 1e-10, nseg, diff: 3 }).alpha;
        let exact = 0;
        for (let k = 1; k <= count; k++) {
            const t = reach * k / count;
            exact += Math.sqrt(12) * t * t + Math.sqrt(t * 12 * (1 - (1 - t) ** 3));
        }
        exact *= mu * G / count;
        assert.ok(Math.abs(cost(curve) / exact - 1) < CURVE_TOL, `curve, ${reach}, ${nseg}: ${cost(curve)} ${exact}`);
    }
});

test('unsquared spans: without a level the fit is fitIterated\'s; a level that is not a number ≥ 0 is refused', () => {
    const spec = { ...makeDataSpec('ramp', 0.2, 0.05),
        taper: { reach: 0.2, straight: 4, flat: 2, level: 0, inner: 0 } };
    const G = spec.c.length;
    const plain = fitIterated({ ...spec, ...taperedLambdas({ ambition: 1e-5, G, nseg: spec.nseg,
        taper: spec.taper }) });
    for (const taper of [spec.taper, { ...spec.taper, level: 2, reach: 0 }]) {
        const fit = fitTapered({ ...spec, taper }, { ambition: 1e-5 });
        if (taper.reach > 0)
            assert.deepEqual(fit.beta, plain.beta);
        assert.equal(fit.reweights, 0);
        assert.equal(fit.settled, true);
        assert.equal(fit.levelEnds, null);
        assert.equal(fit.spanPenalty, 0);
    }
    assert.ok(Math.abs(taperedObjective(spec, plain.beta, { ambition: 1e-5 }) / plain.objective - 1) < 1e-12);
    for (const level of [-1, NaN, Infinity])
        assert.throws(() => fitTapered({ ...spec, taper: { level, inner: 0 } }, { ambition: 1e-5 }), RangeError);
});

test('unsquared spans: a small rise at an end is made level, a large one is kept, and one of L about halved', () => {
    // A center that rises by Δ half-widths over the reach, as a line across the range, in a region of constant
    // width. Measured at L = 1, reach 0.15, feature scale 0.25, E = 1 (Δ: level share of x, the fit's rise over
    // the reach): 0.1: 0.12, 0.00; 0.25: 0.07, 0.03; 0.5: 0.02, 0.14; 1: 0, 0.49; 6: 0, 5.24. At E = 10 the same
    // to 0.02 up to Δ = 1, and 5.5 at 6.
    const REACH = 0.15;
    const ambition = scaleAmbition(0.25, 0.01);
    const at = (rise, taper) => {
        const spec = spanSpec(v => rise * v / REACH, { reach: REACH, straight: 1, flat: 0, level: 1,
            inner: 0, ...taper });
        const fit = fitTapered(spec, { ambition });
        const last = spec.grid.length - 1;
        const over = share => fit.g[Math.round(share * last)] - fit.g[0];
        return { fit, over, right: fit.g[last] - fit.g[last - Math.round(REACH * last)] };
    };
    for (const straight of [1, 10]) {
        const small = at(0.1, { straight });
        assert.equal(small.fit.settled, true);
        const { left, right, rise } = small.fit.levelEnds;
        assert.ok(left >= 0.1 && left <= REACH + 1e-12 && Math.abs(left - right) < 1e-12, `E = ${straight}: ${left}`);
        assert.ok(rise < 1e-3);
        assert.ok(Math.abs(small.over(0.1)) < 1e-3, `E = ${straight}: ${small.over(0.1)}`);
        const half = at(1, { straight });
        assert.ok(half.over(REACH) > 0.35 && half.over(REACH) < 0.65, `E = ${straight}: ${half.over(REACH)}`);
        assert.ok(Math.abs(half.over(REACH) - half.right) < 1e-6); // the two ends are treated alike
        const large = at(6, { straight });
        assert.equal(large.fit.levelEnds.left, 0);
        assert.ok(large.over(REACH) > 4.5 && large.over(REACH) < 6, `E = ${straight}: ${large.over(REACH)}`);
    }
    // squared, the same spans shrink the small rise by a share and do not take it out: 0.020 of the center's
    // 0.067 is left at F = 100 (0.003 at F = 1000)
    const squared = at(0.1, { level: 0, flat: 100 });
    assert.ok(squared.over(0.1) > 0.01, `${squared.over(0.1)}`);
    // a level stretch is no longer than the reach: the middle keeps its slope
    const small = at(0.1, {});
    const G = small.fit.g.length;
    const middle = (small.fit.g[Math.round(0.6 * (G - 1))] - small.fit.g[Math.round(0.4 * (G - 1))]) / 0.2;
    assert.ok(Math.abs(middle / (0.1 / REACH) - 1) < 0.05, `${middle}`);
});

test('unsquared spans: the fit is the minimum of its objective, the reweighting descends, and δ does not matter',
    () => {
        // No QP states this term, so the checks are the convex problem's own: no step from the fit lowers S (the
        // spans unsmoothed) by more than the smoothing can account for, each·δ per span; S falls from one
        // reweighting to the next; and a tenth of δ moves the fit by less than a thousandth of a half-width
        // (measured: 0.0002 on the ramp, less on the others).
        const DELTA_TOL = 1e-3; // max |Δg|/h
        const STEP = 1e-3; // perturbation, relative to the coefficient scale
        const cases = [
            ['ramp, data term', { ...makeDataSpec('ramp', 0.2, 0.05), taper: { reach: 0.2, straight: 3, flat: 0.5,
                level: 2, inner: 0 } }, 1e-6],
            ['heavisine, points outside', { ...makeSpec('heavisine', 1), taper: { reach: 0.15, straight: 10, flat: 1,
                level: 4, inner: 0 } }, 1e-4],
            ['level ends', spanSpec(v => 0.5 * v + Math.sin(7 * v), { reach: 0.25, straight: 1, flat: 0, level: 3,
                inner: 0 }), scaleAmbition(0.2, 0.01)],
            ['spans inside, of several lengths, and from the ends', { ...makeDataSpec('ramp', 0.2, 0.05),
                taper: { reach: 0.3, straight: 3, flat: 0, level: 1, inner: 0.3, span: 0.15, spanTo: 0.3 } }, 1e-6],
            ['spans inside alone, points outside', { ...makeSpec('heavisine', 1), taper: { reach: 0.4, straight: 1,
                flat: 0, level: 0, inner: 0.5, span: 0.2 } }, 1e-4],
        ];
        for (const [name, spec, ambition] of cases) {
            const fit = fitTapered(spec, { ambition });
            assert.equal(fit.settled, true, name);
            assert.equal(fit.converged, true, name);
            if (name.startsWith('heavisine'))
                assert.ok(fit.outside > 0, name);
            const S = taperedObjective(spec, fit.beta, { ambition });
            assert.ok(Math.abs(S / fit.objective - 1) < 1e-12, name);
            assert.ok(fit.spanPenalty > 0 && fit.spanPenalty < S, name);
            // the most the smoothing hides: δ times the spans' costs, μ·G for each end and ν·G for the windows
            const pull = spec.epsilon + (spec.data?.weight ?? 0);
            const { level = 0, reach, inner = 0, span = 0.2 } = spec.taper;
            const slack = 1e-4 * pull * spec.c.length * (2 * level * reach / 3 + 2 * inner * (1 - span));
            const rng = createRng(11);
            const scale = Math.max(...fit.beta.map(Math.abs));
            for (let trial = 0; trial < 30; trial++) {
                const step = normals(fit.beta.length, rng).map(v => v * STEP * scale * 10 ** -(trial % 3));
                const moved = fit.beta.map((v, k) => v + step[k]);
                assert.ok(taperedObjective(spec, moved, { ambition }) >= S - slack - 1e-9 * S, `${name}, ${trial}`);
            }
            let previous = Infinity;
            for (const maxReweights of [1, 2, 3, 5, 8]) {
                const part = fitTapered(spec, { ambition, maxReweights });
                assert.ok(part.objective <= previous + slack, `${name}, ${maxReweights} reweightings`);
                previous = part.objective;
            }
            assert.ok(previous >= S - slack, name);
            const finer = fitTapered(spec, { ambition, delta: 1e-5 });
            const moved = maxDiffOverH(fit.g, finer.g, spec.h);
            assert.ok(moved < DELTA_TOL, `${name}: δ/10 moves the fit by ${moved}`);
        }
    });

test('unsquared spans: the fit hardly depends on the number of segments, and scales with the units of y', () => {
    // Measured: the ramp's fit moves by 0.045 h from 20 to 80 segments at L = 2 (0.026 h without a level).
    const SEGMENT_TOL = 0.1; // max |Δg|/h
    const UNIT_TOL = 1e-6; // max |Δg|/h
    const { x, y } = simulate('ramp', 200, 0.2, SEED);
    const region = bandRegion(x, y, { B: 200, nseg: 20 });
    const taper = { reach: 0.2, straight: 10, flat: 0, level: 2, inner: 0 };
    const ambition = scaleAmbition(0.25, 0.06);
    const at = nseg => fitTapered({ ...regionSpec(region, { ambition: 0, nseg, data: { x, y, weight: 0.05 } }),
        taper }, { ambition });
    const coarse = at(20);
    const moved = maxDiffOverH(coarse.g, at(80).g, region.half);
    assert.ok(moved < SEGMENT_TOL, `${moved}`);
    const UNITS = 1000;
    const spec = { ...regionSpec(region, { ambition: 0, nseg: 20, data: { x, y, weight: 0.05 } }), taper };
    const scaled = fitTapered({ ...spec, c: spec.c.map(v => v * UNITS), h: spec.h.map(v => v * UNITS),
        target: spec.target ? spec.target.map(v => v * UNITS) : undefined,
        data: { x, y: Float64Array.from(y, v => v * UNITS), weight: 0.05 } }, { ambition });
    assert.ok(maxDiffOverH(scaled.g.map(v => v / UNITS), coarse.g, region.half) < UNIT_TOL);
    assert.deepEqual(scaled.levelEnds.left, coarse.levelEnds.left);
});

test('unsquared spans: a* is found with them; the fit stays inside up to it and leaves just above it', () => {
    const { x, y } = simulate('sine', 200, 0.2, SEED);
    const region = bandRegion(x, y, { B: 200 });
    const spec = { ...regionSpec(region, { ambition: 0 }),
        taper: { reach: 0.4, straight: 3, flat: 0, level: 2, inner: 0 } };
    const star = leavingAmbition(spec, { tapered: true });
    assert.equal(star.capped, false);
    assert.equal(star.fit.settled, true);
    assert.ok(star.fit.levelEnds !== null);
    assert.ok(fitTapered(spec, { ambition: star.ambition }).maxRatio <= 1 + LEAVE_TOL);
    assert.ok(fitTapered(spec, { ambition: star.ambition * 10 ** 0.05 }).maxRatio > 1 + LEAVE_TOL);
});

test('spans inside: the cost by hand on a line, one length and several, whatever the number of segments', () => {
    // On a line of slope b every window of length s rises b·s, so the term is ν·G·b·(the mean of the lengths),
    // ν = 2·ε·M·(1 − span). A span of 0.23 cuts the cells of the weights' quadrature at both of a window's ends.
    const TOL = 1e-9; // relative
    const INNER = 0.7;
    const SLOPE = 2.5;
    const SPAN = 0.23;
    for (const nseg of [20, 40]) {
        for (const spanTo of [0, 0.4]) {
            const taper = { reach: 0.4, straight: 1, flat: 0, level: 0, inner: INNER, span: SPAN, spanTo };
            const spec = spanSpec(() => 0, taper, { nseg });
            const line = Float64Array.from({ length: nseg + 3 }, (_, k) => SLOPE * (k - 1) / nseg);
            const cost = taperedObjective(spec, line, { ambition: 1e-6 })
                - taperedObjective({ ...spec, taper: { ...taper, inner: 0 } }, line, { ambition: 1e-6 });
            const mean = spanTo > 0 ? (SPAN + spanTo) / 2 : SPAN; // the lengths are evenly spaced
            const expected = 2 * spec.epsilon * INNER * (1 - SPAN) * spec.grid.length * SLOPE * mean;
            assert.ok(Math.abs(cost / expected - 1) < TOL, `${nseg}, to ${spanTo}: ${cost} ${expected}`);
        }
    }
    const spec = spanSpec(() => 0, {});
    for (const taper of [{ inner: -1 }, { inner: NaN }, { inner: 1, span: 0 }, { inner: 1, span: 0.6 }, { spanTo: 2 }])
        assert.throws(() => fitTapered({ ...spec, taper }, { ambition: 1e-6 }), RangeError, JSON.stringify(taper));
    // The window lengths are limited to 8, each with at most 4 windows a segment and one: at 80 segments, lengths
    // from 2% to 50% were 155 lengths and 3 s for a* (regression). One length is as it was.
    const many = fitTapered({ ...spanSpec(() => 0, { level: 0, inner: 1, span: 0.02, spanTo: 0.5 }, { nseg: 80 }) },
        { ambition: 1e-6 });
    assert.ok(many.spans > 4 * 80 && many.spans <= 8 * (4 * 80 + 1), `${many.spans}`);
    const one = fitTapered({ ...spanSpec(() => 0, { level: 0, inner: 1, span: 0.2 }, { nseg: 80 }) },
        { ambition: 1e-6 });
    assert.equal(one.spans, 4 * 80 * 0.8 + 1);
    assert.equal(fitTapered(spanSpec(() => 0, { level: 0, inner: 0 }), { ambition: 1e-6 }).spans, 0);
});

test('spans inside: a slow trend is leveled whole; a steep one keeps its middle and its ends move in by M', () => {
    // A line as the center and no region to stop the fit (κ = 0), spans of 0.2, M = 1. Measured (the center's
    // rise over a span: the fit's rise over a span in the middle, at the left end; the largest |g − c|): 0.2:
    // 0.00, 0.00, 0.5 · 0.5: 0.22, 0.04, 1.0 · 2: 1.97, 1.33, 1.2 · 4: 4.02, 3.42, 1.2. The windows' costs
    // telescope where the slope keeps its sign, so a steady trend is charged at its ends and not along its way.
    const SPAN = 0.2;
    const ambition = scaleAmbition(0.25, 0.01);
    const at = rise => {
        const spec = { ...spanSpec(v => rise * (v - 0.5) / SPAN, { reach: 0.4, straight: 1, flat: 0, level: 0,
            inner: 1, span: SPAN }, { G: 401 }), kappa: 0 };
        const fit = fitTapered(spec, { ambition });
        const value = share => fit.g[Math.round(share * 400)];
        return { fit, middle: value(0.6) - value(0.4), left: 2 * (value(0.1) - value(0)),
            right: 2 * (value(1) - value(0.9)) };
    };
    const slow = at(0.2); // under 12·span²·(1 − span)·M = 0.38
    assert.equal(slow.fit.settled, true);
    assert.deepEqual(slow.fit.levelStretches, [[0, 1]]);
    assert.equal(slow.fit.levelEnds, null); // no spans from the ends
    assert.ok(Math.abs(slow.middle) < 1e-3 && Math.abs(slow.left) < 1e-3);
    const steep = at(4);
    assert.deepEqual(steep.fit.levelStretches, []);
    assert.ok(Math.abs(steep.middle / 4 - 1) < 0.02, `${steep.middle}`);
    assert.ok(steep.left > 3 && steep.left < 3.8, `${steep.left}`);
    assert.ok(steep.fit.maxRatio > 1 && steep.fit.maxRatio < 1.4, `${steep.fit.maxRatio}`); // about M, at the ends
    assert.ok(Math.abs(steep.left - steep.right) < 1e-6, `${steep.left} ${steep.right}`); // mirror images
});

test('spans inside: a wave on a level center is leveled, and what they do between two rises', () => {
    // A wave of ±0.25 half-widths that the region (half-width 1) does not rule out. On a level center the fit is
    // level throughout. Between two sharp rises (5 half-widths each, at 0.2 and 0.8) the wave goes too, but the
    // stretch is not level: a window's root-mean-square slope is least when the rise is spread evenly, so the
    // rises are widened where the region leaves room and the stretch between them tilts, more with a larger M.
    // Measured, the range of the fit over 0.4 to 0.6: 0.42 without the term, 0.010 at M = 0.05, 0.021 at 0.1,
    // 0.091 at 0.25, where the fit is at the region's edge; 10% to 90% of the first rise over 0.100 of x without
    // the term, 0.115 at 0.05 and 0.168 at 0.25.
    const SPAN = 0.2;
    const ambition = scaleAmbition(0.1, 0.01);
    const taper = { reach: 0.4, straight: 1, flat: 0, level: 0, inner: 0.1, span: SPAN };
    const range = g => {
        const middle = Array.from({ length: 81 }, (_, j) => g[160 + j]);
        return Math.max(...middle) - Math.min(...middle);
    };
    const wave = v => 0.25 * Math.sin(40 * v);
    const level = fitTapered(spanSpec(wave, taper, { G: 401 }), { ambition });
    assert.equal(level.settled, true);
    assert.deepEqual(level.levelStretches, [[0, 1]]);
    assert.ok(range(level.g) < 1e-3);
    const steps = v => 5 * (logistic(v, 0.2, 0.02) + logistic(v, 0.8, 0.02)) + wave(v);
    const at = inner => fitTapered(spanSpec(steps, { ...taper, inner }, { G: 401 }), { ambition });
    const without = at(0);
    const small = at(0.05);
    const large = at(0.25);
    assert.equal(without.levelStretches, null);
    assert.ok(range(without.g) > 0.3, `${range(without.g)}`);
    assert.ok(range(small.g) < 0.03, `${range(small.g)}`);
    assert.ok(range(large.g) > 2 * range(small.g), `${range(large.g)}`); // tilted, not level
    assert.ok(small.maxRatio < 0.6 && large.maxRatio > 0.9, `${small.maxRatio} ${large.maxRatio}`);
    // no window between the rises is level, and the rises are wider
    assert.deepEqual(small.levelStretches, []);
    assert.deepEqual(large.levelStretches, []);
    const width = g => (g.findIndex(v => v >= 4.5) - g.findIndex(v => v >= 0.5)) / 400; // of the first rise
    assert.ok(Math.abs(width(without.g) - 0.1) < 0.01, `${width(without.g)}`);
    assert.ok(width(small.g) > width(without.g) + 0.01, `${width(small.g)}`);
    assert.ok(width(large.g) > width(without.g) + 0.05, `${width(large.g)}`);
    // mirrored data give the mirrored fit
    // (a span of 0.23 puts the windows off the lattice of a span of 0.2: regression of a check that passed with
    // windows at multiples of a fixed step, crowded at the right end)
    for (const span of [SPAN, 0.23]) {
        const here = { ...taper, inner: 0.05, span };
        const fit = fitTapered(spanSpec(steps, here, { G: 401 }), { ambition });
        const mirrored = fitTapered(spanSpec(v => steps(1 - v), here, { G: 401 }), { ambition });
        const moved = maxDiffOverH(mirrored.g, Float64Array.from(fit.g).reverse(), new Float64Array(401).fill(1));
        assert.ok(moved < 1e-6, `span ${span}: ${moved}`);
    }
});

test('travel (prototype): the cost by hand on a line and a zigzag, whatever the number of segments', () => {
    // A window's travel is ∫|g'|. On a line of slope b every window of length s travels b·s, so the term is
    // ν_t·G·b·s, ν_t = 2·ε·M_t·(1 − span). A zigzag of the same slopes costs the same: the travel does not see
    // the sign. A span of 0.23 cuts the cells of the weights' quadrature at both of a window's ends.
    const TOL = 1e-9; // relative
    const TRAVEL = 0.7;
    const SLOPE = 2.5;
    const SPAN = 0.23;
    for (const nseg of [20, 40]) {
        const taper = { reach: 0.4, straight: 1, flat: 0, level: 0, inner: 0, travel: TRAVEL, span: SPAN };
        const spec = spanSpec(() => 0, taper, { nseg });
        const expected = 2 * spec.epsilon * TRAVEL * (1 - SPAN) * spec.grid.length * SLOPE * SPAN;
        const line = Float64Array.from({ length: nseg + 3 }, (_, k) => SLOPE * (k - 1) / nseg);
        const zigzag = line.map((v, k) => (k % 2 ? SLOPE / nseg : 0));
        for (const [name, beta] of [['line', line], ['zigzag', zigzag]]) {
            // the quadratic terms see the zigzag, so they are taken off at the same coefficients
            const cost = taperedObjective(spec, beta, { ambition: 1e-6 })
                - taperedObjective({ ...spec, taper: { ...taper, travel: 0 } }, beta, { ambition: 1e-6 });
            assert.ok(Math.abs(cost / expected - 1) < TOL, `${name}, ${nseg}: ${cost} ${expected}`);
        }
    }
    const spec = spanSpec(() => 0, {});
    for (const taper of [{ travel: -1 }, { travel: NaN }, { travel: Infinity }, { bend: -1 }, { bend: NaN }])
        assert.throws(() => fitTapered({ ...spec, taper }, { ambition: 1e-6 }), RangeError, JSON.stringify(taper));
    // one length of windows, 4 a segment and one, counted with the spans
    const one = fitTapered(spanSpec(() => 0, { level: 0, inner: 0, travel: 1, span: 0.2 }, { nseg: 80 }),
        { ambition: 1e-6 });
    assert.equal(one.spans, 4 * 80 * 0.8 + 1);
    assert.equal(one.linearBends, null);
});

test('bend (prototype): the cost by hand on a parabola; an amplitude nothing reaches gives the plain fit', () => {
    // Coefficients on a parabola have equal second differences K/nseg², the spline's g'' = K. The charge is
    // a·G·ρ(K) times (nseg + 1)/nseg, the lumping of a P-spline's penalty: K² up to c = A·√(ε/a) and
    // 2·c·K − c² beyond, so against the squared charge it is less by a·G·(K − c)²·(nseg + 1)/nseg.
    const TOL = 1e-9; // relative
    const AMPLITUDE = 0.05;
    const ambition = 1e-5;
    for (const nseg of [20, 40]) {
        const taper = { reach: 0, straight: 1, flat: 0, level: 0, inner: 0, bend: AMPLITUDE };
        const spec = spanSpec(() => 0, taper, { nseg });
        const c = AMPLITUDE * Math.sqrt(spec.epsilon / ambition);
        for (const K of [0.5 * c, 3 * c]) {
            const beta = Float64Array.from({ length: nseg + 3 }, (_, k) => K * ((k - 1) / nseg) ** 2 / 2);
            const squared = taperedObjective({ ...spec, taper: { ...taper, bend: 0 } }, beta, { ambition });
            const less = squared - taperedObjective(spec, beta, { ambition });
            const expected = K > c ? ambition * spec.grid.length * (K - c) ** 2 * (nseg + 1) / nseg : 0;
            assert.ok(Math.abs(less - expected) < TOL * squared, `${nseg}, ${K / c} c: ${less} ${expected}`);
        }
    }
    const taper = { reach: 0.3, straight: 3, flat: 0, level: 0, inner: 0 };
    const sharp = v => 5 * logistic(v, 0.5, 0.02);
    const at = scaleAmbition(0.25, 0.01);
    const plain = fitTapered(spanSpec(sharp, taper), { ambition: at });
    const never = fitTapered(spanSpec(sharp, { ...taper, bend: 1e6 }), { ambition: at });
    assert.equal(never.linearBends, 0);
    assert.equal(never.settled, true);
    assert.ok(maxDiffOverH(never.g, plain.g, new Float64Array(201).fill(1)) < 1e-9);
    // with no ambition there is no charge to make linear
    assert.equal(fitTapered(spanSpec(sharp, { ...taper, bend: 0.1 }), { ambition: 0 }).linearBends, null);
});

test('the prototypes: the fit is the minimum of its objective; the extrapolation and the smoothing do not matter',
    () => {
        // As for the spans: no step from the fit lowers S (unsmoothed) by more than the smoothing accounts for,
        // which for the travel is its slope of 1e-4 times ν_t·G·span; plain steps reach the same fit as the
        // extrapolated ones; and a tenth of the smoothing moves the fit by less than a thousandth of a half-width.
        const SAME_TOL = 1e-3; // max |Δg|/h
        const STEP = 1e-3; // perturbation, relative to the coefficient scale
        const cases = [
            ['travel, data term', { ...makeDataSpec('ramp', 0.2, 0.05), taper: { reach: 0.2, straight: 3, flat: 0,
                level: 0, inner: 0, travel: 0.5, span: 0.15 } }, 1e-6],
            ['bend, points outside', { ...makeSpec('heavisine', 1), taper: { reach: 0.15, straight: 3, flat: 0,
                level: 0, inner: 0, bend: 0.1 } }, 1e-4],
            ['both, with spans from the ends and inside', { ...makeDataSpec('ramp', 0.2, 0.05), taper: { reach: 0.3,
                straight: 3, flat: 0, level: 1, inner: 0.1, travel: 0.25, bend: 0.1, span: 0.2 } }, 1e-5],
            ['both, two rises', spanSpec(v => 5 * (logistic(v, 0.2, 0.02) + logistic(v, 0.8, 0.02))
                + 0.25 * Math.sin(40 * v), { reach: 0.15, straight: 2, flat: 1, level: 1, inner: 0, travel: 0.25,
                bend: 0.12, span: 0.2 }), scaleAmbition(0.4, 0.01)],
        ];
        for (const [name, spec, ambition] of cases) {
            const fit = fitTapered(spec, { ambition });
            assert.equal(fit.settled, true, name);
            assert.equal(fit.converged, true, name);
            const S = taperedObjective(spec, fit.beta, { ambition });
            assert.ok(Math.abs(S / fit.objective - 1) < 1e-12, name);
            const pull = spec.epsilon + (spec.data?.weight ?? 0);
            const { level = 0, reach, inner = 0, travel = 0, span = 0.2 } = spec.taper;
            const slack = 1e-4 * pull * spec.c.length * (2 * level * reach / 3 + 2 * inner * (1 - span)
                + 2 * travel * (1 - span) * span);
            const rng = createRng(12);
            const scale = Math.max(...fit.beta.map(Math.abs));
            for (let trial = 0; trial < 30; trial++) {
                const step = normals(fit.beta.length, rng).map(v => v * STEP * scale * 10 ** -(trial % 3));
                const moved = fit.beta.map((v, k) => v + step[k]);
                assert.ok(taperedObjective(spec, moved, { ambition }) >= S - slack - 1e-9 * S, `${name}, ${trial}`);
            }
            const plain = fitTapered(spec, { ambition, accelerate: false, maxReweights: 20000 });
            assert.equal(plain.settled, true, name);
            assert.ok(plain.reweights >= fit.reweights, `${name}: ${plain.reweights} ${fit.reweights}`);
            assert.ok(Math.abs(plain.objective - fit.objective) <= slack + 1e-8 * S, name);
            const apart = maxDiffOverH(fit.g, plain.g, spec.h);
            assert.ok(apart < SAME_TOL, `${name}: plain steps end ${apart} away`);
            const finer = fitTapered(spec, { ambition, delta: 1e-5, travelDelta: 1e-5 });
            const moved = maxDiffOverH(fit.g, finer.g, spec.h);
            assert.ok(moved < SAME_TOL, `${name}: a tenth of the smoothing moves the fit by ${moved}`);
        }
    });

test('travel (prototype): a slow trend is leveled whole, a steep one\'s ends move in by M_t, mirrored', () => {
    // A line as the center and no region to stop the fit (κ = 0), spans of 0.2, M_t = 1, as for the spans inside.
    // Measured (the center's rise over a span: the fit's rise over a span in the middle, at the left end; the
    // largest |g − c|): 0.3: 0.00, 0.00, 0.75 · 0.5: 0.45, 0.00, 0.99 · 2: 2.03, 1.86, 1.08 · 4: 4.03, 3.86, 1.08.
    const SPAN = 0.2;
    const ambition = scaleAmbition(0.25, 0.01);
    const at = rise => {
        const spec = { ...spanSpec(v => rise * (v - 0.5) / SPAN, { reach: 0.4, straight: 1, flat: 0, level: 0,
            inner: 0, travel: 1, span: SPAN }, { G: 401 }), kappa: 0 };
        const fit = fitTapered(spec, { ambition });
        const value = share => fit.g[Math.round(share * 400)];
        return { fit, middle: value(0.6) - value(0.4), left: 2 * (value(0.1) - value(0)),
            right: 2 * (value(1) - value(0.9)) };
    };
    const slow = at(0.3); // under 12·span²·(1 − span)·M_t = 0.38
    assert.equal(slow.fit.settled, true);
    assert.deepEqual(slow.fit.levelStretches, [[0, 1]]);
    assert.ok(Math.abs(slow.middle) < 1e-3 && Math.abs(slow.left) < 1e-3);
    // just above: the ends are exactly level and the middle keeps most of its slope
    const between = at(0.5);
    assert.equal(between.fit.levelStretches.length, 2);
    assert.ok(between.fit.levelStretches[0][0] === 0 && between.fit.levelStretches[0][1] > 0.25);
    assert.ok(between.middle > 0.4 && between.middle < 0.5, `${between.middle}`);
    const steep = at(4);
    assert.deepEqual(steep.fit.levelStretches, []);
    assert.ok(Math.abs(steep.middle / 4 - 1) < 0.02, `${steep.middle}`);
    assert.ok(steep.left > 3.7 && steep.left < 4, `${steep.left}`);
    assert.ok(steep.fit.maxRatio > 1 && steep.fit.maxRatio < 1.15, `${steep.fit.maxRatio}`); // about M_t
    assert.ok(Math.abs(steep.left - steep.right) < 1e-6, `${steep.left} ${steep.right}`); // mirror images
});

test('the prototypes: a rise stays narrow, the stretch between two rises is level, and a wave is leveled', () => {
    // What they are for. Two rises of 5 half-widths at 0.2 and 0.8, 10% to 90% over 0.098 of x, with a wave of
    // ±0.25 between them. Measured, the first rise's width and the fit's range over 0.4 to 0.6, at a feature
    // scale of 10%: no term 0.098, 0.42; the windows' root-mean-square slope (inner) at 0.25: 0.169, 0.091;
    // travel at 0.25: 0.111, 0.000. At a scale of 40% the squared bends widen it to 0.192; with a bend
    // amplitude of 0.1: 0.109, and with travel 0.25 as well 0.122 (inner 0.1 and the bend: 0.140).
    const taper = { reach: 0.4, straight: 1, flat: 0, level: 0, inner: 0, span: 0.2 };
    const wave = v => 0.25 * Math.sin(40 * v);
    const steps = v => 5 * (logistic(v, 0.2, 0.02) + logistic(v, 0.8, 0.02)) + wave(v);
    const at = (scale, term) => fitTapered(spanSpec(steps, { ...taper, ...term }, { G: 401 }),
        { ambition: scaleAmbition(scale, 0.01) });
    const range = g => {
        const middle = Array.from({ length: 81 }, (_, j) => g[160 + j]);
        return Math.max(...middle) - Math.min(...middle);
    };
    const cross = (g, level) => {
        const j = g.findIndex(v => v >= level);
        return (j - 1 + (level - g[j - 1]) / (g[j] - g[j - 1])) / 400;
    };
    const width = g => cross(g, 4.5) - cross(g, 0.5); // of the first rise
    const none = at(0.1, {});
    const windows = at(0.1, { inner: 0.25 });
    const travel = at(0.1, { travel: 0.25 });
    assert.ok(Math.abs(width(none.g) - 0.098) < 0.005, `${width(none.g)}`);
    assert.ok(width(travel.g) < width(none.g) + 0.02, `${width(travel.g)}`);
    assert.ok(width(windows.g) > width(travel.g) + 0.04, `${width(windows.g)} ${width(travel.g)}`);
    assert.ok(range(travel.g) < 1e-3, `${range(travel.g)}`);
    // the stretch between the rises is level, strictly inside the range
    assert.equal(travel.levelStretches.length, 1);
    const [[from, to]] = travel.levelStretches;
    assert.ok(from > 0.3 && from < 0.4 && to > 0.6 && to < 0.7, `${from} ${to}`);
    assert.deepEqual(windows.levelStretches, []);
    // at a large feature scale the squared bends are what widens the rise, and the linear charge keeps it
    const wide = at(0.4, {});
    const bend = at(0.4, { bend: 0.1 });
    const both = at(0.4, { bend: 0.1, travel: 0.25 });
    assert.ok(width(wide.g) > 0.18, `${width(wide.g)}`);
    assert.ok(width(bend.g) < 0.12 && bend.linearBends > 0, `${width(bend.g)} ${bend.linearBends}`);
    assert.ok(width(both.g) < 0.135 && range(both.g) < 0.02, `${width(both.g)} ${range(both.g)}`);
    assert.ok(bend.settled && both.settled);
    // a wave on a level center is leveled, but for where the windows fade at the ends
    const level = fitTapered(spanSpec(wave, { ...taper, travel: 0.1 }, { G: 401 }),
        { ambition: scaleAmbition(0.1, 0.01) });
    assert.equal(level.levelStretches.length, 1);
    assert.ok(level.levelStretches[0][0] < 0.15 && level.levelStretches[0][1] > 0.85);
    assert.ok(range(level.g) < 1e-3);
    // mirrored data give the mirrored fit, with both terms
    const here = { ...taper, travel: 0.25, bend: 0.1, span: 0.23 };
    const ambition = scaleAmbition(0.25, 0.01);
    const fit = fitTapered(spanSpec(steps, here, { G: 401 }), { ambition });
    const mirrored = fitTapered(spanSpec(v => steps(1 - v), here, { G: 401 }), { ambition });
    const moved = maxDiffOverH(mirrored.g, Float64Array.from(fit.g).reverse(), new Float64Array(401).fill(1));
    assert.ok(moved < 1e-5, `${moved}`); // measured 1.4e-6
});

test('the prototypes: the number of segments, the units of y, and a*', () => {
    // Measured on the ramp from 20 to 80 segments: travel alone moves the fit by 0.024 h (0.028 without it); a
    // bend amplitude of 0.12 by 0.12 to 0.14, and with the travel 0.16 to 0.19: a linear charge lets a bend sit
    // at one knot, so the fit at its sharp bends follows the knots.
    const TRAVEL_TOL = 0.05; // max |Δg|/h
    const BEND_TOL = 0.25; // max |Δg|/h
    const UNIT_TOL = 1e-6; // max |Δg|/h
    const { x, y } = simulate('ramp', 200, 0.2, SEED);
    const region = bandRegion(x, y, { B: 200, nseg: 20 });
    const ambition = scaleAmbition(0.25, 0.06);
    const base = { reach: 0.2, straight: 3, flat: 0, level: 1, inner: 0, span: 0.2 };
    const at = (nseg, taper) => fitTapered({ ...regionSpec(region, { ambition: 0, nseg,
        data: { x, y, weight: 0.05 } }), taper }, { ambition });
    for (const [term, tol] of [[{ travel: 0.25 }, TRAVEL_TOL], [{ bend: 0.12 }, BEND_TOL],
        [{ travel: 0.25, bend: 0.12 }, BEND_TOL]]) {
        const taper = { ...base, ...term };
        const coarse = at(20, taper);
        const fine = at(80, taper);
        assert.ok(coarse.settled && fine.settled, JSON.stringify(term));
        const moved = maxDiffOverH(coarse.g, fine.g, region.half);
        assert.ok(moved < tol, `${JSON.stringify(term)}: ${moved}`);
    }
    const taper = { ...base, travel: 0.25, bend: 0.12 };
    const UNITS = 1000;
    const spec = { ...regionSpec(region, { ambition: 0, nseg: 20, data: { x, y, weight: 0.05 } }), taper };
    const scaled = fitTapered({ ...spec, c: spec.c.map(v => v * UNITS), h: spec.h.map(v => v * UNITS),
        target: spec.target ? spec.target.map(v => v * UNITS) : undefined,
        data: { x, y: Float64Array.from(y, v => v * UNITS), weight: 0.05 } }, { ambition });
    const fit = fitTapered(spec, { ambition });
    assert.ok(maxDiffOverH(scaled.g.map(v => v / UNITS), fit.g, region.half) < UNIT_TOL);
    assert.equal(scaled.linearBends, fit.linearBends);
    const star = leavingAmbition(spec, { tapered: true });
    assert.equal(star.capped, false);
    assert.equal(star.fit.settled, true);
    assert.ok(fitTapered(spec, { ambition: star.ambition }).maxRatio <= 1 + LEAVE_TOL);
    assert.ok(fitTapered(spec, { ambition: star.ambition * 10 ** 0.05 }).maxRatio > 1 + LEAVE_TOL);
});

test('scaleAmbition: a sine of the feature scale\'s period is about halved inside a wide region', () => {
    // Measured: amplitudes 0.52, 0.49, 0.43 over the middle half of x for periods 0.5, 0.25, 0.125 at 40 segments
    // (0.53, 0.50, 0.48 at 80: the lumped penalty is weaker on a wave of few segments).
    const TOL = 0.08;
    const G = 401;
    const grid = Float64Array.from({ length: G }, (_, j) => j / (G - 1));
    for (const period of [0.5, 0.25, 0.125]) {
        const fit = fitIterated({
            grid, xl: 0, xr: 1, nseg: 40, deg: 3, c: grid.map(v => Math.sin(2 * Math.PI * v / period)),
            h: grid.map(() => 2), kappa: 1e4, epsilon: 0.01,
            ...taperedLambdas({ ambition: scaleAmbition(period, 0.01), G, nseg: 40, taper: { reach: 0 } }),
        });
        let amplitude = 0;
        for (let j = 0; j < G; j++) {
            if (grid[j] >= 0.25 && grid[j] <= 0.75)
                amplitude = Math.max(amplitude, Math.abs(fit.g[j]));
        }
        assert.equal(fit.outside, 0);
        assert.ok(Math.abs(amplitude - 0.5) < TOL, `period ${period}: ${amplitude}`);
    }
});

test('a data term is in the line search: Blocks at low ambition settles by damped steps and is the minimum', () => {
    // The case where undamped steps cycle (above), with the observations at ω = 0.1: 14 of 21 steps are damped.
    // It exercises the damped steps with a data term. (A line search without the data's part still settled here;
    // 'a data term moves the fit …' above is the test that fails for one.)
    const TOL = 1e-10; // relative
    const DELTA = 1e-4; // step, relative to the coefficient scale
    const [{ spec: base }] = benchCases({ sizes: [[43, 200]], signals: ['blocks'], ambitions: [[0, 0.01]] });
    const { x, y } = simulate('blocks', 200, 1, SEED);
    const spec = { ...base, data: { x, y, weight: 0.1 } };
    assert.equal(fitIterated(spec, { lineSearch: false }).converged, false);
    const it = fitIterated(spec);
    assert.equal(it.converged, true);
    assert.ok(it.damped > 0);
    const rng = createRng(7);
    const scale = Math.max(...it.beta.map(Math.abs));
    for (let trial = 0; trial < 20; trial++) {
        const v = normals(it.beta.length, rng);
        for (const sign of [1, -1]) {
            const moved = it.beta.map((b, k) => b + sign * DELTA * scale * v[k]);
            assert.ok(phase2Objective(spec, moved) >= it.objective * (1 - TOL), `trial ${trial}`);
        }
    }
});
