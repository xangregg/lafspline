// tools/targets.mjs: reading a curve's turns and level stretches, the violation of each kind of feature and its
// weight, the draft of a fit scoring 0 against that fit, and the target files in targets/ being well formed.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
    curveTurns, levelRuns, draftTarget, scoreTarget, combineScores, validateTarget, formatTarget, readTarget,
    targetIndex, prepareTargets, scoreSettings, regionFor, loadLocalDataSets, targetUrl, bowOf, bendingOf, sharpestOf,
    directionAt, frameHeight, localHalf, outsideOf, offHull, bendingShare, weighedScore, parseBendingWeight, KINDS,
    VIOLATION_CAP, FLAT_TOL, HULL_TOL, STRAIGHT_TOL, STRAIGHT_MISS, STRAIGHT_FLOOR, TURN_RISE, SHARP_WINDOW, SHARP_COST,
    BOW_SPAN_FLOOR, bowSpan, BENDING_FLOOR,
    BENDING_WEIGHT, DRAFT_KNOBS,
    wantsLocalData, parseArgs, yardstickRegion,
} from '../tools/targets.mjs';
import { parseArgs as searchArgs } from '../tools/search-settings.mjs';
import { parseArgs as exploreArgs } from '../tools/explore-settings.mjs';
import { loadDataSets, defaultRegion, regionAt, isYardstick, fitAt, KNOB_DEFAULTS } from '../tools/screen-knobs.mjs';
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
function scoreOf(features, f, bendAt, height) {
    return scoreTarget({ id: 't', reviewed: true, features }, region, fitOf(f, bendAt), height);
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

    // bends: 4 on the stretch against [1, 2] is 2 over, at 1/3 each; one beyond the stretch is not counted
    const bends = scoreOf(features, step, [0.35, 0.4, 0.6, 0.65, 0.9]);
    assert.ok(Math.abs(bends.violations[5] - 2 / 3) < TOL);
    assert.equal(bends.items.length, 1);

    // a ramp of slope 1: the flat stretch spans 0.35 and the band is missed by 0.8 at its start and 0.5 at its
    // end, 0.65 on average; it is up and straight
    const ramp = scoreOf(features, x => x, [0.5]);
    const by = (result, text) => result.items.find(item => item.statement.startsWith(text)).penalty;
    assert.ok(Math.abs(by(ramp, 'flat') - (0.35 - FLAT_TOL)) < TOL);
    assert.ok(Math.abs(by(ramp, 'band') - 0.65) < TOL);
    assert.equal(ramp.items.length, 2);

    // a level line does not go up, though it is not falling
    assert.deepEqual(scoreOf([features[1], features[3]], () => 2).items.map(item => item.penalty), [1]);

    // the wave falls 2 from its top: not-falling is off by that, less what makes a turn
    const falling = scoreOf([features[3]], wave);
    assert.ok(Math.abs(falling.violations[0] - (2 - TURN_RISE)) < 1e-3);
    // down over the wave's rising first quarter: it turns back by the whole rise of 1 and does not move down
    assert.ok(Math.abs(scoreOf([{ kind: 'down', from: 0, to: 0.25 }], wave).violations[0] - (1 - TURN_RISE + 1))
        < TOL);

    // straight: the step's corner at 0.4 is 0.5 off the line from (0.3, 0) to (0.5, 1), half its rise: a miss
    const corner = scoreOf([{ kind: 'straight', from: 0.3, to: 0.5 }], step);
    assert.ok(Math.abs(corner.violations[0] - (0.5 - STRAIGHT_TOL) / STRAIGHT_MISS) < TOL);
    assert.equal(corner.total, VIOLATION_CAP);

    // the wave's highest is at 0.25; its lowest, at 0.75, is far from the stretch
    assert.equal(scoreOf([{ kind: 'max', from: 0.2, to: 0.3 }], wave).total, 0);
    assert.ok(scoreOf([{ kind: 'min', from: 0.2, to: 0.3 }], wave).total > 0.5);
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
    const fit = fitAt(ozone, { ...KNOB_DEFAULTS, logRatio: -2.3 }, { data: { x, y } });
    const min = { id: 'ozone-annual', reviewed: true, features: [{ kind: 'min', from: 1992.5, to: 1996.5 }] };
    assert.equal(scoreTarget(min, ozone, fit).total, 0);
});

test('a min is the fit\'s lowest over its area: 0 on the stretch, else its distance as a share of the way out', () => {
    const valley = x => Math.abs(x - 0.5); // slope 1 to either side of its lowest at 0.5
    const min = (from, to, area, f) => scoreOf([{ kind: 'min', from, to, area }], f);
    assert.equal(min(0.45, 0.6, [0.2, 0.9], valley).total, 0);
    // the bottom (within TURN_RISE of the lowest) is [0.45, 0.55]: 0.15 past the stretch [0.2, 0.3], of the 0.5
    // from the stretch to the area's end at 0.8
    const off = min(0.2, 0.3, [0.1, 0.8], valley);
    assert.ok(Math.abs(off.total - (0.2 - TURN_RISE) / 0.5) < TOL);
    assert.match(off.items[0].statement, /lowest over \[0\.1, 0\.8\] is at 0\.45, 0\.15 off the stretch/);
    // the same fit and stretch in a narrower area: the same distance is more of the way out
    assert.ok(Math.abs(min(0.2, 0.3, [0.1, 0.6], valley).total - (0.2 - TURN_RISE) / 0.3) < TOL);
    // before the stretch: 0.05 of the 0.3 back to the area's start
    assert.ok(Math.abs(min(0.6, 0.9, [0.3, 1], valley).total - (0.1 - TURN_RISE) / 0.3) < TOL);
    // an area that leaves the valley's lowest out: the lowest there is at the area's end, all the way out
    assert.ok(Math.abs(min(0.1, 0.2, [0, 0.4], valley).total - (0.2 - TURN_RISE) / 0.2) < TOL);
    // without an area, the whole x range
    assert.ok(Math.abs(min(0.2, 0.3, undefined, valley).total - (0.2 - TURN_RISE) / 0.7) < TOL);

    // a fall that ends level is a minimum where it is level; a fit that falls right through the area has its
    // lowest at the area's end
    const landing = x => Math.max(0.5 - x, 0);
    assert.equal(min(0.45, 0.6, [0.2, 0.9], landing).total, 0);
    assert.equal(min(0.6, 0.7, [0.2, 0.9], landing).total, 0);
    assert.ok(Math.abs(min(0.2, 0.3, [0, 0.9], landing).total - (0.2 - TURN_RISE) / 0.6) < TOL);
    const through = min(0.4, 0.5, [0.2, 0.9], x => -10 * x);
    assert.ok(through.total > 0.98 && through.total <= 1);

    // a narrow stretch between two grid points still holds the lowest
    assert.equal(min(0.502, 0.507, [0.2, 0.9], valley).total, 0);

    // a max is the same upside down
    const top = scoreOf([{ kind: 'max', from: 0.2, to: 0.3, area: [0.1, 0.8] }], x => -valley(x));
    assert.ok(Math.abs(top.total - (0.2 - TURN_RISE) / 0.5) < TOL);
    assert.match(top.items[0].statement, /highest over/);
});

test('a bow is the average second derivative over the stretch, as the height of a parabola\'s bow', () => {
    const bow = (f, from, to) => bowOf(grid, grid.map(f), from, to, 1);
    // y = 4x²: second derivative 8 everywhere, so a stretch of length L bows L² and the rate is 8
    const parabola = x => 4 * x * x;
    assert.ok(Math.abs(bow(parabola, 0.2, 0.7).bow - 0.25) < TOL);
    assert.ok(Math.abs(bow(parabola, 0.2, 0.7).rate - 8) < 1e-9);
    // a stretch narrower than a grid step, between two grid points
    assert.ok(Math.abs(bow(parabola, 0.502, 0.507).rate - 8) < 1e-6);
    // the sign is the second derivative's
    assert.ok(Math.abs(bow(x => -parabola(x), 0.2, 0.7).bow + 0.25) < TOL);
    // a straight line bows 0, and so does a whole step: level at both ends
    assert.ok(Math.abs(bow(x => 3 * x, 0.2, 0.7).bow) < TOL);
    assert.ok(Math.abs(bow(step, 0.2, 0.8).bow) < TOL);
    // one corner of the step, slope 0 to 10 across [0.35, 0.45]: 10 · 0.1 / 8
    assert.ok(Math.abs(bow(step, 0.35, 0.45).bow - 0.125) < TOL);
    assert.ok(Math.abs(bow(step, 0.55, 0.65).bow + 0.125) < TOL);
    // only the two end slopes enter: a kink at 0.3 and one at 0.6 between the same slopes read the same
    const kink = at => x => Math.max(x - at, 0);
    assert.ok(Math.abs(bow(kink(0.3), 0.2, 0.7).bow - bow(kink(0.6), 0.2, 0.7).bow) < TOL);
    assert.ok(Math.abs(bow(kink(0.3), 0.2, 0.7).bow - 0.5 / 8) < TOL);

    // the violation is how far the bow is outside the range as a share of its width (bowSpan); with an end left
    // open, of the other limit's size; never of less than BOW_SPAN_FLOOR
    const at = (lo, hi) => scoreOf([{ kind: 'bow', from: 0.2, to: 0.7, lo, hi }], parabola);
    assert.equal(at(0.2, 0.3).total, 0);
    assert.ok(Math.abs(at(0, 0.2).total - 0.25) < TOL); // 0.05 off a range 0.2 wide
    assert.ok(Math.abs(at(0.4, undefined).total - 0.375) < TOL); // 0.15 short of 0.4
    assert.equal(at(undefined, 0.3).total, 0);
    assert.ok(Math.abs(at(0.3, 0.3).total - 0.5) < TOL); // a range of one value: 0.05 of the floor, 0.1
    assert.ok(Math.abs(at(undefined, 0).total - 1) < TOL); // 0.25 over an open 0 counts as a miss (2.5)
    assert.equal(BOW_SPAN_FLOOR, 0.1);
    assert.deepEqual([bowSpan({ lo: 30, hi: 50 }), bowSpan({ lo: -5 }), bowSpan({ hi: 0.02 }), bowSpan({ lo: 1, hi: 1 })],
        [20, 5, 0.1, 0.1]);
    // Regression: in half-widths a miss of 0.02 cost 0.02 on a narrow range; now ten times that on one 0.1 wide
    assert.ok(Math.abs(at(0.13, 0.23).total - 0.2) < TOL);
    assert.match(at(0.4, undefined).items[0].statement,
        /bows 0\.25 half-widths .* of 8\.00 .*wanted at least 0\.4: 0\.15 off, as a share of 0\.4/);
    // every feature has a reading, violated or not
    assert.match(at(0.2, 0.3).readings[0], /bows 0\.25 half-widths/);
});

