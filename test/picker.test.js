// The picker's pure parts (src/ui/picker.js): its sections, the filter's match, where the arrow keys go, and the
// path a thumbnail's points are drawn with. The popup itself is checked in the page (tools/ui-checks.js).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pickerSections, pickerNeighbors, pickerMatches, pickerMove, pointsPath, seedsOfTheirOwn }
    from '../src/ui/picker.js';
import { SIGNALS } from '../src/core/signals.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');

test('the sections are the examples, the local data sets and the signals, in the app\'s names for them', () => {
    const examples = [{ id: 'nile', label: 'Annual flow of the Nile', short: 'Nile flow' }];
    const local = [{ id: 'my-data', label: 'my-data.csv' }];
    const sections = pickerSections(examples, local);
    assert.deepEqual(sections.map(section => section.title), ['Examples', 'Local data (not published)', 'Simulated']);
    assert.deepEqual(sections[0].entries, [{ source: 'example:nile', short: 'Nile flow',
        label: 'Annual flow of the Nile' }]);
    // a file of localdata/ needs no short label: its label stands in
    assert.deepEqual(sections[1].entries, [{ source: 'local:my-data', short: 'my-data.csv', label: 'my-data.csv' }]);
    assert.deepEqual(sections[2].entries.map(entry => entry.source), Object.keys(SIGNALS));
    for (const entry of sections[2].entries)
        assert.deepEqual([entry.short, entry.label], [SIGNALS[entry.source].short, SIGNALS[entry.source].label]);
    // a section with nothing in it is not shown
    assert.deepEqual(pickerSections(examples, []).map(section => section.title), ['Examples', 'Simulated']);
    assert.deepEqual(pickerSections([], []).map(section => section.title), ['Simulated']);
});

test('the data sets before and after one are its neighbors in the picker, across its sections', () => {
    const examples = [{ id: 'a', label: 'A' }, { id: 'b', label: 'B' }];
    const local = [{ id: 'mine', label: 'mine.csv' }];
    const sources = ({ previous, next }) => [previous?.source ?? null, next?.source ?? null];
    const signals = Object.keys(SIGNALS);
    assert.deepEqual(sources(pickerNeighbors(examples, local, 'example:a')), [null, 'example:b']);
    assert.deepEqual(sources(pickerNeighbors(examples, local, 'example:b')), ['example:a', 'local:mine']);
    assert.deepEqual(sources(pickerNeighbors(examples, local, 'local:mine')), ['example:b', signals[0]]);
    assert.deepEqual(sources(pickerNeighbors(examples, [], 'example:b')), ['example:a', signals[0]]);
    assert.deepEqual(sources(pickerNeighbors(examples, local, signals.at(-1))), [signals.at(-2), null]);
    assert.equal(pickerNeighbors(examples, local, 'example:a').next.label, 'B');
    // the user's own data is not in the list: neither way
    assert.deepEqual(sources(pickerNeighbors(examples, local, 'text')), [null, null]);
});

test('every bundled example and signal has a cell, keyed as its thumbnail is', () => {
    const index = JSON.parse(readFileSync(join(ROOT, 'data', 'index.json'), 'utf8'));
    const written = JSON.parse(readFileSync(join(ROOT, 'data', 'thumbnails.json'), 'utf8')).thumbnails;
    const sources = pickerSections(index, []).flatMap(section => section.entries.map(entry => entry.source));
    assert.deepEqual(sources, Object.keys(written));
});

test('the filter keeps an entry that has every word of it, in its short or its full label', () => {
    const entry = { short: 'Nile flow', label: 'Annual flow of the Nile at Aswan, 1871–1970' };
    assert.equal(pickerMatches(entry, ''), true);
    assert.equal(pickerMatches(entry, '   '), true);
    assert.equal(pickerMatches(entry, 'nile'), true);
    assert.equal(pickerMatches(entry, 'ASWAN'), true);
    assert.equal(pickerMatches(entry, 'aswan nile'), true); // the words in any order
    assert.equal(pickerMatches(entry, 'nile 1871'), true);
    assert.equal(pickerMatches(entry, 'nile thames'), false);
    assert.equal(pickerMatches(entry, 'flowof'), false); // a word is not put together from two
    assert.equal(pickerMatches({ short: 'Step', label: 'A step function' }, 'step'), true);
});

