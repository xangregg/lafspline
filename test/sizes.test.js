// The sizes a signal is scored at (signals.js signalSizes): its own n and, for most, a third and a sixth of it;
// larger ones for a signal that is small already. Two things make that sound: every draw of a signal has the same
// x range whatever the n and the seed, since a target's stretches may not reach outside the data, and at each size
// the true curve meets its target as well as it does at the signal's own n. The second is read in the half-widths
// of the yardstick every score is read in (targets.js YARDSTICK), as the stand-ins' test is: when it fails, look
// at the target and at the size, not at the truth.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { scoreTarget, frameHeight, yardstickRegion } from '../src/core/targets.js';
import { loadDataSets, drawOf } from '../tools/screen-knobs.mjs';
import { readTarget, prepareTargets } from '../tools/targets.mjs';
import {
    simulate, signalFunction, signalSizes, SIGNALS, SIZE_FACTORS, LARGER_SIZES,
} from '../src/core/signals.js';

const SEEDS = [1, 2, 3, 4, 5];
// How much worse than at its own n the true curve may score at another size. It was 0.02 when a score was the
// mean of the violations; the root mean square (since 2026-12-11) reads the same small misses 2.2 to 2.3 times
// higher (level-fall at n = 1500: 0.009 above its own n by the mean, 0.021 by the root mean square)
const TRUTH_SLACK = 0.045;
// Features a truth misses by the review's choice, left out here: a stretch called level that the truth still moves
// in, whose miss the data at the signal's own n are too few to show. More data narrow the region, so the miss
// grows with n by design (level-fall's at n = 1500 counted about three times its own n's, 0.069 against 0.023 in
// the data set's score, after the review of 2026-12-12).
const LEVEL_BY_REVIEW = {
    'level-fall': [{ kind: 'flat', from: 44.7, to: 50 }],
};

test('a signal is scored at its own n, a third and a sixth, unless it says otherwise', () => {
    assert.deepEqual(SIZE_FACTORS, [1, 1 / 3, 1 / 6]);
    assert.deepEqual(signalSizes('sine'), [500, 167, 83]);
    assert.deepEqual(signalSizes('cleveland-curve'), [150, 50, 25]);
    // small already: larger sizes
    assert.deepEqual(LARGER_SIZES, [1, 3, 6]);
    assert.deepEqual(signalSizes('age-groups'), [30, 90, 180]);
    assert.deepEqual(signalSizes('level-fall'), [250, 750, 1500]);
    // sizes left out where the target cannot be seen: the box with one or two points in it, exp(5t)'s flat start
    assert.deepEqual(signalSizes('box'), [500, 167]);
    assert.deepEqual(signalSizes('exp5'), [1000]);
    for (const name of Object.keys(SIGNALS)) {
        const sizes = signalSizes(name);
        assert.equal(sizes[0], SIGNALS[name].n, name); // its own n first
        assert.ok(sizes.every(n => Number.isInteger(n) && n >= 10), `${name}: ${sizes}`); // the app's least n
        assert.equal(new Set(sizes).size, sizes.length, name);
    }
    assert.throws(() => signalSizes('nope'), RangeError);
});

test('every draw of a signal has the same x range, at each of its sizes and each seed', () => {
    for (const name of Object.keys(SIGNALS)) {
        const spec = SIGNALS[name];
        const own = simulate(name, spec.n, spec.sigma, 1).x;
        for (const n of signalSizes(name)) {
            for (const seed of SEEDS) {
                const { x } = simulate(name, n, spec.sigma, seed);
                assert.equal(x[0], own[0], `${name} n ${n} seed ${seed}`);
                assert.equal(x[n - 1], own[spec.n - 1], `${name} n ${n} seed ${seed}`);
            }
        }
    }
});

test('the tools name a signal\'s draws by seed and size, and score one signal over all of them', () => {
    const sets = loadDataSets({ data: new Set(['sine', 'box', 'nile-flow']), seeds: [1, 2], sizes: true });
    assert.deepEqual(sets.map(set => set.id), ['nile-flow', 'sine#1', 'sine#2', 'sine#1@167', 'sine#2@167',
        'sine#1@83', 'sine#2@83', 'box#1', 'box#2', 'box#1@167', 'box#2@167']);
    assert.equal(sets[3].x.length, 167);
    // without sizes, as before: one draw a seed, and the bare name with one seed
    assert.deepEqual(loadDataSets({ data: new Set(['sine']), seeds: [1, 2] }).map(set => set.id), ['sine#1', 'sine#2']);
    assert.deepEqual(loadDataSets({ data: new Set(['sine']), seeds: [1] }).map(set => set.id), ['sine']);
    assert.deepEqual(loadDataSets({ data: new Set(['exp5']), seeds: [1], sizes: true }).map(set => set.id), ['exp5']);
    assert.deepEqual(loadDataSets({ data: new Set(['sine']), seeds: [3], sizes: true }).map(set => set.id),
        ['sine#3', 'sine#3@167', 'sine#3@83']);
    // one data set with a run for each draw
    const { sets: prepared } = prepareTargets({ data: new Set(['sine']), seeds: [1, 2], sizes: true });
    assert.equal(prepared.length, 1);
    assert.deepEqual(prepared[0].runs.map(run => run.label), ['1', '2', '1@167', '2@167', '1@83', '2@83']);
    assert.deepEqual(prepared[0].runs.map(run => run.x.length), [500, 500, 167, 167, 83, 83]);
    // a table's seed and n columns, read back from a run's label: a signal's own n without a size, none for a file
    assert.deepEqual(drawOf('sine', '2@83'), { seed: '2', n: 83 });
    assert.deepEqual(drawOf('sine', '2'), { seed: '2', n: 500 });
    assert.deepEqual(drawOf('sine', ''), { seed: '', n: 500 });
    assert.deepEqual(drawOf('nile-flow', ''), { seed: '', n: undefined });
});

test('at each of its sizes a signal\'s true curve meets its target as well as at its own n', () => {
    const ids = JSON.parse(readFileSync(new URL('../targets/index.json', import.meta.url), 'utf8'))
        .filter(id => SIGNALS[id]);
    assert.ok(ids.length >= 14);
    for (const id of ids) {
        const spec = SIGNALS[id];
        const read = readTarget(id);
        const left = LEVEL_BY_REVIEW[id] ?? [];
        const isLeft = f => left.some(k => f.kind === k.kind && f.from === k.from && f.to === k.to);
        // a feature left out is still in the target, or the list has gone stale
        assert.equal(read.features.filter(isLeft).length, left.length, `${id}: ${JSON.stringify(left)}`);
        const target = { ...read, features: read.features.filter(f => !isLeft(f)) };
        const truthScore = n => {
            let total = 0;
            for (const seed of SEEDS) {
                const { x, y } = simulate(id, n, spec.sigma, seed);
                const region = yardstickRegion(x, y);
                // a smooth curve has no corners to count as bends; a stand-in's truth has its own
                const fit = { g: Float64Array.from(region.grid, signalFunction(id, n)), bendAt: spec.corners ?? [] };
                total += scoreTarget(target, region, fit, frameHeight(y)).score;
            }
            return total / SEEDS.length;
        };
        const [own, ...others] = signalSizes(id);
        const atOwn = truthScore(own);
        for (const n of others) {
            const here = truthScore(n);
            assert.ok(here <= atOwn + TRUTH_SLACK, `${id} at n = ${n}: the truth scores ${here}, ${atOwn} at ${own}`);
        }
    }
});
