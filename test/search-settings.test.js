// tools/search-settings.mjs: the coordinate search on synthetic objectives (it reaches a separable optimum, stays
// put on a plateau, breaks ties toward where it is, scores each setting once, says when it was stopped), and one
// run on a real target.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    searchGrid, appLink, searchTables, csvText, writeTables, SEARCH_GAIN, LINKED_KNOBS,
} from '../tools/search-settings.mjs';
import {
    prepareTargets, scoreSettings, draftTarget, parseSettings, formatSettings, weighedScore, DRAFT_KNOBS,
    inertNote,
} from '../tools/targets.mjs';
import { KNOB_DEFAULTS, KNOB_VALUES, fitAt, knobApplies, settingKey } from '../tools/screen-knobs.mjs';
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

test('a knob that is a name is one step from every other name, in the order given', () => {
    const grids = { kind: ['plain', 'round', 'sharp'], a: GRIDS.a };
    const cost = { plain: 0.5, round: 0.2, sharp: 0.2 };
    const result = searchGrid(k => cost[k.kind] + Math.abs(k.a - 1) / 10, { kind: 'plain', a: 0 }, grids);
    // round and sharp are as good and as near: the first in the grid's order; names are not sorted
    assert.deepEqual(result.knobs, { kind: 'round', a: 1 });
    assert.deepEqual(result.profile.kind.map(cell => cell.value), ['plain', 'round', 'sharp']);
    // a knob of names has no end of its grid
    assert.deepEqual(result.edges, []);
    // a start off the grid is kept in front of nothing: it is added after the grid's names
    const off = searchGrid(() => 0, { kind: 'odd', a: 0 }, grids);
    assert.deepEqual(off.profile.kind.map(cell => cell.value), ['plain', 'round', 'sharp', 'odd']);
});

test('a knob that does not act at a setting is not moved there, and two such settings are scored once', () => {
    // b acts only when kind is round; the objective would reward moving it all the same
    const calls = [];
    const objective = k => {
        calls.push(`${k.kind},${k.a},${k.b}`);
        return (k.kind === 'round' ? 0.2 : 0.5) + Math.abs(k.a - 1) / 10 - k.b / 100;
    };
    const applies = (knob, k) => knob !== 'b' || k.kind === 'round';
    const keyOf = k => `${k.kind},${k.a},${applies('b', k) ? k.b : 0}`;
    const grids = { kind: ['plain', 'round'], a: GRIDS.a, b: GRIDS.b };
    const stay = searchGrid(objective, { kind: 'plain', a: 1, b: 0 }, { a: GRIDS.a, b: GRIDS.b }, { applies, keyOf });
    assert.deepEqual(stay.knobs, { kind: 'plain', a: 1, b: 0 });
    assert.deepEqual(stay.profile.b, [{ value: 0, score: 0.5, with: {} }]);
    assert.ok(!stay.edges.includes('b'));
    calls.length = 0;
    // once kind is round, b acts and is moved
    const moved = searchGrid(objective, { kind: 'plain', a: 1, b: 0 }, grids, { applies, keyOf });
    assert.deepEqual(moved.knobs, { kind: 'round', a: 1, b: 2 });
    assert.deepEqual(moved.moves.map(m => m.knob), ['kind', 'b']);
    assert.equal(new Set(calls).size, calls.length);
    assert.equal(calls.filter(call => call.startsWith('plain')).every(call => call.endsWith(',0')), true);
});