test('left, right, Home and End go through the cells in order and stop at the ends', () => {
    const counts = [5, 3]; // two sections, at 4 to a row: 0 1 2 3 / 4, then 5 6 7
    assert.equal(pickerMove(counts, 2, 'ArrowRight', 4), 3);
    assert.equal(pickerMove(counts, 3, 'ArrowRight', 4), 4); // from a row's end to the next row
    assert.equal(pickerMove(counts, 4, 'ArrowRight', 4), 5); // and into the next section
    assert.equal(pickerMove(counts, 7, 'ArrowRight', 4), 7);
    assert.equal(pickerMove(counts, 5, 'ArrowLeft', 4), 4);
    assert.equal(pickerMove(counts, 0, 'ArrowLeft', 4), 0);
    assert.equal(pickerMove(counts, 6, 'Home', 4), 0);
    assert.equal(pickerMove(counts, 1, 'End', 4), 7);
    assert.equal(pickerMove(counts, 3, 'Tab', 4), 3); // a key that is not the grid's
    assert.equal(pickerMove([0, 0], 0, 'End', 4), 0); // nothing shown
});

test('up and down keep the column, within a section and from one section to the next', () => {
    const counts = [10, 3, 6]; // at 4 to a row: 0–3, 4–7, 8 9 | 10 11 12 | 13–16, 17 18
    assert.equal(pickerMove(counts, 1, 'ArrowDown', 4), 5);
    assert.equal(pickerMove(counts, 5, 'ArrowDown', 4), 9);
    assert.equal(pickerMove(counts, 7, 'ArrowDown', 4), 9); // a shorter row: its last cell
    assert.equal(pickerMove(counts, 9, 'ArrowDown', 4), 11); // the next section's first row, the same column
    assert.equal(pickerMove(counts, 8, 'ArrowDown', 4), 10);
    assert.equal(pickerMove(counts, 12, 'ArrowDown', 4), 15);
    assert.equal(pickerMove(counts, 16, 'ArrowDown', 4), 18); // column 3 of a last row of two
    assert.equal(pickerMove(counts, 18, 'ArrowDown', 4), 18); // the grid's end
    assert.equal(pickerMove(counts, 17, 'ArrowUp', 4), 13);
    assert.equal(pickerMove(counts, 14, 'ArrowUp', 4), 11);
    assert.equal(pickerMove(counts, 16, 'ArrowUp', 4), 12); // column 3 of a row of three
    assert.equal(pickerMove(counts, 11, 'ArrowUp', 4), 9); // the section before, its last row
    assert.equal(pickerMove(counts, 12, 'ArrowUp', 4), 9);
    assert.equal(pickerMove(counts, 10, 'ArrowUp', 4), 8);
    assert.equal(pickerMove(counts, 9, 'ArrowUp', 4), 5);
    assert.equal(pickerMove(counts, 2, 'ArrowUp', 4), 2); // the grid's start
});

test('a section the filter emptied is passed over, and one column is a list', () => {
    const counts = [2, 0, 3]; // at 4 to a row: 0 1 | (nothing) | 2 3 4
    assert.equal(pickerMove(counts, 1, 'ArrowDown', 4), 3);
    assert.equal(pickerMove(counts, 4, 'ArrowUp', 4), 1); // column 2 of a row of two
    assert.equal(pickerMove(counts, 2, 'ArrowUp', 4), 0);
    assert.equal(pickerMove([0, 0, 3], 1, 'ArrowUp', 4), 1);
    assert.equal(pickerMove([3, 0, 0], 1, 'ArrowDown', 4), 1);
    // one column: down and right are the same move
    for (let i = 0; i < 5; i++) {
        assert.equal(pickerMove([3, 2], i, 'ArrowDown', 1), pickerMove([3, 2], i, 'ArrowRight', 1));
        assert.equal(pickerMove([3, 2], i, 'ArrowUp', 1), pickerMove([3, 2], i, 'ArrowLeft', 1));
    }
    // every move from every cell lands on a cell
    for (const columns of [1, 2, 3, 8]) {
        for (let i = 0; i < 5; i++) {
            for (const key of ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End']) {
                const to = pickerMove(counts, i, key, columns);
                assert.ok(Number.isInteger(to) && to >= 0 && to < 5, `${key} from ${i} at ${columns}: ${to}`);
            }
        }
    }
});

test('a thumbnail\'s points are one path, a dot at each pixel', () => {
    assert.equal(pointsPath([]), '');
    assert.equal(pointsPath([3, 40, 10.5, 14]), 'M3 40h0M10.5 14h0');
});

test('the popup\'s note names the signals that start at a seed of their own', () => {
    assert.equal(seedsOfTheirOwn(), ' (Exam pass: seed 11)');
});