test('bending is all the slope\'s changes over the stretch, whichever way, as the height a bow has', () => {
    const bending = (f, from, to) => bendingOf(grid, grid.map(f), from, to, 1);
    const bow = (f, from, to) => bowOf(grid, grid.map(f), from, to, 1).bow;
    assert.ok(Math.abs(bending(x => 3 * x, 0.2, 0.7)) < TOL);
    // bending one way only, it is the size of the bow: a parabola, either way up, and one kink
    const parabola = x => 4 * x * x;
    assert.ok(Math.abs(bending(parabola, 0.2, 0.7) - 0.25) < TOL);
    assert.ok(Math.abs(bending(x => -parabola(x), 0.2, 0.7) - 0.25) < TOL);
    assert.ok(Math.abs(bending(x => Math.max(x - 0.3, 0), 0.2, 0.7) - 0.5 / 8) < TOL);
    // a stretch between two grid points, and one at the end of the grid
    assert.ok(Math.abs(bending(parabola, 0.502, 0.507) - bow(parabola, 0.502, 0.507)) < TOL);
    assert.ok(bending(parabola, 0.502, 0.507) > 0);
    assert.ok(Math.abs(bending(parabola, 0.9, 1) - bow(parabola, 0.9, 1)) < TOL);
    // a whole step bows 0 and bends twice: slope 0 to 10 and back, over a length of 0.6: 20 · 0.6 / 8
    assert.ok(Math.abs(bow(step, 0.2, 0.8)) < TOL);
    assert.ok(Math.abs(bending(step, 0.2, 0.8) - 1.5) < TOL);
    // one period of a sine: its slope goes 2π, −2π, 2π, so 8π · 1 / 8, less what a grid of 101 points rounds off
    assert.ok(Math.abs(bending(wave, 0, 1) - Math.PI) < 0.01);
    assert.ok(Math.abs(bow(wave, 0, 1)) < TOL);
    // never less than the size of the bow, wherever the stretch is cut
    for (const [from, to] of [[0.1, 0.4], [0.13, 0.777], [0.25, 0.75], [0.6, 1]])
        assert.ok(bending(wave, from, to) >= Math.abs(bow(wave, from, to)) - TOL);

    // the violation is a share of what was asked: over hi by (bending − hi) / (hi + 1), under lo by its share of lo
    const at = (lo, hi, f = step) => scoreOf([{ kind: 'bending', from: 0.2, to: 0.8, lo, hi }], f);
    assert.equal(at(1, 2).total, 0);
    assert.equal(at(undefined, 1.5).total, 0);
    assert.ok(Math.abs(at(0, 0.5).violations[0] - 1 / 1.5) < TOL);
    assert.ok(Math.abs(at(3, undefined).violations[0] - 0.5) < TOL);
    assert.match(at(0, 0.5).items[0].statement,
        /bends 1\.50 half-widths in all \(a bow of -?0\.00\), wanted 0 to 0\.5: 1\.00 over, as a share of 0\.5 \+ 1/);
    assert.match(at(3, undefined).items[0].statement, /wanted at least 3: 1\.50 short, as a share of 3/);
    assert.match(at(1, 2).readings[0], /bends 1\.50 half-widths in all/);
    // none allowed: a bending of 1 is a miss, as for straight, and more counts no further
    assert.ok(Math.abs(at(0, 0).violations[0] - 1.5) < TOL);
    assert.equal(at(0, 0).score, 1);
    // a straight line: none is none (no 0 / 0 from lo: 0, and equal slopes' rounding is not bending), and all of
    // what was asked is missing
    assert.equal(at(0, 0, x => 3 * x).violations[0], 0);
    assert.ok(Math.abs(at(2, 4, x => 3 * x).violations[0] - 1) < TOL);
});