test('a knob moved together with another counts by the best of the other\'s values', () => {
    // each kind has its own best a, far from the other's: at the start's a, sharp looks worse than plain
    const bestA = { plain: 0, sharp: 4 };
    const objective = k => (k.kind === 'sharp' ? 0.1 : 0.3) + Math.abs(k.a - bestA[k.kind]) / 10;
    const grids = { kind: ['plain', 'sharp'], a: GRIDS.a };
    const start = { kind: 'plain', a: 0 };
    // regression: moved alone, sharp at a = 0 scores 0.5 against 0.3 and is never reached
    const alone = searchGrid(objective, start, grids);
    assert.deepEqual(alone.knobs, start);
    const together = searchGrid(objective, start, grids, { linked: { kind: ['a'] } });
    assert.deepEqual(together.knobs, { kind: 'sharp', a: 4 });
    assert.deepEqual(together.moves.map(m => [m.knob, m.from, m.to, m.with]), [['kind', 'plain', 'sharp', { a: 4 }]]);
    assert.ok(Math.abs(together.score - 0.1) < 1e-12);
    // the profile at the result says what plain would score at its own best a
    const plain = together.profile.kind.find(cell => cell.value === 'plain');
    assert.deepEqual([plain.with, plain.score], [{ a: 0 }, 0.3]);
    // a linked knob that is not moved, or does not act at the value tried, is left alone
    const held = searchGrid(objective, start, { kind: grids.kind }, { linked: { kind: ['a'] } });
    assert.deepEqual(held.knobs, start);
    const inert = searchGrid(objective, start, grids, { linked: { kind: ['a'] },
        applies: (knob, k) => knob !== 'a' || k.kind === 'plain' });
    assert.deepEqual(inert.knobs, start);
});

