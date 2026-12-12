import { test } from 'node:test';
import assert from 'node:assert/strict';
import loadHighs from 'highs';
import {
    fitIterated, buildQP, qpResult, phase2Objective, checkRegion, ambitionLambdas, regionSpec, leavingAmbition,
    maxAmbition, LEAVE_TOL, fitSparse, sparseLambdas, sparseMaxAmbition, fitShaped, shapedLambdas, fitPower,
    powerLambdas, coefficientTurns, supportMoves, leveledMaxAmbition, scaleAmbition, fitLeveled, leveledObjective,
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
    // the seed as given (sharedSeed): the regressions and measurements below are of the draws they were found on
    const { x, y } = simulate(signal, n, sigma, SEED, { sharedSeed: true });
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
    const { x, y } = simulate(signal, opts.n ?? 200, sigma, SEED, { sharedSeed: true }); // as makeSpec's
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
    // the paper's design, t = i/n: the data these regressions were found and measured on
    const { x, y } = simulate(signal, n, sigma, 1, { paper: true });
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
        // the paper's design, t = i/n: the data this regression was found on
        const { x, y } = simulate(signal, 500, 0.25, 1, { paper: true });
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
    // weights that grow toward the two ends of x over RAMP differences, on the slopes and on their changes, as
    // leveled differences had while they were tapered differences: fitIterated and the QP take any weights
    const RAMP = 8;
    const toEnds = n => Float64Array.from({ length: n }, (_, r) => Math.max(0, 1 - Math.min(r, n - 1 - r) / RAMP));
    const weighted = { ...base, lambda1: 1e-5 * 2 * G * 40 / 0.2 ** 2, w1: toEnds(40 + 2),
        lambda2: 1e-5 * G * 40 ** 3, w2: toEnds(40 + 1).map(v => 1 + 4 * v) };
    for (const [name, spec] of [['uniform', { ...base, lambda2: 300 }], ['weighted', weighted]]) {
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
    const lambdas = ambitionLambdas({ ambition: 1e-4, G: spec.grid.length, nseg: spec.nseg });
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

test('leveled differences without spans are the squared second differences; values out of range are refused', () => {
    const spec = { ...makeDataSpec('ramp', 0.2, 0.05), leveling: { amount: 0 } };
    const G = spec.c.length;
    const plain = fitIterated({ ...spec, ...ambitionLambdas({ ambition: 1e-5, G, nseg: spec.nseg }) });
    // the spec's own λ and weights are not read
    const fit = fitLeveled({ ...spec, lambda1: 7, lambda2: 9, w1: new Float64Array(spec.nseg + 2).fill(2),
        w2: new Float64Array(spec.nseg + 1).fill(3) }, { ambition: 1e-5 });
    assert.deepEqual(fit.beta, plain.beta);
    assert.equal(fit.reweights, 0);
    assert.equal(fit.settled, true);
    assert.equal(fit.spans, 0);
    assert.equal(fit.spanPenalty, 0);
    assert.equal(fit.levelStretches, null);
    assert.ok(Math.abs(leveledObjective(spec, plain.beta, { ambition: 1e-5 }) / plain.objective - 1) < 1e-12);
    // the top of the range is maxAmbition's, with the data term in the pull
    const pull = spec.epsilon + spec.data.weight;
    assert.ok(Math.abs(leveledMaxAmbition(spec) / (maxAmbition(spec) * pull / spec.epsilon) - 1) < 1e-12);
    assert.ok(Math.abs(leveledMaxAmbition({ ...spec, data: undefined }) / maxAmbition(spec) - 1) < 1e-12);
    // (and the amount alone, as the app's state and a link have it under this name, is no leveling)
    for (const leveling of [{ amount: -1 }, { amount: NaN }, { amount: Infinity }, { amount: 1, span: 0 },
        { amount: 1, span: 0.6 }, { spanTo: 2 }, { spanTo: -0.1 }, 0.25]) {
        const bad = { ...spec, leveling };
        assert.throws(() => fitLeveled(bad, { ambition: 1e-5 }), RangeError, JSON.stringify(leveling));
        assert.throws(() => leveledObjective(bad, plain.beta, { ambition: 1e-5 }), RangeError, JSON.stringify(leveling));
        assert.throws(() => leveledMaxAmbition(bad), RangeError, JSON.stringify(leveling));
    }
});

test('leveled differences: a* with a data term; the fit stays inside up to it and leaves just above it', () => {
    for (const [signal, sigma] of [['sine', 0.2], ['ramp', 0.2]]) {
        const { x, y } = simulate(signal, 200, sigma, SEED);
        const region = bandRegion(x, y, { B: 200 });
        const spec = { ...regionSpec(region, { ambition: 0, data: { x, y, weight: 0.05 } }), leveling: { amount: 0 } };
        const star = leavingAmbition(spec, { leveled: true });
        assert.equal(star.capped, false, signal);
        assert.ok(star.ambition < leveledMaxAmbition(spec));
        assert.ok(fitLeveled(spec, { ambition: star.ambition }).maxRatio <= 1 + LEAVE_TOL, signal);
        assert.ok(fitLeveled(spec, { ambition: star.ambition * 10 ** 0.05 }).maxRatio > 1 + LEAVE_TOL, signal);
    }
});

/** A region of constant half-width 1 on [0, 1] around a center given as a function, for the unsquared spans. */
function spanSpec(center, leveling, { nseg = 40, G = 201 } = {}) {
    const grid = Float64Array.from({ length: G }, (_, j) => j / (G - 1));
    return { grid, c: grid.map(center), h: new Float64Array(G).fill(1), xl: 0, xr: 1, nseg, deg: 3, kappa: 3000,
        epsilon: 0.01, lambda1: 0, lambda2: 0, leveling };
}

test('unsquared spans: the fit is the minimum of its objective, the reweighting descends, and δ does not matter',
    () => {
        // No QP states this term, so the checks are the convex problem's own: no step from the fit lowers S (the
        // spans unsmoothed) by more than the smoothing can account for, each·δ per span; S falls from one
        // reweighting to the next; and a tenth of δ moves the fit by less than a thousandth of a half-width
        // (measured: 0.0002 on the ramp, less on the others).
        const DELTA_TOL = 1e-3; // max |Δg|/h
        const STEP = 1e-3; // perturbation, relative to the coefficient scale
        const cases = [
            ['ramp, data term', { ...makeDataSpec('ramp', 0.2, 0.05), leveling: { amount: 0.3, span: 0.15 } }, 1e-6],
            ['heavisine, points outside', { ...makeSpec('heavisine', 1), leveling: { amount: 0.5, span: 0.2 } }, 1e-4],
            ['heavisine, data term and points outside', { ...makeDataSpec('heavisine', 1, 0.05),
                leveling: { amount: 0.25, span: 0.1 } }, 1e-4],
            ['a curve in a wide region', spanSpec(v => 0.5 * v + Math.sin(7 * v), { amount: 1, span: 0.1 }),
                scaleAmbition(0.2, 0.01)],
            ['several lengths, data term', { ...makeDataSpec('ramp', 0.2, 0.05),
                leveling: { amount: 0.3, span: 0.15, spanTo: 0.3 } }, 1e-6],
        ];
        for (const [name, spec, ambition] of cases) {
            const fit = fitLeveled(spec, { ambition });
            assert.equal(fit.settled, true, name);
            assert.equal(fit.converged, true, name);
            if (name.startsWith('heavisine'))
                assert.ok(fit.outside > 0, name);
            const S = leveledObjective(spec, fit.beta, { ambition });
            assert.ok(Math.abs(S / fit.objective - 1) < 1e-12, name);
            assert.ok(fit.spanPenalty > 0 && fit.spanPenalty < S, name);
            // the most the smoothing hides: δ times the spans' costs, ν·G for the windows
            const pull = spec.epsilon + (spec.data?.weight ?? 0);
            const { amount, span } = spec.leveling;
            const slack = 1e-4 * pull * spec.c.length * 2 * amount * (1 - span);
            const rng = createRng(11);
            const scale = Math.max(...fit.beta.map(Math.abs));
            for (let trial = 0; trial < 30; trial++) {
                const step = normals(fit.beta.length, rng).map(v => v * STEP * scale * 10 ** -(trial % 3));
                const moved = fit.beta.map((v, k) => v + step[k]);
                assert.ok(leveledObjective(spec, moved, { ambition }) >= S - slack - 1e-9 * S, `${name}, ${trial}`);
            }
            let previous = Infinity;
            for (const maxReweights of [1, 2, 3, 5, 8]) {
                const part = fitLeveled(spec, { ambition, maxReweights });
                assert.ok(part.objective <= previous + slack, `${name}, ${maxReweights} reweightings`);
                previous = part.objective;
            }
            assert.ok(previous >= S - slack, name);
            const finer = fitLeveled(spec, { ambition, delta: 1e-5 });
            const moved = maxDiffOverH(fit.g, finer.g, spec.h);
            assert.ok(moved < DELTA_TOL, `${name}: δ/10 moves the fit by ${moved}`);
        }
    });

test('unsquared spans: the fit hardly depends on the number of segments, and scales with the units of y', () => {
    // Measured: the ramp's fit moves by 0.043 h from 20 to 80 segments at M = 0.25 on spans of 10%, the app's
    // defaults, with both ends level (0.063 h at M = 0.5 on spans of 20%, 0.026 h without spans).
    const SEGMENT_TOL = 0.1; // max |Δg|/h
    const UNIT_TOL = 1e-6; // max |Δg|/h
    const { x, y } = simulate('ramp', 200, 0.2, SEED, { sharedSeed: true }); // the draw measured
    const region = bandRegion(x, y, { B: 200, nseg: 20 });
    const leveling = { amount: 0.25, span: 0.1 };
    const ambition = scaleAmbition(0.25, 0.06);
    const at = nseg => fitLeveled({ ...regionSpec(region, { ambition: 0, nseg, data: { x, y, weight: 0.05 } }),
        leveling }, { ambition });
    const coarse = at(20);
    const moved = maxDiffOverH(coarse.g, at(80).g, region.half);
    assert.ok(moved < SEGMENT_TOL, `${moved}`);
    const UNITS = 1000;
    const spec = { ...regionSpec(region, { ambition: 0, nseg: 20, data: { x, y, weight: 0.05 } }), leveling };
    const scaled = fitLeveled({ ...spec, c: spec.c.map(v => v * UNITS), h: spec.h.map(v => v * UNITS),
        target: spec.target ? spec.target.map(v => v * UNITS) : undefined,
        data: { x, y: Float64Array.from(y, v => v * UNITS), weight: 0.05 } }, { ambition });
    assert.ok(maxDiffOverH(scaled.g.map(v => v / UNITS), coarse.g, region.half) < UNIT_TOL);
    assert.equal(coarse.levelStretches.length, 2); // the ramp's two ends
    assert.deepEqual(scaled.levelStretches, coarse.levelStretches);
});

test('unsquared spans: a* is found with them; the fit stays inside up to it and leaves just above it', () => {
    const { x, y } = simulate('sine', 200, 0.2, SEED);
    const region = bandRegion(x, y, { B: 200 });
    const spec = { ...regionSpec(region, { ambition: 0 }), leveling: { amount: 0.25, span: 0.1 } };
    const star = leavingAmbition(spec, { leveled: true });
    assert.equal(star.capped, false);
    assert.equal(star.unreachable, false);
    assert.equal(star.fit.settled, true);
    assert.ok(star.fit.spans > 0);
    assert.ok(fitLeveled(spec, { ambition: star.ambition }).maxRatio <= 1 + LEAVE_TOL);
    assert.ok(fitLeveled(spec, { ambition: star.ambition * 10 ** 0.05 }).maxRatio > 1 + LEAVE_TOL);
});

test('unsquared spans: the cost by hand on a line, one length and several, whatever the number of segments', () => {
    // On a line of slope b every window of length s rises b·s, so the term is ν·G·b·(the mean of the lengths),
    // ν = 2·ε·M·(1 − span). A span of 0.23 cuts the cells of the weights' quadrature at both of a window's ends.
    const TOL = 1e-9; // relative
    const INNER = 0.7;
    const SLOPE = 2.5;
    const SPAN = 0.23;
    for (const nseg of [20, 40]) {
        for (const spanTo of [0, 0.4]) {
            const leveling = { amount: INNER, span: SPAN, spanTo };
            const spec = spanSpec(() => 0, leveling, { nseg });
            const line = Float64Array.from({ length: nseg + 3 }, (_, k) => SLOPE * (k - 1) / nseg);
            const cost = leveledObjective(spec, line, { ambition: 1e-6 })
                - leveledObjective({ ...spec, leveling: { ...leveling, amount: 0 } }, line, { ambition: 1e-6 });
            const mean = spanTo > 0 ? (SPAN + spanTo) / 2 : SPAN; // the lengths are evenly spaced
            const expected = 2 * spec.epsilon * INNER * (1 - SPAN) * spec.grid.length * SLOPE * mean;
            assert.ok(Math.abs(cost / expected - 1) < TOL, `${nseg}, to ${spanTo}: ${cost} ${expected}`);
        }
    }
    const spec = spanSpec(() => 0, {});
    for (const leveling of [{ amount: -1 }, { amount: NaN }, { amount: 1, span: 0 }, { amount: 1, span: 0.6 }, { spanTo: 2 }])
        assert.throws(() => fitLeveled({ ...spec, leveling }, { ambition: 1e-6 }), RangeError, JSON.stringify(leveling));
    // The window lengths are limited to 8, each with at most 4 windows a segment and one: at 80 segments, lengths
    // from 2% to 50% were 155 lengths and 3 s for a* (regression). One length is as it was.
    const many = fitLeveled(spanSpec(() => 0, { amount: 1, span: 0.02, spanTo: 0.5 }, { nseg: 80 }),
        { ambition: 1e-6 });
    assert.ok(many.spans > 4 * 80 && many.spans <= 8 * (4 * 80 + 1), `${many.spans}`);
    const one = fitLeveled(spanSpec(() => 0, { amount: 1, span: 0.2 }, { nseg: 80 }), { ambition: 1e-6 });
    assert.equal(one.spans, 4 * 80 * 0.8 + 1);
    assert.equal(fitLeveled(spanSpec(() => 0, { amount: 0 }), { ambition: 1e-6 }).spans, 0);
});

test('unsquared spans: a slow trend is leveled whole; a steep one keeps its middle and its ends move in by M', () => {
    // A line as the center and no region to stop the fit (κ = 0), spans of 0.2, M = 1. Measured (the center's
    // rise over a span: the fit's rise over a span in the middle, at the left end; the largest |g − c|): 0.2:
    // 0.00, 0.00, 0.5 · 0.5: 0.22, 0.04, 1.0 · 2: 1.97, 1.33, 1.2 · 4: 4.02, 3.42, 1.2. The windows' costs
    // telescope where the slope keeps its sign, so a steady trend is charged at its ends and not along its way.
    const SPAN = 0.2;
    const ambition = scaleAmbition(0.25, 0.01);
    const at = rise => {
        const spec = { ...spanSpec(v => rise * (v - 0.5) / SPAN, { amount: 1, span: SPAN }, { G: 401 }), kappa: 0 };
        const fit = fitLeveled(spec, { ambition });
        const value = share => fit.g[Math.round(share * 400)];
        return { fit, middle: value(0.6) - value(0.4), left: 2 * (value(0.1) - value(0)),
            right: 2 * (value(1) - value(0.9)) };
    };
    const slow = at(0.2); // under 12·span²·(1 − span)·M = 0.38
    assert.equal(slow.fit.settled, true);
    assert.deepEqual(slow.fit.levelStretches, [[0, 1]]);
    assert.ok(Math.abs(slow.middle) < 1e-3 && Math.abs(slow.left) < 1e-3);
    const steep = at(4);
    assert.deepEqual(steep.fit.levelStretches, []);
    assert.ok(Math.abs(steep.middle / 4 - 1) < 0.02, `${steep.middle}`);
    assert.ok(steep.left > 3 && steep.left < 3.8, `${steep.left}`);
    assert.ok(steep.fit.maxRatio > 1 && steep.fit.maxRatio < 1.4, `${steep.fit.maxRatio}`); // about M, at the ends
    assert.ok(Math.abs(steep.left - steep.right) < 1e-6, `${steep.left} ${steep.right}`); // mirror images
});

test('unsquared spans: a wave on a level center is leveled, and what they do between two rises', () => {
    // A wave of ±0.25 half-widths that the region (half-width 1) does not rule out. On a level center the fit is
    // level throughout. Between two sharp rises (5 half-widths each, at 0.2 and 0.8) the wave goes too, but the
    // stretch is not level: a window's root-mean-square slope is least when the rise is spread evenly, so the
    // rises are widened where the region leaves room and the stretch between them tilts, more with a larger M.
    // Measured, the range of the fit over 0.4 to 0.6: 0.42 without the term, 0.010 at M = 0.05, 0.021 at 0.1,
    // 0.091 at 0.25, where the fit is at the region's edge; 10% to 90% of the first rise over 0.100 of x without
    // the term, 0.115 at 0.05 and 0.168 at 0.25.
    const SPAN = 0.2;
    const ambition = scaleAmbition(0.1, 0.01);
    const leveling = { amount: 0.1, span: SPAN };
    const range = g => {
        const middle = Array.from({ length: 81 }, (_, j) => g[160 + j]);
        return Math.max(...middle) - Math.min(...middle);
    };
    const wave = v => 0.25 * Math.sin(40 * v);
    const level = fitLeveled(spanSpec(wave, leveling, { G: 401 }), { ambition });
    assert.equal(level.settled, true);
    assert.deepEqual(level.levelStretches, [[0, 1]]);
    assert.ok(range(level.g) < 1e-3);
    const steps = v => 5 * (logistic(v, 0.2, 0.02) + logistic(v, 0.8, 0.02)) + wave(v);
    const at = amount => fitLeveled(spanSpec(steps, { ...leveling, amount }, { G: 401 }), { ambition });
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
        const here = { ...leveling, amount: 0.05, span };
        const fit = fitLeveled(spanSpec(steps, here, { G: 401 }), { ambition });
        const mirrored = fitLeveled(spanSpec(v => steps(1 - v), here, { G: 401 }), { ambition });
        const moved = maxDiffOverH(mirrored.g, Float64Array.from(fit.g).reverse(), new Float64Array(401).fill(1));
        assert.ok(moved < 1e-6, `span ${span}: ${moved}`);
    }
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
            ...ambitionLambdas({ ambition: scaleAmbition(period, 0.01), G, nseg: 40 }),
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
    const { x, y } = simulate('blocks', 200, 1, SEED, { sharedSeed: true }); // the draw where steps cycle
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

// Leveled differences' straightening (fit.js straightTerm, PLAN §1.4h): the leveling's windows on the curvature, a
// prototype that is off by default.

test('straightening: off is the leveled fit itself, to the last bit, and values out of range are refused', () => {
    const spec = spanSpec(v => 4 * v + 0.3 * Math.sin(6 * Math.PI * v), { amount: 0.2, span: 0.1 });
    const ambition = scaleAmbition(0.13, 0.01);
    const plain = fitLeveled(spec, { ambition });
    const off = fitLeveled({ ...spec, straightening: { amount: 0, span: 0.05 } }, { ambition });
    assert.deepEqual(off.g, plain.g);
    assert.equal(off.objective, plain.objective);
    assert.deepEqual([plain.straightPenalty, plain.straightStretches], [0, null]);
    for (const straightening of [0.01, { amount: -1 }, { amount: NaN }, { amount: 1, span: 0 },
        { amount: 1, span: 0.6 }, { amount: 1, spanTo: 2 }, { amount: 1, tolerance: -1 },
        { amount: 1, tolerance: Infinity }]) {
        const bad = { ...spec, straightening };
        assert.throws(() => fitLeveled(bad, { ambition }), RangeError, JSON.stringify(straightening));
        assert.throws(() => leveledObjective(bad, plain.beta, { ambition }), RangeError, JSON.stringify(straightening));
        assert.throws(() => leveledMaxAmbition(bad), RangeError, JSON.stringify(straightening));
    }
});

test('straightening: the cost by hand on a parabola, whatever the number of segments and the span', () => {
    // On g = (k/2)·(x − ½)² every window of length s turns by k·s, and pays √(s³·∫g''²) = k·s², so the term is
    // ν·G·k·s² = ε·M·G·k/45, ν = ε·M/(45·s²), at any span. The cubic B-spline coefficients of a quadratic q are
    // q at the Greville abscissae less q''·step²/6 (its blossom at the three inner knots), so the second
    // differences are k·step² exactly and the lumped ∫g''² is exact too. A span of 0.23 cuts the quadrature's cells.
    const TOL = 1e-9; // relative
    const M = 0.3;
    const K = 5;
    for (const nseg of [20, 40]) {
        for (const span of [0.1, 0.23]) {
            const spec = spanSpec(() => 0, { amount: 0 }, { nseg });
            const step = 1 / nseg;
            const parabola = Float64Array.from({ length: nseg + 3 }, (_, k) => K / 2 * ((k - 1) * step - 0.5) ** 2
                - K * step ** 2 / 6);
            const cost = leveledObjective({ ...spec, straightening: { amount: M, span } }, parabola, { ambition: 1e-6 })
                - leveledObjective(spec, parabola, { ambition: 1e-6 });
            const expected = spec.epsilon * M * spec.grid.length * K / 45;
            assert.ok(Math.abs(cost / expected - 1) < TOL, `${nseg}, span ${span}: ${cost} ${expected}`);
            // and a line costs nothing
            const line = Float64Array.from({ length: nseg + 3 }, (_, k) => 2.5 * (k - 1) * step);
            const straight = { ...spec, straightening: { amount: M, span } };
            assert.ok(Math.abs(leveledObjective(straight, line, { ambition: 1e-6 })
                - leveledObjective(spec, line, { ambition: 1e-6 })) < 1e-12);
        }
    }
});

test('straightening: a wiggle on a line comes out straight, whole or in pieces, and S is leveledObjective\'s', () => {
    // A line rising 4 with a wiggle of 0.3 h, three periods, inside a region of half-width 1; spans of 0.1 and no
    // leveling. Measured, the fit's largest distance from its chord and its straight stretches: none, 0.303; M 0.05,
    // 0.163, at the two ends; M 0.1, 0.063, the ends and [0.34, 0.66]; M 0.2, 0.0002, the whole range.
    const ambition = scaleAmbition(0.13, 0.01);
    const offChord = g => g.reduce((m, v, j) => Math.max(m, Math.abs(v - (g[0] + (g[g.length - 1] - g[0]) * j
        / (g.length - 1)))), 0);
    const at = amount => {
        const spec = { ...spanSpec(v => 4 * v + 0.3 * Math.sin(6 * Math.PI * v), { amount: 0 }),
            straightening: { amount, span: 0.1 } };
        const fit = fitLeveled(spec, { ambition });
        assert.equal(fit.settled, true);
        assert.ok(Math.abs(leveledObjective(spec, fit.beta, { ambition }) / fit.objective - 1) < 1e-12);
        return fit;
    };
    const plain = fitLeveled(spanSpec(v => 4 * v + 0.3 * Math.sin(6 * Math.PI * v), { amount: 0 }), { ambition });
    assert.ok(offChord(plain.g) > 0.3);
    const some = at(0.1);
    assert.ok(offChord(some.g) > 0.04 && offChord(some.g) < 0.09, `${offChord(some.g)}`);
    assert.equal(some.straightStretches.length, 3);
    const whole = at(0.2);
    assert.ok(offChord(whole.g) < 0.001, `${offChord(whole.g)}`);
    assert.equal(whole.straightStretches.length, 1);
    assert.ok(whole.straightStretches[0][0] === 0 && whole.straightStretches[0][1] > 1 - 1e-12);
});

test('straightening: a parabola keeps straight sides and gathers its bend toward the middle', () => {
    // The cost of a bend that keeps its sign telescopes to its turn, so a fit that turns as much is charged the
    // same however the turn is spread, and the pull to the center is met with straight sides and a tighter bend
    // between them. Measured (no region to stop the fit, M 1, spans of 0.1, a center that bends by 16): straight
    // on [0, 0.23] and [0.77, 1], the fit's curvature 25 at the middle.
    const G = 401;
    const spec = { ...spanSpec(v => 8 * (v - 0.5) ** 2, { amount: 0 }, { G }), kappa: 0,
        straightening: { amount: 1, span: 0.1 } };
    const fit = fitLeveled(spec, { ambition: scaleAmbition(0.13, 0.01) });
    assert.equal(fit.straightStretches.length, 2);
    assert.ok(fit.straightStretches[0][0] === 0 && fit.straightStretches[0][1] > 0.2);
    assert.ok(fit.straightStretches[1][0] < 0.8 && fit.straightStretches[1][1] > 1 - 1e-12);
    const d = 1 / (G - 1);
    const middle = (G - 1) / 2;
    const curvature = (fit.g[middle + 2] - 2 * fit.g[middle] + fit.g[middle - 2]) / (4 * d * d);
    assert.ok(curvature > 20, `${curvature}`);
});

test('straightening: the fit hardly depends on the number of segments, and δ does not matter', () => {
    // Measured on the ramp with the leveling at 0.2 on spans of 0.1 and the straightening at 0.01 on spans of
    // 0.05: the fit moves by 0.048 h from 20 to 80 segments (0.033 h with the leveling alone), and by 0.0002 h
    // with a tenth of δ.
    const SEGMENT_TOL = 0.1; // max |Δg|/h
    const DELTA_TOL = 1e-3; // max |Δg|/h
    const { x, y } = simulate('ramp', 200, 0.2, SEED, { sharedSeed: true });
    const region = bandRegion(x, y, { B: 200, nseg: 20 });
    const ambition = scaleAmbition(0.13, 0.01);
    const at = (nseg, opts = {}) => fitLeveled({ ...regionSpec(region, { ambition: 0, nseg }),
        leveling: { amount: 0.2, span: 0.1 }, straightening: { amount: 0.01, span: 0.05 } }, { ambition, ...opts });
    const coarse = at(20);
    assert.equal(coarse.settled, true);
    assert.ok(maxDiffOverH(coarse.g, at(80).g, region.half) < SEGMENT_TOL);
    assert.ok(maxDiffOverH(coarse.g, at(20, { delta: 1e-5 }).g, region.half) < DELTA_TOL);
    assert.ok(coarse.straightPenalty > 0 && coarse.spanPenalty > 0);
});

test('straightening with a tolerance: a window\'s cost levels off, so a sharp step is not widened', () => {
    // A window off straight by d costs τ·(1 − e^(−d/τ)) for a tolerance τ, in units where the plain cost is d, the
    // turn × length over TURN_PER_DISTANCE (8): on a parabola every window pays 8τ·(1 − e^(−k·s²/(8τ))). And on a
    // step of 6 h inside a region of half-width 1, spans of 0.1, measured (G 401): the step's 10%-to-90% rise is
    // 0.183 of x without the straightening, 0.225 and 0.268 with it at M 0.1 and 0.2, and 0.183 to 0.185 at both
    // with a tolerance of 0.05 to 0.5; the wiggle on a line (0.304 h off its chord without it) is straightened
    // whole at M 0.2 with or without a tolerance (0.0002), and at M 0.1 is 0.065 off with none, 0.067 to 0.084
    // with one.
    const TOL = 1e-9; // relative
    const M = 0.3;
    const K = 5;
    const SPAN = 0.1;
    const TOLERANCE = 0.02;
    const nseg = 40;
    const spec = spanSpec(() => 0, { amount: 0 }, { nseg });
    const step = 1 / nseg;
    const parabola = Float64Array.from({ length: nseg + 3 }, (_, k) => K / 2 * ((k - 1) * step - 0.5) ** 2
        - K * step ** 2 / 6);
    const cost = leveledObjective({ ...spec, straightening: { amount: M, span: SPAN, tolerance: TOLERANCE } },
        parabola, { ambition: 1e-6 }) - leveledObjective(spec, parabola, { ambition: 1e-6 });
    const nu = spec.epsilon * M / (45 * SPAN ** 2);
    const reach = 8 * TOLERANCE;
    const expected = nu * spec.grid.length * reach * -Math.expm1(-K * SPAN ** 2 / reach);
    assert.ok(Math.abs(cost / expected - 1) < TOL, `${cost} ${expected}`);
    // the step
    const ambition = scaleAmbition(0.13, 0.01);
    const G = 401;
    const width = g => {
        const lo = g[0];
        const hi = g[G - 1];
        const at = share => g.findIndex(v => v >= lo + share * (hi - lo)) / (G - 1);
        return at(0.9) - at(0.1);
    };
    const stepAt = straightening => fitLeveled({ ...spanSpec(v => (v < 0.5 ? 0 : 6), { amount: 0 }, { G }),
        straightening }, { ambition });
    const plain = width(stepAt({ amount: 0 }).g);
    const widened = width(stepAt({ amount: 0.2, span: 0.1 }).g);
    const kept = stepAt({ amount: 0.2, span: 0.1, tolerance: 0.2 });
    assert.equal(kept.settled, true);
    assert.ok(widened > 1.3 * plain, `${plain} ${widened}`);
    assert.ok(width(kept.g) < 1.05 * plain, `${plain} ${width(kept.g)}`);
    const offChord = g => g.reduce((m, v, j) => Math.max(m, Math.abs(v - (g[0] + (g[G - 1] - g[0]) * j / (G - 1)))),
        0);
    const wiggle = fitLeveled({ ...spanSpec(v => 4 * v + 0.3 * Math.sin(6 * Math.PI * v), { amount: 0 }, { G }),
        straightening: { amount: 0.2, span: 0.1, tolerance: 0.2 } }, { ambition });
    assert.ok(offChord(wiggle.g) < 0.001, `${offChord(wiggle.g)}`);
});
