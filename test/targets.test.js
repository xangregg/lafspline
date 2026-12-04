// tools/targets.mjs: reading a curve's turns and level stretches, the violation of each kind of feature and its
// weight, the draft of a fit scoring 0 against that fit, and the target files in targets/ being well formed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import {
    curveTurns, levelRuns, draftTarget, scoreTarget, validateTarget, formatTarget, readTarget, targetIndex, KINDS,
    FLAT_TOL, TURN_RISE, TURN_MISSING,
} from '../tools/targets.mjs';
import { loadDataSets, defaultRegion, fitAt, KNOB_DEFAULTS } from '../tools/screen-knobs.mjs';
import { hashToState } from '../src/ui/urlstate.js';

const G = 101;
const grid = Float64Array.from({ length: G }, (_, j) => j / (G - 1));
const region = { grid, half: new Float64Array(G).fill(1) }; // half-width 1: violations read in units of y
const TOL = 1e-9;

/** A fit as fitAt reports it, from a curve and the middles of the fitter's bends. */
function fitOf(f, bendAt = []) {
    return { g: grid.map(f), bends: bendAt.length, bendAt, extremes: 0, inflections: 0, steps: 0 };
}

/** The score of a curve against features, as a reviewed target. */
function scoreOf(features, f, bendAt) {
    return scoreTarget({ id: 't', reviewed: true, features }, region, fitOf(f, bendAt));
}

// level at 0 up to 0.4, a straight rise of 2 to 0.6, level after
const step = x => 2 * Math.min(Math.max((x - 0.4) / 0.2, 0), 1);
const wave = x => Math.sin(2 * Math.PI * x);

test('curveTurns finds maxima and minima and ignores ripples below the tolerance', () => {
    const turns = curveTurns(grid.map(wave), 0.05);
    assert.deepEqual(turns.map(t => t.kind), ['max', 'min']);
    assert.ok(Math.abs(grid[turns[0].index] - 0.25) < 0.011);
    assert.ok(Math.abs(grid[turns[1].index] - 0.75) < 0.011);
    assert.deepEqual(curveTurns(grid.map(x => 0.01 * wave(x)), 0.05), []);
    assert.deepEqual(curveTurns(grid.map(step), 0.05), []);
});

test('levelRuns finds the level stretches of a step', () => {
    const runs = levelRuns(grid, grid.map(step), 1);
    assert.deepEqual(runs, [{ from: 0, to: 40 }, { from: 60, to: 100 }]);
    assert.deepEqual(levelRuns(grid, grid.map(x => x), 1), []);
});

test('each kind of feature is 0 when it holds and measures its violation when it does not', () => {
    const features = [
        { kind: 'flat', from: 0, to: 0.35 },
        { kind: 'up', from: 0.35, to: 0.65 },
        { kind: 'straight', from: 0.42, to: 0.58 },
        { kind: 'not-falling', from: 0, to: 1 },
        { kind: 'band', from: 0.7, to: 1, lo: 1.5, hi: 2.5 },
        { kind: 'bends', from: 0.3, to: 0.7, count: [1, 2] },
    ];
    assert.equal(scoreOf(features, step, [0.4, 0.6]).total, 0);

    // bends: 4 on the stretch against [1, 2] is 2 outside; one beyond the stretch is not counted
    const bends = scoreOf(features, step, [0.35, 0.4, 0.6, 0.65, 0.9]);
    assert.equal(bends.total, 2);
    assert.equal(bends.items.length, 1);

    // a ramp of slope 1: the flat stretch spans 0.35 and the band is missed by up to 0.8; it is up and straight
    const ramp = scoreOf(features, x => x, [0.5]);
    const by = (result, text) => result.items.find(item => item.statement.startsWith(text)).penalty;
    assert.ok(Math.abs(by(ramp, 'flat') - (0.35 - FLAT_TOL)) < TOL);
    assert.ok(Math.abs(by(ramp, 'band') - 0.8) < TOL);
    assert.equal(ramp.items.length, 2);

    // a level line does not go up, though it is not falling
    assert.deepEqual(scoreOf([features[1], features[3]], () => 2).items.map(item => item.penalty), [1]);

    // the wave falls 2 from its top: not-falling is off by that, less what makes a turn
    const falling = scoreOf([features[3]], wave);
    assert.ok(Math.abs(falling.total - (2 - TURN_RISE)) < 1e-3);
    // down over the wave's rising first quarter: it turns back by the whole rise of 1 and does not move down
    assert.ok(Math.abs(scoreOf([{ kind: 'down', from: 0, to: 0.25 }], wave).total - (1 - TURN_RISE + 1)) < TOL);

    // straight: the step's corner at 0.4 is 0.5 off the line from (0.3, 0) to (0.5, 1)
    const corner = scoreOf([{ kind: 'straight', from: 0.3, to: 0.5 }], step);
    assert.ok(Math.abs(corner.total - (0.5 - FLAT_TOL)) < TOL);

    // turns: the wave has its maximum at 0.25 and no minimum before 0.5
    assert.equal(scoreOf([{ kind: 'max', from: 0.2, to: 0.3 }], wave).total, 0);
    assert.equal(scoreOf([{ kind: 'min', from: 0.2, to: 0.3 }], wave).total, 1);
});