test('knobs on a ridge are moved together, links chain, and the penalty is tried at each q with each logRatio', () => {
    // a ridge along a + b = 4, lowest at a = 3: a step in either knob alone leaves the ridge and scores worse
    const objective = k => Math.abs(k.a + k.b - 4) + Math.abs(k.a - 3) / 10;
    const grids = { a: GRIDS.a, b: [0, 1, 2, 3, 4] };
    const start = { a: 1, b: 3 };
    // regression: moved alone, neither knob leaves the start
    assert.deepEqual(searchGrid(objective, start, grids).knobs, start);
    const together = searchGrid(objective, start, grids, { linked: { a: ['b'] } });
    assert.deepEqual(together.knobs, { a: 3, b: 1 });
    assert.deepEqual(together.moves.map(m => [m.knob, m.from, m.to, m.with]), [['a', 1, 3, { b: 1 }]]);
    // the profile at the result has each other a at its own best b
    assert.deepEqual(together.profile.a.map(cell => cell.with), [{ b: 4 }, { b: 3 }, { b: 2 }, {}, { b: 0 }]);

    // links chain: kind sharp is best at c = 30, and there only at a = 4; c is linked from kind, and a from c
    const chained = k => (k.kind === 'sharp' ? 0.1 + Math.abs(k.c - 30) / 10 + Math.abs(k.a - (k.c === 30 ? 4 : 0)) / 10
        : 0.3 + k.a / 10);
    const three = { kind: ['plain', 'sharp'], a: GRIDS.a, c: GRIDS.c };
    const from = { kind: 'plain', a: 0, c: 10 };
    // regression: with c linked from kind but a not from c, sharp reads 0.5 at best (c = 30 with a = 0) and loses
    assert.deepEqual(searchGrid(chained, from, three, { linked: { kind: ['a', 'c'] } }).knobs, from);
    const chain = searchGrid(chained, from, three, { linked: { kind: ['a', 'c'], c: ['a'] } });
    assert.deepEqual(chain.knobs, { kind: 'sharp', a: 4, c: 30 });
    assert.deepEqual(chain.moves.map(m => [m.knob, m.to, m.with]), [['kind', 'sharp', { c: 30, a: 4 }]]);
    // links that point at each other end where they began
    const loop = searchGrid(chained, from, three, { linked: { kind: ['c'], c: ['a'], a: ['c'] } });
    assert.deepEqual(loop.knobs, { kind: 'sharp', a: 4, c: 30 });

    // the tool's own links: the settings a search scores from a start, on an objective that only records them
    assert.deepEqual([LINKED_KNOBS.q, LINKED_KNOBS.penalty],
        [['logRatio'], ['logRatio', 'q', 'fitScale', 'pieceRatio']]);
    const before = { penalty: ['logRatio'], lambdaMode: LINKED_KNOBS.lambdaMode };
    const scored = (from, linked) => {
        const keys = new Set();
        const record = knobs => {
            keys.add(settingKey(knobs));
            return 1;
        };
        searchGrid(record, from, KNOB_VALUES, { applies: knobApplies, linked, keyOf: settingKey });
        return keys;
    };
    // under shaped bends q does not act and is not moved; the power penalty is tried from there at every other q
    // with every logRatio, leveled differences at every other feature scale of the fit (their ambition: a/ε
    // does not act under them, so the link to it alone tried them at the one scale), flat and sloped pieces at
    // every other a/ε of theirs, and nothing else is new
    const others = KNOB_VALUES.q.length - 1;
    const scales = KNOB_VALUES.fitScale.length - 1;
    const ratios = KNOB_VALUES.pieceRatio.length - 1;
    const shaped = { ...KNOB_DEFAULTS, penalty: 'shaped' };
    const fromShaped = [...scored(shaped, LINKED_KNOBS)].filter(key => !scored(shaped, before).has(key));
    assert.equal(fromShaped.length, others * KNOB_VALUES.logRatio.length + scales + ratios);
    const powerOnly = key => !key.includes(`,q=${KNOB_DEFAULTS.q},`) && key.includes('penalty=power');
    const leveledOnly = key => !key.includes(`fitScale=${KNOB_DEFAULTS.fitScale},`) && key.includes('penalty=leveled')
        && key.includes(`,logRatio=${KNOB_DEFAULTS.logRatio},`);
    const piecesOnly = key => !key.includes(`pieceRatio=${KNOB_DEFAULTS.pieceRatio},`)
        && key.includes('penalty=pieces');
    assert.ok(fromShaped.every(key => powerOnly(key) || leveledOnly(key) || piecesOnly(key)), fromShaped[0]);
    assert.equal(fromShaped.filter(piecesOnly).length, ratios);
    assert.equal(fromShaped.filter(leveledOnly).length, scales);
    assert.equal([...scored(shaped, before)].filter(key => key.includes('penalty=leveled')).length, 1);
    assert.equal([...scored(shaped, before)].every(key => scored(shaped, LINKED_KNOBS).has(key)), true);
    // from the defaults, which are leveled differences (2026-12-07): the fit's feature scale is their own knob
    // and is moved as any other; shaped bends are tried at every logRatio by the link to it alone, and the power
    // penalty beyond that at every other q with every logRatio, and flat and sloped pieces at every other a/ε of
    // theirs
    const fromDefaults = [...scored(KNOB_DEFAULTS, LINKED_KNOBS)].filter(key => !scored(KNOB_DEFAULTS, before).has(key));
    assert.equal(KNOB_DEFAULTS.penalty, 'leveled');
    assert.equal(fromDefaults.length, others * KNOB_VALUES.logRatio.length + ratios);
    assert.ok(fromDefaults.every(key => powerOnly(key) || piecesOnly(key)), fromDefaults[0]);
    assert.equal([...scored(KNOB_DEFAULTS, before)].filter(key => key.includes('penalty=shaped')).length,
        KNOB_VALUES.logRatio.length);
    // under the power penalty every other q is scored at every logRatio beside the present one, and leveled
    // differences at their other feature scales again
    const power = { ...KNOB_DEFAULTS, penalty: 'power' };
    const more = [...scored(power, LINKED_KNOBS)].filter(key => !scored(power, before).has(key));
    assert.equal(more.length, others * (KNOB_VALUES.logRatio.length - 1) + scales + ratios);
    assert.ok(more.every(key => powerOnly(key) || leveledOnly(key) || piecesOnly(key)), more[0]);
});

