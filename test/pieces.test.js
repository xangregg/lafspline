import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitPieces, piecesValues, PIECES_DEFAULTS } from '../src/core/pieces.js';
import { createRng } from '../src/core/rng.js';

const TOL = 1e-9; // the region is hard: no ratio above 1 beyond rounding

/** A band on n equally spaced points of [0, 1] around center(x), half-width half(x). */
function band(n, center, half) {
    const grid = Float64Array.from({ length: n }, (_, j) => j / (n - 1));
    return { grid, c: grid.map(center), h: grid.map(half) };
}

const spec = (b, extra = {}) => ({ ...b, epsilon: 0.1, ambition: 0.1, ...extra });

test('a flat band gives one flat piece, a constant', () => {
    const f = fitPieces(spec(band(41, () => 2, () => 0.5)));
    assert.equal(f.parts.length, 1);
    assert.equal(f.flats, 1);
    assert.equal(f.ed, 1);
    assert.ok(f.maxRatio <= 1 + TOL);
    // the pull puts it on the center, to within the ladder's step
    assert.ok(Math.abs(f.knotY[0] - 2) <= f.levelStep);
});

test('a step comes back as a sharp step between two flat pieces', () => {
    const b = band(101, x => (x < 0.4 ? 0 : 1) + 0.3 * Math.sin(9 * x), () => 0.4);
    const f = fitPieces(spec(b));
    assert.ok(f.maxRatio <= 1 + TOL, `largest ratio ${f.maxRatio}`);
    assert.equal(f.flats, 2);
    assert.equal(f.slopes, 1);
    const rise = f.parts.find(p => !p.flat);
    // the rise is one grid step wide, where the center jumps
    assert.ok(rise.x1 - rise.x0 <= 0.01 + 1e-12, `rise ${rise.x0} to ${rise.x1}`);
    assert.ok(rise.x0 >= 0.39 - 1e-12 && rise.x1 <= 0.41 + 1e-12, `rise ${rise.x0} to ${rise.x1}`);
});

test('the piece length decides between one slope and a staircase', () => {
    const b = band(81, x => 3 * x, () => 0.3);
    // a long length makes a slope across x cheap (1 + 1/ℓ): one sloped piece, a line
    const line = fitPieces(spec(b), { length: 100 });
    assert.equal(line.parts.length, 1);
    assert.equal(line.slopes, 1);
    assert.equal(line.ed, 2);
    // a short one makes it dear (21 at ℓ = 0.05): sharp steps between flat pieces, still inside
    const stairs = fitPieces(spec(b), { length: 0.05 });
    assert.ok(stairs.maxRatio <= 1 + TOL);
    assert.ok(stairs.slopes >= 2, `${stairs.slopes} sloped pieces`);
    assert.ok(stairs.flats >= 3, `${stairs.flats} flat pieces`);
    for (const p of stairs.parts.filter(q => !q.flat))
        assert.ok(p.x1 - p.x0 < 0.05, `a step from ${p.x0} to ${p.x1}`);
});

test('the fit stays inside random bands, and no two neighboring pieces are collinear', () => {
    const rng = createRng(7).uniform;
    for (let t = 0; t < 12; t++) {
        const a = [rng(), rng(), rng()].map(v => 4 * v - 2);
        const b = band(60 + Math.floor(60 * rng()), x => a[0] * Math.sin(5 * x + a[1]) + a[2] * x,
            x => 0.2 + 0.3 * (1 + Math.sin(7 * x + a[0])) / 2);
        const f = fitPieces(spec(b, { ambition: 0.1 * 10 ** (2 * rng() - 1) }),
            { flat: 0.5 * rng(), length: 0.05 + rng() });
        assert.ok(f.maxRatio <= 1 + TOL, `case ${t}: largest ratio ${f.maxRatio}`);
        assert.equal(f.outside, 0);
        assert.equal(f.knotX[0], 0);
        assert.equal(f.knotX[f.knotX.length - 1], 1);
        for (let p = 1; p < f.parts.length; p++) {
            const s = q => (q.y1 - q.y0) / (q.x1 - q.x0);
            assert.ok(Math.abs(s(f.parts[p]) - s(f.parts[p - 1])) > 1e-9, `case ${t}: pieces ${p - 1} and ${p}`);
        }
        // g on the grid is the knots' interpolation
        const again = piecesValues(f, b.grid);
        for (let j = 0; j < b.grid.length; j++)
            assert.ok(Math.abs(again[j] - f.g[j]) < 1e-12);
    }
});

/**
 * The objective by brute force over every set of knots (the ends always) and every level each knot can take: the
 * rungs of the fitter's ladder in its box (fewer than its cap, so no stride), and its box's lower edge, center and
 * upper edge, which no other knot shares. What the dynamic program must match. O(2^(G−2)·Y^k): tiny problems only.
 */
