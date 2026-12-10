// The simulated stand-ins (tools/make-stand-ins.mjs): the files in data/ are what the script writes, and each
// one's truth shows every feature of its target. The second is read in the half-widths of the region at the
// defaults, so a change of the default region can move it: then the target is what to look at, not the truth.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { readDataset } from '../src/core/datasets.js';
import { scoreTarget, frameHeight } from '../src/core/targets.js';
import { defaultRegion } from '../tools/screen-knobs.mjs';
import { STAND_INS, standInText } from '../tools/make-stand-ins.mjs';
import { readTarget } from '../tools/targets.mjs';
import { simulate, signalFunction, SIGNALS } from '../src/core/signals.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the stand-ins in data/ are what their script writes, each with the truth as the mean beside the draw', () => {
    assert.equal(STAND_INS.length, 4);
    for (const standIn of STAND_INS) {
        const text = readFileSync(join(ROOT, 'data', `${standIn.id}.csv`), 'utf8');
        assert.equal(text, standInText(standIn), `${standIn.id}: run node tools/make-stand-ins.mjs`);
        const d = readDataset(text);
        assert.deepEqual(d.errors, []);
        assert.match(d.meta.label, /\(simulated\)$/);
        assert.equal(d.meta.source, `simulated by tools/make-stand-ins.mjs, seed ${standIn.seed}`);
        // the truth column is the truth function at each x, to the digits written
        const rows = text.split('\n').filter(line => line && !line.startsWith('#')).slice(1)
            .map(line => line.split(',').map(Number));
        assert.equal(rows.length, d.n);
        for (const [x, , truth] of rows)
            assert.ok(Math.abs(truth - standIn.truth(x)) <= 0.5 * 10 ** -standIn.digits[2] + 1e-9, `${standIn.id}: ${x}`);
    }
});

test('each stand-in\'s truth shows every feature of its target, read in the region at the defaults', () => {
    for (const standIn of STAND_INS) {
        const d = readDataset(readFileSync(join(ROOT, 'data', `${standIn.id}.csv`), 'utf8'));
        const target = JSON.parse(readFileSync(join(ROOT, 'targets', `${standIn.id}.json`), 'utf8'));
        const region = defaultRegion(d.x, d.y);
        const g = Float64Array.from(region.grid, standIn.truth);
        // the truth's bends are its corners, for a target that counts bends
        const result = scoreTarget(target, region, { g, bendAt: standIn.corners }, frameHeight(d.y));
        assert.equal(result.score, 0, `${standIn.id}: ${result.items.map(item => item.statement).join('; ')}`);
        assert.equal(result.skipped, 0);
    }
});

// Regression: the exam pass rates' curve rose through the stretches its target calls level (a slope of 1.5 in the
// log odds per hour), so the truth scored 0.08 to 0.10 against a reviewed target, missing three features, and a
// search was drawn away from it. At a slope of 3 it misses one, the first level stretch, by a little (0.013 to
// 0.018; at 5 it misses none, and was not kept: signals.js EXAM_SLOPE). Like the stand-ins' test above, this is
// read in the half-widths of the region at today's defaults.
const EXAM_TRUTH_SCORE = 0.02; // the true curve's score against its target, at most
test('the exam pass rates\' true curve shows its target but for the first level stretch, at seeds 1 to 5', () => {
    const target = readTarget('exam-pass');
    assert.equal(target.reviewed, true);
    assert.deepEqual([target.features[0].kind, target.features[0].from, target.features[0].to], ['flat', 0.59, 1.96]);
    const spec = SIGNALS['exam-pass'];
    const truth = signalFunction('exam-pass', spec.n);
    for (const seed of [1, 2, 3, 4, 5]) {
        const { x, y } = simulate('exam-pass', spec.n, spec.sigma, seed);
        const region = defaultRegion(x, y);
        // a smooth curve has no corners to count as bends
        const result = scoreTarget(target, region, { g: region.grid.map(truth), bendAt: [] }, frameHeight(y));
        const missed = result.items.map(item => item.statement).join('; ');
        assert.ok(result.score <= EXAM_TRUTH_SCORE, `seed ${seed}: ${result.score}: ${missed}`);
        assert.deepEqual(result.items.map(item => item.index), [0], `seed ${seed}: ${missed}`);
        assert.equal(result.skipped, 0);
    }
});