test('settings are written as --set reads them, Infinity included; a link carries what the app takes', async () => {
    const knobs = { ...KNOB_DEFAULTS, logRatio: -2.5, flat: 0.3, roundingLimit: Infinity };
    assert.equal(formatSettings(knobs), 'logRatio=-2.5,flat=0.3,roundingLimit=Infinity');
    assert.deepEqual({ ...KNOB_DEFAULTS, ...parseSettings(formatSettings(knobs)) }, knobs);
    assert.equal(formatSettings(KNOB_DEFAULTS), '');
    assert.throws(() => parseSettings('flat=lots'), /flat is a number/);
    assert.throws(() => parseSettings('flatness=1'), /name=value/);
    // a knob that is a name takes one of its grid's
    const named = { ...KNOB_DEFAULTS, penalty: 'power', q: 0.5, lambdaMode: 'gcv', undersmooth: 1 / 16, alpha: 0.95 };
    assert.equal(formatSettings(named), 'penalty=power,q=0.5,alpha=0.95,lambdaMode=gcv,undersmooth=0.0625');
    assert.deepEqual({ ...KNOB_DEFAULTS, ...parseSettings(formatSettings(named)) }, named);
    assert.throws(() => parseSettings('penalty=cubic'), /penalty is one of shaped, sparse, power, quadratic/);
    assert.throws(() => parseSettings('lambdaMode=given'), /lambdaMode is one of/);
    // a knob named where it does not act is said to be so: since the default penalty is leveled differences,
    // shaped bends' knobs named without their penalty would score the defaults without a word
    assert.match(inertNote(parseSettings('bendLength=0.05,logRatio=-3')),
        /^bendLength, logRatio do not act at this setting \(penalty leveled, region band, lambdaMode scale\)/);
    // a region's own knob named without its region, and a choice of λ under Aₙ
    assert.match(inertNote(parseSettings('bootWeights=dirichlet')), /^bootWeights does not act .*region band/);
    assert.match(inertNote(parseSettings('region=boot,covariance=sandwich')), /^covariance does not act .*region boot/);
    assert.match(inertNote(parseSettings('region=An,lambdaMode=gcv,undersmooth=1')),
        /^lambdaMode, undersmooth do not act at this setting \(penalty leveled, region An, lambdaMode gcv\)/);
    assert.equal(inertNote(parseSettings('covariance=sandwich,diff=3')), '');
    assert.equal(inertNote(parseSettings('region=boot,bootWeights=dirichlet,featureScale=0.08')), '');
    assert.match(inertNote(parseSettings('q=0.5')), /^q does not act/);
    assert.equal(inertNote(parseSettings('penalty=shaped,bendLength=0.05,logRatio=-3')), '');
    assert.equal(inertNote(parseSettings('fitScale=0.2,leveling=0.5')), '');
    assert.equal(inertNote({}), '');
    // leveled differences were tapered differences until 2026-12-07: a setting written then is refused by name,
    // not scored as something else
    assert.throws(() => parseSettings('penalty=tapered'), /penalty is one of .*leveled/);
    assert.throws(() => parseSettings('penalty=leveled,taperInner=0.5'), /taperInner=0\.5: name=value/);
    // and the link carries them as the app reads them, the undersmoothing by its divisor
    const namedLink = await hashToState(new URL(appLink(named).url).hash, { source: 'sine' });
    assert.deepEqual(namedLink.rejected, []);
    assert.deepEqual([namedLink.state.penalty, namedLink.state.q, namedLink.state.lambdaMode,
        namedLink.state.undersmooth, namedLink.state.alpha], ['power', 0.5, 'gcv', 1 / 16, 0.95]);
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
            if (value !== KNOB_DEFAULTS[knob])
                assert.equal(read.state[knob], value, `${knob} = ${value}`);
        }
    }
});

test('a weight on the bending share moves a search toward the settings that bend less', () => {
    // the score is lowest at a = 2 and the bending share grows with a
    const scoresAt = knobs => ({ reviewed: { mean: 0.1 * Math.abs(knobs.a - 2) },
        bending: { reviewed: 0.1 * knobs.a } });
    const search = weight => searchGrid(knobs => weighedScore(scoresAt(knobs), weight), START, { a: GRIDS.a });
    assert.equal(search(0).knobs.a, 2);
    assert.equal(search(0).score, 0);
    // at weight 0.5 the bending costs half of what the score gains on the way to 2, and the search still goes
    assert.equal(search(0.5).knobs.a, 2);
    assert.ok(Math.abs(search(0.5).score - 0.1) < 1e-12);
    // at weight 2 it costs twice the gain: the start, which bends least, is kept
    assert.equal(search(2).knobs.a, 0);
    assert.ok(Math.abs(search(2).score - 0.2) < 1e-12);
});

