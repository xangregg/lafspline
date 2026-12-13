// The spinner steps of a number box that follow its value (src/ui/stepping.js): exact, as the values are rounded
// to DIGITS decimals.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nextValue, DECADE_STEPS } from '../src/ui/stepping.js';

test('by decades: hundredths below 1, tenths to 10, whole numbers above, each way', () => {
    // regression (2026-12-12): the leveling at 0.15 stepped up to 1.15, as step 'any' steps by 1
    const up = v => nextValue(v, true);
    const down = v => nextValue(v, false);
    assert.deepEqual([0, 0.15, 0.99, 1, 1.15, 9.9, 10, 50].map(up), [0.01, 0.16, 1, 1.1, 1.2, 10, 11, 51]);
    assert.deepEqual([0.16, 1, 1.1, 10, 11, 0.01].map(down), [0.15, 0.99, 1, 9.9, 10, 0]);
    // a value between two steps goes to the next one each way, and a float's error does not skip one
    assert.deepEqual([up(0.155), down(0.155), up(0.07), down(0.29)], [0.16, 0.15, 0.08, 0.28]);
    // a run of steps comes back where it started
    let v = 0.95;
    for (let k = 0; k < 20; k++)
        v = up(v);
    assert.equal(v, 2.5);
    for (let k = 0; k < 20; k++)
        v = down(v);
    assert.equal(v, 0.95);
    // within the range given
    assert.equal(nextValue(0, false, DECADE_STEPS, 0, 100), 0);
    assert.equal(nextValue(100, true, DECADE_STEPS, 0, 100), 100);
    assert.equal(nextValue(0.01, false, DECADE_STEPS, 0.01), 0.01);
});

test('a rule of its own: ε steps by 0.01 below 0.1 and by 0.1 from there', () => {
    const EPSILON = [[0.1, 0.01], [Infinity, 0.1]];
    const at = (v, up) => nextValue(v, up, EPSILON, 0.01, 1);
    assert.deepEqual([at(0.09, true), at(0.1, true), at(0.2, false), at(0.1, false)], [0.1, 0.2, 0.1, 0.09]);
    assert.deepEqual([at(0.01, false), at(1, true)], [0.01, 1]);
});