test('the sharpest bend is the most the curve turns over a piece of fixed length, in the frame of the data', () => {
    const DEG = 180 / Math.PI;
    const TURN_TOL = 1e-9; // degrees
    const sharpest = (f, from, to, height = 1) => sharpestOf(grid, grid.map(f), from, to, height);
    const bow = (f, from, to) => bowOf(grid, grid.map(f), from, to, 1).bow;
    const W = SHARP_WINDOW; // frame widths; the x range is 1
    assert.equal(frameHeight([3, -1, 2]), 4);
    assert.ok(Math.abs(sharpest(x => 3 * x, 0.2, 0.7).turn) < TURN_TOL);

    // A kink from level to a slope of 1, in a frame as tall as it is wide: 45°, either way up, read on a piece
    // that has the kink inside it and is W long along the curve (less than W wide in x: part of it climbs)
    const kink = x => Math.max(x - 0.3, 0);
    const sharp = sharpest(kink, 0.2, 0.7);
    assert.ok(Math.abs(sharp.turn - 45) < TURN_TOL);
    assert.ok(sharp.from < 0.3 && sharp.to > 0.3);
    assert.ok(Math.abs((0.3 - sharp.from) + (sharp.to - 0.3) * Math.SQRT2 - W) < TOL);
    assert.ok(Math.abs(sharpest(x => -kink(x), 0.2, 0.7).turn + 45) < TURN_TOL);
    // the frame is the data's: in one twice as tall the same curve is half as steep
    assert.ok(Math.abs(sharpest(kink, 0.2, 0.7, 2).turn - Math.atan(1 / 2) * DEG) < TURN_TOL);
    assert.ok(Math.abs(directionAt(grid, grid.map(kink), 0.5, 2) - Math.atan(1 / 2) * DEG) < TURN_TOL);
    // it does not grow with the stretch, and a kink outside the stretch is not read
    assert.ok(Math.abs(sharpest(kink, 0, 1).turn - 45) < TURN_TOL);
    assert.ok(Math.abs(sharpest(kink, 0.4, 0.9).turn) < TURN_TOL);

    // A parabola with the kink's slopes at the two ends of [0.2, 0.7] has the same bow and the same bending
    // there; the kink turns all of it inside one piece, the parabola a small share, most where it is level
    const soft = x => (x - 0.2) ** 2;
    assert.ok(Math.abs(bow(kink, 0.2, 0.7) - bow(soft, 0.2, 0.7)) < TOL);
    assert.ok(Math.abs(bendingOf(grid, grid.map(kink), 0.2, 0.7, 1) - bendingOf(grid, grid.map(soft), 0.2, 0.7, 1))
        < TOL);
    const gentle = sharpest(soft, 0.2, 0.7);
    assert.ok(gentle.turn > 5 && gentle.turn < 6.5, `${gentle.turn}`); // atan(2 · W) is 5.7°
    assert.ok(Math.abs(gentle.from - 0.2) < TOL);
    // a circle turns the same everywhere: a piece W long on a radius of 1 turns W radians (the curve is read on
    // a grid: straight between its points, slopes over a grid step to either side)
    const bowl = x => -Math.sqrt(1 - (x - 0.5) ** 2);
    assert.ok(Math.abs(sharpest(bowl, 0.2, 0.8).turn - W * DEG) < 0.01);
    assert.ok(Math.abs(sharpest(bowl, 0.3, 0.6).turn - W * DEG) < 0.01);
    // a stretch whose curve is shorter than a piece is one piece, also at the end of the grid
    const short = sharpest(soft, 0.5, 0.52);
    assert.deepEqual([short.from, short.to], [0.5, 0.52]);
    assert.ok(Math.abs(short.turn - (Math.atan(0.64) - Math.atan(0.6)) * DEG) < TURN_TOL);
    assert.ok(Number.isFinite(sharpest(soft, 0.97, 1).turn));
    // a step turns 0 from end to end; its two corners are as sharp as ever, one each way (in a frame 8 tall the
    // rise of slope 10 has a slope of 1.25, and a piece reaches from the level across a corner)
    assert.ok(Math.abs(bow(step, 0.2, 0.8)) < TOL);
    assert.ok(Math.abs(Math.abs(sharpest(step, 0.2, 0.8, 8).turn) - Math.atan(1.25) * DEG) < TURN_TOL);
    assert.ok(Math.abs(sharpest(x => -step(x), 0.5, 0.8, 8).turn - Math.atan(1.25) * DEG) < TURN_TOL);

    // Regression: a level curve that starts to climb, steeper and steeper. Its sharpest bend is where it turns
    // up, not further up, where its slope changes most (which a window of fixed width in x, read by its change
    // of slope, took for the sharpest: the Oklahoma earthquakes' climb was read halfway up, past the elbow)
    const climb = x => 100 * Math.max(x - 0.4, 0) ** 3;
    const elbow = sharpest(climb, 0.3, 1, climb(1));
    assert.ok(elbow.from > 0.4 && elbow.to < 0.7, `${elbow.from} to ${elbow.to}`);
    assert.ok(bow(climb, 0.95, 1) > 2 * bow(climb, elbow.from, elbow.from + W));

    // the violation is 0.05 a degree outside [lo, hi] (SHARP_COST), so 20° off either way is a miss
    assert.equal(SHARP_COST, 0.05);
    const at = (lo, hi, f = kink) => scoreOf([{ kind: 'sharpest', from: 0.2, to: 0.7, lo, hi }], f, [], 1);
    assert.equal(at(undefined, 45 + 1e-6).total, 0);
    assert.equal(at(40, 50).total, 0);
    assert.ok(Math.abs(at(undefined, 42).violations[0] - 0.15) < TOL);
    assert.ok(Math.abs(at(47, undefined).violations[0] - 0.1) < TOL);
    // Regression: as a share of the limit, 3° over a limit of 42° cost 0.07, and a search hardly saw it
    assert.ok(at(undefined, 42).violations[0] > 2 * 3 / 42);
    // more than 20° off counts no further; the size is what counts, whichever way it turns
    assert.ok(Math.abs(at(undefined, 25).violations[0] - 1) < 1e-6);
    assert.ok(Math.abs(at(undefined, 36).violations[0] - 0.45) < TOL);
    assert.equal(at(undefined, 10).score, 1);
    assert.ok(Math.abs(at(undefined, 42, x => -kink(x)).violations[0] - 0.15) < TOL);
    assert.match(at(undefined, 36).items[0].statement, /its sharpest bend turns 45\.0° over \[0\.\d+, 0\.\d+\]/);
    assert.match(at(undefined, 36).items[0].statement, /wanted at most 36°: 9\.0° over, at 0\.05 a degree/);
    assert.match(at(90, undefined).items[0].statement, /wanted at least 90°: 45\.0° short, at 0\.05 a degree/);
    assert.match(at(40, 50).readings[0], /its sharpest bend turns 45\.0° over .* wanted 40° to 50°/);
    // a straight line has no bend to be too sharp, and a wanted corner of 20° or more is missing
    assert.equal(at(undefined, 10, x => 3 * x).violations[0], 0);
    assert.ok(at(20, undefined, x => 3 * x).violations[0] >= 1 - TOL);
    // the frame's height is the data's, which the curve does not have: without it the feature cannot be read
    assert.throws(() => scoreOf([{ kind: 'sharpest', from: 0.2, to: 0.7, hi: 40 }], kink), /frame's height/);
    assert.equal(scoreOf([{ kind: 'flat', from: 0, to: 0.2 }], kink).total, 0);
});

test('convex and concave are how far the fit leaves its convex or concave hull, beyond HULL_TOL', () => {
    const of = (kind, f, from = 0, to = 1) => scoreOf([{ kind, from, to }], f);
    const bowl = x => 4 * (x - 0.5) ** 2;
    // a bowl is convex all along, and not concave: 1 below the chord at its middle
    assert.equal(of('convex', bowl).total, 0);
    assert.ok(Math.abs(of('concave', bowl).violations[0] - (1 - HULL_TOL)) < TOL);
    assert.equal(of('concave', x => -bowl(x)).total, 0);
    // a straight line and a kink that turns up are convex at any amount of bend; a line is concave too
    assert.equal(of('convex', x => 3 * x - 1).total, 0);
    assert.equal(of('concave', x => 3 * x - 1).total, 0);
    assert.equal(of('convex', x => Math.max(0, 10 * (x - 0.6))).total, 0);
    // a hump of 0.3 on a straight line is 0.3 above the line, which is the convex hull under it
    const hump = x => x + 0.3 * Math.max(0, 1 - Math.abs(x - 0.5) / 0.1);
    assert.ok(Math.abs(of('convex', hump).violations[0] - (0.3 - HULL_TOL)) < TOL);
    assert.match(of('convex', hump).items[0].statement,
        /0\.30 local half-widths \(1 each\) above its convex hull, by more than 0\.05 over 17% of the stretch/);
    // Regression of the reading asked for first, the share of the stretch whose curvature has the wrong sign: a
    // ripple of 0.001 on a steep convex curve flips the sign over half the stretch and was half a miss; it is
    // within HULL_TOL of the hull
    const ripple = x => bowl(x) + 0.001 * Math.sin(40 * Math.PI * x);
    assert.equal(of('convex', ripple).total, 0);
    // only the stretch counts: a sine is convex over its second half and not over its first
    assert.equal(of('convex', wave, 0.5, 1).total, 0);
    assert.ok(of('convex', wave, 0, 0.5).violations[0] > 0.5);
    // read in local half-widths, as straight is: the hump in a region 2 wide there is 0.15
    const wide = { grid, half: new Float64Array(G).fill(2) };
    const humped = scoreTarget({ id: 't', reviewed: true, features: [{ kind: 'convex', from: 0, to: 1 }] }, wide,
        fitOf(hump));
    assert.ok(Math.abs(humped.violations[0] - (0.15 - HULL_TOL)) < TOL);
    // a convex or concave feature has no lo or hi
    assert.throws(() => validateTarget({ id: 't', reviewed: true,
        features: [{ kind: 'convex', from: 0, to: 1, lo: 0 }] }, 0, 1), /only band, bow, bending and sharpest/);
});

test('offHull: the gap from the hull, and the share of the stretch where it is above the tolerance', () => {
    // a tent of height 1 from 0 to 1 sits 1 above its convex hull, the chord, at its peak, and above 0.5 over
    // half of the stretch; as concave it is its own hull
    const xs = [0, 0.25, 0.5, 0.75, 1];
    const ys = [0, 0.5, 1, 0.5, 0];
    assert.deepEqual(offHull(xs, ys, 1, 0.5), { gap: 1, share: 0.5 });
    assert.deepEqual(offHull(xs, ys, -1, 0.5), { gap: 0, share: 0 });
    // collinear points and two points have no gap
    assert.equal(offHull([0, 1, 2], [1, 2, 3], 1, 0).gap, 0);
    assert.equal(offHull([0, 1], [5, 2], -1, 0).gap, 0);
});

test('flat, band and a straight stretch that rises little are read in half-widths of the region on their '
    + 'stretch, the rest in its median', () => {
    // a region 4 times wider over the last fifth of x: its median half-width is 1, on [0.85, 1] it is 4
    const wide = { grid, half: Float64Array.from(grid, x => (x > 0.8 ? 4 : 1)) };
    assert.equal(localHalf(wide, 0.85, 1), 4);
    assert.equal(localHalf(wide, 0.2, 0.5), 1);
    // between two grid points (0.9 and 0.91) the half-widths at the two ends are all there is
    assert.equal(localHalf(wide, 0.902, 0.908), 4);
    // across the change: more of the stretch's points are on the wide side
    assert.equal(localHalf(wide, 0.7, 1), 4);

    const of = (features, f, where) => scoreTarget({ id: 't', reviewed: true, features }, where, fitOf(f));
    // a fit of slope 8, from 0 at x = 0.85: 1.2 above a band whose top it meets at x = 0.85, 0.6 on average
    const rise = x => 8 * (x - 0.85);
    const band = [{ kind: 'band', from: 0.85, to: 1, lo: -1, hi: 0 }];
    assert.ok(Math.abs(of(band, rise, wide).violations[0] - 0.6 / 4) < TOL);
    assert.ok(Math.abs(of(band, rise, region).violations[0] - 0.6) < TOL);
    assert.match(of(band, rise, wide).items[0].statement, new RegExp('averages 0\\.15 local half-widths '
        + '\\(4 each\\) outside \\[-1, 0\\]: outside over 100% of the stretch, by 0\\.30 at most'));
    const flat = [{ kind: 'flat', from: 0.85, to: 1 }];
    assert.ok(Math.abs(of(flat, rise, wide).violations[0] - (1.2 / 4 - FLAT_TOL)) < TOL);
    // a parabola 0.125 off its chord at the middle of [0.85, 0.95], which is level: with no rise, straight is
    // read in local half-widths (STRAIGHT_FLOOR of them), 0.03 of one where the half-width is 4, 0.125 where it is
    // 1; and one 0.5 off
    const bowl = x => 50 * (x - 0.9) ** 2;
    const straight = [{ kind: 'straight', from: 0.85, to: 0.95 }];
    const missBy = share => Math.max(share - STRAIGHT_TOL, 0) / STRAIGHT_MISS;
    assert.equal(STRAIGHT_FLOOR, 1);
    assert.ok(Math.abs(of(straight, bowl, wide).violations[0] - missBy(0.125 / 4)) < TOL);
    assert.ok(Math.abs(of(straight, bowl, region).violations[0] - missBy(0.125)) < TOL);
    assert.ok(Math.abs(of(straight, x => 4 * bowl(x), wide).violations[0] - missBy(0.5 / 4)) < TOL);
    assert.ok(Math.abs(of(straight, x => 4 * bowl(x), region).violations[0] - missBy(0.5)) < TOL);
    assert.match(of(straight, bowl, wide).items[0].statement,
        new RegExp('^straight \\[0\\.85, 0\\.95\\]: 0\\.03 local half-widths \\(4 each\\) off a straight line, '
            + 'read against 1 of them as it rises only 0\\.00'));

    // a turn back and a bow there are in median half-widths, as wide as the region is on the stretch
    const others = [{ kind: 'down', from: 0.85, to: 1 }, { kind: 'bow', from: 0.85, to: 0.95, hi: 0 }];
    const wideOthers = of(others, x => 4 * bowl(x), wide).violations;
    const evenOthers = of(others, x => 4 * bowl(x), region).violations;
    assert.ok(wideOthers[0] > 1 && wideOthers[1] > 0.4);
    assert.ok(Math.abs(wideOthers[0] - evenOthers[0]) < TOL && Math.abs(wideOthers[1] - evenOthers[1]) < TOL);

    // a band between two grid points is still judged
    const narrow = of([{ kind: 'band', from: 0.902, to: 0.908, lo: -1, hi: 0 }], rise, wide);
    assert.ok(Math.abs(narrow.violations[0] - 8 * (0.905 - 0.85) / 4) < TOL);
});


// Regression: in local half-widths, a straight line with four times the noise let the fit at the defaults wiggle:
// it was off by 9% to 28% of its rise and scored better than on the plain line (0.081 against 0.175). The same
// shape, a ramp bent by a tenth of its rise, now misses by as much in a region of any width, as long as the ramp
// rises at least a local half-width there.
test('straight is read as a share of the fit\'s rise, the same in a narrow region and a wide one', () => {
    const of = (f, where) => scoreTarget({ id: 't', reviewed: true,
        features: [{ kind: 'straight', from: 0, to: 1 }] }, where, fitOf(f));
    // a rise of 4 over [0, 1], bent at the middle by 0.4: a tenth of its rise
    const bent = x => 4 * x + 0.4 * (1 - Math.abs(2 * x - 1));
    const want = (0.1 - STRAIGHT_TOL) / STRAIGHT_MISS;
    const narrow = of(bent, region);
    const wide = of(bent, { grid, half: new Float64Array(G).fill(4) });
    assert.ok(Math.abs(narrow.violations[0] - want) < TOL);
    assert.ok(Math.abs(wide.violations[0] - want) < TOL);
    assert.match(narrow.items[0].statement, /10% of its rise off a straight line \(0\.40 local half-widths/);
    // a ramp that rises 2 in a region 4 wide is read against the floor: 0.4 of 4, a tenth of a half-width
    const low = of(x => 2 * x + 0.4 * (1 - Math.abs(2 * x - 1)), { grid, half: new Float64Array(G).fill(4) });
    assert.ok(Math.abs(low.violations[0] - want) < TOL);
    // a straight ramp is straight at any slope, and so is a level line
    assert.equal(of(x => 4 * x, region).violations[0], 0);
    assert.equal(of(() => 1, region).violations[0], 0);
});
test('a band is scored by the average distance of the fit outside it, over x', () => {
    const of = (features, f, where = region) => scoreTarget({ id: 't', reviewed: true, features }, where, fitOf(f));
    const band = [{ kind: 'band', from: 0.2, to: 0.8, lo: -1, hi: 1 }];
    assert.equal(of(band, x => Math.sin(9 * x)).total, 0);
    // regression: by its largest distance a fit outside all along and one that only ends outside scored the
    // same (2 here, both counted as 1). The second is level at 0, then climbs through the band's top at x = 0.7
    // to 3 at x = 0.8: outside over a sixth of the stretch, by 1 on average there
    const whole = of(band, () => 3);
    const end = of(band, x => Math.min(Math.max(1 + 20 * (x - 0.7), 0), 3));
    assert.ok(Math.abs(whole.violations[0] - 2) < TOL);
    assert.equal(whole.score, 1);
    assert.ok(Math.abs(end.violations[0] - 1 / 6) < TOL);
    assert.ok(Math.abs(end.score - 1 / 6) < TOL); // one feature: its root mean square is itself
    assert.match(end.items[0].statement, /averages 0\.17 .* outside over 17% of the stretch, by 2\.00 at most/);
    // below the band counts as above it does
    assert.ok(Math.abs(of(band, () => -1.5).violations[0] - 0.5) < TOL);

    // the average is over x, not over the grid's points: with 9 of 11 points in the first tenth of x, where the
    // fit is 1 outside, a mean of the points would say 9/11 and more
    const xs = [0, 0.0125, 0.025, 0.0375, 0.05, 0.0625, 0.075, 0.0875, 0.1, 0.1000001, 1];
    const ys = xs.map(x => (x <= 0.1 ? 2 : 0));
    assert.ok(Math.abs(outsideOf(xs, ys, -1, 1).mean - 0.1) < 1e-6);
    assert.ok(Math.abs(outsideOf(xs, ys, -1, 1).share - 0.1) < 1e-6);
    assert.equal(outsideOf(xs, ys, -1, 1).most, 1);

    // a crossing between two points is a corner of the distance outside: from 4 below to 4 above a band of
    // [-1, 1] in one piece, the fit is outside over 3/8 of it at each end, by 1.5 on average there. The trapezoid
    // on the two ends would say 3
    const cross = outsideOf([0, 1], [-4, 4], -1, 1);
    assert.ok(Math.abs(cross.mean - 2 * (3 / 8) * 1.5) < 1e-12);
    assert.ok(Math.abs(cross.share - 0.75) < 1e-12);
    assert.equal(cross.most, 3);
    // a level piece on the band's edge, and one inside, are not outside
    assert.deepEqual(outsideOf([0, 0.5, 1], [1, 1, 0], -1, 1), { mean: 0, most: 0, share: 0 });
});

test('the bending share is the fit\'s bending over the whole range as a share of the phase-1 fit\'s', () => {
    // the phase-1 fit is the band's center where the region has no P-spline of its own
    const wavy = { ...region, center: grid.map(wave) };
    const whole = bendingShare(wavy, grid.map(wave));
    assert.equal(whole.share, 1);
    assert.equal(whole.fit, whole.reference);
    assert.equal(whole.fit, bendingOf(grid, grid.map(wave), 0, 1, 1));
    assert.ok(whole.fit > BENDING_FLOOR);
    // a straight line keeps none of it, at any slope, and half the wave keeps half
    assert.ok(bendingShare(wavy, grid.map(x => 3 * x - 1)).share < TOL);
    assert.ok(Math.abs(bendingShare(wavy, grid.map(x => wave(x) / 2)).share - 0.5) < TOL);
    // the bending is in half-widths: a region twice as wide halves both, and the share stays
    const wide = { ...wavy, half: new Float64Array(G).fill(2) };
    assert.ok(Math.abs(bendingShare(wide, grid.map(wave)).fit - whole.fit / 2) < TOL);
    assert.ok(Math.abs(bendingShare(wide, grid.map(x => wave(x) / 2)).share - 0.5) < TOL);
    // a fit with more bending than the phase-1 fit passes 1
    assert.ok(Math.abs(bendingShare(wavy, grid.map(x => 1.5 * wave(x))).share - 1.5) < TOL);
    // a bootstrap band's center is the middle of the band: the P-spline it is built around is the reference
    const boot = { ...wavy, params: { fit: grid.map(x => 2 * wave(x)) } };
    assert.ok(Math.abs(bendingShare(boot, grid.map(wave)).share - 0.5) < TOL);
    // a phase-1 fit that hardly bends counts as bending BENDING_FLOOR, so that a fit as straight is not at 1
    const faint = x => wave(x) / (2 * whole.fit);
    const straight = bendingShare({ ...region, center: grid.map(faint) }, grid.map(faint));
    assert.ok(Math.abs(straight.reference - 0.5) < TOL && straight.reference < BENDING_FLOOR);
    assert.ok(Math.abs(straight.share - 0.5 / BENDING_FLOOR) < TOL);
});

test('scored settings carry each run\'s bending share, and a weight adds its mean to what is minimized', () => {
    const { sets } = prepareTargets({ data: new Set(['nile-flow', 'step']), seeds: [1, 2] });
    // weights that differ, so that the means are seen to be combined as the scores are
    const weighted = sets.map((set, k) => ({ ...set, target: { ...set.target, reviewed: true, weight: k + 1 } }));
    const scores = scoreSettings(weighted, KNOB_DEFAULTS);
    scores.rows.forEach((row, k) => {
        row.runs.forEach((run, r) => {
            const { region: where, x, y } = weighted[k].runs[r];
            assert.deepEqual(run.bending, bendingShare(where, fitAt(where, KNOB_DEFAULTS, { data: { x, y } }).g));
            assert.ok(run.bending.share > 0 && run.bending.share < 1);
        });
        assert.ok(Math.abs(row.bending - row.runs.reduce((a, run) => a + run.bending.share, 0) / row.runs.length)
            < TOL);
    });
    const [nile, signal] = scores.rows;
    assert.ok(Math.abs(scores.bending.reviewed - (nile.bending + 2 * signal.bending) / 3) < TOL);
    assert.ok(Number.isNaN(scores.bending.drafts));
    // the bending is no part of a score: at a weight of 0 what is minimized is the mean score to the last bit
    assert.equal(weighedScore(scores, 0), scores.reviewed.mean);
    assert.equal(weighedScore(scores, 0.25), scores.reviewed.mean + 0.25 * scores.bending.reviewed);
    // and a search weighs it by BENDING_WEIGHT unless it is told otherwise
    assert.equal(BENDING_WEIGHT, 0.2);
    assert.equal(weighedScore(scores), scores.reviewed.mean + BENDING_WEIGHT * scores.bending.reviewed);

    // a fit that fails has no bending; in the means it counts as the phase-1 fit's, as its score is 1, so that
    // what is minimized stays a number and a setting that fails is never the best
    const broken = [{ ...weighted[0], runs: [{ label: '', region: {}, height: 1 }] }];
    const failed = scoreSettings(broken, KNOB_DEFAULTS);
    assert.equal(failed.rows[0].runs[0].bending, null);
    assert.deepEqual([failed.rows[0].score, failed.rows[0].bending, failed.bending.reviewed], [1, 1, 1]);
    assert.equal(weighedScore(failed, 0.5), 1.5);
    assert.equal(weighedScore(failed, 0), 1);

    assert.equal(parseBendingWeight('0.05'), 0.05);
    assert.equal(parseBendingWeight('0'), 0);
    for (const bad of ['-1', 'much', '', undefined, 'Infinity'])
        assert.throws(() => parseBendingWeight(bad), /a number, 0 or more/);
});

test('a bend count costs each bend too many 1 / (most + 1) and each too few 1 / least', () => {
    const bendsAt = n => Array.from({ length: n }, (_, i) => (i + 0.5) / n);
    const of = (count, n) => scoreOf([{ kind: 'bends', from: 0, to: 1, count }], step, bendsAt(n));
    assert.equal(of([0, 3], 3).violations[0], 0);
    assert.ok(Math.abs(of([0, 3], 4).violations[0] - 0.25) < TOL);
    assert.ok(Math.abs(of([0, 3], 5).score - 0.5) < TOL);
    assert.match(of([0, 3], 5).items[0].statement, /5 bends, wanted 0 to 3: 2 over, at 1\/4 each/);
    // twice the bends allowed and one more is a miss, and more than that counts no further
    assert.ok(Math.abs(of([0, 3], 7).violations[0] - 1) < TOL);
    assert.ok(Math.abs(of([0, 3], 9).violations[0] - 1.5) < TOL);
    assert.equal(of([0, 3], 9).score, 1);
    assert.match(of([0, 3], 9).items[0].statement, /1\.50 counted as 1/);
    // none allowed: the first bend is a miss, as it was
    assert.equal(of([0, 0], 1).violations[0], 1);
    // too few: a share of the least, a miss with none of them
    assert.ok(Math.abs(of([2, 4], 1).violations[0] - 0.5) < TOL);
    assert.equal(of([2, 4], 0).violations[0], 1);
    assert.match(of([2, 4], 1).items[0].statement, /1 bends, wanted 2 to 4: 1 short, at 1\/2 each/);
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
    // the wave falls over [0.3, 0.7]: up there is violated by 1 for not moving up, and by the fall it turns back,
    // which together count as VIOLATION_CAP
    const missing = { kind: 'up', from: 0.3, to: 0.7 };
    const one = scoreOf([missing], wave).total;
    assert.ok(scoreOf([missing], wave).violations[0] > 1);
    assert.equal(one, VIOLATION_CAP);
    assert.ok(Math.abs(scoreOf([{ ...missing, weight: 5 }], wave).total - 5 * one) < TOL);
    assert.ok(Math.abs(scoreOf([{ ...missing, weight: 0.25 }], wave).total - 0.25 * one) < TOL);
    assert.equal(scoreOf([{ ...missing, weight: 0 }], wave).total, 0);
    const mixed = scoreOf([{ ...missing, weight: 5 }, { kind: 'flat', from: 0, to: 0.25, weight: 0.5 }], wave);
    assert.ok(Math.abs(mixed.total - (5 * one + 0.5 * (1 - FLAT_TOL))) < TOL);
});

test('a feature\'s scale: read before the tolerance in half-widths, else times the violation, up to the cap', () => {
    // the wave rises 0.31 over [0, 0.05], in a region of half-width 1
    const rise = wave(0.05);
    const part = { kind: 'band', from: 0, to: 0.05, lo: 0.5, hi: 1 }; // below the band by 0.35 on average
    const flat = { kind: 'flat', from: 0, to: 0.05 };
    const lost = { kind: 'up', from: 0.3, to: 0.7 }; // more than 1, counted as 1
    const held = { kind: 'max', from: 0.2, to: 0.3 };
    const some = scoreOf([part], wave).violations[0];
    assert.ok(some > 0.3 && some < 0.4);
    // a scale of 1 is no scale, to the last bit
    assert.deepEqual(scoreOf([{ ...part, scale: 1 }, { ...flat, scale: 1 }, lost, held], wave),
        scoreOf([part, flat, lost, held], wave));
    // a band has no tolerance: its violation times its own scale, as measured in violations and counted in
    // penalties and the score; the other features keep theirs
    const twice = scoreOf([{ ...part, scale: 2 }, { ...part, weight: 2 }], wave);
    assert.deepEqual(twice.violations, [some, some]);
    assert.ok(Math.abs(twice.penalties[0] - 2 * some) < TOL);
    assert.ok(Math.abs(twice.penalties[1] - 2 * some) < TOL);
    assert.ok(Math.abs(twice.score - Math.sqrt(((2 * some) ** 2 + 2 * some ** 2) / 3)) < TOL);
    // a flat stretch is read at the scale before the tolerance comes off: its range times 4, less FLAT_TOL, more
    // than 4 times the violation; within the tolerance at 1, a miss at 4
    const scaledFlat = scoreOf([{ ...flat, scale: 2 }], wave);
    assert.ok(Math.abs(scaledFlat.violations[0] - (rise - FLAT_TOL)) < TOL);
    assert.ok(Math.abs(scaledFlat.penalties[0] - (2 * rise - FLAT_TOL)) < TOL);
    const drift = x => 0.02 * x; // a slope that rises 0.02 over x, within FLAT_TOL
    const whole = { kind: 'flat', from: 0, to: 1 };
    assert.equal(scoreOf([whole], drift).total, 0);
    assert.ok(Math.abs(scoreOf([{ ...whole, scale: 4 }], drift).total - (4 * 0.02 - FLAT_TOL)) < TOL);
    // so does turning back (not-falling over the wave's fall of 1.90 half-widths) and convex's distance from its
    // hull
    const falls = { kind: 'not-falling', from: 0.3, to: 0.7 };
    const fell = scoreOf([falls], wave).violations[0] + TURN_RISE;
    assert.ok(Math.abs(scoreOf([{ ...falls, scale: 0.5 }], wave).penalties[0] - (0.5 * fell - TURN_RISE)) < TOL);
    const hump = x => x + 0.3 * Math.max(0, 1 - Math.abs(x - 0.5) / 0.1);
    const convex = scoreOf([{ kind: 'convex', from: 0, to: 1, scale: 2 }], hump);
    assert.ok(Math.abs(convex.penalties[0] - (0.6 - HULL_TOL)) < TOL);
    // up to the cap: past it more scale changes nothing, and the score stays at most 1
    assert.equal(scoreOf([{ ...part, scale: 1 / some }], wave).score, VIOLATION_CAP);
    assert.equal(scoreOf([{ ...part, scale: 100 }], wave).score, VIOLATION_CAP);
    assert.equal(scoreOf([{ ...flat, scale: 100 }], wave).score, VIOLATION_CAP);
    // a feature met stays met; one below a scale of 1 counts for less
    assert.equal(scoreOf([{ ...held, scale: 10 }], wave).score, 0);
    assert.ok(Math.abs(scoreOf([{ ...part, scale: 0.5 }], wave).score - some / 2) < TOL);
    // the report says what was measured and what it was counted as
    const [m, d] = [some.toFixed(2), (2 * some).toFixed(2)];
    assert.ok(scoreOf([{ ...part, weight: 3, scale: 2 }], wave).items[0].statement.endsWith(
        `(${m} × scale 2 = ${d}, ${d} × weight 3)`));
    assert.ok(scoreOf([{ ...part, scale: 10 }], wave).items[0].statement.endsWith(`(${m} × scale 10 counted as 1)`));
    assert.ok(scaledFlat.items[0].statement.endsWith(
        `(spans ${(2 * rise).toFixed(2)} at scale 2, ${(2 * rise - FLAT_TOL).toFixed(2)} beyond the tolerance)`));
    assert.ok(scoreOf([{ ...flat, scale: 10 }], wave).items[0].statement.endsWith(
        `(spans ${(10 * rise).toFixed(2)} at scale 10, ${(10 * rise - FLAT_TOL).toFixed(2)} beyond the tolerance, `
        + 'counted as 1)'));
    // refused unless a number above 0
    for (const scale of [0, -1, Infinity, '2'])
        assert.throws(() => scoreOf([{ ...part, scale }], wave), /band \[0, 0\.05\]: scale must be a number above 0/);
    // and written after the weight, whatever order it was added in
    assert.match(formatTarget({ id: 't', reviewed: true, features: [{ note: 'n', scale: 4, kind: 'flat', from: 0,
        to: 1, weight: 2 }] }), /\{ "kind": "flat", "from": 0, "to": 1, "weight": 2, "scale": 4, "note": "n" \}/);
});

test('a target\'s score is the root mean square of its features\' violations by weight, each up to the cap', () => {
    const lost = { kind: 'up', from: 0.3, to: 0.7 }; // the wave falls there: more than 1, counted as 1
    const held = { kind: 'max', from: 0.2, to: 0.3 };
    const part = { kind: 'flat', from: 0, to: 0.05 }; // the wave rises 0.31 there: 0.26 beyond what flat allows
    const some = scoreOf([part], wave).violations[0];
    assert.ok(some > 0.2 && some < 0.3);

    // one of two equal features missed is √(1/2), whatever the size of the weights
    assert.ok(Math.abs(scoreOf([lost, held], wave).score - Math.SQRT1_2) < TOL);
    assert.ok(Math.abs(scoreOf([{ ...lost, weight: 10 }, { ...held, weight: 10 }], wave).score - Math.SQRT1_2) < TOL);
    // the weights say how much each matters beside the others; squares is what the score is the root of
    const mixed = scoreOf([{ ...lost, weight: 5 }, held, { ...part, weight: 2 }], wave);
    assert.ok(Math.abs(mixed.score - Math.sqrt((5 + 2 * some ** 2) / 8)) < TOL);
    assert.ok(Math.abs(mixed.squares - (5 + 2 * some ** 2)) < TOL);
    assert.ok(Math.abs(mixed.total - (5 + 2 * some)) < TOL);
    // Regression: by the mean, one miss among six features met read 1/6, a miss diluted by the features met;
    // by the root mean square it reads √(1/6) = 0.41. Equal violations read as they did by the mean
    const six = [lost, held, held, held, held, held];
    assert.ok(Math.abs(scoreOf(six, wave).score - Math.sqrt(1 / 6)) < TOL);
    assert.ok(Math.abs(scoreOf([part, { ...part, weight: 3 }], wave).score - some) < TOL);
    // every feature missed is 1, none is 0; a target without features, or with weights of 0 only, scores 0
    assert.equal(scoreOf([lost, { ...lost, from: 0.35 }], wave).score, 1);
    assert.equal(scoreOf([held], wave).score, 0);
    assert.equal(scoreOf([], wave).score, 0);
    assert.equal(scoreOf([{ ...lost, weight: 0 }], wave).score, 0);
    // the report says what was measured and what it was counted as
    const [item] = scoreOf([{ ...lost, weight: 5 }], wave).items;
    assert.match(item.statement, /\(2\.85 counted as 1, 1\.00 × weight 5\)/);
    assert.equal(item.penalty, 5);
    // a bend count not judged is left out of the weights too
    const unjudged = scoreTarget({ id: 't', reviewed: true,
        features: [lost, held, { kind: 'bends', from: 0, to: 1, count: [0, 0] }] }, region, { g: grid.map(wave) });
    assert.equal(unjudged.weight, 2);
    assert.ok(Math.abs(unjudged.score - Math.SQRT1_2) < TOL);

    // a fit that leaves the region misses the whole target; its features are still read
    const left = scoreTarget({ id: 't', reviewed: true, features: [lost, held] }, region,
        { g: grid.map(wave), leaves: true });
    assert.equal(left.score, 1);
    assert.equal(left.leaves, true);
    assert.equal(left.total, 1);
});

test('scores of data sets combine by their mean, by the targets\' weights, with the worst beside it', () => {
    const combined = combineScores([{ id: 'a', score: 0.1 }, { id: 'b', score: 0.7 }, { id: 'c', score: 0.1 }]);
    assert.ok(Math.abs(combined.mean - 0.3) < TOL);
    assert.deepEqual(combined.worst, { id: 'b', score: 0.7 });
    assert.equal(combined.count, 3);
    // a data set of weight 3 counts as three; one of weight 0 is left out, also as the worst
    const weighted = combineScores([{ id: 'a', score: 0, weight: 3 }, { id: 'b', score: 0.4 },
        { id: 'c', score: 1, weight: 0 }]);
    assert.ok(Math.abs(weighted.mean - 0.1) < TOL);
    assert.deepEqual(weighted.worst, { id: 'b', score: 0.4 });
    assert.equal(weighted.count, 2);
    const none = combineScores([]);
    assert.ok(Number.isNaN(none.mean));
    assert.equal(none.worst, null);
});

/**
 * A draft of a prepared data set's target from the fit at the defaults on its first run, which scores 0 there.
 * The file's own target is a judgment and may ask for more than the defaults show, so a test that needs a known
 * score drafts its own.
 *
 * @param {{id: string, runs: {region: object}[]}} set  from prepareTargets
 * @returns {object}  the draft, not reviewed
 */
function draftAtDefaults(set) {
    const [{ region: first }] = set.runs;
    return draftTarget(set.id, first, fitAt(first, DRAFT_KNOBS));
}

test('settings are scored over data sets: a signal by its mean over seeds, reviewed targets apart from drafts', () => {
    const prepared = prepareTargets({ data: new Set(['ozone-annual', 'step']), seeds: [1, 2] });
    assert.deepEqual(prepared.missing, []);
    assert.deepEqual(prepared.sets.map(set => [set.id, set.runs.map(run => run.label), set.target]),
        [['ozone-annual', [''], readTarget('ozone-annual')], ['step', ['1', '2'], readTarget('step')]]);
    // The files say what a good fit shows, which the fit at the defaults need not: their scores are only known
    // to be in range. What a score must be is checked on a draft made here from seed 1 where drafts are made,
    // under shaped bends at the defaults (DRAFT_KNOBS), and scored there.
    assert.ok(scoreSettings(prepared.sets, KNOB_DEFAULTS).rows.every(row => row.score >= 0 && row.score <= 1));
    const filed = scoreSettings(prepared.sets, DRAFT_KNOBS);
    assert.ok(filed.rows.every(row => row.score >= 0 && row.score <= 1));
    const sets = prepared.sets.map(set => (set.id === 'step' ? { ...set, target: draftAtDefaults(set) } : set));
    const at = scoreSettings(sets, DRAFT_KNOBS);
    const [ozone, signal] = at.rows;
    assert.equal(ozone.reviewed, readTarget('ozone-annual').reviewed);
    assert.equal(ozone.score, filed.rows[0].score);
    assert.equal(signal.reviewed, false);
    assert.equal(signal.runs[0].score, 0);
    assert.ok(Math.abs(signal.score - (signal.runs[0].score + signal.runs[1].score) / 2) < TOL);
    const groups = at.rows.reduce((a, row) => a + (row.reviewed ? 0 : 1), 0);
    assert.equal(at.drafts.count, groups);
    assert.equal(at.reviewed.count, at.rows.length - groups);
    // far less ambition: the signal's draft is missed in part, and no score leaves 0 to 1
    const far = scoreSettings(sets, { ...DRAFT_KNOBS, logRatio: -4 });
    assert.ok(far.rows[1].score > signal.score);
    assert.ok(far.rows.every(row => row.score >= 0 && row.score <= 1));
    // reviewed only
    const reviewed = prepareTargets({ data: new Set(['ozone-annual', 'step']), seeds: [1], reviewed: true });
    assert.ok(reviewed.sets.every(set => set.target.reviewed));
});

test('a fit made in another region is measured with the yardstick, the region at the defaults of 2026-12-12', () => {
    const { sets } = prepareTargets({ data: new Set(['dog-ages', 'nile-flow']), seeds: [1] });
    const run = sets.find(set => set.id === 'dog-ages').runs[0];
    const { target } = sets.find(set => set.id === 'dog-ages');
    // today the defaults' region is the yardstick, made once
    assert.ok(isYardstick(KNOB_DEFAULTS));
    assert.equal(run.yardstick, run.region);
    assert.deepEqual(yardstickRegion(run.x, run.y).half, regionAt(run.x, run.y, KNOB_DEFAULTS).half);
    assert.ok(!isYardstick({ ...KNOB_DEFAULTS, featureScale: 0.1 }));
    assert.ok(!isYardstick({ ...KNOB_DEFAULTS, region: 'boot' }));
    // at the default region knobs the two regions are one: the score is the one in the region's own half-widths
    const at = scoreSettings(sets, KNOB_DEFAULTS);
    for (const row of at.rows) {
        assert.equal(row.runs[0].scoreOwn, row.runs[0].score);
        assert.equal(row.runs[0].region.halfRatio, 1);
    }
    assert.equal(regionFor(run, { ...KNOB_DEFAULTS, flat: 0.5, penalty: 'power' }), run.region);
    // a 99% region is wider everywhere; the fit is made in it and measured with the 90% one
    const wideKnobs = { ...KNOB_DEFAULTS, alpha: 0.99 };
    const wide = scoreSettings(sets, wideKnobs);
    assert.ok(wide.rows.every(row => row.runs[0].region.halfRatio > 1.1));
    const dog = wide.rows.find(row => row.id === 'dog-ages').runs[0];
    const own = regionAt(run.x, run.y, wideKnobs);
    const fit = fitAt(own, wideKnobs, { data: { x: run.x, y: run.y } });
    assert.equal(dog.score, scoreTarget(target, run.region, fit, run.height).score);
    assert.equal(dog.scoreOwn, scoreTarget(target, own, fit, run.height).score);
    assert.deepEqual(dog.bending, bendingShare(run.region, fit.g));
    assert.equal(dog.leaves, fit.leaves);
    // regression: measured in its own, larger half-widths the same fit misses less of the target (0.029 against
    // 0.036)
    assert.ok(dog.scoreOwn < dog.score - 0.005, `${dog.scoreOwn} against ${dog.score}`);
    // the region is made once per setting of its knobs and kept with the run, whatever the fit's knobs
    assert.equal(regionFor(run, { ...wideKnobs, flat: 0.5 }), regionFor(run, wideKnobs));
    assert.deepEqual(regionFor(run, wideKnobs).half, own.half);
    // knobs that do not act change nothing: q without the power penalty, the undersmoothing with a feature scale
    const same = scoreSettings(sets, { ...wideKnobs, q: 0.5, undersmooth: 1 });
    assert.deepEqual(same.rows.map(row => row.score), wide.rows.map(row => row.score));
    // the bootstrap band, the default region until 2026-12-09, is on the same check grid and is read as the
    // P-spline band is; at the feature scale it had then it is about as wide (0.98 and 1.03 times here)
    const bootKnobs = { ...KNOB_DEFAULTS, region: 'boot', featureScale: 0.08 };
    const boot = scoreSettings(sets, bootKnobs);
    assert.ok(boot.rows.every(row => row.runs[0].region.halfRatio > 0.9 && row.runs[0].region.halfRatio < 1.1
        && row.runs[0].region.halfRatio !== 1 && row.runs[0].region.ed > 2
        && Number.isFinite(row.runs[0].scoreOwn)));
    // Aₙ has no half-widths along x and no phase-1 fit: its fit is read as a curve on the default band's grid
    // and scored there, with no score of its own, no width beside the default's and no effective dimension
    const anKnobs = { ...KNOB_DEFAULTS, region: 'An' };
    const an = scoreSettings(sets, anKnobs);
    const dogAn = an.rows.find(row => row.id === 'dog-ages').runs[0];
    const boxes = regionFor(run, anKnobs);
    assert.equal(boxes.kind, 'An');
    const curve = fitAt(boxes, anKnobs, { yardstick: run.region, data: { x: run.x, y: run.y } });
    assert.equal(curve.g.length, run.region.grid.length);
    assert.equal(dogAn.score, scoreTarget(target, run.region, curve, run.height).score);
    assert.deepEqual(dogAn.bending, bendingShare(run.region, curve.g));
    assert.equal(dogAn.leaves, curve.leaves);
    assert.ok(Number.isNaN(dogAn.scoreOwn) && Number.isNaN(dogAn.region.halfRatio) && Number.isNaN(dogAn.region.ed));
    assert.ok(an.rows.every(row => row.score >= 0 && row.score <= 1));
    // its calibration is kept with the run by its intervals, and used again at another coverage
    assert.deepEqual([...run.nulls.keys()], ['blocks|0.08']);
    regionFor(run, { ...anKnobs, alpha: 0.95 });
    assert.equal(run.nulls.size, 1);
    // a penalty that counts no bends is not judged on a bends feature, and is no failed fit. No target has a bends
    // feature since the review of 2026-12-11, so one is added to the Nile's here
    const withBends = sets.map(set => {
        if (set.id !== 'nile-flow')
            return set;
        const { x: nx } = set.runs[0];
        const count = { kind: 'bends', from: nx[0], to: nx[nx.length - 1], count: [0, 2], weight: 1 };
        return { ...set, target: { ...set.target, features: [...set.target.features, count] } };
    });
    const smooth = scoreSettings(withBends, { ...KNOB_DEFAULTS, penalty: 'quadratic' });
    const nile = smooth.rows.find(row => row.id === 'nile-flow').runs[0];
    const bends = withBends.find(set => set.id === 'nile-flow').target.features.findIndex(f => f.kind === 'bends');
    assert.ok(bends >= 0);
    assert.ok(Number.isNaN(nile.violations[bends]) && nile.violations.some(Number.isFinite));
    assert.deepEqual([nile.signature, nile.shape.bends, nile.fit.settled], ['smooth', undefined, true]);
    // a region that cannot be made fails its run, there and each time after: data on a line have no spread
    const x = Float64Array.from({ length: 50 }, (_, i) => i / 49);
    const line = [{ id: 'line', target: { ...target, features: [{ kind: 'up', from: 0.2, to: 0.8 }] },
        runs: [{ label: '', x, y: x.map(v => 2 * v), region: run.region, yardstick: run.yardstick, height: 2 }] }];
    // (in the bootstrap band, which refuses them; the P-spline band makes a band of no width of them)
    for (let k = 0; k < 2; k++) {
        const failed = scoreSettings(line, { ...wideKnobs, region: 'boot' }).rows[0].runs[0];
        assert.deepEqual([failed.score, failed.signature, failed.region, failed.bending], [1, 'failed', null, null]);
        assert.match(failed.items[0].statement, /the fit failed: .*no spread/);
    }
    // a setting without one of the knobs is refused, not scored at whatever the fitter falls back on
    const { penalty, alpha, ...older } = KNOB_DEFAULTS;
    assert.throws(() => scoreSettings(sets, older), /a setting needs every knob; it has no penalty, alpha/);
    // a region on another check grid than the yardstick's is no failed fit: it stops the scoring
    const other = [{ ...sets[0], runs: [{ ...sets[0].runs[0], regions: undefined,
        yardstick: sets[1].runs[0].yardstick }] }];
    assert.throws(() => scoreSettings(other, wideKnobs), /another check grid/);
    // were the defaults' region another (here the bootstrap band), the fit at the defaults would be made in it and
    // still measured with the yardstick
    const moved = regionAt(run.x, run.y, bootKnobs);
    const elsewhere = scoreSettings([{ id: 'dog-ages', target, runs: [{ ...run, region: moved }] }], KNOB_DEFAULTS);
    const there = fitAt(moved, KNOB_DEFAULTS, { data: { x: run.x, y: run.y } });
    assert.equal(elsewhere.rows[0].runs[0].score, scoreTarget(target, run.yardstick, there, run.height).score);
    assert.notEqual(elsewhere.rows[0].runs[0].scoreOwn, elsewhere.rows[0].runs[0].score);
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
    // a drafted turn's area reaches to the turns on either side of it, or the end of the range
    const drafts = draftTarget('step', region, fitOf(wave)).features;
    assert.deepEqual(drafts[1].area, [0, 0.75]);
    assert.deepEqual(drafts[3].area, [0.25, 1]);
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
    assert.equal(await source('local:nile-flow'), 'local:nile-flow');
});

// Regression: the scores, the search and the scoring of a design took the data sets of localdata/ unless told not
// to, so the number a search minimized could not be made again from the repository (0.116 on 39 targets on the
// machine that had four more, 0.119 on the 35 of a clone).
test('scoring, the search and a design\'s scoring leave local data sets out unless asked; drafting takes them', () => {
    assert.equal(wantsLocalData(null, null), false);
    assert.equal(wantsLocalData(null, new Set(['nile-flow'])), false);
    assert.equal(wantsLocalData(true, null), true);
    assert.equal(wantsLocalData(false, null, true), false);
    assert.equal(wantsLocalData(null, null, true), true);
    // a local data set asked for by name is asked for
    assert.equal(wantsLocalData(null, new Set(['nile-flow', 'local:x'])), true);
    assert.throws(() => wantsLocalData(false, new Set(['local:x'])), /--no-local with local:x/);

    assert.equal(parseArgs(['score']).localData, false);
    assert.equal(parseArgs(['score', '--with-local']).localData, true);
    assert.equal(parseArgs(['score', '--no-local']).localData, false); // still read: it was the way to leave them out
    assert.equal(parseArgs(['score', '--data', 'step,local:x']).localData, true);
    assert.equal(parseArgs(['draft']).localData, true);
    assert.equal(parseArgs(['draft', '--no-local']).localData, false);
    assert.equal(searchArgs([]).localData, false);
    assert.equal(searchArgs(['--with-local']).localData, true);
    assert.equal(searchArgs(['--no-local']).localData, false);
    assert.equal(searchArgs(['--data', 'local:x']).localData, true);
    const design = ['--design', 'design.csv', '--out', 'out'];
    assert.equal(exploreArgs(design).localData, false);
    assert.equal(exploreArgs([...design, '--with-local']).localData, true);
    assert.equal(exploreArgs([...design, '--no-local']).localData, false);
    assert.equal(exploreArgs([...design, '--data', 'local:x']).localData, true);
});

test('local data sets are read from their directory and judged by the targets kept beside them', () => {
    const dir = mkdtempSync(join(tmpdir(), 'lafspline-local-'));
    const local = pathToFileURL(dir + '/');
    try {
        // none: no directory, or an empty one
        assert.deepEqual(loadLocalDataSets({ data: null }, new URL('missing/', local)), { sets: [], skipped: [] });
        // a data set with the name of a bundled one, one the app would not list, and one that is no table
        writeFileSync(join(dir, 'nile-flow.csv'), readFileSync(new URL('../data/nile-flow.csv', import.meta.url)));
        writeFileSync(join(dir, 'Bad Name.csv'), 'x,y\n1,2\n2,3\n3,5\n');
        writeFileSync(join(dir, 'empty.csv'), '# label: nothing\n');
        const { sets, skipped } = loadLocalDataSets({ data: null }, local);
        assert.deepEqual(sets.map(set => set.id), ['local:nile-flow']);
        assert.equal(sets[0].x.length, 100);
        assert.equal(skipped.length, 2);
        assert.match(skipped[0], /^Bad Name\.csv: the name must be/);
        assert.match(skipped[1], /^empty\.csv: /);
        assert.deepEqual(loadLocalDataSets({ data: new Set(['nile-flow']) }, local).sets, []);

        // its target is beside it, under the bare id, and apart from the bundled data set's
        assert.equal(targetUrl('local:nile-flow', local).href, new URL('targets/nile-flow.json', local).href);
        assert.notEqual(targetUrl('local:nile-flow', local).href, targetUrl('nile-flow').href);
        const opts = { data: new Set(['local:nile-flow']), seeds: [1], localData: true, localDir: local };
        assert.deepEqual(prepareTargets(opts), { sets: [], missing: ['local:nile-flow'] });
        const drafted = draftTarget('local:nile-flow', defaultRegion(sets[0].x, sets[0].y),
            fitAt(defaultRegion(sets[0].x, sets[0].y), DRAFT_KNOBS));
        assert.equal(drafted.id, 'nile-flow');
        mkdirSync(join(dir, 'targets'));
        writeFileSync(join(dir, 'targets', 'nile-flow.json'), formatTarget(drafted));
        const prepared = prepareTargets(opts);
        assert.deepEqual(prepared.sets.map(set => set.id), ['local:nile-flow']);
        const scores = scoreSettings(prepared.sets, DRAFT_KNOBS);
        assert.equal(scores.rows[0].id, 'local:nile-flow');
        assert.equal(scores.rows[0].score, 0);
        assert.equal(targetIndex(new URL('targets/', local)), '[\n    "nile-flow"\n]\n');
        // left out unless asked for, so that scores do not depend on the machine by default: with the directory
        // there, its data set and its target, and the bundled data set of the same id asked for beside it
        assert.deepEqual(prepareTargets({ ...opts, localData: false }).sets, []);
        const both = { ...opts, data: new Set(['nile-flow', 'local:nile-flow']) };
        assert.deepEqual(prepareTargets({ ...both, localData: undefined }).sets.map(set => set.id), ['nile-flow']);
        assert.deepEqual(prepareTargets(both).sets.map(set => set.id), ['nile-flow', 'local:nile-flow']);
    }
    finally {
        rmSync(dir, { recursive: true, force: true });
    }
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
    assert.throws(bad({ kind: 'bow', from: 0, to: 1 }), /needs lo, hi or both/);
    assert.throws(bad({ kind: 'bending', from: 0, to: 1 }), /needs lo, hi or both/);
    assert.throws(bad({ kind: 'bending', from: 0, to: 1, lo: 2, hi: 1 }), /lo not above hi/);
    assert.throws(bad({ kind: 'bending', from: 0, to: 1, lo: -1, hi: 1 }), /0 or more/);
    validateTarget({ id: 'x', reviewed: false, features: [{ kind: 'bending', from: 0, to: 1, hi: 0 }] }, 0, 1);
    assert.throws(bad({ kind: 'bow', from: 0, to: 1, lo: 0.2, hi: 0.1 }), /lo not above hi/);
    assert.throws(bad({ kind: 'flat', from: 0, to: 1, lo: 0 }), /only band, bow, bending and sharpest/);
    assert.throws(bad({ kind: 'sharpest', from: 0, to: 1 }), /needs lo, hi or both/);
    assert.throws(bad({ kind: 'sharpest', from: 0, to: 1, lo: -0.1, hi: 1 }), /0 to 180/);
    assert.throws(bad({ kind: 'sharpest', from: 0, to: 1, hi: 181 }), /0 to 180/);
    assert.throws(bad({ kind: 'sharpest', from: 0, to: 1, hi: 0 }), /hi must be above 0/);
    bad({ kind: 'sharpest', from: 0, to: 1, hi: 40 })();
    bad({ kind: 'sharpest', from: 0, to: 1, lo: 60 })();
    bad({ kind: 'bow', from: 0, to: 1, hi: 0.1 })();
    bad({ kind: 'bow', from: 0, to: 1, lo: 0, hi: 0 })();
    assert.match(formatTarget({ id: 'x', reviewed: false, features: [{ kind: 'bow', from: 0, to: 1, lo: 0.2 }] }),
        /"lo": 0\.2 \}/);
    assert.throws(bad({ kind: 'min', from: 0.2, to: 0.4, area: [0.3, 0.8] }), /contain the stretch/);
    assert.throws(bad({ kind: 'min', from: 0.2, to: 0.4, area: [0.1, 1.2] }), /area reaches outside/);
    assert.throws(bad({ kind: 'flat', from: 0.2, to: 0.4, area: [0.1, 0.8] }), /only max and min/);
    bad({ kind: 'max', from: 0.2, to: 0.4, area: [0.2, 0.8] })();
    assert.throws(() => validateTarget({ id: 'x', features: [] }, 0, 1), /reviewed/);
    assert.throws(() => validateTarget({ id: 'x', reviewed: true, weight: -1, features: [] }, 0, 1), /weight/);
    validateTarget({ id: 'x', reviewed: true, weight: 2, features: [] }, 0, 1);
    assert.match(formatTarget({ id: 'x', reviewed: true, weight: 2, features: [] }),
        /"reviewed": true,\n    "weight": 2,/);
    assert.throws(() => validateTarget({ id: 'x', reviewed: true }, 0, 1), /features/);
});

test('the Nile\'s draft describes the fit it is made from, scores 0 there and more at a far setting', () => {
    const [{ id, x, y }] = loadDataSets({ data: new Set(['nile-flow']), seeds: [1] });
    const nile = defaultRegion(x, y);
    // a draft is made under shaped bends at the defaults, whatever the default penalty: their fit counts its
    // bends, which the draft's last feature needs, and the default's (leveled differences) counts nothing
    assert.deepEqual(DRAFT_KNOBS, { ...KNOB_DEFAULTS, penalty: 'shaped' });
    assert.equal(fitAt(nile, KNOB_DEFAULTS, { data: { x, y } }).bends, undefined);
    const fit = fitAt(nile, DRAFT_KNOBS);
    assert.equal(fit.bends, 2);
    const target = draftTarget(id, nile, fit);
    assert.equal(target.reviewed, false);
    assert.deepEqual(target.features.map(f => f.kind), ['flat', 'down', 'flat', 'bends']);
    assert.ok(target.features[1].from > 1885 && target.features[1].to < 1910);
    assert.equal(scoreTarget(target, nile, fit).total, 0);
    assert.deepEqual(JSON.parse(formatTarget(target)), target);
    // far less ambition follows the center: more bends and no level stretches
    assert.match(target.draftedFrom, /^the fit under shaped bends at the app's defaults: 2·0·1·1 /);
    assert.ok(scoreTarget(target, nile, fitAt(nile, { ...DRAFT_KNOBS, logRatio: -4 })).score > 0.3);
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