test('a search on a real target does not end worse than it starts, and its score is the one scored again', () => {
    const { sets } = prepareTargets({ data: new Set(['nile-flow']), seeds: [1] });
    // A draft of the Nile made here from the fit where drafts are made (shaped bends at the defaults,
    // DRAFT_KNOBS), taken as reviewed for the test: it scores 0 there, so start away from it, along a knob of
    // shaped bends. Not the file's target, which is a judgment the defaults need not meet.
    const nile = sets.map(set => {
        const [{ region }] = set.runs;
        return { ...set, target: { ...draftTarget(set.id, region, fitAt(region, DRAFT_KNOBS)), reviewed: true } };
    });
    const objective = knobs => scoreSettings(nile, knobs).reviewed.mean;
    const start = { ...DRAFT_KNOBS, logRatio: -3 };
    const result = searchGrid(objective, start, { logRatio: KNOB_VALUES.logRatio });
    assert.ok(result.startScore > 0);
    assert.ok(result.score < result.startScore);
    assert.equal(result.converged, true);
    assert.equal(objective(result.knobs), result.score);
    // the draft's own setting scores 0 on it, and the search must do as well
    assert.equal(result.score, 0);
});

test('CSV text quotes what needs it and leaves what is not a number empty', () => {
    const rows = [{ a: 1.5, b: 'moves 0.85 half-widths, turns back 0.00', c: NaN },
        { a: 'said "no"', b: undefined, c: null }, { a: 0, b: 'two\nlines', c: -2 }];
    assert.equal(csvText(['a', 'b', 'c'], rows),
        'a,b,c\n1.5,"moves 0.85 half-widths, turns back 0.00",\n"said ""no""",,\n0,"two\nlines",-2\n');
    // a column the rows do not have is empty, and one not asked for is left out
    assert.equal(csvText(['c', 'd'], rows), 'c,d\n,\n,\n-2,\n');
});