function bruteForce(b, eps, a, phi, ell, step) {
    const G = b.grid.length;
    const sorted = Float64Array.from(b.h).sort();
    const median = G % 2 ? sorted[G >> 1] : (sorted[G / 2 - 1] + sorted[G / 2]) / 2;
    const delta = step * median;
    let lowest = Infinity;
    for (let j = 0; j < G; j++)
        lowest = Math.min(lowest, b.c[j] - b.h[j]);
    const y0 = delta * Math.floor(lowest / delta);
    // a level: [its value, its rung or null for a knot's own]
    const rungs = j => {
        const lo = Math.ceil((b.c[j] - b.h[j] - y0) / delta - 1e-9);
        const hi = Math.floor((b.c[j] + b.h[j] - y0) / delta + 1e-9);
        const out = Array.from({ length: Math.max(0, hi - lo + 1) }, (_, i) => [y0 + (lo + i) * delta, lo + i]);
        return [...out, [b.c[j] - b.h[j], null], [b.c[j], null], [b.c[j] + b.h[j], null]];
    };
    const range = b.grid[G - 1] - b.grid[0];
    let best = Infinity;
    for (let mask = 0; mask < 1 << (G - 2); mask++) {
        const knots = [0];
        for (let j = 1; j < G - 1; j++) {
            if (mask & (1 << (j - 1)))
                knots.push(j);
        }
        knots.push(G - 1);
        const choices = knots.map(rungs);
        const pick = new Array(knots.length).fill(0);
        for (;;) {
            const ky = pick.map((i, m) => choices[m][i][0]);
            const g = piecesValues({ knotX: Float64Array.from(knots, j => b.grid[j]), knotY: Float64Array.from(ky) },
                b.grid);
            let inside = true;
            let pull = 0;
            for (let j = 0; j < G; j++) {
                const r = (g[j] - b.c[j]) / b.h[j];
                if (Math.abs(r) > 1 + 1e-9)
                    inside = false;
                pull += r * r;
            }
            if (inside) {
                let cost = 0;
                for (let m = 0; m + 1 < knots.length; m++) {
                    const L = (b.grid[knots[m + 1]] - b.grid[knots[m]]) / range;
                    const r = choices[m][pick[m]][1];
                    const flat = r !== null && r === choices[m + 1][pick[m + 1]][1];
                    cost += flat ? phi * ell / (ell + L) : 1 + L / ell;
                }
                best = Math.min(best, eps * pull / G + a * cost);
            }
            let m = 0;
            while (m < pick.length && ++pick[m] === choices[m].length)
                pick[m++] = 0;
            if (m === pick.length)
                break;
        }
    }
    return best;
}

test('the dynamic program finds the exact minimum over knots and levels (brute force on small bands)', () => {
    const rng = createRng(3).uniform;
    for (let t = 0; t < 6; t++) {
        const shift = 2 * rng();
        const b = band(6, x => (x > 0.5 ? shift : 0) + 0.3 * rng(), () => 0.5 + 0.3 * rng());
        const opts = { flat: 0.3 * rng(), length: 0.1 + rng(), levelStep: 0.6 };
        const eps = 0.1;
        const a = 0.1 * 10 ** (rng() - 1.5);
        const f = fitPieces({ ...b, epsilon: eps, ambition: a }, opts);
        const brute = bruteForce(b, eps, a, opts.flat, opts.length, opts.levelStep);
        assert.ok(Math.abs(f.objective - brute) <= 1e-12 * Math.max(1, brute),
            `case ${t}: dynamic program ${f.objective}, brute force ${brute}`);
    }
});

test('the costs: flat pieces cheaper the longer, sloped pieces dearer the longer', () => {
    const b = band(21, () => 0, () => 1);
    const f = fitPieces(spec(b), { flat: 0.2, length: 0.1 });
    // one flat piece across x: φ·ℓ/(ℓ + 1)
    assert.ok(Math.abs(f.parts[0].cost - 0.2 * 0.1 / 1.1) < 1e-15);
    assert.deepEqual(PIECES_DEFAULTS, { flat: 0.25, length: 0.1 });
});

test('piecesValues continues the end pieces beyond the knots', () => {
    const fit = { knotX: Float64Array.of(0, 1, 2), knotY: Float64Array.of(0, 2, 2) };
    assert.deepEqual(Array.from(piecesValues(fit, [-1, 0.5, 1.5, 3])), [-2, 1, 2, 2]);
});

test('pieces refuse Aₙ\'s rows and anchors', () => {
    const b = band(11, () => 0, () => 1);
    assert.throws(() => fitPieces(spec(b, { rows: { n: 11 } })), RangeError);
    assert.throws(() => fitPieces(spec(b, { anchors: { x: Float64Array.of(0.5), y: Float64Array.of(0) } })),
        RangeError);
});

test('thinned knots and wide boxes: inside, and no worse than a coarser search allows', () => {
    // a box 40 times the median width somewhere: its rungs are thinned by a stride, the others' are not
    const b = band(120, x => Math.sin(6 * x), x => (Math.abs(x - 0.5) < 0.02 ? 12 : 0.3));
    const all = fitPieces(spec(b));
    const thinned = fitPieces(spec(b), { maxKnots: 40 });
    assert.equal(thinned.knotCandidates, 40);
    for (const f of [all, thinned]) {
        assert.ok(f.maxRatio <= 1 + TOL, `largest ratio ${f.maxRatio}`);
        assert.equal(f.levelStep, 0.05 * 0.3); // the median half-width's, not widened by the wide box
    }
    // every knot the thinned search may use, the full one may too: it can only do as well or better
    assert.ok(all.objective <= thinned.objective + 1e-12, `${all.objective} against ${thinned.objective}`);
});

test('a box narrower than the ladder\'s step still holds the fit, on a level of its own', () => {
    const b = band(41, () => 0.013, x => (Math.abs(x - 0.5) < 0.03 ? 0.004 : 1));
    const f = fitPieces(spec(b), { levelStep: 0.05 }); // Δ = 0.05, the narrow boxes 0.008 high
    assert.ok(f.maxRatio <= 1 + TOL, `largest ratio ${f.maxRatio}`);
});
