// tools/search-settings.mjs: the coordinate search on synthetic objectives (it reaches a separable optimum, stays
// put on a plateau, breaks ties toward where it is, scores each setting once, says when it was stopped), and one
// run on a real target.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { searchGrid, appLink, SEARCH_GAIN } from '../tools/search-settings.mjs';
import { prepareTargets, scoreSettings, draftTarget, parseSettings, formatSettings } from '../tools/targets.mjs';
import { KNOB_DEFAULTS, KNOB_VALUES, fitAt } from '../tools/screen-knobs.mjs';
import { hashToState } from '../src/ui/urlstate.js';

const GRIDS = { a: [0, 1, 2, 3, 4], b: [-2, -1, 0, 1, 2], c: [10, 20, 30] };
const START = { a: 0, b: 0, c: 20 };

test('the search reaches the optimum of a separable objective, one best move a round', () => {
    const calls = [];
    const objective = k => {
        calls.push(`${k.a},${k.b},${k.c}`);
        return (k.a - 3) ** 2 + 2 * (k.b + 1) ** 2 + (k.c === 10 ? 0 : 0.5);
    };
    const result = searchGrid(objective, START, GRIDS);
    assert.deepEqual(result.knobs, { a: 3, b: -1, c: 10 });
    assert.equal(result.score, 0);
    assert.equal(result.startScore, 9 + 2 + 0.5);
    assert.equal(result.converged, true);
    // the largest gain first: a (9), then b (2), then c (0.5)
    assert.deepEqual(result.moves.map(m => [m.knob, m.from, m.to, m.score]),
        [['a', 0, 3, 2.5], ['b', 0, -1, 0.5], ['c', 20, 10, 0]]);
    // each setting scored once, and the count reported is the count made
    assert.equal(new Set(calls).size, calls.length);
    assert.equal(result.evaluations, calls.length);
    // the profile is each knob across its grid at the result
    assert.deepEqual(result.profile.a.map(cell => cell.score), [9, 4, 1, 0, 1]);
    assert.deepEqual(result.edges, ['c']);
});

test('the result does not depend on the order the knobs are given in', () => {
    const objective = k => Math.abs(k.a - 2) + Math.abs(k.b - 1) * Math.abs(k.a - 4) + (k.c - 20) ** 2 / 100;
    const forward = searchGrid(objective, START, GRIDS);
    const reversed = searchGrid(objective, { c: 20, b: 0, a: 0 },
        Object.fromEntries(Object.entries(GRIDS).reverse()));
    assert.deepEqual(reversed.knobs, forward.knobs);
    assert.deepEqual(reversed.moves, forward.moves);
});

test('on a plateau the search stays where it is, and a tie goes to the nearer value', () => {
    const flat = searchGrid(() => 0.3, START, GRIDS);
    assert.deepEqual(flat.knobs, START);
    assert.deepEqual(flat.moves, []);
    assert.equal(flat.converged, true);
    // a gain smaller than SEARCH_GAIN is no gain (the most here, at a = 4, is 0.4 of it)
    const tiny = searchGrid(k => 0.3 - SEARCH_GAIN / 10 * k.a, START, GRIDS);
    assert.deepEqual(tiny.knobs, START);
    // a = 1, 2, 3 and 4 are all as good: the nearest is taken
    const tie = searchGrid(k => (k.a === 0 ? 1 : 0), START, { a: GRIDS.a });
    assert.equal(tie.knobs.a, 1);
    // b = −1 and b = 1 are as good and as near, and so is a = 1: the first knob by name, its lower value
    const even = searchGrid(k => (k.a === 0 && k.b === 0 ? 1 : 0), START, GRIDS);
    assert.deepEqual(even.knobs, { a: 1, b: 0, c: 20 });
});

test('a search stopped by the limit of moves says so; a start off the grid is scored and kept if best', () => {
    const objective = k => (k.a - 3) ** 2 + 2 * (k.b + 1) ** 2;
    const stopped = searchGrid(objective, START, GRIDS, { maxRounds: 1 });
    assert.equal(stopped.converged, false);
    assert.equal(stopped.moves.length, 1);
    assert.deepEqual(stopped.knobs, { a: 3, b: 0, c: 20 });
    // the profile is the result's all the same
    assert.equal(stopped.profile.b.find(cell => cell.value === -1).score, 0);
    const off = searchGrid(k => Math.abs(k.a - 2.5), { ...START, a: 2.5 }, { a: GRIDS.a });
    assert.equal(off.knobs.a, 2.5);
    assert.deepEqual(off.profile.a.map(cell => cell.value), [0, 1, 2, 2.5, 3, 4]);
    // a score that is not a number is the worst, never moved to
    const nan = searchGrid(k => (k.a === 0 ? 0.5 : NaN), START, { a: GRIDS.a });
    assert.equal(nan.knobs.a, 0);
});

test('settings are written as --set reads them, Infinity included; a link carries what the app takes', async () => {
    const knobs = { ...KNOB_DEFAULTS, logRatio: -2.5, flat: 0.3, roundingLimit: Infinity };
    assert.equal(formatSettings(knobs), 'logRatio=-2.5,flat=0.3,roundingLimit=Infinity');
    assert.deepEqual({ ...KNOB_DEFAULTS, ...parseSettings(formatSettings(knobs)) }, knobs);
    assert.equal(formatSettings(KNOB_DEFAULTS), '');
    assert.throws(() => parseSettings('flat=lots'), /name=number/);
    assert.throws(() => parseSettings('flatness=1'), /name=number/);
    const link = appLink(knobs);
    assert.deepEqual(link.left, ['roundingLimit']);
    const { state, rejected } = await hashToState(new URL(link.url).hash, { source: 'sine' });
    assert.deepEqual(rejected, []);
    assert.equal(state.logRatio, -2.5);
    assert.equal(state.flat, 0.3);
    // every grid value of a knob the link carries is one the app accepts
    for (const knob of Object.keys(KNOB_VALUES).filter(name => name !== 'roundingLimit')) {
        for (const value of KNOB_VALUES[knob]) {
            const read = await hashToState(new URL(appLink({ ...KNOB_DEFAULTS, [knob]: value }).url).hash,
                { source: 'sine' });
            assert.deepEqual(read.rejected, [], `${knob} = ${value}`);
        }
    }
});

test('a search on a real target does not end worse than it starts, and its score is the one scored again', () => {
    const { sets } = prepareTargets({ data: new Set(['nile-flow']), seeds: [1] });
    // A draft of the Nile made here from the fit at the defaults, taken as reviewed for the test: it scores 0
    // there, so start away from them. Not the file's target, which is a judgment the defaults need not meet.
    const nile = sets.map(set => {
        const [{ region }] = set.runs;
        return { ...set, target: { ...draftTarget(set.id, region, fitAt(region, KNOB_DEFAULTS)), reviewed: true } };
    });
    const objective = knobs => scoreSettings(nile, knobs).reviewed.mean;
    const start = { ...KNOB_DEFAULTS, logRatio: -3 };
    const result = searchGrid(objective, start, { logRatio: KNOB_VALUES.logRatio });
    assert.ok(result.startScore > 0);
    assert.ok(result.score < result.startScore);
    assert.equal(result.converged, true);
    assert.equal(objective(result.knobs), result.score);
    // the defaults score 0 on their own draft, and the search must do as well
    assert.equal(result.score, 0);
});
