// The y range the chart starts from (src/ui/yrange.js): the band stretches it only so far beyond the rest.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { limitedRange, cutsBand, REGION_REACH } from '../src/ui/yrange.js';

test('a band near the data is shown whole, and no band leaves the range as it is', () => {
    assert.deepEqual(limitedRange([0, 10], null), [0, 10]);
    assert.deepEqual(limitedRange([0, 10], [-1, 11.5]), [-1, 11.5]);
    assert.deepEqual(limitedRange([0, 10], [-2, 12]), [-2, 12]); // at the limit of a fifth of the range on each side
    assert.deepEqual(limitedRange([0, 10], [-5, 15], 0.5), [-5, 15]); // and at a limit of half of it
    assert.deepEqual(limitedRange([0, 10], [2, 8]), [0, 10]); // a band inside the data: the data's range
    assert.equal(cutsBand(limitedRange([0, 10], [-2, 12]), [-2, 12]), false);
    assert.equal(cutsBand([0, 10], null), false);
});

test('a band far taller than the data is cut at the limit, each side by itself', () => {
    assert.equal(REGION_REACH, 0.2);
    // the ozone readings by wind speed: the data 1 to 168, the default band −577 to 560
    const ozone = limitedRange([1, 168], [-576.7, 559.6]);
    assert.ok(Math.abs(ozone[0] - (1 - 33.4)) < 1e-9 && Math.abs(ozone[1] - (168 + 33.4)) < 1e-9);
    assert.equal(cutsBand(ozone, [-576.7, 559.6]), true);
    // one side only
    assert.deepEqual(limitedRange([0, 10], [-1, 100]), [-1, 12]);
    assert.deepEqual(limitedRange([0, 10], [-100, 11]), [-2, 11]);
    assert.equal(cutsBand([-1, 12], [-1, 100]), true);
    assert.equal(cutsBand([-2, 11], [-100, 11]), true);
    // the limit is a share of the rest's own range, whatever the units
    assert.deepEqual(limitedRange([1000, 3000], [-1e6, 1e6]), [600, 3400]);
    assert.deepEqual(limitedRange([1000, 3000], [-1e6, 1e6], 0.5), [0, 4000]);
    assert.deepEqual(limitedRange([0, 10], [-100, 100], 1), [-10, 20]);
    assert.deepEqual(limitedRange([0, 10], [-100, 100], 0), [0, 10]);
});

test('the range grows steadily with the band and stops at the limit', () => {
    let before = limitedRange([0, 10], [0, 10]);
    for (let reach = 0; reach <= 20; reach += 0.25) {
        const now = limitedRange([0, 10], [-reach, 10 + reach]);
        assert.ok(now[0] <= before[0] && now[1] >= before[1]);
        assert.ok(now[0] >= -2 && now[1] <= 12);
        assert.ok(now[0] <= 0 && now[1] >= 10); // the data are never cut
        before = now;
    }
    assert.deepEqual(before, [-2, 12]);
});

test('data with no range of their own take the band whole', () => {
    assert.deepEqual(limitedRange([3, 3], [-40, 50]), [-40, 50]);
    assert.deepEqual(limitedRange([3, 3], null), [3, 3]);
});