// Regression: the ozone fit at log ratio −2.3 has a bottom level from 1995 to 1997 to within 1e-10, and rounding
// put its lowest point at 1997, past the end of the stretch [1992.5, 1996.5], so the minimum counted as missing.
test('a level bottom that reaches into the stretch is a minimum there, wherever rounding puts its lowest point', () => {
    // falls to 0 at 0.4, level to 0.6 but for a drift of 1e-12 a grid step, then rises
    const g = grid.map((x, j) => Math.max(0.4 - x, x - 0.6, 0) - 1e-12 * j);
    const [turn] = curveTurns(g, TURN_RISE);
    assert.equal(turn.kind, 'min');
    assert.ok(grid[turn.index] > 0.55, 'the lowest point is past the stretch');
    const target = { id: 't', reviewed: true, features: [{ kind: 'min', from: 0.3, to: 0.55 }] };
    assert.equal(scoreTarget(target, region, { g }).total, 0);

    const [{ x, y }] = loadDataSets({ data: new Set(['ozone-annual']), seeds: [1] });
    const ozone = defaultRegion(x, y);
    const fit = fitAt(ozone, { ...KNOB_DEFAULTS, logRatio: -2.3 });
    const min = { id: 'ozone-annual', reviewed: true, features: [{ kind: 'min', from: 1992.5, to: 1996.5 }] };
    assert.equal(scoreTarget(min, ozone, fit).total, 0);
});

test('a minimum off the stretch costs what the fit climbs from it to the stretch, at most a missing one', () => {
    const valley = x => Math.abs(x - 0.5); // slope 1 to either side of its minimum at 0.5
    const miss = (from, to, f) => scoreOf([{ kind: 'min', from, to }], f);
    assert.equal(miss(0.45, 0.6, valley).total, 0);
    // 0.2 above the minimum at the stretch's nearer end, of which TURN_RISE is allowed
    assert.ok(Math.abs(miss(0.2, 0.3, valley).total - (0.2 - TURN_RISE)) < TOL);
    assert.ok(Math.abs(miss(0.6, 0.9, valley).total - (0.1 - TURN_RISE)) < TOL);
    assert.match(miss(0.2, 0.3, valley).items[0].statement, /nearest min is at 0\.5.*climbs 0\.20 half-widths/);
    // within TURN_RISE of the minimum: the bottom reaches the stretch
    assert.equal(miss(0.52, 0.7, valley).total, 0);
    // far off costs no more than having none; a curve that only rises has none
    assert.equal(miss(0, 0.2, x => 10 * valley(x)).total, TURN_MISSING);
    assert.equal(miss(0.2, 0.3, x => x).total, TURN_MISSING);
    assert.match(miss(0.2, 0.3, x => x).items[0].statement, /the fit has no min/);

    // minima at 0.2 (0.5) and 0.8 (0) with a top of 1 at 0.5 between them; the stretch [0.6, 0.7] is on the fall
    // to the second. From the first the fit climbs 0.5 over the top, though the stretch's near end is only 1/6
    // above it; from the second it climbs 1/3. The climb is measured on the way, so the answer is 1/3.
    const knots = [[0, 1], [0.2, 0.5], [0.5, 1], [0.8, 0], [1, 1]];
    const two = x => {
        const k = Math.max(knots.findIndex(([at]) => at >= x), 1);
        const [[x0, y0], [x1, y1]] = [knots[k - 1], knots[k]];
        return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    };
    assert.ok(Math.abs(miss(0.6, 0.7, two).total - (1 / 3 - TURN_RISE)) < 1e-9);
    // a maximum is the same upside down
    const top = scoreOf([{ kind: 'max', from: 0.2, to: 0.3 }], x => -valley(x));
    assert.ok(Math.abs(top.total - (0.2 - TURN_RISE)) < TOL);
    assert.match(top.items[0].statement, /falls 0\.20 half-widths/);
});

test('a bend count is left out, and said to be, for a fit that does not count bends', () => {
    const features = [{ kind: 'bends', from: 0, to: 1, count: [0, 0] }, { kind: 'flat', from: 0, to: 0.3 }];
    const result = scoreTarget({ id: 't', reviewed: true, features }, region, { g: grid.map(step) });
    assert.equal(result.total, 0);
    assert.equal(result.skipped, 1);
    assert.ok(Number.isNaN(result.penalties[0]));
    assert.equal(result.penalties[1], 0);
    assert.deepEqual(scoreOf(features, step, [0.4]).penalties, [1, 0]);
});

test('a feature\'s weight multiplies its violation, and a weight of 0 leaves it out', () => {
    const missing = { kind: 'min', from: 0.2, to: 0.3 };
    assert.equal(scoreOf([{ ...missing, weight: 5 }], wave).total, 5);
    assert.equal(scoreOf([{ ...missing, weight: 0.25 }], wave).total, 0.25);
    assert.equal(scoreOf([{ ...missing, weight: 0 }], wave).total, 0);
    const mixed = scoreOf([{ ...missing, weight: 5 }, { kind: 'flat', from: 0, to: 0.25, weight: 0.5 }], wave);
    assert.ok(Math.abs(mixed.total - (5 + 0.5 * (1 - FLAT_TOL))) < TOL);
});

