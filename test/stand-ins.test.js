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
import { examPassText } from '../tools/make-exam-pass.mjs';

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

// Regression: the file had axis titles its script did not write, so writing it again dropped them; nothing
// compared the two, as the test above does for the stand-ins.
test('the exam pass rates in data/ are what their script writes', () => {
    const text = readFileSync(join(ROOT, 'data', 'exam-pass-simulated.csv'), 'utf8');
    assert.equal(text, examPassText().text, 'run node tools/make-exam-pass.mjs');
    assert.equal(examPassText().text, text);
    const d = readDataset(text);
    assert.deepEqual(d.errors, []);
    assert.match(d.meta.label, /\(simulated\)$/);
    assert.equal(d.meta.xlabel, 'Hours of study');
    assert.equal(d.meta.ylabel, 'Passed (1) or failed (0)');
});
