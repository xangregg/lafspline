import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { splitMetadata, readDataset, datasetId, indexEntry, SHORT_LABEL_MAX } from '../src/core/datasets.js';
import { SIGNALS } from '../src/core/signals.js';
import { buildIndex, indexText } from '../tools/data-index.mjs';

const DATA_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'data');

const SAMPLE = `# label: A test set
# source: made up for this test
# x: when
# y: level
# note: tied x at 2
id,when,level
a,1,10
b,2,11
c,2,12
d,,13
e,3,14
f,4,x
`;

test('metadata lines are read, and unknown or missing keys are reported', () => {
    const { meta, body, errors } = splitMetadata(SAMPLE);
    assert.deepEqual(meta, { label: 'A test set', source: 'made up for this test', x: 'when', y: 'level', note: 'tied x at 2' });
    assert.ok(body.startsWith('id,when,level'));
    assert.deepEqual(errors, []);
    const bad = splitMetadata('# label: x\n# colour: red\n#oops\nx,y\n1,2\n');
    assert.equal(bad.errors.length, 3, bad.errors.join('; '));
    assert.match(bad.errors.join(' '), /unknown key 'colour'/);
    assert.match(bad.errors.join(' '), /missing '# source/);
});

test('axis titles are read from xlabel and ylabel', () => {
    const d = readDataset('# label: t\n# source: s\n# xlabel: Wind speed (mph)\n# ylabel: Ozone (ppb)\nw,o\n1,2\n2,3\n3,1\n');
    assert.deepEqual(d.errors, []);
    assert.equal(d.meta.xlabel, 'Wind speed (mph)');
    assert.equal(d.meta.ylabel, 'Ozone (ppb)');
});

test('the named columns are used, incomplete rows dropped, ties kept, and x sorted', () => {
    const d = readDataset(SAMPLE);
    assert.deepEqual(d.errors, []);
    assert.equal(d.xName, 'when');
    assert.equal(d.yName, 'level');
    assert.deepEqual(Array.from(d.x), [1, 2, 2, 3]);
    assert.deepEqual(Array.from(d.y), [10, 11, 12, 14]);
    assert.equal(d.dropped, 2);
    assert.equal(d.ties, 1);
    assert.equal(d.m, 3);

    const defaults = readDataset('# label: l\n# source: s\nt,v\n3,1\n1,2\n2,3\n');
    assert.deepEqual(Array.from(defaults.x), [1, 2, 3]);
    assert.match(readDataset('# label: l\n# source: s\n# x: nope\nt,v\n1,1\n2,2\n3,3\n').errors[0], /x column 'nope' not found/);
    assert.match(readDataset('# label: l\n# source: s\nt,v\n1,1\n1,2\n').errors[0], /at least 3 distinct x/);
});

test('ids come from safe file names only', () => {
    assert.equal(datasetId('nile-flow.csv'), 'nile-flow');
    assert.equal(datasetId('Nile.csv'), null);
    assert.equal(datasetId('a b.csv'), null);
    assert.equal(datasetId('x.tsv'), null);
    const { entry } = indexEntry('test-set.csv', SAMPLE);
    assert.deepEqual(entry, { id: 'test-set', file: 'test-set.csv', label: 'A test set', source: 'made up for this test',
        x: 'when', y: 'level', n: 4, m: 3, note: 'tied x at 2' });
});

test('a short label is optional, of a few characters, and goes into the index entry', () => {
    const withShort = SAMPLE.replace('# source:', '# short: Test set\n# source:');
    assert.equal(splitMetadata(withShort).meta.short, 'Test set');
    assert.deepEqual(splitMetadata(withShort).errors, []);
    assert.equal(indexEntry('test-set.csv', withShort).entry.short, 'Test set');
    // without one the entry has no such field, and what lists it falls back to the label
    assert.equal('short' in indexEntry('test-set.csv', SAMPLE).entry, false);
    // characters, not UTF-16 units: a subscript or an accent counts once
    const atMax = 'CO₂ '.padEnd(SHORT_LABEL_MAX, 'x');
    assert.deepEqual(splitMetadata(SAMPLE.replace('# source:', `# short: ${atMax}\n# source:`)).errors, []);
    const long = splitMetadata(SAMPLE.replace('# source:', `# short: ${atMax}x\n# source:`));
    assert.deepEqual(long.errors,
        [`'# short: …' is 1 to ${SHORT_LABEL_MAX} characters (has ${SHORT_LABEL_MAX + 1})`]);
    assert.match(splitMetadata(SAMPLE.replace('# source:', '# short:\n# source:')).errors[0], /is 1 to/);
});

test('every example and signal has a short label of its own, and a simulated example\'s says so', () => {
    const { index } = buildIndex(DATA_DIR);
    const shorts = [];
    for (const entry of index) {
        assert.ok(entry.short, `${entry.id}: add '# short: …' (data/README.md)`);
        // the label says "(simulated)" where the data are: the short label, read first, must not hide it
        assert.equal(/\(simulated\)$/.test(entry.label), entry.short.startsWith('Sim: '), entry.id);
        shorts.push(entry.short);
    }
    for (const [key, signal] of Object.entries(SIGNALS)) {
        assert.ok(signal.short && [...signal.short].length <= SHORT_LABEL_MAX, key);
        shorts.push(signal.short);
    }
    assert.equal(new Set(shorts).size, shorts.length, 'two short labels are the same');
});

test('data/index.json is up to date with the CSV files and every file is valid', () => {
    const { index, errors } = buildIndex(DATA_DIR);
    assert.deepEqual(errors, []);
    assert.equal(readFileSync(join(DATA_DIR, 'index.json'), 'utf8'), indexText(index), 'run npm run data:index');
});