test('a draft cuts the x range into stretches: level, rising or falling, and turns', () => {
    const kinds = f => draftTarget('step', region, fitOf(f)).features.map(feature => feature.kind);
    // level at 0, up to 2 by 0.3, level to 0.6, down to 1 by 0.7: the top's edge is no turn of its own
    assert.deepEqual(kinds(x => (x < 0.6 ? 2 * Math.min(Math.max((x - 0.2) / 0.1, 0), 1)
        : Math.max(2 - (x - 0.6) * 10, 1))), ['flat', 'up', 'flat', 'down', 'flat', 'bends']);
    // a spike of height 2 at 0.5 between two stretches at the same level
    assert.deepEqual(kinds(x => 2 * Math.max(1 - Math.abs(x - 0.5) / 0.1, 0)),
        ['flat', 'up', 'max', 'down', 'flat', 'bends']);
    assert.deepEqual(kinds(wave), ['up', 'max', 'down', 'min', 'up', 'bends']);
    // the bend count allows up to the fit's own and weighs less than the curve's features
    const drafted = draftTarget('step', region, fitOf(step, [0.4, 0.6]));
    const count = drafted.features.at(-1);
    assert.deepEqual(count.count, [0, 2]);
    assert.ok(count.weight < 1);
    assert.equal(scoreTarget(drafted, region, fitOf(step, [0.4, 0.6])).total, 0);
});

test('a draft\'s link opens its data set in the app', async () => {
    const source = async id => {
        const { state, rejected } = await hashToState(new URL(draftTarget(id, region, fitOf(step)).view).hash,
            { source: 'sine' });
        assert.deepEqual(rejected, []);
        return state.source;
    };
    assert.equal(await source('nile-flow'), 'example:nile-flow');
    assert.equal(await source('step'), 'step');
});

test('a malformed target is refused', () => {
    const bad = feature => () => validateTarget({ id: 'x', reviewed: false, features: [feature] }, 0, 1);
    assert.throws(bad({ kind: 'kink', from: 0, to: 1 }), /unknown kind/);
    assert.throws(bad({ kind: 'flat', from: 0.5, to: 0.2 }), /below/);
    assert.throws(bad({ kind: 'flat', from: 0.5, to: 1.2 }), /outside the data/);
    assert.throws(bad({ kind: 'flat', from: 0, to: 1, wieght: 2 }), /unknown field/);
    assert.throws(bad({ kind: 'flat', from: 0, to: 1, weight: -1 }), /weight/);
    assert.throws(bad({ kind: 'band', from: 0, to: 1, lo: 2, hi: 1 }), /lo/);
    assert.throws(bad({ kind: 'bends', from: 0, to: 1, count: [2, 1] }), /least, most/);
    assert.throws(() => validateTarget({ id: 'x', features: [] }, 0, 1), /reviewed/);
    assert.throws(() => validateTarget({ id: 'x', reviewed: true }, 0, 1), /features/);
});

test('the Nile\'s draft describes the fit at the defaults, scores 0 there and more at a far setting', () => {
    const [{ id, x, y }] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const nile = defaultRegion(x, y);
    const fit = fitAt(nile, KNOB_DEFAULTS);
    const target = draftTarget(id, nile, fit);
    assert.equal(target.reviewed, false);
    assert.deepEqual(target.features.map(f => f.kind), ['flat', 'down', 'flat', 'bends']);
    assert.ok(target.features[1].from > 1885 && target.features[1].to < 1910);
    assert.equal(scoreTarget(target, nile, fit).total, 0);
    assert.deepEqual(JSON.parse(formatTarget(target)), target);
    // far less ambition follows the center: more bends and no level stretches
    assert.ok(scoreTarget(target, nile, fitAt(nile, { ...KNOB_DEFAULTS, logRatio: -4 })).total > 1);
});

test('every file in targets/ is a well-formed target of a data set', () => {
    const range = new Map(loadDataSets({ data: null, seeds: [1] }).map(d => [d.id, [d.x[0], d.x[d.x.length - 1]]]));
    const dir = new URL('../targets/', import.meta.url);
    const files = readdirSync(dir).filter(name => name.endsWith('.json') && name !== 'index.json');
    assert.ok(files.length > 0);
    // the app reads the index to know which targets it may ask for
    assert.equal(readFileSync(new URL('index.json', dir), 'utf8'), targetIndex(),
        'targets/index.json is out of date: run npm run targets:draft');
    for (const name of files) {
        const target = JSON.parse(readFileSync(new URL(name, dir), 'utf8'));
        assert.equal(`${target.id}.json`, name);
        assert.ok(range.has(target.id), `${name}: no data set ${target.id}`);
        // x is sorted by readDataset and simulate; the grid spans the same range
        validateTarget(target, ...range.get(target.id));
        assert.deepEqual(readTarget(target.id), target);
        for (const f of target.features)
            assert.ok(KINDS.includes(f.kind));
    }
});