test('a search\'s tables hold the report\'s numbers and every feature at the defaults and at the result', () => {
    const { sets } = prepareTargets({ data: new Set(['nile-flow', 'step']), seeds: [1, 2] });
    const drafted = sets.map(set => {
        const [{ region }] = set.runs;
        return { ...set, target: { ...draftTarget(set.id, region, fitAt(region, DRAFT_KNOBS)), reviewed: true } };
    });
    const scored = [];
    const objective = knobs => {
        const scores = scoreSettings(drafted, knobs);
        scored.push({ knobs: { ...knobs }, scores });
        return scores.reviewed.mean;
    };
    // From a start away from the drafts' setting, over two knobs of shaped bends, one of them with Infinity on its grid. The screen's
    // grids have no such value (a rounding limit of Infinity was dropped), but --set can still start a search
    // at one, so the tables must hold it
    assert.ok(Object.values(KNOB_VALUES).every(values => values.every(v => typeof v === 'string'
        || Number.isFinite(v))));
    const start = { ...DRAFT_KNOBS, logRatio: -3 };
    const limits = [...KNOB_VALUES.roundingLimit, Infinity];
    const result = searchGrid(objective, start, { logRatio: KNOB_VALUES.logRatio, roundingLimit: limits });
    const atResult = scoreSettings(drafted, result.knobs);
    // "the defaults" of the tables are here the drafts' own setting, where each draft scores 0
    const atDefaults = scoreSettings(drafted, DRAFT_KNOBS);
    // without the settings scored there is no table of them
    assert.deepEqual(Object.keys(searchTables(result, drafted, atResult, atDefaults)),
        ['moves', 'knobs', 'profile', 'data-sets', 'runs', 'features']);
    const tables = searchTables(result, drafted, atResult, atDefaults, scored);
    assert.deepEqual(Object.keys(tables), ['moves', 'knobs', 'profile', 'data-sets', 'runs', 'features', 'settings']);
    for (const { columns, rows } of Object.values(tables)) {
        for (const row of rows)
            assert.deepEqual(Object.keys(row).filter(key => !columns.includes(key)), []);
    }

    // the search: its start, its moves in order, and the last score is the result's
    assert.equal(tables.moves.rows.length, result.moves.length + 1);
    assert.deepEqual([tables.moves.rows[0].step, tables.moves.rows[0].score], [0, result.startScore]);
    assert.equal(tables.moves.rows.at(-1).score, result.score);
    assert.deepEqual(tables.knobs.rows.map(row => row.knob), Object.keys(KNOB_DEFAULTS));
    assert.deepEqual(tables.knobs.rows.filter(row => row.moved).map(row => row.knob), ['logRatio', 'roundingLimit']);
    assert.equal(tables.knobs.rows.find(row => row.knob === 'logRatio').result, result.knobs.logRatio);
    assert.equal(tables.profile.rows.length, KNOB_VALUES.logRatio.length + limits.length);
    assert.equal(tables.profile.rows.filter(row => row.at_result).length, 2);
    // Infinity keeps its name and leaves the numeric column empty, so that the column stays numeric
    const unlimited = tables.profile.rows.find(row => row.value_label === 'Infinity');
    assert.deepEqual([unlimited.knob, unlimited.value], ['roundingLimit', '']);
    assert.ok(tables.profile.rows.every(row => row.value === '' || typeof row.value === 'number'));

    // the scores: a data set's is the mean of its runs', and the mean over the data sets is the search's score
    const [nile, signal] = tables['data-sets'].rows;
    assert.deepEqual([nile.data_set, nile.kind, nile.seeds], ['nile-flow', 'example', 1]);
    assert.deepEqual([signal.data_set, signal.kind, signal.seeds], ['step', 'signal', 2]);
    assert.ok(Math.abs((nile.score_result + signal.score_result) / 2 - result.score) < 1e-12);
    assert.deepEqual(tables.runs.rows.map(row => [row.data_set, row.seed]),
        [['nile-flow', ''], ['step', '1'], ['step', '2']]);
    const stepRuns = tables.runs.rows.filter(row => row.data_set === 'step');
    assert.ok(Math.abs((stepRuns[0].score_result + stepRuns[1].score_result) / 2 - signal.score_result) < 1e-12);
    // the drafts describe seed 1 at their own setting
    assert.deepEqual([tables.runs.rows[0].score_defaults, stepRuns[0].score_defaults], [0, 0]);
    assert.deepEqual([stepRuns[0].violated_defaults, stepRuns[0].failed_defaults], [0, 0]);
    assert.equal(typeof stepRuns[0].bends_result, 'number');
    // the bending shares beside the scores: a run's, a data set's mean of them, and a setting's mean over the
    // data sets, which with the setting's score gives what a search with a bending weight minimizes
    assert.ok(stepRuns.every(run => run.bending_share_result > 0 && run.bending_share_defaults > 0));
    assert.ok(Math.abs((stepRuns[0].bending_share_result + stepRuns[1].bending_share_result) / 2
        - signal.bending_result) < 1e-12);
    assert.ok(Math.abs(nile.bending_defaults - atDefaults.rows[0].bending) < 1e-12);
    for (const { scores } of scored) {
        const rows = tables.settings.rows.filter(row => row.setting === scored.findIndex(s => s.scores === scores) + 1);
        assert.ok(rows.every(row => row.setting_bending === scores.bending.reviewed));
        assert.ok(rows.every(row => row.bending_share === row.bending_fit / Math.max(row.bending_phase1, 1)));
        assert.equal(weighedScore(scores, 0.3), rows[0].setting_score + 0.3 * rows[0].setting_bending);
    }

    // every feature of every run, violated or not; a run's score is the root mean square of its features'
    // capped violations by weight, each the penalty over the weight
    const count = drafted.reduce((a, set) => a + set.target.features.length * set.runs.length, 0);
    assert.equal(tables.features.rows.length, count);
    assert.ok(tables.features.rows.every(row => row.scale === 1));
    for (const run of tables.runs.rows) {
        const rows = tables.features.rows.filter(row => row.data_set === run.data_set && row.seed === run.seed);
        const weight = rows.reduce((a, row) => a + row.weight, 0);
        for (const at of ['defaults', 'result']) {
            const squares = rows.reduce((a, row) => a + row[`penalty_${at}`] ** 2 / row.weight, 0);
            assert.ok(Math.abs(Math.sqrt(squares / weight) - run[`score_${at}`]) < 1e-12,
                `${run.data_set} ${run.seed} ${at}`);
            assert.ok(rows.every(row => row[`reading_${at}`].length > 0));
        }
        assert.ok(rows.every(row => row.length_share > 0 && row.length_share <= 1));
    }
    const bends = tables.features.rows.find(row => row.feature_kind === 'bends');
    assert.deepEqual([bends.count_least, bends.lo, bends.area_from], [0, undefined, undefined]);

    // every setting the search scored, a row per data set and seed, with the knobs' values there
    const settings = tables.settings.rows;
    assert.equal(scored.length, result.evaluations);
    assert.equal(settings.length, result.evaluations * tables.runs.rows.length);
    assert.deepEqual(tables.settings.columns.filter(column => column in KNOB_DEFAULTS), Object.keys(KNOB_DEFAULTS));
    assert.ok(tables.settings.columns.includes('roundingLimit_label'));
    assert.ok(!tables.settings.columns.includes('logRatio_label'));
    // the start is the first, and differs from nothing but itself; the result is among them, once
    const first = settings.filter(row => row.setting === 1);
    assert.deepEqual(first.map(row => [row.data_set, row.seed]), [['nile-flow', ''], ['step', '1'], ['step', '2']]);
    assert.ok(first.every(row => row.is_start === 1 && row.differs_from_start === '' && row.logRatio === -3
        && row.setting_score === result.startScore));
    const last = settings.filter(row => row.is_result === 1);
    assert.equal(last.length, tables.runs.rows.length);
    assert.ok(last.every(row => row.differs_from_result === '' && row.logRatio === result.knobs.logRatio
        && row.setting_score === result.score));
    assert.deepEqual(last.map(row => row.score), tables.runs.rows.map(row => row.score_result));
    assert.deepEqual(last.map(row => row.bends), tables.runs.rows.map(row => row.bends_result));
    // a setting's score is the mean over the data sets of their means over the seeds
    for (const k of new Set(settings.map(row => row.setting))) {
        const rows = settings.filter(row => row.setting === k);
        const step = rows.filter(row => row.data_set === 'step');
        const mean = (rows[0].score + (step[0].score + step[1].score) / 2) / 2;
        assert.ok(Math.abs(mean - rows[0].setting_score) < 1e-12, `setting ${k}`);
    }
    // a knob's profile at the result: the settings that differ from it in that knob only, one per other value
    const along = knob => new Set(settings.filter(row => row.differs_from_result === knob).map(row => row.setting));
    assert.equal(along('logRatio').size, KNOB_VALUES.logRatio.length - 1);
    assert.equal(along('roundingLimit').size, limits.length - 1);
    // Infinity keeps its name beside an empty number
    const freed = settings.find(row => row.roundingLimit_label === 'Infinity');
    assert.equal(freed.roundingLimit, '');
    assert.ok(settings.every(row => row.roundingLimit === '' || typeof row.roundingLimit === 'number'));

    // written one file a table, each with its header and a line per row
    const dir = mkdtempSync(join(tmpdir(), 'lafspline-tables-'));
    try {
        const written = writeTables(join(dir, 'new', 'folder'), tables);
        assert.deepEqual(readdirSync(join(dir, 'new', 'folder')).sort(),
            ['data-sets.csv', 'features.csv', 'knobs.csv', 'moves.csv', 'profile.csv', 'runs.csv', 'settings.csv']);
        for (const { file, rows } of written) {
            const name = file.slice(file.lastIndexOf('/') + 1, -'.csv'.length);
            const text = readFileSync(file, 'utf8');
            assert.equal(text, csvText(tables[name].columns, tables[name].rows));
            assert.equal(text.split('\n')[0], tables[name].columns.join(','));
            assert.equal(rows, tables[name].rows.length);
        }
    }
    finally {
        rmSync(dir, { recursive: true });
    }
});
