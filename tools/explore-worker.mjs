// A worker of tools/explore-settings.mjs: scores the settings it is sent on the data sets it was started with, one
// at a time, and answers each with what the tables need (compactScores). The data sets are prepared once, by the
// tool, and every worker gets a copy, so all of them score the same targets, with the same regions at the
// defaults. The regions of a setting with other region knobs are made here, from the data, and kept with the
// copy (targets.mjs regionFor), which is why the tool sends a worker the settings whose regions it has.

import { parentPort, workerData } from 'node:worker_threads';
import { scoreSettings } from './targets.mjs';
import { compactScores } from './explore-settings.mjs';

const { sets } = workerData;

parentPort.on('message', ({ index, knobs }) => {
    const began = performance.now();
    const result = compactScores(scoreSettings(sets, knobs));
    parentPort.postMessage({ index, result: { ...result, seconds: (performance.now() - began) / 1000 } });
});
