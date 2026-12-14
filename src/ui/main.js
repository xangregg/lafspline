// App entry point: state (⇄ URL hash) → data → region (phase 1: a P-spline band, a bootstrap band, or Aₙ) → fit
// (phase 2) → chart and readouts.
//
// Everything runs on the main thread: the band takes milliseconds to tens of milliseconds (one λ search, one Monte
// Carlo of B = 1000 cheap draws; the bootstrap band's replicates are each a banded refit, 0.2 s for 2000 at
// n = 200 to 1.4 s for 1000 at n = 5000), a* (fit.js leavingAmbition) some 15–25 phase-2 fits of a few milliseconds each
// (sparse fits are some 10–30 iterated fits each, so a* takes up to about half a second for n in the thousands),
// and a knob change one more fit. Aₙ takes a calibration of τ (B = 1000 draws of its multiscale statistic, tens to
// hundreds of milliseconds, cached by design and interval family) and its phase-2 solves are dense (at most
// AN_MAX_SEGMENTS segments). Regions and a* are cached by data and settings; the ladder (a few milliseconds) is
// kept on the region.

import * as d3 from 'd3';
import { simulate, signalFunction, SIGNALS, startSeed } from '../core/signals.js';
import { parseTable, prepareXY, rowIndex } from '../core/data.js';
import { readDataset, splitMetadata, datasetId, indexEntry } from '../core/datasets.js';
import { bandRegion, checkBand, checkGrid } from '../core/band.js';
import { bootstrapBand } from '../core/bootstrap.js';
import { defaultSegments } from '../core/pspline.js';
import {
    regionSpec, leavingAmbition, fitIterated, fitSparse, sparseLambdas, fitShaped, shapedLambdas, splineValues,
    fitPower, powerLambdas, fitLeveled, scaleAmbition,
    LEAVE_TOL, SHAPE_DEFAULTS, LEVELING_DEFAULTS,
} from '../core/fit.js';
import { fitPieces, piecesValues, PIECES_DEFAULTS } from '../core/pieces.js';
import { ladder } from '../core/ladder.js';
import { makeAnchors, boundBand } from '../core/anchors.js';
import { anRegion, calibrateTau, checkFit } from '../core/regions.js';
import { anBoxes } from '../core/an.js';
import { checkNoise } from '../core/noisecheck.js';
import { lambdaSourceName, lambdaScale } from '../core/thumb.js';
import { familyIntervals, familyLevels } from '../core/intervals.js';
import { tauFromSample } from '../core/calibrate.js';
import { constraintBoxes } from '../core/region.js';
import { createControls, leveledRise } from './controls.js';
import { sourcePicker, setPickerSources, pickerNeighbors } from './picker.js';
import { infoIcon } from './info.js';
import { stateToHash, hashToState, AN_MAX_SEGMENTS, MAX_N, PANE_COUNTS, FEATURE_SCALE_START, AN_SHARE_START,
    BOOT_REGIONS } from './urlstate.js';
import { fmtExp, sentence } from './format.js';
import { createMainChart, drawLegend } from './chart.js';
import { createTargets } from './targets.js';
import { frameHeight, YARDSTICK } from '../core/targets.js';
import { cellEdges } from './layout.js';
import { onThemeChange } from './theme.js';
import { toCsv, fitTables } from './export.js';
import { createHistory } from './history.js';
import { animatedGif, animatedSvg, storyFrames, storySteps, SIGNAL_STORIES } from './story.js';

const fmt = d3.format('.4~g');
const fmtInt = d3.format(',');
const fmtShort = d3.format('.2~g');
const fmtShort3 = d3.format('.3~g');
const CACHE_LIMIT = 24; // bands kept
const BAND_B = 1000; // Monte Carlo draws for the band's critical value
const BAND_SEED = 1;
// Bootstrap band replicates. Over 20 seeds against B = 8000, the band's edges somewhere on the grid were off by a
// median 0.11–0.17 of the half-width at B = 1000 and 0.08–0.12 at 2000, and the above ÷ below range was widened by
// noise by up to 0.09 at 1000 (PLAN §1.2). 2000 costs up to about 0.6 s (at n = 1000); above it, 1000 keeps the
// band under about 1.5 s.
const BOOT_B_SMALL = 2000;
const BOOT_B_LARGE = 1000;
const BOOT_SMALL_N = 1000; // observations, at most, for BOOT_B_SMALL
const AN_B = 1000; // Monte Carlo draws of Aₙ's multiscale statistic for a calibrated τ
const AN_LAMBDA = 2; // Aₙ's interval lengths grow by this factor per level (the paper's)
const CENTER_COLOR = 'series-3';
const FIT_COLOR = 'series-1';
const HASH_DEBOUNCE = 400; // ms after the last change before the URL is updated
const MESSAGE_MS = 4000; // toolbar message display time
const IMAGE_SCALE = 2; // PNG and JPEG export: pixels per CSS pixel of the chart
const JPEG_QUALITY = 0.92;
const IMAGE_TYPES = { png: 'image/png', jpeg: 'image/jpeg' };
const EXTENSIONS = { png: 'png', jpeg: 'jpg' };
const USER = 'user';
const EXAMPLE_PREFIX = 'example:';
const EXAMPLES_INDEX = 'data/index.json';
// Data sets kept on this machine only: localdata/ is ignored by git except its README, so it exists in every clone.
// A static site cannot list a directory. Python's server (npm run serve) can, so there the listing is used and a new
// file appears on reload; other servers (WebStorm's built-in one answers 404) get localdata/index.json, written by
// npm run data:index. The README's response names the server, so neither way requests something that is not there.
// The app asks only when served from this machine, so the published site never requests any of it.
const LOCAL_PREFIX = 'local:';
const LOCAL_DIR = 'localdata/';
const LOCAL_INDEX = 'index.json'; // in LOCAL_DIR: a JSON array of CSV file names
const LOCAL_PROBE = 'README.md'; // in LOCAL_DIR, committed, so it is always there to ask
const LISTING_SERVER = /^SimpleHTTP\//; // the Server header of Python's http.server, which lists directories
const LOCAL_TARGETS = 'targets/'; // in LOCAL_DIR: the local data sets' targets (src/ui/targets.js)
// in LOCAL_DIR: the local data sets' thumbnails, if npm run data:thumbnails wrote them (src/ui/picker.js). Asked
// for only where a listing shows the file: a request for one that is not there is a failed load.
const LOCAL_THUMBNAILS = 'thumbnails.json';
let localThumbnails = false;
// Whether LOCAL_DIR has targets to ask for, known once the local data sets are listed: a listing shows the
// directory; without a listing, npm run data:index, which that server needs anyway, writes its index.
let localTargets = false;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
// The gallery's default data sets, in order (fewer panes show the first ones): real data with different features
// (level stretches, a level shift, leveling off, a hump), then two signals; twelve panes add a decline that levels
// off, a hump, a surge from near zero and a 0/1 response (a signal too, drawn with the gallery's seed).
const GALLERY_SOURCES = ['example:gistemp-global', 'example:ozone-annual', 'example:nile-flow', 'example:dog-ages',
    'example:auto-mpg-horsepower', 'example:bike-sharing-temperature', 'ramp', 'step',
    'example:arctic-sea-ice-september', 'example:chess-recall', 'example:oklahoma-earthquakes',
    'exam-pass'];
const DEFAULT_PANES = PANE_COUNTS[2];
const THREE_ACROSS = 12; // panes: from this many the gallery shows three per row (4 rows), not two
const PIECES_LISTED = 12; // flat and sloped pieces listed in the Fit panel, at most
const STRETCH_END_TOL = 1e-6; // share of the x range: a level stretch this close to an end of x reaches it

const state = {
    view: 'single', // 'single' (one chart with its readouts) | 'gallery' (several data sets, the settings shared)
    panes: GALLERY_SOURCES.slice(0, DEFAULT_PANES), // the gallery's sources
    source: 'ramp',
    n: SIGNALS.ramp.n,
    sigma: SIGNALS.ramp.sigma,
    seed: 1,
    showTruth: true, // chart layer: the true f of simulated data (its check in the readouts is always shown)
    userText: '',
    xCol: null, // column index, −1 = row number, null = auto (first column if there are ≥ 2)
    yCol: null, // column index, null = auto (second column if there are ≥ 2, else the only one)
    // phase 1: 'band' (P-spline) | 'boot' (bootstrap band) | 'An' (Davies, Kovac & Meise's), or for comparison
    // 'bootPct' (pointwise percentile band) | 'bootCap' (bootstrap band capped at the refits). The P-spline band
    // since 2026-12-09, the bootstrap band before (targets/README.md has the search that chose it)
    region: 'band',
    family: 'blocks', // Aₙ intervals: 'blocks' | 'quarter' (¼-width steps) | 'every' (every position) | 'all'
    anShare: AN_SHARE_START, // Aₙ: the shortest interval kept, share of the x range (intervals.intervalSpan)
    calibrate: true, // Aₙ: τ calibrated for coverage alpha, instead of tau
    tau: 3, // Aₙ: τ when not calibrated
    boxes: 'tightest', // Aₙ boxes on the chart: 'tightest' (the level of the largest ratio) | 'all' | 'off'
    alpha: 0.9, // coverage: the band's, and Aₙ's when calibrated
    covariance: 'bayes', // 'bayes' | 'sandwich'
    bootWeights: 'matched', // bootstrap band: 'matched' (like resampled counts) | 'dirichlet' (Bayesian bootstrap)
    lambdaMode: 'scale', // 'gcv' | 'aic' | 'silverman' | 'rot' (rules of thumb, core/thumb.js) | 'scale' | 'given'
    logLambda: 0, // natural log, when lambdaMode is 'given'
    featureScale: FEATURE_SCALE_START, // lambdaMode 'scale': the shortest features of interest, share of the x range
    undersmooth: 1 / 4, // multiplier on the chosen λ
    nseg: null, // null = auto (pspline.defaultSegments)
    diff: 2, // penalty order
    penalty: 'leveled', // phase-2 ambition: 'quadratic' (squared differences) | 'sparse' (their number) |
    // 'shaped' (shaped bends: the number, plus rounding, extrema, inflections) | 'power' (Σ|second differences|^q)
    // | 'leveled' (squared differences at a feature scale, with a cost on the rise of spans and, if asked for, a
    // least-squares term on the data; tapered differences until the weights toward the ends of x were taken out)
    // | 'pieces' (flat and sloped pieces: a piecewise-linear fit by dynamic programming, the region hard).
    // Leveled differences are the default since 2026-12-07, shaped bends before: a link that names no penalty,
    // written until then for shaped bends, now shows leveled differences (README.md and targets/README.md have
    // what each scores on the reviewed targets)
    q: 1, // power penalty's exponent: 2 is 'quadratic', 1 is ℓ₁ trend filtering, toward 0 the count
    // flat and sloped pieces (pieces.js fitPieces, PLAN §1.4i): a flat piece's cost at length 0, φ, in sloped
    // pieces' fixed costs; the length ℓ (share of the x range) by which a flat piece gets cheaper and a sloped one
    // dearer; and their own ambition, log₁₀ a/ε. Not the a/ε knob's −2: there the pull to the center outweighs
    // the pieces and the fit is a busy polyline (9 pieces on the step, 13 on the line). There is no a*: the
    // region is hard, so the fit never leaves it. φ and a/ε are where Xan found the gallery's fits good
    // (2026-12-13); a/ε was 1 until then, where the pull, at most ε inside the region, could never pay for a
    // piece, so every piece was one the region forced.
    pieceFlat: PIECES_DEFAULTS.flat,
    pieceLength: PIECES_DEFAULTS.length,
    pieceRatio: -1.6,
    // leveled differences (fit.js fitLeveled, PLAN §1.4d to §1.4f). Their ambition is not a/ε but a feature scale:
    // a = (ε + ω)·(fitScale/2π)⁴ (fit.js scaleAmbition). fitScale, leveling and levelSpan are where a search on
    // the reviewed targets ended (targets/README.md, 2026-12-07; the leveling 0.2 on 2026-12-12, from 0.25, then
    // 0.15 with the straightening, and 0.2 again with fitScale 0.16 from 0.13 after a broad scan that day), not the
    // fitter's own defaults (LEVELING_DEFAULTS: 0.1 on spans of 0.2)
    fitScale: 0.16, // share of the x range: a sine of this period is halved, inside the region
    // ω: the weight of the data's least squares, in ε's units. Off: on the reviewed targets it gains less than
    // neighboring settings differ by (2026-12-07, and 0.0015 at 0.01 after the broad scan of 2026-12-12, when it
    // was on for a day), the center is already a least-squares fit of the same observations, and with it off ε
    // does not act on a fit inside its region
    dataWeight: 0,
    // the cost on the rise of every span of x (fit.js fitLeveled's unsquared spans, PLAN §1.4f):
    // how far it moves a steady trend's two ends toward each other, in median half-widths (0: none); the spans'
    // length, a share of the x range; and with a value above it, every length from the span to that one
    leveling: 0.2,
    levelSpan: 0.1,
    levelSpanTo: LEVELING_DEFAULTS.spanTo,
    // the straightening (fit.js fitLeveled's windows on the curvature, PLAN §1.4h): their weight, in median
    // half-widths (0: none), their length, a share of the x range, and where a window's cost levels off, its
    // distance off straight in median half-widths (0: it does not). Where a broad scan of the settings on the
    // reviewed targets and its climbs ended (targets/README.md, 2026-12-12; 0.05 on spans of 0.1 earlier that day),
    // not the fitter's own defaults (STRAIGHTENING_DEFAULTS: off)
    straightening: 0.15,
    straightSpan: 0.2,
    straightTolerance: 0.1,
    ambitionFrom: 'ratio', // the ambition knob: 'ratio' (a/ε, logRatio) | 'star' (decades from a*, ambition)
    logRatio: -2, // log₁₀ a/ε: the ambition against the pull toward the region's center
    ambition: -3.4, // decades from a*, the largest ambition before the fit leaves the region
    // flat, bendLength, inflectionCost, logKappa and epsilon start where searches over the settings on the
    // reviewed targets ended (targets/README.md, Searching the settings), not at the fitter's own defaults
    // (fit.js SHAPE_DEFAULTS: a bend length of 0.05, an inflection at 1). tools/screen-knobs.mjs KNOB_DEFAULTS
    // has the same values, and a test holds the two together.
    flat: 0.2, // share of the ambition toward flat (D₁) rather than straight (D₂)
    bendLength: 0.01, // shaped bends: fraction of the x range (fit.js fitShaped); this short, hardly any rounding
    extremumCost: SHAPE_DEFAULTS.extremum, // shaped bends: extra cost of an extremum, in plain bends
    inflectionCost: 2, // and of an inflection
    // three prototypes for shaped bends (fit.js fitShaped), off in the app's defaults:
    localMoves: false, // a local search over the steps and bends after the usual search (opts.localMoves)
    extremeTurns: false, // extremes charged at every turn of the fit, not once per bend (shape.extremesBy 'turns')
    flatWidth: 0, // the share toward flat by the region's width: above 0 less where wide, below 0 more; 0: off
    logKappa: 5, // log₁₀ κ (3.5 until 2026-12-12)
    // pull toward the region's center (0.01 until 2026-12-12, which is the core's default: fit.js DEFAULT_EPSILON)
    epsilon: 0.1,
    anchors: [], // phase 2: [x, y] points the fit passes through exactly, or [x, y, slope] (core/anchors.js)
    lower: null, // phase 2: bounds on the fit, applied to a band's boxes (null: none); not to Aₙ
    upper: null,
    showData: true, // chart layers (the readouts are unchanged): the data points,
    showCenter: true, // the band's P-spline fit (phase 1),
    showBand: true, // the band,
    showReplicates: false, // a bootstrap band's refits (a spaghetti plot of a sample of them),
    showFit: true, // and the phase-2 fit
};
// Settings that change only what the chart draws: a change to them redraws without refitting.
const DISPLAY_KEYS = new Set(['showTruth', 'showData', 'showCenter', 'showBand', 'showReplicates', 'showFit',
    'boxes']);
const PANE_SUMMARY_SEP = ' · ';
// Flat and sloped pieces have no a*: their region is hard, so no ambition takes the fit out of it. This stands in
// for leavingAmbition's result, with nothing to cap and nothing searched.
const PIECES_STAR = Object.freeze({ ambition: NaN, capped: false, unreachable: false, top: Infinity, fit: null,
    fits: 0, ms: 0 });
// What chooses the data (the source, pasted data and its columns, a signal's n, σ and seed, the gallery's panes)
// and the view: Reset, Undo and Redo leave these alone and change only the other settings.
const DATA_KEYS = new Set(['view', 'panes', 'source', 'n', 'sigma', 'seed', 'userText', 'xCol', 'yCol']);
const DEFAULTS = structuredClone(state);
const SETTING_KEYS = Object.keys(DEFAULTS).filter(key => !DATA_KEYS.has(key));

/** The settings that Reset, Undo and Redo act on. */
function settingsOf(st) {
    return Object.fromEntries(SETTING_KEYS.map(key => [key, st[key]]));
}

let tableCache = { text: null, table: null };

function getTable(text) {
    if (tableCache.text !== text)
        tableCache = { text, table: parseTable(text) };
    return tableCache.table;
}

// FNV-1a, to key pasted data without keeping the text in every cache key.
function hashText(text) {
    let h = 0x811c9dc5;
    for (let i = 0; i < text.length; i++)
        h = Math.imul(h ^ text.charCodeAt(i), 0x01000193) >>> 0;
    return `${text.length}:${h.toString(16)}`;
}

function distinctCount(x) {
    let m = x.length > 0 ? 1 : 0;
    for (let i = 1; i < x.length; i++) {
        if (x[i] !== x[i - 1])
            m++;
    }
    return m;
}

/**
 * The data: observations, true f for simulated data, notes; {error} when there is nothing to fit, {pending, id}
 * while a bundled example is loading (id: its source, example:… or local:…).
 */
function deriveData(st, exampleTexts, examples) {
    let x;
    let y;
    let fAt = null;
    let columns = [];
    let dataKey;
    let label;
    let story = {}; // the animated export's first and last text, from the file's intro and outro lines
    let axes; // the chart's axis titles: the file's xlabel and ylabel, or the columns' names
    let noise = null; // of a simulated signal: 'gaussian' (σ·Z added to f), 'bernoulli' (1 with probability f) or 'negbin' (counts)
    const notes = [];
    if (examples.has(st.source)) {
        const id = st.source;
        const loaded = exampleTexts.get(id);
        label = examples.get(id).label;
        if (loaded === undefined)
            return { pending: true, id, label, columns };
        if (loaded.error)
            return { error: `Could not load the example: ${loaded.error}`, columns };
        const d = readDataset(loaded);
        if (d.errors.length)
            return { error: `Example ${id.slice(id.indexOf(':') + 1)}: ${d.errors.join('; ')}`, columns };
        x = d.x;
        y = d.y;
        columns = [d.xName, d.yName];
        axes = { x: d.meta.xlabel || d.xName, y: d.meta.ylabel || d.yName };
        dataKey = st.source;
        story = { intro: d.meta.intro, outro: d.meta.outro };
        notes.push(`Source: ${d.meta.source}`);
        if (d.meta.note)
            notes.push(d.meta.note);
        notes.push(`x = ${d.xName}, y = ${d.yName}`);
        if (d.dropped)
            notes.push(`${fmtInt(d.dropped)} incomplete row(s) dropped`);
        if (d.ties)
            notes.push(`${fmtInt(d.ties)} observations share an x with another.`);
    }
    else if (st.source === USER) {
        // leading '# key: value' lines, as in the example files: skipped, and their x and y name the default columns
        const { meta, body } = splitMetadata(st.userText);
        const table = getTable(body);
        columns = table.names;
        label = meta.label ? `Your data: ${meta.label}` : 'Your data';
        if (table.columns.length === 0)
            return { error: 'Paste or drop data with at least one numeric column.', columns };
        const two = columns.length >= 2;
        const named = (name, fallback) => (name !== undefined && columns.includes(name) ? columns.indexOf(name)
            : fallback);
        const xCol = st.xCol !== null && st.xCol < columns.length ? st.xCol : named(meta.x, two ? 0 : -1);
        const yCol = st.yCol !== null && st.yCol < columns.length ? st.yCol : named(meta.y, two ? 1 : 0);
        st.xCol = xCol;
        st.yCol = yCol;
        const d = prepareXY(xCol < 0 ? rowIndex(table.rows) : table.columns[xCol], table.columns[yCol]);
        x = d.x;
        y = d.y;
        dataKey = `user|${hashText(st.userText)}|${xCol}|${yCol}`;
        // a file's xlabel and ylabel title the columns it names (x and y, or the first two), not others chosen
        const xDefault = xCol === named(meta.x, two ? 0 : -1);
        const yDefault = yCol === named(meta.y, two ? 1 : 0);
        axes = {
            x: (xDefault && meta.xlabel) || (xCol < 0 ? 'row number' : columns[xCol]),
            y: (yDefault && meta.ylabel) || columns[yCol],
        };
        story = { intro: meta.intro, outro: meta.outro };
        if (meta.source)
            notes.push(`Source: ${meta.source}`);
        if (meta.note)
            notes.push(meta.note);
        if (d.dropped)
            notes.push(`${fmtInt(d.dropped)} incomplete row(s) dropped`);
        if (d.ties)
            notes.push(`${fmtInt(d.ties)} observations share an x with another.`);
    }
    else {
        const sim = simulate(st.source, st.n, st.sigma, st.seed);
        x = sim.x;
        y = sim.y;
        fAt = signalFunction(st.source, st.n);
        const spec = SIGNALS[st.source];
        label = spec.label;
        axes = spec.axes ?? { x: 't', y: 'y' };
        story = SIGNAL_STORIES[st.source] ?? spec.story ?? {};
        noise = spec.noise ?? 'gaussian';
        dataKey = `${st.source}|${st.n}|${st.sigma}|${st.seed}`;
        // a signal with an x range of its own has its design points there, evenly spaced as the others' are; one
        // with drawn x has them where its own density puts them, and one with a spread has noise that changes
        // along x: the note gives both as the signal's own formulas
        let design = spec.x ? `xᵢ = ${fmt(spec.x[0])} + ${fmt(spec.x[1] - spec.x[0])}·i/(n − 1), i from 0`
            : 'tᵢ = i/(n − 1), i from 0';
        if (spec.place)
            design = `t = ${spec.says.x} for U uniform, drawn by the seed and sorted, the lowest then placed `
                + 'at 0 and the highest at 1';
        let draw = `y = f(t) + ${fmt(st.sigma)}·Z`;
        if (noise === 'bernoulli')
            draw = 'y = 1 with probability f(x), else 0';
        else if (noise === 'negbin')
            draw = `y = a count, negative binomial with mean f(t) and variance f + f²/${spec.size}`;
        else if (spec.spread)
            draw = `y = f(t) + ${spec.says.noise}·Z with σ = ${fmt(st.sigma)}`;
        // a signal with a draw of its own says the whole of it in words
        notes.push(spec.draw ? `${fmtInt(st.n)} observations, seed ${st.seed}: ${spec.says.recipe}`
            : `${design}; ${draw}, seed ${st.seed}`);
    }
    const n = y.length;
    const m = distinctCount(x);
    if (m < 4)
        return { error: 'Need at least 4 distinct x values.', columns };
    return { columns, notes, label, story, axes, x, y, fAt, noise, n, m, dataKey, edges: cellEdges(x) };
}

// The yardstick every target's score is read in (core/targets.js YARDSTICK), as the app's state, so that it is made
// as a band on show is (computeBand) and the same one is used where it is on show
const YARDSTICK_STATE = Object.freeze({ region: 'band', alpha: YARDSTICK.alpha, covariance: YARDSTICK.covariance,
    lambdaMode: YARDSTICK.criterion, featureScale: YARDSTICK.scale, nseg: null, diff: YARDSTICK.diff });
if (BAND_B !== YARDSTICK.B || BAND_SEED !== YARDSTICK.seed)
    throw new Error('the yardstick (core/targets.js YARDSTICK) is not made with the app\'s band draws and seed');

function bandKey(st, data) {
    let lambda = `${st.lambdaMode}:${st.undersmooth}`;
    if (st.lambdaMode === 'given')
        lambda = `given:${st.logLambda}`;
    else if (st.lambdaMode === 'scale')
        lambda = `scale:${st.featureScale}`;
    const kind = BOOT_REGIONS[st.region] ? `${st.region}:${st.bootWeights}` : st.covariance;
    return [data.dataKey, st.alpha, kind, lambda, st.nseg ?? 'auto', st.diff].join('|');
}

function familyOf(st) {
    let family = { kind: 'blocks', lambda: AN_LAMBDA };
    if (st.family === 'all')
        family = { kind: 'all' };
    else if (st.family === 'quarter' || st.family === 'every')
        family = { kind: 'overlapping', lambda: AN_LAMBDA, offsets: st.family === 'quarter' ? 4 : Infinity };
    if (st.anShare > 0)
        family.minShare = st.anShare;
    return family;
}

function anSegments(st, data) {
    const wanted = st.nseg ?? defaultSegments(data.m);
    return { nseg: Math.min(wanted, AN_MAX_SEGMENTS), capped: wanted > AN_MAX_SEGMENTS };
}

function regionKey(st, data) {
    if (st.region !== 'An')
        return bandKey(st, data);
    const tau = st.calibrate ? `cal:${st.alpha}` : st.tau;
    return ['An', data.dataKey, st.family, st.anShare, tau, anSegments(st, data).nseg].join('|');
}

/**
 * Aₙ over the chosen intervals, as boxes for phase 2 (an.js). A calibrated τ needs the null sample of the
 * multiscale statistic, which depends on the design and the intervals, not on y or α: it is cached by both.
 */
function computeAn(st, data, nullCache) {
    const start = performance.now();
    const family = familyOf(st);
    let intervals;
    try {
        intervals = familyIntervals(data.x, family);
    }
    catch (err) {
        if (err instanceof RangeError)
            return { error: err.message };
        throw err;
    }
    let tau = st.tau;
    let calibration = null;
    let calMs = null;
    if (st.calibrate) {
        const key = `${data.dataKey}|${st.family}|${st.anShare}`;
        let cal = nullCache.get(key);
        if (!cal) {
            const t = performance.now();
            cal = { sample: calibrateTau(data.x, intervals, { alpha: st.alpha, B: AN_B }).sample };
            cal.ms = performance.now() - t;
            remember(nullCache, key, cal);
            calMs = cal.ms;
        }
        const t = tauFromSample(cal.sample, st.alpha, data.n);
        tau = t.tau;
        calibration = { alpha: st.alpha, B: AN_B, family: 'chosen', tauLo: t.tauLo, tauHi: t.tauHi };
    }
    const an = anRegion(data.x, data.y, { family, tau, calibration });
    if (!(an.params.sigma > 0)) {
        return { error: 'σ̂ = 0: neighboring observations agree exactly, so Aₙ admits only the data themselves, '
            + 'which no spline fit can match' };
    }
    const { nseg, capped } = anSegments(st, data);
    const region = anBoxes(an, data.x, { nseg });
    region.claim = an.claim;
    region.nsegCapped = capped;
    return { region, an, intervals, family, calMs, ms: performance.now() - start };
}

function remember(cache, key, value) {
    cache.set(key, value);
    if (cache.size > CACHE_LIMIT)
        cache.delete(cache.keys().next().value);
}

function computeBand(st, data) {
    const boot = Boolean(BOOT_REGIONS[st.region]);
    const opts = boot
        ? { alpha: st.alpha, weights: st.bootWeights, diff: st.diff, seed: BAND_SEED,
            construction: BOOT_REGIONS[st.region],
            B: data.n <= BOOT_SMALL_N ? BOOT_B_SMALL : BOOT_B_LARGE }
        : { alpha: st.alpha, covariance: st.covariance, diff: st.diff, B: BAND_B, seed: BAND_SEED };
    if (st.nseg !== null)
        opts.nseg = st.nseg;
    if (st.lambdaMode === 'given') {
        opts.lambda = Math.exp(st.logLambda);
    }
    else if (st.lambdaMode === 'scale') {
        opts.criterion = 'scale';
        opts.scale = st.featureScale;
    }
    else {
        opts.criterion = st.lambdaMode;
        opts.undersmooth = st.undersmooth;
    }
    const start = performance.now();
    try {
        const region = boot ? bootstrapBand(data.x, data.y, opts) : bandRegion(data.x, data.y, opts);
        let noise = null; // the check needs 3 distinct x (or replicates) for its reference σ̂
        try {
            noise = checkNoise(data.x, data.y, region.params.fitted, region.params.sigma);
        }
        catch (err) {
            if (!(err instanceof RangeError))
                throw err;
        }
        return { region, noise, ms: performance.now() - start };
    }
    catch (err) {
        if (err instanceof RangeError)
            return { error: err.message };
        throw err;
    }
}

function starKey(st, data) {
    let shape = [st.flat];
    if (st.penalty === 'shaped')
        shape = [st.bendLength, st.extremumCost, st.inflectionCost, st.extremeTurns, st.flatWidth, st.flat];
    else if (st.penalty === 'power')
        shape = [st.q, st.flat];
    else if (st.penalty === 'leveled')
        shape = [st.leveling, st.levelSpan, st.levelSpanTo, st.straightening, st.straightSpan, st.straightTolerance,
            st.dataWeight];
    else if (st.penalty === 'pieces')
        shape = [st.pieceFlat, st.pieceLength];
    return [regionKey(st, data), st.penalty, ...shape, st.logKappa, st.epsilon, constraintKey(st)].join('|');
}

/** The anchors and the bounds that apply (bounds: bands only), as a cache key. */
function constraintKey(st) {
    const bounds = st.region === 'An' ? '' : `${st.lower}:${st.upper}`;
    return `${st.anchors.map(t => t.join(',')).join(';')}|${bounds}`;
}

/**
 * The result with the fit's bounds applied to its band (anchors.js boundBand), memoized on the cached result:
 * {result}, or {result, error} with the unbounded band when the bounds disagree with it (no fit then). Aₙ and
 * unbounded settings return the result unchanged.
 */
function boundedResult(result, st) {
    if (!result.region || result.region.kind === 'An' || (st.lower === null && st.upper === null))
        return { result };
    result.bounded ??= new Map();
    const key = `${st.lower}:${st.upper}`;
    let out = result.bounded.get(key);
    if (!out) {
        try {
            const b = boundBand(result.region, st);
            const bounds = { lower: st.lower, upper: st.upper, clipped: b.clipped };
            out = { result: { ...result, region: { ...result.region, ...b, ladder: undefined, bounds,
                label: `${result.region.label}, ${boundsText(bounds)}` } } };
        }
        catch (err) {
            if (!(err instanceof RangeError))
                throw err;
            out = { result, error: err.message };
        }
        result.bounded.set(key, out);
    }
    return out;
}

/** "0 ≤ y ≤ 1", "y ≥ 0" or "y ≤ 1". */
function boundsText({ lower, upper }) {
    if (lower !== null && upper !== null)
        return `${fmt(lower)} ≤ y ≤ ${fmt(upper)}`;
    return lower !== null ? `y ≥ ${fmt(lower)}` : `y ≤ ${fmt(upper)}`;
}

function phase2Options(st, data) {
    const shaped = st.penalty === 'shaped';
    const power = st.penalty === 'power';
    const leveled = st.penalty === 'leveled';
    return { flat: st.flat, kappa: 10 ** st.logKappa, epsilon: st.epsilon,
        leveling: leveled ? { amount: st.leveling, span: st.levelSpan, spanTo: st.levelSpanTo } : undefined,
        straightening: leveled ? { amount: st.straightening, span: st.straightSpan, tolerance: st.straightTolerance }
            : undefined,
        // the data term is leveled differences' alone: the counting penalties do not take one (fit.js)
        data: leveled && st.dataWeight > 0 ? { x: data.x, y: data.y, weight: st.dataWeight } : undefined,
        shape: shaped ? { length: st.bendLength, extremum: st.extremumCost, inflection: st.inflectionCost,
            extremesBy: st.extremeTurns ? 'turns' : 'sides',
            flatWidth: st.flatWidth } : undefined,
        localMoves: shaped && st.localMoves,
        q: power ? st.q : undefined, anchors: makeAnchors(st.anchors) };
}

/** The positions in the (sorted, distinct) check grid of the distinct data x; the grid contains every data x. */
function dataPositions(grid, x) {
    const at = [];
    let j = 0;
    for (let i = 0; i < x.length; i++) {
        if (i > 0 && x[i] === x[i - 1])
            continue;
        while (grid[j] < x[i])
            j++;
        at.push(j);
    }
    return Int32Array.from(at);
}

/**
 * The phase-2 fit at the knob setting: a = ε·10^logRatio or a*·10^ambition, or for leveled differences
 * (ε + ω)·(fitScale/2π)⁴, at most the top of the range. Re-checked against the region on the whole check grid and
 * at the data x.
 */
function computeFit(st, region, star, data) {
    const opts = phase2Options(st, data);
    const shaped = st.penalty === 'shaped';
    const sparse = st.penalty === 'sparse' || shaped;
    const power = st.penalty === 'power';
    const leveled = st.penalty === 'leveled';
    const piecewise = st.penalty === 'pieces';
    let wanted = st.ambitionFrom === 'ratio' ? st.epsilon * 10 ** st.logRatio
        : star.ambition * 10 ** st.ambition;
    if (leveled)
        wanted = scaleAmbition(st.fitScale, st.epsilon + st.dataWeight);
    else if (piecewise)
        wanted = st.epsilon * 10 ** st.pieceRatio;
    const a = Math.min(wanted, star.top);
    const spec = { ...regionSpec(region, { ...opts, ambition: a }), shape: opts.shape, q: opts.q };
    const knots = { xl: spec.xl, xr: spec.xr, nseg: spec.nseg };
    const G = region.center.length;
    let fit;
    let spansHold = false;
    if (piecewise)
        fit = fitPieces(spec, { flat: st.pieceFlat, length: st.pieceLength });
    else if (leveled) {
        fit = fitLeveled({ ...spec, leveling: opts.leveling, straightening: opts.straightening }, { ambition: a });
        // The unsquared spans' costs do not shrink with the ambition, so they can hold the fit outside the region
        // at every ambition by themselves: then the basis is not to blame, and the warning must not say it is.
        if (star.unreachable && (fit.spans > 0 || fit.straightStretches)) {
            const plain = fitLeveled({ ...spec, leveling: { ...opts.leveling, amount: 0 },
                straightening: { ...opts.straightening, amount: 0 } }, { ambition: star.ambition });
            spansHold = plain.maxRatio <= 1 + LEAVE_TOL;
        }
    }
    else if (power)
        fit = fitPower({ ...spec, ...powerLambdas({ ambition: a, q: opts.q, flat: opts.flat, G,
            nseg: spec.nseg }) });
    else if (shaped)
        fit = fitShaped({ ...spec, ...shapedLambdas({ ambition: a, flat: opts.flat, G }) },
            { localMoves: opts.localMoves });
    else if (sparse)
        fit = fitSparse({ ...spec, ...sparseLambdas({ ambition: a, flat: opts.flat, G }) });
    else
        fit = fitIterated(spec);
    const ratios = fit.g.map((g, j) => Math.abs(g - region.center[j]) / region.half[j]);
    let argMax = 0;
    for (let j = 1; j < ratios.length; j++) {
        if (ratios[j] > ratios[argMax])
            argMax = j;
    }
    let atData = null; // band only: Aₙ's boxes are all at the data
    if (region.dataAt) {
        atData = 0;
        for (const j of region.dataAt) {
            if (ratios[j] > 1 + LEAVE_TOL)
                atData++;
        }
    }
    let leaving = 0;
    for (const r of ratios) {
        if (r > 1 + LEAVE_TOL)
            leaving++;
    }
    return { ...fit, a, sparse, shaped, power, leveled, piecewise, q: opts.q, clamped: wanted > star.top, argMax, leaving,
        leavingAtData: atData, opts, knots, anchors: opts.anchors, spansHold };
}

/**
 * The Fit panel's rows for leveled differences: the stretches the spans' cost made level, those the straightening
 * made straight, and the data term.
 */
function addLeveledRows(add, st, an, fit) {
    // the spans are shares of the spline's range, not of the region's grid (Aₙ's is one x per interval)
    const { xl, xr } = fit.knots;
    const x = share => fmt(xl + share * (xr - xl));
    // a stretch that reaches an end of x: the spans' ends are sums of steps, so the last is 1 only to rounding
    const first = from => from <= STRETCH_END_TOL;
    const last = to => to >= 1 - STRETCH_END_TOL;
    const stretchText = stretches => stretches.map(([from, to]) => {
        if (first(from) && last(to))
            return 'all of x';
        if (first(from))
            return `x ≤ ${x(to)}`;
        return last(to) ? `x ≥ ${x(from)}` : `${x(from)} to ${x(to)}`;
    });
    if (fit.levelStretches) {
        const parts = stretchText(fit.levelStretches);
        const longest = Math.max(st.levelSpan, st.levelSpanTo);
        const lengths = longest > st.levelSpan ? `${fmt(100 * st.levelSpan)}% to ${fmt(100 * longest)}%`
            : `${fmt(100 * st.levelSpan)}%`;
        add('level stretches', parts.length ? parts.join(', ') : 'none', `leveling by ${fmt(st.leveling)} on `
            + `spans of ${lengths} of x: a steady trend that rises less than about ${fmt(leveledRise(st))} `
            + `half-widths across the x range is leveled whole, a steeper one keeps its slope and has each end `
            + `moved toward the other by up to about ${fmt(st.leveling)}. `
            + 'Level means a span that rises by less than 0.001 of the region\'s median half-width: the cost '
            + 'is smoothed below 0.0001, so no rise is exactly zero',
        'For every span of that length, wherever it lies, the fit pays for the span\'s rise (its root-mean-square '
            + 'slope times its length), not for the rise squared. The sum is still convex. A small rise is then '
            + 'cheaper to take out whole than to keep, so a stretch can be level, and a large rise is kept with a '
            + 'bias. The spans overlap: where the slope keeps its sign their costs add up to a pull on the two '
            + 'ends of the trend, and within a span they favor an evenly spread rise, so they level wiggles and '
            + 'slow drifts, widen a rise that is narrower than a span, and do not make a short step inside a '
            + 'rise. The rise that is leveled whole is 12 × (1 − span) × the spans\' mean length × the leveling '
            + '(12 × span × (1 − span) × the leveling with one length). Measured on a line it is a sharp edge '
            + 'with spans of 20% or of several lengths, and a soft one at short spans, where the squared bends '
            + 'round the fit: with spans of 10% and a feature scale of 13%, the defaults, about a tenth of such '
            + 'a rise is left, and a trend of twice it keeps about 40% of its rise. The cost is in units of the '
            + 'pull toward the center and the data, so the knobs mean the same at every feature scale.');
    }
    if (fit.straightStretches) {
        const parts = stretchText(fit.straightStretches);
        add('straight stretches', parts.length ? parts.join(', ') : 'none', `straightening by `
            + `${fmt(st.straightening)} on spans of ${fmt(100 * st.straightSpan)}% of x`
            + (st.straightTolerance > 0 ? `, a span's cost leveling off past ${fmt(st.straightTolerance)} `
                + 'half-widths off straight' : '') + '. Straight means a span that '
            + 'turns by less than 0.001 of the region\'s median half-width over its length: the cost is smoothed '
            + 'below 0.0001, so no turn is exactly zero',
        'For every span of that length, wherever it lies, the fit pays for how much it turns there (its change of '
            + 'slope, root-mean-square, times the span\'s length), not for that squared. The sum is still convex. A '
            + 'small turn is then cheaper to take out whole than to keep, so a stretch can be exactly straight, and '
            + 'a straight line costs nothing. Where the fit bends one way, the spans\' costs add up to its whole '
            + 'turn however it is spread, so the fit keeps straight sides and gathers its bend between them: it '
            + 'straightens wiggles and gentle curves, and it widens a bend that is tighter than a span. The number '
            + 'is set on a parabola held to stay one, whose middle it would move toward its chord by about that '
            + 'many half-widths; the fit is not held so, and what it straightens whole is measured, not derived '
            + '(a wiggle of 0.3 half-widths, three periods on a line, at 0.2 on spans of 10%). The cost is in units '
            + 'of the pull toward the center and the data, as the leveling\'s. With a tolerance, a span\'s cost levels '
            + 'off once it is that far off straight (smoothly: τ·(1 − e^(−d/τ)) in its distance d), so a bend that '
            + 'cannot practically be made straight costs about the same however sharp or wide it is, and is not '
            + 'widened. The sum is then not convex: the fit is a minimum near the fit without the spans, where the '
            + 'reweighting starts.');
    }
    add('data term ω', fmt(st.dataWeight), st.dataWeight > 0
        ? `least squares of the observations, per ${an ? 'interval' : 'check-grid point'} and in median half-widths: `
            + 'ω = ε pulls the fit toward the observations as hard as ε pulls it toward the center where the '
            + 'half-width is the median. With little ambition the fit therefore goes toward the observations\' own '
            + 'B-spline regression, held by the region, not toward the region\'s center'
        : 'none: the data enter through the region alone');
}

/**
 * Where box k of a region is, for readouts: a band's grid point, or an Aₙ interval of observations.
 */
function boxPlace(region, k, x) {
    if (region.kind !== 'An')
        return `at x = ${fmt(region.grid[k])}`;
    const lo = region.region.lo[k];
    const hi = region.region.hi[k];
    return lo === hi ? `at the observation x = ${fmt(x[lo])}`
        : `on the interval x = ${fmt(x[lo])} – ${fmt(x[hi])} (${fmtInt(hi - lo + 1)} observations)`;
}

function renderFitReadouts(sel, region, star, fit, st, x) {
    sel.append('h2').text('Fit');
    const an = region.kind === 'An';
    const G = region.center.length;
    const ratio = an ? '|w(I)|/c' : '|g − c|/h';
    const v = sel.append('p').attr('class', `verdict ${fit.leaving === 0 ? 'ok' : 'bad'}`);
    if (fit.outside === 0) {
        v.append('strong').text(`fit ∈ ${an ? 'Aₙ' : 'region'}`);
        v.append('span').text(` on every ${an ? 'interval' : 'check-grid point'} (largest ${ratio} = `
            + `${fmt(fit.maxRatio)}).`);
    }
    else if (fit.leaving === 0) {
        const boxes = an ? `${fit.outside === 1 ? 'box is' : 'boxes are'} touched` : `grid ${fit.outside === 1
            ? 'point touches' : 'points touch'} the edge`;
        v.append('strong').text(`fit within ${an ? 'Aₙ' : 'the region'} to 1% of its ${an ? 'threshold'
            : 'half-width'}`);
        v.append('span').text(`: largest ${ratio} = ${d3.format('.4f')(fit.maxRatio)}, `
            + `${boxPlace(region, fit.argMax, x)}; ${fmtInt(fit.outside)} ${boxes} from outside, as a soft region `
            + 'allows.');
    }
    else {
        const atData = fit.leavingAtData === null ? ''
            : ` (${fmtInt(fit.leavingAtData)} of ${fmtInt(region.dataAt.length)} data x)`;
        v.append('strong').text(`fit ∉ ${an ? 'Aₙ' : 'region'}`);
        v.append('span').text(` by more than 1% at ${fmtInt(fit.leaving)} of ${fmtInt(G)} `
            + `${an ? 'intervals' : 'check-grid points'}${atData}; largest ${ratio} = ${fmt(fit.maxRatio)}, `
            + `${boxPlace(region, fit.argMax, x)}.`);
    }
    v.node().append(infoIcon(an
        ? `Checked against the region above, ${region.label}, on its ${fmtInt(G)} intervals: the fit's mean over each `
            + 'interval of observations must lie within c/√|I| of the mean of y there. Aₙ looks only at the '
            + 'observations, so between them the ambition penalty alone shapes the fit. The region is soft: '
            + 'leaving it costs κ per squared box half-height, and the check says by how much.'
        : fit.piecewise ? `Checked against the region above, the ${region.label}, on its check grid. For flat and `
            + 'sloped pieces the region is hard: the search allows no piece that leaves a box, so the largest ratio '
            + 'is at most 1, up to rounding.'
            : `Checked against the region above, the ${region.label}, on its check grid. The region is soft: leaving `
            + 'it costs κ per squared half-width, so the fit can cross its edge, and the check says by how much.',
    'the check'));
    if (fit.piecewise) {
        renderPiecesRows(sel, region, fit, st);
        return;
    }
    // leveled differences take their ambition from the feature scale, whatever a* is
    const shownAt = fit.leveled ? 'The fit shown is at the feature scale\'s ambition.'
        : 'The fit shown is at the smallest ambition searched.';
    if (star.unreachable && fit.spansHold) {
        const holding = [st.leveling > 0 ? `the leveling (by ${fmt(st.leveling)})` : '',
            st.straightening > 0 ? `the straightening (by ${fmt(st.straightening)})` : ''].filter(Boolean)
            .join(' and ');
        const both = st.leveling > 0 && st.straightening > 0;
        sel.append('p').attr('class', 'warning').text(`${holding[0].toUpperCase()}${holding.slice(1)} hold`
            + `${both ? '' : 's'} the fit outside ${an ? 'Aₙ' : 'the region'} at `
            + `every ambition: the largest ${ratio} is ${fmt(star.fit.maxRatio)} at the smallest ambition searched, `
            + `and without ${both ? 'them' : 'it'} the fit there is inside. ${both ? 'They do' : 'It does'} not `
            + `shrink with the feature scale; a smaller value brings the fit back. ${shownAt}`);
    }
    else if (star.unreachable && fit.anchors) {
        sel.append('p').attr('class', 'warning').text(`No fit through the ${fit.anchors.x.length === 1 ? 'anchor'
            : 'anchors'} gets inside ${an ? 'Aₙ' : 'the region'}, even with no ambition: the largest ${ratio} is `
            + `${fmt(star.fit.maxRatio)}. The data disagree with an anchor, or the basis cannot bend sharply enough `
            + `between an anchor and the region. ${shownAt}`);
    }
    else if (star.unreachable) {
        sel.append('p').attr('class', 'warning').text(`No fit with this basis gets inside ${an ? 'Aₙ' : 'the region'}, `
            + `even with no ambition: the largest ${ratio} is ${fmt(star.fit.maxRatio)}. A cubic spline on `
            + `${region.params.nseg} equal segments cannot follow the data closely enough for the shortest `
            + 'intervals (a sharp jump or peak); more segments may help'
            + `${an ? ` (at most ${AN_MAX_SEGMENTS} here)` : ''}. ${shownAt}`);
    }
    if (!fit.converged) {
        sel.append('p').attr('class', 'warning').text(`The iteration stopped after ${fit.iterations} solves without `
            + 'settling which points are outside: the fit is not the exact minimizer.');
    }
    if ((fit.power || fit.leveled) && !fit.settled) {
        sel.append('p').attr('class', 'warning').text(`The reweighting was still lowering the objective after `
            + `${fit.reweights} reweightings: the fit shown is where it stopped, not the minimizer.`);
    }
    if (fit.sparse && !fit.settled) {
        sel.append('p').attr('class', 'warning').text(`The bends and steps were still changing after `
            + `${fit.reweights} reweightings; the count shown is where the reweighting stopped.`);
    }
    const rows = [];
    const add = (label, value, note, tip) => rows.push({ label, value, note, tip });
    const top = fit.sparse ? 'the top of the range' : 'the largest ambition computed reliably';
    let ambitionNote;
    if (fit.leveled || st.ambitionFrom === 'ratio') {
        ambitionNote = `a/ε = ${fmtExp(10 ** st.logRatio)} with ε = ${fmt(st.epsilon)}`;
        if (fit.leveled) {
            ambitionNote = `(ε + ω)·(T/2π)⁴ for the feature scale T = ${fmt(st.fitScale)} of the x range, with `
                + `ε = ${fmt(st.epsilon)} and ω = ${fmt(st.dataWeight)}`;
        }
        const d = Math.log10(fit.a / star.ambition);
        const shown = Math.abs(d).toFixed(1);
        if (fit.clamped)
            ambitionNote += `, beyond ${top}; using that`;
        else if (star.unreachable)
            ambitionNote += '; no a*: the fit is outside the region at every ambition searched';
        else if (star.capped)
            ambitionNote += `; no ambition up to ${top} (${fmtExp(star.ambition)}) takes the fit outside the region`;
        else if (shown === '0.0')
            ambitionNote += `; at a*, the largest ambition before the fit leaves the region`;
        else
            ambitionNote += `; ${shown} decades ${d > 0 ? 'above' : 'below'} a* = ${fmtExp(star.ambition)}, the `
                + 'largest before the fit leaves the region';
    }
    else {
        const decades = `${Math.abs(st.ambition)} decade${Math.abs(st.ambition) === 1 ? '' : 's'} `
            + `${st.ambition > 0 ? 'above' : 'below'} a*`;
        if (star.unreachable)
            ambitionNote = 'no a*: the fit is outside the region at every ambition searched';
        else if (star.capped)
            ambitionNote = `a*: no ambition up to ${top} takes the fit outside the region`;
        else if (fit.clamped)
            ambitionNote = `${decades} is beyond ${top}; using that`;
        else if (st.ambition === 0)
            ambitionNote = 'a*, the largest ambition before the fit leaves the region';
        else
            ambitionNote = `${decades}; a* = ${fmtExp(star.ambition)} is the largest before the fit leaves the region`;
    }
    if (fit.sparse)
        ambitionNote += `. Each bend or step costs a per ${an ? 'interval' : 'check-grid point'}`;
    add('ambition a', fmtExp(fit.a), ambitionNote);
    const counted = st.flat === 0 ? 'bends' : st.flat === 1 ? 'steps' : 'bends and steps';
    let penaltyName = 'squared differences';
    if (fit.leveled)
        penaltyName = 'leveled differences';
    else if (fit.power && st.flat === 0)
        penaltyName = `|second differences|^q, q = ${fit.q}`;
    else if (fit.power)
        penaltyName = `|${st.flat === 1 ? 'first' : 'first and second'} differences|^q, q = ${fit.q}`;
    else if (fit.shaped && st.flat === 1)
        penaltyName = 'count of steps';
    else if (fit.shaped)
        penaltyName = st.flat === 0 ? 'shaped bends' : 'shaped bends and count of steps';
    else if (fit.sparse)
        penaltyName = `count of ${counted}`;
    let rounding = '';
    if (fit.shaped && st.flat === 1) {
        rounding = '. Entirely toward flat there are no bends to round: this is the count of steps';
    }
    else if (fit.shaped) {
        rounding = '. Shaped bends: the count of bends plus three costs on the shape of the fit. Each bend pays for '
            + 'the square of its second differences, which spreads a large turn over a wider, rounder bend; that '
            + `cost levels off at ${SHAPE_DEFAULTS.roundingLimit} of the center's range squared, so a turn the region `
            + 'forces to be sharp (a spike narrower than the bend length) costs at most about that much. Each '
            + 'extremum and inflection costs extra (rows below), and stretches kept monotone or bending one way are '
            + 'searched' + (st.flat > 0 ? '. Steps (free first differences, the share toward flat) are '
            + 'counted plainly, and the corners on either side of a step no wider than the bend length are not '
            + 'rounded; longer slopes are, at their bends' : '');
    }
    let penaltyNote = fit.sparse
        ? 'adaptive ridge (Frommlet & Nuel 2016), an approximation of the count: a local optimum, not proven fewest'
            + rounding
        : 'straighter (or flatter) everywhere; no piece is exactly straight';
    if (fit.power) {
        const integral = st.flat === 0 ? 'a·∫|g\'\'|^q' : st.flat === 1 ? 'a·∫|g\'|^q'
            : 'a·(θ·∫|g\'|^q + (1 − θ)·∫|g\'\'|^q)';
        penaltyNote = `${integral}: q = 2 is the squared differences, q = 1 ℓ₁ trend filtering (straight pieces `
            + 'and kinks; flat pieces and steps on first differences), toward 0 the count of bends (or steps); '
            + 'smaller q concentrates the turning into fewer bends. By '
            + 'majorize-minimize (iteratively reweighted squared differences): ' + (fit.q >= 1
            ? 'for q ≥ 1 the objective is convex and this is its minimizer'
            : 'for q < 1 the objective is not convex, and this is a local minimum from the fit without ambition');
    }
    if (fit.leveled) {
        penaltyNote = 'a·∫g″² with x in [0, 1]: squared second differences, as in an ordinary P-spline, the same '
            + 'everywhere. '
            + (fit.straightStretches ? 'Straighter everywhere, smoothly, and exactly straight only where the '
                + 'straightening, a cost on the turn of spans that is not squared, takes a turn out'
                : 'Straighter everywhere, smoothly; no piece is exactly straight')
            + (fit.levelStretches ? ', and level stretches come from the leveling alone, a cost on the rise of '
                + 'spans that is not squared' : fit.straightStretches ? '' : ' or level')
            + (fit.levelStretches || fit.straightStretches ? '. Convex; by majorize-minimize (iteratively '
                + 'reweighted squared differences) for the unsquared spans, which approaches the minimizer'
                : '. Convex, so the fit is the exact minimizer once the iteration settles');
    }
    add('penalty', penaltyName, penaltyNote);
    if (fit.leveled)
        addLeveledRows(add, st, an, fit);
    if (fit.sparse)
        addPieceRows(add, fit.pieces, region);
    if (fit.power) {
        addPieceRows(add, fit.pieces, region, 'Pieces where the fit is straight (or flat) to within 0.1% of the '
            + 'region\'s median half-width across the x range (second, or first, differences of its coefficients '
            + 'below that), and the bends (or steps) between them. Only for q ≤ 1 are pieces exactly straight (or '
            + 'flat); above, every difference is nonzero.');
    }
    if (fit.shaped && st.flat < 1)
        addShapeRows(add, fit, st);
    if (!fit.leveled) {
        add('toward', st.flat === 0 ? 'straight' : st.flat === 1 ? 'flat' : `${Math.round(100 * (1 - st.flat))}% `
            + `straight, ${Math.round(100 * st.flat)}% flat`, 'second (straight) and first (flat) differences of '
            + 'the coefficients');
    }
    add('ED', fmt(fit.ed), `effective dimension: the trace of the hat matrix, ${an ? 'the interval means of y'
        : `the center`}${fit.opts.data ? ' and the observations' : ''} as data${an ? ''
        : ` (band: ${fmt(region.params.ed)})`}${fit.sparse
        ? '; about the polynomial\'s coefficients plus one per free difference' : ''}${fit.levelStretches
        || fit.straightStretches ? '; of the last reweighted system, approximate for the unsquared spans' : ''}`);
    add('κ', fmtExp(fit.opts.kappa), 'weight on the squared distance outside the region');
    let pullNote = 'weight on the squared distance from the center';
    if (an)
        pullNote = 'weight on the squared distance from the box centers, the interval means of y';
    else if (region.target)
        pullNote = 'weight on the squared distance from the bootstrap replicates\' median (reflected as the band\'s '
            + 'edges are), not the midpoint of the edges, which a long tail on one side moves away from the estimate';
    add('ε', fmt(fit.opts.epsilon), pullNote);
    add('basis', `${region.params.nseg} segments`, an
        ? `cubic, equal segments over the data's x range${region.nsegCapped ? `; capped at ${AN_MAX_SEGMENTS}` : ''}`
        : 'cubic, on the band\'s knots');
    if (fit.anchors) {
        const k = fit.knots;
        const slopeText = v => (v === 0 ? 'level' : `slope ${fmt(v)}`);
        const list = Array.from(fit.anchors.x, (v, a) => `(${fmt(v)}, ${fmt(fit.anchors.y[a])}${Number.isNaN(
            fit.anchors.slope[a]) ? '' : `, ${slopeText(fit.anchors.slope[a])}`})`).join(', ');
        const beyond = Array.from(fit.anchors.x).filter(v => v < k.xl || v > k.xr).length;
        const slopes = fit.slopeGap === undefined ? ''
            : `, and its slope where one is set (largest miss ${fmtExp(fit.slopeGap)})`;
        add(fit.anchors.x.length === 1 ? 'anchor' : 'anchors', list, `the fit passes through ${fit.anchors.x.length
            === 1 ? 'it' : 'them'} exactly (largest miss ${fmtExp(fit.anchorGap)}, rounding)${slopes}${beyond
            ? `; beyond x = ${fmt(k.xl)} – ${fmt(k.xr)} by a straight line, the tangent at that end` : ''}`,
        'Points you set that the fit must pass through, imposed as exact equalities in every solve; an anchor '
            + 'with a slope also sets the fit\'s slope there (level: 0). They are not data: the region does not '
            + 'know about them, so an anchor the data disagree with pushes the fit out of the region, and the check '
            + 'above says so. Each anchor, and each slope, spends one effective dimension. Beyond the basis\'s knots '
            + 'the fit continues as the tangent line at the nearer end, so an anchor there sets the end\'s value and '
            + 'slope together (a slope there is that line\'s): the straight bridge is the least ambitious way to '
            + 'reach it.');
    }
    if (fit.power || fit.levelStretches || fit.straightStretches) {
        add('solver', `${fit.iterations} solves`, `majorize-minimize: ${fit.reweights} reweighting`
            + `${fit.reweights === 1 ? '' : 's'}; ${fit.settled ? 'the objective settled' : 'not settled'}`);
    }
    else if (fit.sparse) {
        add('solver', `${fit.iterations} solves`, `adaptive ridge: ${fit.reweights} reweighting`
            + `${fit.reweights === 1 ? '' : 's'}; ${fit.settled ? 'the joins settled' : 'the joins had not settled'}; `
            + `${fit.pruned} dropped by backward `
            + `elimination; the final fit is ${fit.converged ? 'the exact minimizer for its joins' : 'not converged'}`
            + (fit.countStart ? '; the reweighting was the plain count\'s: its joins, refit with shaped bends, '
                + 'gave a lower objective than the shaped search\'s own' : ''));
    }
    else {
        const shortened = fit.damped ? `; ${fit.damped} step${fit.damped === 1 ? '' : 's'} shortened by the line `
            + 'search' : '';
        add('solver', `${fit.iterations} solve${fit.iterations === 1 ? '' : 's'}`, `iterated weights: `
            + `${fit.converged ? 'converged, the exact minimizer' : 'not converged'}${shortened}`);
    }
    add('computed in', `${fmt(fit.ms)} ms`, `this fit; finding a* took ${star.fits} fits, ${fmt(star.ms)} ms`);
    appendRows(sel, rows);
}

/** The Fit panel's rows for flat and sloped pieces (pieces.js fitPieces), which share few with the splines'. */
function renderPiecesRows(sel, region, fit, st) {
    const rows = [];
    const add = (label, value, note, tip) => rows.push({ label, value, note, tip });
    const G = region.center.length;
    add('ambition a', fmtExp(fit.a), `a/ε = ${fmtExp(10 ** st.pieceRatio)} with ε = ${fmt(st.epsilon)}: a sloped `
        + 'piece costs at least a, against ε times the mean squared distance from the center in half-widths; no a*, '
        + 'since the region is hard');
    add('penalty', 'flat and sloped pieces', 'a continuous, piecewise-linear fit. A flat piece of length L (share '
        + 'of the x range) costs φ·ℓ/(ℓ + L), less the longer it is; a sloped one 1 + L/ℓ, more the longer it is, '
        + 'so a rise is a short steep piece between flat ones unless a long slope costs less than the steps the '
        + 'region would need. By dynamic programming: the exact minimizer over knots at check-grid points and '
        + 'levels on a ladder of step Δ (plus each box\'s edges and center), not over all levels: where a flat '
        + 'piece must fit a window narrower than Δ, the ladder decides whether it can, and moving the ladder by a '
        + 'fraction of Δ changed the pieces on 1 of 49 examples and signals and the objective by over 10% on 3 more',
    'Flat pieces are cheap and get cheaper as they lengthen; sloped pieces are dear and get dearer as they '
        + 'lengthen, which prefers sharp steps. Every piece also costs at least something, which prefers fewer '
        + 'pieces. The fit must stay inside the region (a hard constraint), and the pull toward the center breaks '
        + 'ties and, at a small ambition, adds pieces that follow the center more closely.');
    const range = fit.knots.xr - fit.knots.xl;
    const listed = fit.parts.slice(0, PIECES_LISTED).map(p => (p.flat
        ? `flat ${fmt(p.x0)} to ${fmt(p.x1)} at ${fmt(p.y0)}`
        : `sloped ${fmt(p.x0)} to ${fmt(p.x1)} (${fmt(100 * (p.x1 - p.x0) / range)}% of x), ${fmt(p.y0)} to `
            + `${fmt(p.y1)}`));
    const more = fit.parts.length > PIECES_LISTED ? `; and ${fmtInt(fit.parts.length - PIECES_LISTED)} more` : '';
    add('pieces', `${fmtInt(fit.flats)} flat, ${fmtInt(fit.slopes)} sloped`, `${listed.join('; ')}${more}`);
    add('flat piece φ', fmt(st.pieceFlat), 'a flat piece\'s cost at length 0, in sloped pieces\' fixed costs');
    add('piece length ℓ', fmt(st.pieceLength), `share of the x range: a flat piece this long costs φ/2, a sloped `
        + `one 2; a slope across all of x costs ${fmt(1 + 1 / st.pieceLength)}`);
    add('ED', fmt(fit.ed), 'free values: the knots, less one per flat piece (a constant has 1, a line 2)');
    add('ε', fmt(st.epsilon), 'weight on the squared distance from the center');
    add('knots', `${fmtInt(fit.knotCandidates)} of ${fmtInt(G)} grid points`, `where a piece may end${fit.knotCandidates
        < G ? ', spread evenly over x' : ''}; levels on a ladder of step Δ = ${fmt(fit.levelStep)} (0.05 median `
        + 'half-widths), and each box\'s edges and center');
    add('computed in', `${fmt(fit.ms)} ms`, 'this fit');
    appendRows(sel, rows);
}

/**
 * The rule of thumb behind λ: its kernel width, its inputs, and the effective dimension λ was matched to.
 * Matched before undersmoothing, so the band's ED differs from the rule's by the undersmoothing.
 */
function addRuleRow(add, p) {
    const r = p.rule;
    const inputs = p.lambdaSource === 'silverman'
        ? `0.9·min(sd, IQR/1.34)·n^(−1/5) with sd = ${fmt(r.sd)}, IQR = ${fmt(r.iqr)} of x, n = ${fmtInt(r.n)}`
        : `from a pilot quartic: its residual σ̃ = ${fmt(r.sigma)} and root-mean-square curvature `
            + `${fmt(r.curvature)} (units of y per x²)`;
    add('rule width', Number.isFinite(r.h) ? `h = ${fmt(r.h)}` : 'h = ∞', `${inputs}. A Gaussian local linear `
        + `smoother of this width has ED ${fmt(r.ed)} on these x; λ is the one whose P-spline has that ED`
        + (p.undersmooth === 1 ? '' : ', before undersmoothing'),
    'A rule of thumb gives the width of a kernel smoother without searching over λ. The P-spline λ is the one with '
        + 'the same effective dimension (trace of the hat matrix), the usual way to compare smoothers of different '
        + 'kinds.');
}

/** Rows for shaped bends: the bend length, the widest bend, and the extremes and inflections the bends make. */
function addShapeRows(add, fit, st) {
    const widest = fit.bends.reduce((a, b) => Math.max(a, b.to - b.from + 1), 0);
    add('bend length', st.bendLength.toFixed(3), `a bend leaves its tangent by one median half-width over this `
        + `fraction of the x range; the widest bend spans ${fmtInt(widest)} second `
        + `difference${widest === 1 ? '' : 's'} of the coefficients`);
    const each = cost => (cost > 0 ? `each costs ${fmt(cost)} plain bend${cost === 1 ? '' : 's'} more`
        : 'no extra cost');
    if (st.extremeTurns) {
        add('extremes', fmtInt(fit.extremes), `turns of the fit's coefficients, wherever its bends end (a wiggle `
            + `smaller than 5% of the median half-width is no turn); at least as many as the fit itself has; `
            + `${each(st.extremumCost)}. A prototype: Advanced, extremes by turns`,
        'Local maxima and minima of the fit, counted at every turn.');
    }
    else {
        add('extremes', fmtInt(fit.extremes), `bends whose two sides slope in opposite directions (a straight piece `
            + `that rises less than 5% of the median half-width counts as level); a turn inside one wide bend is not `
            + `counted; ${each(st.extremumCost)}`,
        'Local maxima and minima of the fit, counted at its bends.');
    }
    add('inflections', fmtInt(fit.inflections), `changes of the sign of the second differences of the coefficients; `
        + each(st.inflectionCost), 'Places where the fit changes from bending one way to the other.');
    if (st.extremumCost > 0 || st.inflectionCost > 0) {
        add('shape search', `${fmtInt(fit.shapeAccepted)} kept of ${fmtInt(fit.shapeTried)}`, 'stretches kept '
            + 'monotone or bending one way, searched (the others were ruled out: the region forces their extremes '
            + 'or inflections) and kept because the whole cost fell; greedy, a local optimum',
        'How often removing an extremum or an inflection paid.');
    }
    if (st.localMoves) {
        const applies = st.flat > 0 && st.flat < 1;
        add('local moves', applies ? `${fmtInt(fit.localMoves)} kept of ${fmtInt(fit.localTried)}` : 'not used',
            applies ? 'after the usual search, the steps and bends were moved one at a time (an end in or out, a '
                + 'step slid, two slopes joined, a slope carried to an end of the range), each tried by an exact '
                + 'refit, and the move that lowered the cost most was kept, until none did; still a local optimum. '
                + 'a* is from the usual search. A prototype: Advanced, local search'
                : 'the local search needs a share toward flat above 0% and below 100%',
            'How many moves of the steps and bends lowered the cost.');
    }
    if (st.flatWidth !== 0) {
        const u = fit.stepWeights;
        const less = st.flatWidth > 0;
        const most = u ? (less ? Math.min(...u) : Math.max(...u)) : 1;
        const changed = u ? u.filter(v => v !== 1).length : 0;
        add('flat by width', u ? `×${fmtShort(most)} at the widest` : 'not used',
            u ? `the share toward flat counts ${less ? 'less' : 'more'} where the region is wide: a sloped piece `
                + 'of the fit costs its usual share times (half-width there ÷ median half-width)^'
                + `${fmtShort(-st.flatWidth)} where the region is wider than its median, at the widest `
                + `×${fmtShort(most)}; ${fmtInt(changed)} of ${fmtInt(u.length)} coefficient steps are weighed, `
                + 'and where the region is no wider than its median nothing changes'
                + `${st.region === 'An' ? '. On Aₙ the half-width at a place is the median over the boxes for '
                    + 'interval means centered within a segment of it, of every length; the weights were not '
                    + 'tried on targets there' : ''}. a* is found with the same weights; the top of the `
                + 'ambition\'s range is the unweighted one. A prototype: Advanced, flat by region width'
                : 'the weights need a share toward flat above 0%',
            'How much less (a power above 0) or more (below 0) a level stretch is favored where the region is '
            + 'widest.');
    }
}

/**
 * Rows for a sparse fit's pieces: straight pieces and bends (second differences), flat pieces and steps (first).
 * A join's x is its middle coefficient's peak, good to about half a segment.
 */
function addPieceRows(add, pieces, region, tip) {
    const step = (region.params.xr - region.params.xl) / region.params.nseg;
    const digits = Math.max(0, -Math.floor(Math.log10(step / 2)));
    const plural = (k, word) => `${fmtInt(k)} ${word}${k === 1 ? '' : 's'}`;
    for (const { order, joins, pieces: k, atEnds } of pieces.orders) {
        const [piece, join] = order === 2 ? ['straight piece', 'bend'] : ['flat piece', 'step'];
        const ends = atEnds ? ` (${atEnds} at an end of the range)` : '';
        const where = joins.length
            ? `${join}s at x ≈ ${joins.map(j => j.x.toFixed(digits)).join(', ')} (± ${fmtShort(step / 2)}, half a `
                + 'segment)'
            : (order === 2 ? 'a straight line' : 'a constant');
        const what = order === 2
            ? 'Pieces where the fit is exactly straight (second differences of its coefficients are zero), and the '
                + 'short bends between them.'
            : 'Pieces where the fit is exactly flat (first differences of its coefficients are zero), and the '
                + 'steps between them.';
        add(order === 2 ? 'straight' : 'flat', `${plural(k, piece)}, ${plural(joins.length, join)}${ends}`, where,
            tip ?? what);
    }
}

function addLadderRows(add, region, x) {
    const an = region.kind === 'An';
    for (const rung of region.ladder) {
        const name = rung.shape === 'line' ? 'a straight line' : 'a constant';
        add(name, `${rung.fits ? 'fits inside' : 'does not fit'} (${fmt(rung.ratio)})`,
            `the best (minimax) ${rung.shape} reaches `
            + `${an ? '|w(I)|/c' : '|g − c|/h'} = ${fmt(rung.ratio)}, ${boxPlace(region, rung.argMax, x)}; exact `
            + `${an ? 'on every interval' : 'on the check grid'}`);
    }
}

function renderAnReadouts(sel, result, truthCheck, data) {
    const { region, an } = result;
    const p = an.params;
    if (truthCheck) {
        const v = sel.append('p').attr('class', `verdict ${truthCheck.ok ? 'ok' : 'bad'}`);
        v.append('strong').text(`true f ${truthCheck.ok ? '∈' : '∉'} Aₙ`);
        v.append('span').text(truthCheck.ok
            ? ` on every interval (largest |w(I)|/c = ${fmt(truthCheck.maxRatio)}).`
            : ` on ${fmtInt(truthCheck.violations)} of ${fmtInt(an.lo.length)} intervals (largest |w(I)|/c = `
                + `${fmt(truthCheck.maxRatio)}, ${boxPlace(region, truthCheck.argMax, data.x)}).`);
    }
    appendClaim(sel, shortClaim(result), `${region.claim} Aₙ bounds the residuals' sum over each interval of the `
        + 'observations: |Σ_I (y − g)| ≤ c·√|I|.');
    const rows = [];
    const add = (label, value, note, tip) => rows.push({ label, value, note, tip });
    addLadderRows(add, region, data.x);
    add('σ̂', fmt(p.sigma), 'from first differences (Davies, Kovac & Meise eq. 10), tie-aware',
        'Estimated standard deviation of the noise, units of y. First differences of y are nearly free of the '
        + 'signal, so σ̂ needs no fit.');
    const cal = p.calibration;
    add('τ', fmt(p.tau), cal
        ? `calibrated for coverage ${fmt(cal.alpha)} by Monte Carlo (B = ${fmtInt(cal.B)}) for this n, design and `
            + `intervals; Monte Carlo 95% interval ${fmt(cal.tauLo)} – ${fmt(cal.tauHi)}`
        : 'given');
    add('threshold c', fmt(an.scale), 'σ̂·√(τ log n), units of y');
    const f = result.family;
    const lengths = `lengths ${[1, 2, 3].map(k => f.lambda ** (k - 1)).join(', ')}, …`;
    const kind = {
        blocks: `the paper's blocks, ${lengths}`,
        overlapping: `overlapping windows, ${lengths}, ${f.offsets === Infinity ? 'at every position'
            : `in steps of 1/${f.offsets} of the length`}`,
        all: 'every interval',
    };
    const shortest = f.minShare > 0 ? `; only those spanning at least ${fmtShort3(100 * f.minShare)}% of the x range`
        : '';
    add('intervals', fmtInt(an.lo.length), kind[f.kind] + shortest);
    add('box half-height', `${fmt(d3.min(region.half))} – ${fmt(d3.max(region.half))}`, 'c/√|I|, units of y');
    add('computed in', `${fmt(result.ms)} ms`, result.calMs === null
        ? (cal ? 'the calibration sample was already computed for these x and intervals' : '')
        : `including ${fmt(result.calMs)} ms to simulate the calibration sample`);
    appendRows(sel, rows);
}

/**
 * Readout rows {label, value, note?, tip?}: label and value shown; the tip (what the item is) and the note (how
 * this value came about) behind an ⓘ on the label, so the readouts stay compact while every detail stays one
 * hover or tap away.
 */
function appendRows(sel, rows) {
    const dl = sel.append('dl');
    for (const r of rows) {
        const dt = dl.append('dt').text(r.label);
        const text = [r.tip, r.note ? sentence(r.note) : ''].filter(Boolean).join(' ');
        if (text)
            dt.node().append(infoIcon(text, r.label));
        dl.append('dd').text(r.value);
    }
}

/**
 * The noise check's row (noisecheck.js): the band fit's σ̂ against the noise neighboring observations show, and the
 * lag-1 autocorrelation of its residuals.
 */
function addNoiseRow(add, c) {
    const [lo, hi] = c.ratioLimits;
    const lag = c.lagLimits
        ? `residuals' lag-1 r ${fmtShort(c.lag1)} (expected ${fmtShort(c.lagLimits[0])} to ${fmtShort(c.lagLimits[1])})`
        : `lag-1 r not judged with fewer than 10 distinct x`;
    const status = { ok: 'ok', spread: 'see note' }[c.verdict] ?? 'flagged';
    add('σ̂ check', `${fmtShort(c.ratio)} (${status})`,
        `σ̂ ÷ ${fmt(c.reference)} from neighboring observations, expected ${fmtShort(lo)} – ${fmtShort(hi)}; ${lag}`,
        'Does the fit leave the noise the data show? The reference σ̂ comes from each observation\'s distance to the '
        + 'line through its neighbors (pure error between replicates at a tied x), which does not depend on λ. A '
        + 'ratio far below 1 means the fit follows the noise; above 1, it misses structure or the noise has heavy '
        + 'tails or unequal variance, told apart by whether the residuals run in streaks along x. The expected '
        + 'ranges hold 99.9% of fits to smooth curves with independent Gaussian noise. Serially correlated noise '
        + 'that the λ choice has absorbed into the fit fools both alike and is not detected.');
}

/** The noise check's finding as a sentence, or null when there is nothing to say. */
function noiseSentence(c) {
    // an infinite ratio has two causes: no reference (neighbors agree exactly, as when y is constant) or no σ̂
    if (!(c.reference > 0)) {
        return 'Neighboring observations agree exactly, so they show no noise to compare the band\'s σ̂ with; the '
            + 'noise check says nothing here.';
    }
    if (!Number.isFinite(c.ratio))
        return 'The band\'s fit spends as many parameters as there are observations (ED ≥ n): it interpolates the '
            + 'data, and the band is meaningless. Fewer segments or a given λ may help.';
    const ratio = `its σ̂ is ${fmtShort(c.ratio)} times the ${fmt(c.reference)} neighboring observations show`;
    switch (c.verdict) {
    case 'follows':
        return `The band's fit follows the noise: ${ratio} (expected ${fmtShort(c.ratioLimits[0])} or more), so the `
            + 'band is too narrow. Fewer segments or a given λ may help.';
    case 'runs':
        return `The band's residuals run in streaks along x (lag-1 r ${fmtShort(c.lag1)}): the fit misses structure `
            + 'the data show (more segments may help), or the noise is positively correlated. Either way the band '
            + 'may not cover f.';
    case 'between':
        return `Observations at the same x agree more closely than the band's fit does (σ̂ ${fmt(c.reference)} within `
            + `an x, ${fmt(c.sigma)} around the fit), and the means at each x alternate around it (lag-1 r `
            + `${fmtShort(c.lag1)}): each x adds a deviation of its own, so the observations are not independent, `
            + 'as the band\'s claim assumes.';
    case 'alternates':
        return `The band's residuals alternate around its fit (lag-1 r ${fmtShort(c.lag1)}, expected `
            + `${fmtShort(c.lagLimits[0])} or more): the fit may follow part of the noise, or neighboring `
            + 'observations are negatively correlated.';
    case 'spread':
        return `The band's σ̂ is ${fmtShort(c.ratio)} times the ${fmt(c.reference)} neighboring observations show, `
            + 'without streaks: heavy tails or unequal variance, which the bootstrap band and the sandwich '
            + 'covariance allow.';
    default:
        return null;
    }
}

/** A short claim, shown, with the full statement behind an ⓘ. */
function appendClaim(sel, short, full) {
    const p = sel.append('p').attr('class', 'claim').text(short);
    p.node().append(infoIcon(full, 'the claim'));
}

/**
 * The bootstrap band's own readouts: its critical value, how far it reaches below and above the fit, and how
 * asymmetric it is (bootstrap.js).
 */
function addBootstrapRows(add, region) {
    const p = region.params;
    if (p.construction === 'percentile') {
        add('construction', 'pointwise', `central ${p.alpha} of B = ${fmtInt(p.B)} refits at each grid point`,
            'For comparison only: at each x, the refits\' (1 − α)/2 and (1 + α)/2 quantiles, not studentized or '
            + 'reflected. It holds at each x separately, not for the whole curve, so it is far narrower than a '
            + 'band for the curve must be; see the region\'s claim.');
    }
    else if (p.construction === 'capped') {
        add('capped', `${fmtShort(100 * p.capShare)}% of the grid`, 'edges pulled in to the lowest or highest refit',
            'For comparison only: the share of check-grid points where the bootstrap band reached past every '
            + 'refit and was pulled in to them. Its coverage claim no longer holds there; see the region\'s claim.');
    }
    if (p.construction !== 'percentile') {
        addBandQRows(add, p);
    }
    addReachRows(add, region);
}

function addBandQRows(add, p) {
    add('q below / above', `${fmt(d3.mean(p.qBelow))} / ${fmt(d3.mean(p.qAbove))}`, `averages over the grid; `
        + `pointwise tail level ${fmtShort(p.tailLevel)}, B = ${fmtInt(p.B)} replicates, `
        + `${p.weights === 'dirichlet' ? 'Dirichlet' : 'matched'} weights, refits to `
        + `${p.refit === 'exact' ? 'all orders' : 'first order'} in the weights`,
        'Critical values: the band reaches q·se below and above the fit, where se is the standard error for constant '
        + `noise. They are the replicates' upper and lower tail quantiles (standardized, pooled over ±${
            fmtShort(100 * p.window)}% of ${p.windowBy === 'points' ? 'the observations' : 'the x range'}) `
        + 'at the pointwise tail level that holds for a fraction α of the replicates everywhere at once. '
        + 'Reflected, as a bootstrap-t interval: when the replicates run high, f̂ itself may have run high, so the '
        + 'band reaches further below.'
        + (p.construction === 'capped' ? ' These are the uncapped band\'s.' : ''));
}

function addReachRows(add, region) {
    const p = region.params;
    add('half-width', `${fmt(d3.min(region.half))} – ${fmt(d3.max(region.half))}`, `below f̂ ${fmt(d3.min(p.down))} – `
        + `${fmt(d3.max(p.down))}, above ${fmt(d3.min(p.up))} – ${fmt(d3.max(p.up))}; units of y`,
        'Half the band\'s width, smallest to largest over the grid; the band is centered at its midpoint, which '
        + 'differs from the phase-1 fit f̂ where the band is asymmetric.');
    const ratios = p.up.map((u, j) => u / p.down[j]);
    add('above ÷ below', `${fmt(d3.min(ratios))} – ${fmt(d3.max(ratios))}`, '1 is symmetric',
        'The band\'s reach above the fit divided by its reach below, smallest to largest over the grid. Above 1 '
        + 'the replicates ran further below the fit there (a long lower tail of the residuals). The extremes are '
        + 'Monte Carlo estimates, and noise widens them: with B = 2000 replicates they varied by about ±0.05 from '
        + 'seed to seed, with 1000 by ±0.1.');
}

/** What a region contains and under which assumptions, in one line (the region's claim has the details). */
function shortClaim(result) {
    if (result.an) {
        const p = result.an.params;
        const level = p.calibration
            ? `Contains f with probability ≈ ${fmt(p.calibration.alpha)} (τ calibrated)`
            : `τ = ${fmt(p.tau)} is given, so its coverage is not calibrated`;
        const shortest = p.family?.minShare > 0 ? ` Features narrower than ${fmtShort3(100 * p.family.minShare)}% `
            + 'of the x range are not checked.' : '';
        return `${level}, if the noise is independent Gaussian (skewed or uneven noise lowers it far more than the `
            + `bootstrap band's); no smoothness is assumed about f.${shortest}`;
    }
    const p = result.region.params;
    if (p.construction === 'percentile') {
        return `For comparison only: contains the P-spline's mean at each check-grid point separately with `
            + `probability ≈ ${p.alpha}, not at every point at once; as a region for the curve it held it in only `
            + '0–11.5% of simulated samples.';
    }
    if (p.construction === 'capped') {
        return 'For comparison only: the bootstrap band with its edges pulled in to the refits, which no longer '
            + `covers at ${p.alpha}; in simulations it held the P-spline's mean in only 5–90% of samples.`;
    }
    if (p.covariance === 'bootstrap') {
        return `Contains the P-spline's mean (f smoothed), not f, at every check-grid point with probability ≈ `
            + `${p.alpha}, for independent observations; the noise need not be Gaussian or of constant variance.`;
    }
    return p.covariance === 'sandwich'
        ? `Contains the P-spline's mean (f smoothed), not f, at every check-grid point with probability ≈ ${p.alpha}, `
            + 'for independent Gaussian noise.'
        : `Contains f at every check-grid point with probability ≈ ${p.alpha}, if f is smooth and the noise `
            + 'independent Gaussian.';
}

function renderReadouts(container, data, result, truthCheck, phase2, st, fitError) {
    const sel = d3.select(container);
    sel.selectAll('*').remove();
    sel.append('h2').text('Region');
    if (result.error) {
        sel.append('p').attr('class', 'error').text(`No ${st.region === 'An' ? 'Aₙ' : 'band'}: ${result.error}`);
    }
    else if (result.an) {
        renderAnReadouts(sel, result, truthCheck, data);
    }
    else {
        const { region } = result;
        const p = region.params;
        if (truthCheck) {
            const v = sel.append('p').attr('class', `verdict ${truthCheck.ok ? 'ok' : 'bad'}`);
            v.append('strong').text(`true f ${truthCheck.ok ? '∈' : '∉'} band`);
            v.append('span').text(truthCheck.ok
                ? ` at every check-grid point (largest |f − c|/h = ${fmt(truthCheck.maxRatio)}).`
                : ` at ${fmtInt(truthCheck.outside)} of ${fmtInt(region.grid.length)} check-grid points (largest `
                    + `|f − c|/h = ${fmt(truthCheck.maxRatio)}, at x = ${fmt(region.grid[truthCheck.argMax])}).`);
        }
        appendClaim(sel, shortClaim(result), region.claim);
        if (p.atEdge && p.lambdaSource === 'scale') {
            const finer = Math.log(p.lambdaChosen) < 0;
            sel.append('p').attr('class', 'warning').text(finer
                ? `A feature scale of ${fmtShort3(100 * p.rule.scale)}% of the x range is finer than this basis `
                    + `follows (its knots are ${fmtShort3(100 / p.nseg)}% apart); λ is the smallest searched.`
                : `Even the largest λ searched keeps features of ${fmtShort3(100 * p.rule.scale)}% of the x range; `
                    + 'λ is the largest searched.');
        }
        else if (p.atEdge && p.rule) {
            const below = Math.log(p.lambdaChosen) > 0;
            sel.append('p').attr('class', 'warning').text(`${lambdaSourceName(p.lambdaSource)} asks for ED `
                + `${fmt(p.rule.ed)}, ${below ? `no more than the penalty's polynomial of degree ${p.diff - 1}`
                    : 'more than the P-spline reaches on these x'}; λ is the ${below ? 'largest' : 'smallest'} searched.`);
        }
        else if (p.atEdge) {
            const end = Math.log(p.lambdaChosen) > 0 ? 'largest' : 'smallest';
            sel.append('p').attr('class', 'warning').text(`${lambdaSourceName(p.lambdaSource)} chose the ${end} λ `
                + 'searched' + (end === 'largest'
                    ? `: the fit is close to its limit, a polynomial of degree ${p.diff - 1}.`
                    : ': the optimum may lie further out; consider fewer segments or a given λ.'));
        }
        const noiseNote = result.noise ? noiseSentence(result.noise) : null;
        if (noiseNote)
            sel.append('p').attr('class', result.noise.verdict === 'spread' ? null : 'warning').text(noiseNote);
        const rows = [];
        const add = (label, value, note, tip) => rows.push({ label, value, note, tip });
        addLadderRows(add, region, data.x);
        let lambdaNote;
        if (p.lambdaSource === 'given')
            lambdaNote = 'given';
        else if (p.lambdaSource === 'scale' && p.rule.scale > p.rule.asked) {
            lambdaNote = `for features longer than ${fmtShort3(100 * p.rule.scale)}% of the x range, raised from `
                + `${fmtShort3(100 * p.rule.asked)}% so that a period spans ${p.rule.minPoints} of the `
                + `${fmtInt(data.x.length)} observations`;
        }
        else if (p.lambdaSource === 'scale')
            lambdaNote = `for features longer than ${fmtShort3(100 * p.rule.scale)}% of the x range`;
        else if (p.undersmooth === 1)
            lambdaNote = `chosen by ${lambdaSourceName(p.lambdaSource)}`;
        else
            lambdaNote = `${lambdaSourceName(p.lambdaSource)} chose ${fmt(p.lambdaChosen)}; × ${fmt(p.undersmooth)} `
                + 'undersmoothing';
        add('λ', `${fmt(p.lambda)} (log ${p.lambda > 0 ? Math.log(p.lambda).toFixed(2) : '−∞'})`, lambdaNote,
            'The smoothing parameter of the band\'s P-spline: the weight on the squared differences of its '
            + 'coefficients. Larger is smoother, with a narrower band; log is natural.');
        if (p.rule && p.lambdaSource !== 'scale')
            addRuleRow(add, p);
        // the feature scale this λ amounts to, whatever chose it (from x alone, cached on the region)
        p.featureScale ??= lambdaScale(data.x, p.lambda, { nseg: p.nseg, deg: p.deg, diff: p.diff });
        add('feature scale', `${fmtShort3(100 * p.featureScale)}% of the x range`, 'a sine of this period keeps half '
            + 'its amplitude in the band\'s P-spline: longer features are followed, shorter ones smoothed away',
        'The length of the shortest features the band\'s λ follows, as a share of the x range. It depends on λ, '
            + 'the basis and the x values, not on y, so it compares λs across data sets. "By feature scale" (λ) '
            + 'sets λ from it.');
        rows.push({ label: 'ED', value: fmt(p.ed), tip: 'Effective dimension, the trace of the P-spline\'s hat '
            + 'matrix: the number of parameters its fit spends, between the penalty order (λ → ∞, a polynomial) and '
            + 'the number of coefficients (λ = 0).' });
        add('σ̂', fmt(p.sigma), `from the residuals, ν = n − ED = ${fmt(p.df)} degrees of freedom`,
            'Estimated standard deviation of the noise: √(RSS/ν), units of y.');
        if (result.noise)
            addNoiseRow(add, result.noise);
        if (p.covariance === 'bootstrap') {
            addBootstrapRows(add, region);
        }
        else {
            add('q', fmt(p.q), `${p.alpha} quantile of the max over the grid, Monte Carlo B = ${fmtInt(p.B)}`,
                'Critical value: the band is the center ± q standard errors. q exceeds the pointwise 1.96 because the '
                + 'band must hold at every grid point at once: it is the α quantile of the largest |error|/se over '
                + 'the grid.');
            add('half-width', `${fmt(d3.min(region.half))} – ${fmt(d3.max(region.half))}`,
                'q × standard error, units of y');
        }
        add('basis', `${p.nseg} segments`, `B-splines of degree ${p.deg}, penalty order ${p.diff}`);
        if (region.bounds) {
            const b = region.bounds;
            add('bounds', boundsText(b), `${fmtInt(b.clipped)} of ${fmtInt(region.grid.length)} boxes narrowed`,
                'The band\'s boxes intersected with the bounds you set, which the fit is checked against. If the true '
                + 'curve lies within the bounds, the intersection holds it whenever the band does, so the claim above '
                + 'is unchanged; if it may not, the bounds are an assumption the data cannot check. The fit is held '
                + 'to them on the check grid only, so between grid points it can cross a bound slightly.');
        }
        add('check grid', `${fmtInt(region.grid.length)} points`, 'the distinct data x and 4 points per segment');
        add('computed in', `${fmt(result.ms)} ms`);
        appendRows(sel, rows);
    }
    // phase 2 after phase 1, in the order they are computed (and as in the controls)
    if (phase2)
        renderFitReadouts(sel, result.region, phase2.star, phase2.fit, st, data.x);
    else if (fitError) {
        sel.append('h2').text('Fit');
        sel.append('p').attr('class', 'error').text(`No fit: ${fitError}.`);
    }
    sel.append('h2').text('Data');
    appendRows(sel, [
        { label: 'observations', value: fmtInt(data.n), tip: 'Rows with both x and y.' },
        { label: 'distinct x', value: fmtInt(data.m), tip: 'Observations that share an x are tied: the region never '
            + 'separates them, and segments and the check grid are set from the distinct values.' },
    ]);
    if (data.notes.length)
        sel.append('ul').attr('class', 'notes').selectAll('li').data(data.notes).join('li').text(d => d);
}

async function loadExamples() {
    try {
        const response = await fetch(EXAMPLES_INDEX);
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        return await response.json();
    }
    catch (err) {
        console.warn(`No example data sets: ${EXAMPLES_INDEX} could not be loaded (${err.message ?? err})`);
        return [];
    }
}

/** Names of the CSV files in localdata/: from the server's directory listing, or from localdata/index.json. */
async function localFileNames() {
    const probe = await fetch(LOCAL_DIR + LOCAL_PROBE, { method: 'HEAD', cache: 'no-store' });
    if (LISTING_SERVER.test(probe.headers.get('server') ?? '')) {
        const response = await fetch(LOCAL_DIR, { cache: 'no-store' });
        if (!response.ok)
            throw new Error(`${LOCAL_DIR} could not be listed (HTTP ${response.status})`);
        const page = new DOMParser().parseFromString(await response.text(), 'text/html');
        const names = [...page.querySelectorAll('a[href]')]
            .map(a => decodeURIComponent(a.getAttribute('href').split(/[?#]/)[0]));
        localTargets = names.includes(LOCAL_TARGETS);
        localThumbnails = names.includes(LOCAL_THUMBNAILS);
        return names.filter(name => name.endsWith('.csv'));
    }
    const response = await fetch(LOCAL_DIR + LOCAL_INDEX, { cache: 'no-store' });
    if (!response.ok) {
        throw new Error(`this server does not list directories and there is no ${LOCAL_DIR}${LOCAL_INDEX} `
            + `(HTTP ${response.status}); run npm run data:index`);
    }
    const names = await response.json();
    if (!Array.isArray(names) || !names.every(name => typeof name === 'string'))
        throw new Error(`${LOCAL_DIR}${LOCAL_INDEX} is not an array of file names; run npm run data:index`);
    localTargets = true;
    return names.filter(name => name.endsWith('.csv'));
}

/**
 * The CSV files in localdata/, when the page is served from this machine: index entries like data/index.json's,
 * with each file's text (so it is not fetched twice). A file without '# label:' or '# source:' lines gets its name
 * and path; one that cannot be read as a data set is left out with a warning.
 */
async function loadLocalExamples() {
    if (!LOCAL_HOSTS.has(location.hostname))
        return [];
    let names;
    try {
        names = await localFileNames();
    }
    catch (err) {
        console.warn(`No local data sets: ${err.message ?? err}`);
        return [];
    }
    const entries = await Promise.all([...new Set(names)].sort().map(async name => {
        try {
            if (datasetId(name) === null)
                throw new Error('the name must be lower-case letters, digits and hyphens, ending in .csv');
            const response = await fetch(LOCAL_DIR + encodeURIComponent(name));
            if (!response.ok)
                throw new Error(`HTTP ${response.status}`);
            // the file's own label and source, when it has them, override these (later keys win)
            const text = `# label: ${name}\n# source: ${LOCAL_DIR}${name} (local)\n${await response.text()}`;
            const { entry, errors } = indexEntry(name, text);
            if (!entry)
                throw new Error(errors.join('; '));
            return { ...entry, text };
        }
        catch (err) {
            console.warn(`Local data set ${name} left out: ${err.message ?? err}`);
            return null;
        }
    }));
    return entries.filter(Boolean);
}

/**
 * The export tables' layers on the region's grid, with the grid and each data x's place in it: for a band, the
 * phase-1 fit, the band, its center when that is not the fit (the bootstrap band's midpoint, which the phase-2
 * ratio is measured from) and the phase-2 fit with its ratio |g − c|/h; for Aₙ, the phase-2 fit on its drawing
 * grid (Aₙ's region is a set of interval sums, not a curve).
 */
function exportLayers(result, phase2, data) {
    const region = result.region;
    if (region.kind === 'An') {
        return { grid: phase2.curve.x, at: dataPositions(phase2.curve.x, data.x),
            layers: [{ name: 'phase2_fit', values: phase2.curve.g }] };
    }
    const boot = region.params.covariance === 'bootstrap';
    const g = phase2.fit.g;
    const layers = [
        { name: 'phase1_fit', values: boot ? region.params.fit : region.center },
        { name: 'band_lower', values: region.lower },
        { name: 'band_upper', values: region.upper },
    ];
    if (boot)
        layers.push({ name: 'band_center', values: region.center });
    layers.push({ name: 'phase2_fit', values: g },
        { name: 'phase2_ratio', values: g.map((v, j) => Math.abs(v - region.center[j]) / region.half[j]) });
    return { grid: region.grid, at: region.dataAt, layers };
}

/** Column names for x and y from the data: the file's or the pasted table's (row number for x = row). */
function exportNames(st, data) {
    if (st.source === USER)
        return { x: st.xCol < 0 ? 'row' : data.columns[st.xCol], y: data.columns[st.yCol] };
    return data.columns.length === 2 ? { x: data.columns[0], y: data.columns[1] } : {};
}

function exportBase(st) {
    if (st.source === USER)
        return 'lafspline-data';
    return `lafspline-${st.source.replace(EXAMPLE_PREFIX, '').replace(LOCAL_PREFIX, '')}`;
}

function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 0);
}

/** An SVG document drawn into a canvas at scale × its size, as a PNG or JPEG blob. */
async function rasterize(svg, type, scale) {
    const url = URL.createObjectURL(new Blob([svg.text], { type: 'image/svg+xml' }));
    try {
        const img = new Image();
        img.src = url;
        await img.decode();
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(svg.width * scale);
        canvas.height = Math.round(svg.height * scale);
        canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
        const blob = await new Promise(resolve => canvas.toBlob(resolve, type, JPEG_QUALITY));
        if (!blob)
            throw new Error('the browser could not encode the image');
        return { blob, width: canvas.width, height: canvas.height };
    }
    finally {
        URL.revokeObjectURL(url);
    }
}

/** A phase-2 fit's values at x: its spline's, or a piecewise-linear fit's between its knots. */
function fitValues(fit, at) {
    return fit.piecewise ? piecesValues(fit, at) : splineValues(fit.beta, at, fit.knots);
}

/** ', 3 flat pieces, 4 straight pieces' for a sparse fit (flat and sloped for pieces); '' for the others. */
function piecesText(fit) {
    if (fit.piecewise) {
        return `, ${fmtInt(fit.flats)} flat piece${fit.flats === 1 ? '' : 's'}, ${fmtInt(fit.slopes)} sloped `
            + `piece${fit.slopes === 1 ? '' : 's'}`;
    }
    if (!fit.sparse)
        return '';
    return fit.pieces.orders.map(o => `, ${fmtInt(o.pieces)} ${o.order === 2 ? 'straight' : 'flat'} `
        + `piece${o.pieces === 1 ? '' : 's'}`).join('');
}

/**
 * Sources for the gallery that this page has: a data file missing here (a local one, or one from another version)
 * is replaced by a default source not already shown. missing: how many were replaced.
 */
function availablePanes(list, examples) {
    const has = src => Boolean(SIGNALS[src]) || examples.has(src);
    const spare = [...GALLERY_SOURCES, ...Object.keys(SIGNALS)].filter(src => has(src) && !list.includes(src));
    const panes = list.map(src => (has(src) ? src : spare.shift()));
    return { panes, missing: list.filter(src => !has(src)).length };
}

function rejectedNote(rejected) {
    return rejected.length ? `Ignored invalid link setting(s): ${rejected.join(', ')}.` : null;
}

async function startup() {
    const [loaded, exampleList, localList] = await Promise.all([hashToState(location.hash, DEFAULTS), loadExamples(),
        loadLocalExamples()]);
    // data sets by source: bundled (data/) and local (localdata/), with the path to fetch
    const examples = new Map([
        ...exampleList.map(e => [EXAMPLE_PREFIX + e.id, { ...e, path: `data/${e.file}` }]),
        ...localList.map(e => [LOCAL_PREFIX + e.id, { ...e, path: LOCAL_DIR + e.file }]),
    ]);
    Object.assign(state, loaded.state);
    /**
     * A link may name a data set that is not here (an example since removed, a local one of another machine):
     * the state then takes the default source, and this returns the note saying so (null for a source that is
     * here). For every link read, at startup and when the hash changes on an open page: the name is not a
     * signal's, and simulating it throws.
     */
    function dropMissingSource() {
        const isFile = state.source.startsWith(EXAMPLE_PREFIX) || state.source.startsWith(LOCAL_PREFIX);
        if (!isFile || examples.has(state.source))
            return null;
        const name = state.source.slice(state.source.indexOf(':') + 1);
        const note = state.source.startsWith(LOCAL_PREFIX)
            ? `The link's local data set '${name}' is not in ${LOCAL_DIR} here; showing the default.`
            : `The link's example data set '${name}' is not in this version; showing the default.`;
        Object.assign(state, { source: DEFAULTS.source, n: DEFAULTS.n, sigma: DEFAULTS.sigma });
        return note;
    }
    let linkNote = rejectedNote(loaded.rejected);
    linkNote = dropMissingSource() ?? linkNote;
    const checkedPanes = availablePanes(state.panes, examples);
    state.panes = checkedPanes.panes;
    if (checkedPanes.missing) {
        linkNote = `${linkNote ? `${linkNote} ` : ''}${checkedPanes.missing} of the gallery's data sets `
            + `${checkedPanes.missing === 1 ? 'is' : 'are'} not here; showing others.`;
    }
    const exampleTexts = new Map(localList.map(e => [LOCAL_PREFIX + e.id, e.text])); // source → text, or {error}
    const status = d3.select('#status');
    const readouts = document.getElementById('readouts');
    const chart = createMainChart(document.getElementById('main-chart'), { interactive: true });
    const targets = createTargets(document.getElementById('targets-panel'), chart,
        { editable: LOCAL_HOSTS.has(location.hostname), appUrl: location.origin + location.pathname,
            localTargets: () => localTargets,
            // the data sets before and after this one in the picker, to step through them while reviewing
            neighbors: () => pickerNeighbors(exampleList, localList, state.source),
            go: source => controls.pick(source) });
    const mainChartEl = document.getElementById('main-chart');
    const galleryEl = document.getElementById('gallery');
    const regionCache = new Map();
    const starCache = new Map();
    const nullCache = new Map(); // Aₙ calibration samples, by design and interval family
    const fetching = new Map(); // data file id → its pending fetch
    let current = null; // {data, result, phase2, truthCheck} drawn in the single view

    const controlsEl = document.getElementById('controls');
    const settingsHistory = createHistory(settingsOf(state));
    const onChange = patch => {
        Object.assign(state, patch);
        if (Object.keys(patch).some(key => !DATA_KEYS.has(key))) {
            settingsHistory.record(settingsOf(state), performance.now());
            syncHistory();
        }
        if ((current || state.view === 'gallery') && Object.keys(patch).every(key => DISPLAY_KEYS.has(key)))
            draw();
        else
            update();
        scheduleHash();
    };
    // the picker's thumbnails that data/thumbnails.json does not hold: a data set's observations, for its points
    setPickerSources({
        localUrl: localThumbnails ? LOCAL_DIR + LOCAL_THUMBNAILS : null,
        dataOf: async source => {
            if (examples.has(source))
                await ensureText(source);
            const data = deriveData({ ...paneState(source), seed: startSeed(source) }, exampleTexts, examples);
            return data.x ? { x: data.x, y: data.y } : null;
        },
    });
    let controls = createControls(controlsEl, state, onChange, exampleList, localList);
    function rebuildControls() {
        controlsEl.replaceChildren();
        controls = createControls(controlsEl, state, onChange, exampleList, localList);
    }

    /** A data file's text, fetched once; resolves when exampleTexts holds it (the text, or {error}). */
    function ensureText(id) {
        if (exampleTexts.get(id) !== undefined)
            return Promise.resolve();
        if (!fetching.has(id)) {
            exampleTexts.set(id, undefined);
            fetching.set(id, fetch(examples.get(id).path)
                .then(r => (r.ok ? r.text() : Promise.reject(new Error(`HTTP ${r.status}`))))
                .then(text => exampleTexts.set(id, text))
                .catch(err => exampleTexts.set(id, { error: err.message ?? String(err) }))
                .finally(() => fetching.delete(id)));
        }
        return fetching.get(id);
    }

    /**
     * Data, region, a* and fit for a state, from the caches where they hold them: {data} alone while a data file
     * loads or when there is nothing to fit, else {data, result, phase2, truthCheck} (phase2 null when the region
     * failed: result.error).
     */
    function computeView(st) {
        const data = deriveData(st, exampleTexts, examples);
        if (data.pending || data.error)
            return { data };
        const key = regionKey(st, data);
        let result = regionCache.get(key);
        if (!result) {
            result = st.region === 'An' ? computeAn(st, data, nullCache) : computeBand(st, data);
            remember(regionCache, key, result);
        }
        const bounded = boundedResult(result, st);
        result = bounded.result;
        const region = result.region;
        const an = region?.kind === 'An';
        let phase2 = null;
        if (region) {
            if (!an)
                region.dataAt ??= dataPositions(region.grid, data.x);
            region.ladder ??= ladder(region);
            // bounds the band lies outside of: the unbounded band, its readouts, and no fit
            if (bounded.error)
                return { data, result, phase2: null, truthCheck: null, fitError: bounded.error };
            const sk = starKey(st, data);
            let star = st.penalty === 'pieces' ? PIECES_STAR : starCache.get(sk);
            let fit;
            try {
                if (!star) {
                    const opts = phase2Options(st, data);
                    star = leavingAmbition({ ...regionSpec(region, { ...opts, ambition: 0 }), shape: opts.shape,
                        q: opts.q, leveling: opts.leveling, straightening: opts.straightening },
                    { sparse: st.penalty === 'sparse', shaped: st.penalty === 'shaped', power: st.penalty === 'power',
                        leveled: st.penalty === 'leveled' });
                    remember(starCache, sk, star);
                }
                fit = computeFit(st, region, star, data);
            }
            catch (err) {
                // anchors the basis cannot take (too many, or too close together)
                if (!(err instanceof RangeError))
                    throw err;
                return { data, result, phase2: null, truthCheck: null,
                    fitError: err.message.replace(/^phase 2: /, '') };
            }
            // the curve drawn: a band's fit is already on its check grid; Aₙ's boxes are interval means. An anchor
            // beyond the knots adds the straight piece out to it (the tangent at that end).
            const k = fit.knots;
            let curve = { x: region.grid, g: fit.g };
            if (an)
                region.drawGrid ??= checkGrid(data.x, k.xl, k.xr, k.nseg);
            const beyond = fit.anchors ? Array.from(fit.anchors.x).filter(v => v < k.xl || v > k.xr) : [];
            if (an || beyond.length) {
                const x = Float64Array.from([...(an ? region.drawGrid : region.grid), ...beyond]).sort();
                curve = { x, g: fitValues(fit, x) };
            }
            phase2 = { star, fit, curve };
        }
        let truthCheck = null;
        if (region && data.fAt) {
            truthCheck = an ? checkFit(result.an, data.x.map(data.fAt), 0)
                : checkBand(region, region.grid.map(data.fAt));
        }
        return { data, result, phase2, truthCheck };
    }

    /**
     * What the targets panel scores (targets.js): the data set's id (bundled examples and signals; null for pasted
     * and local data, which have no target file), and the yardstick (core/targets.js YARDSTICK) and the fit on its
     * grid, whatever region is on show (a fit in Aₙ too, whether it leaves being Aₙ's own, over its boxes), or the
     * reason there is nothing to score.
     */
    function targetContext(view) {
        const source = state.source;
        // a local data set's target is kept beside it (localdata/targets/), so its id may be an example's too
        const local = source.startsWith(LOCAL_PREFIX);
        const id = source.startsWith(EXAMPLE_PREFIX) ? source.slice(EXAMPLE_PREFIX.length)
            : local ? source.slice(LOCAL_PREFIX.length)
                : SIGNALS[source] ? source : null;
        const region = view.result.region;
        let reason = null;
        if (!region)
            reason = `no region (${view.result.error})`;
        else if (!view.phase2)
            reason = `no fit (${view.fitError})`;
        const yardstick = reason ? null : yardstickFor(view.data);
        if (yardstick?.error)
            reason = `no yardstick to measure with (${yardstick.error})`;
        if (reason)
            return { id, local, source, region: null, fit: null, reason };
        // the fit is read on the yardstick's grid: the region's own unless its segments were set; Aₙ's boxes are
        // not points of a curve, and its fit is read from its coefficients there (as the tools read it: fitAt)
        const { fit } = view.phase2;
        const on = yardstick.region.grid;
        const same = region.kind !== 'An' && on.length === region.grid.length
            && on.every((v, j) => v === region.grid[j]);
        const g = same ? fit.g : fitValues(fit, on);
        return { id, local, source, region: yardstick.region, height: frameHeight(view.data.y),
            // the same band, with no bounds cutting it
            shownIsYardstick: view.result === yardstick,
            fit: { g, bendAt: fit.bends?.map(b => b.x), leaves: fit.maxRatio > 1 + LEAVE_TOL }, reason };
    }

    /**
     * The yardstick for the data, made once per data set whatever the settings (computeBand at YARDSTICK_STATE),
     * and kept with the bands: the band on show where that is the yardstick.
     */
    function yardstickFor(data) {
        const st = { ...state, ...YARDSTICK_STATE };
        const key = bandKey(st, data);
        let result = regionCache.get(key);
        if (!result) {
            result = computeBand(st, data);
            remember(regionCache, key, result);
        }
        return result;
    }

    /** The chart model and Aₙ boxes for a computed view, with the display settings' hidden layers. */
    function chartModel(view) {
        const { data, result, phase2 } = view;
        const region = result.region;
        const an = region?.kind === 'An';
        const fits = [];
        if (region && !an) {
            // a bootstrap band need not be symmetric: draw the P-spline it is built around, not its midpoint
            const boot = region.params.covariance === 'bootstrap';
            fits.push({ key: 'center', label: boot ? 'P-spline fit (phase 1)' : 'band center (phase 1)',
                g: boot ? region.params.fit : region.center, x: region.grid, colorVar: CENTER_COLOR,
                primary: !phase2 });
        }
        if (phase2) {
            fits.push({ key: 'fit', label: 'fit (phase 2)', g: phase2.curve.g, x: phase2.curve.x, colorVar: FIT_COLOR,
                primary: true, afterBand: true });
        }
        const boxes = an && phase2 ? anBoxSpec(result, phase2, data) : null;
        const hidden = new Set();
        if (!state.showTruth)
            hidden.add('truth');
        if (!state.showData)
            hidden.add('data');
        if (!state.showCenter)
            hidden.add('center');
        if (!state.showBand)
            hidden.add('band');
        if (!state.showFit)
            hidden.add('fit');
        if (!state.showReplicates)
            hidden.add('replicates');
        const model = {
            x: data.x,
            y: data.y,
            f: data.fAt ? data.x.map(data.fAt) : null,
            fits,
            extremes: [],
            edges: data.edges,
            band: region && !an ? { lb: region.lower, ub: region.upper, label: region.label, x: region.grid } : null,
            replicates: region?.replicates
                ? { x: region.grid, curves: region.replicates.curves, count: region.replicates.count,
                    of: region.params.B }
                : null,
            boxesLabel: boxes ? boxes.label : null,
            anchors: phase2?.fit.anchors ?? null,
            xLabel: data.axes.x,
            yLabel: data.axes.y,
            hidden,
        };
        return { model, boxes };
    }

    function drawInto(target, view) {
        const { model, boxes } = chartModel(view);
        target.setBoxes(null);
        target.render(model);
        target.setBoxes(boxes);
    }

    function draw() {
        if (state.view === 'gallery') {
            for (const pane of panes)
                drawPane(pane);
            drawGalleryLegend();
            return;
        }
        if (current)
            drawInto(chart, current);
    }

    /**
     * Aₙ boxes for the chart: the level of the interval with the largest ratio (the tightest), or every level in
     * outline. Each box is mean_I(y) ± c/√|I| over its interval's cells, with the fit's mean as a tick.
     */
    // a level's intervals have one count, unless a shortest span merged or widened some of them
    function levelCounts(level) {
        const counts = level.map(iv => iv.hi - iv.lo + 1);
        const lo = d3.min(counts);
        const hi = d3.max(counts);
        return lo === hi ? `${fmtInt(lo)}-observation intervals`
            : `intervals of ${fmtInt(lo)}–${fmtInt(hi)} observations`;
    }

    /** Aₙ's levels of intervals and the fit at the data x, computed once per view (boxes, animated steps). */
    function anLevels(result, phase2, data) {
        result.levels ??= familyLevels(data.x, result.family);
        phase2.atData ??= fitValues(phase2.fit, data.x);
    }

    function anBoxSpec(result, phase2, data) {
        if (state.boxes === 'off')
            return null;
        anLevels(result, phase2, data);
        const boxesOf = level => constraintBoxes(data.y, phase2.atData, level, result.an.scale);
        const common = { limit: 1 + LEAVE_TOL, fitColorVar: FIT_COLOR };
        if (state.boxes === 'all') {
            return { ...common, faint: true, label: 'Aₙ boxes, all levels',
                levels: result.levels.filter(level => level.length > 0)
                    .map(level => ({ boxes: boxesOf(level), emphasize: -1 })) };
        }
        const tight = result.intervals[phase2.fit.argMax];
        const level = result.levels[tight.level];
        const emphasize = level.findIndex(iv => iv.lo === tight.lo && iv.hi === tight.hi);
        return { ...common, faint: false, levels: [{ boxes: boxesOf(level), emphasize }],
            label: `Aₙ boxes at the tightest level (${levelCounts(level)}): the fit's mean (tick) must lie in each `
                + 'box' };
    }

    /** Show the single view or the gallery: the readouts and the main chart, or the panes. */
    function showView() {
        const gallery = state.view === 'gallery';
        document.body.classList.toggle('gallery', gallery);
        readouts.hidden = gallery;
        mainChartEl.hidden = gallery;
        galleryEl.hidden = !gallery;
        for (const button of document.querySelectorAll('#view-toggle [data-view]'))
            button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
    }

    function update() {
        showView();
        if (state.view === 'gallery') {
            current = null;
            targets.show(null);
            updateGallery();
            return;
        }
        galleryRun++; // a gallery still computing stops
        const view = computeView(state);
        const { data } = view;
        if (data.pending) {
            status.classed('error', false).text(`Loading ${data.label}…`);
            targets.show(null);
            controls.sync(state, { columns: data.columns });
            ensureText(data.id).then(update);
            return;
        }
        if (data.error) {
            status.classed('error', true).text(data.error);
            targets.show(null);
            controls.sync(state, { columns: data.columns });
            d3.select(readouts).selectAll('*').remove();
            return;
        }
        current = view;
        const { result, phase2, truthCheck } = view;
        const region = result.region;
        const an = region?.kind === 'An';
        controls.sync(state, {
            columns: data.columns,
            nsegAuto: defaultSegments(data.m),
            lambdaChosen: region && !an && region.params.lambdaSource !== 'given' ? region.params.lambdaChosen : null,
            lambdaUsed: region && !an ? region.params.lambda : null,
            scaleRaised: region && !an && region.params.lambdaSource === 'scale'
                && region.params.rule.scale > region.params.rule.asked
                ? { scale: region.params.rule.scale, minPoints: region.params.rule.minPoints, n: data.x.length }
                : null,
            ambition: phase2 ? { a: phase2.fit.a, star: phase2.star.ambition, capped: phase2.star.capped,
                unreachable: phase2.star.unreachable, clamped: phase2.fit.clamped, sparse: phase2.fit.sparse }
                : null,
        });
        draw();
        targets.show(targetContext(view));
        renderReadouts(readouts, data, result, truthCheck, phase2, state, view.fitError);
        const note = linkNote ? ` ${linkNote}` : '';
        if (result.error) {
            status.classed('error', true).text(`${data.label}: no ${an || state.region === 'An' ? 'Aₙ' : 'band'} `
                + `(${result.error})${note}`);
        }
        else if (view.fitError) {
            status.classed('error', true).text(`${data.label}: n = ${fmtInt(data.n)}; ${region.label}; no fit `
                + `(${view.fitError}).${note}`);
        }
        else {
            status.classed('error', Boolean(linkNote)).text(`${data.label}: n = ${fmtInt(data.n)}; ${region.label}; `
                + `fit ED ${fmt(phase2.fit.ed)}${piecesText(phase2.fit)}.${note}`);
        }
        document.body.dataset.ready = 'true';
    }

    // --- gallery: several data sets with the same settings, a compact chart each and one legend.
    const galleryLegend = document.getElementById('gallery-legend');
    const galleryGrid = document.getElementById('gallery-grid');
    const paneCount = document.getElementById('pane-count');
    paneCount.replaceChildren(...PANE_COUNTS.map(k => new Option(`${k} panes`, String(k))));
    paneCount.addEventListener('change', () => {
        const k = Number(paneCount.value);
        const next = state.panes.slice(0, k);
        // more panes take the default sources not shown yet, then simulated signals
        for (const s of [...GALLERY_SOURCES, ...Object.keys(SIGNALS)]) {
            if (next.length < k && !next.includes(s) && (examples.has(s) || SIGNALS[s]))
                next.push(s);
        }
        onChange({ panes: next });
    });
    let panes = []; // {source, root, chartEl, chart, summary, select, view, key}
    let galleryRun = 0;
    // Settings that do not change a pane's fit: the view, the panes, the display toggles, and the single view's data
    // (a pane has its own source, and a signal its own n and σ).
    const NOT_PANE_KEYS = new Set([...DISPLAY_KEYS, 'view', 'panes', 'source', 'n', 'sigma', 'userText', 'xCol',
        'yCol']);

    /** What a pane's fit depends on: its source and the shared settings (the seed only for a signal). */
    function paneKey(source) {
        const shared = Object.entries(state).filter(([key]) => !NOT_PANE_KEYS.has(key)
            && (key !== 'seed' || SIGNALS[source]));
        return JSON.stringify([source, shared]);
    }

    /** A pane's state: the shared settings with its source (a signal at its own n and σ). */
    function paneState(source) {
        const spec = SIGNALS[source];
        return { ...state, source, xCol: null, yCol: null,
            ...(spec ? { n: Math.min(spec.n, MAX_N), sigma: spec.sigma } : {}) };
    }

    function makePane(i) {
        const root = document.createElement('div');
        root.className = 'pane';
        const head = document.createElement('div');
        head.className = 'pane-head';
        const select = sourcePicker(exampleList, localList, `Data set in pane ${i + 1}`);
        select.onChange(value => {
            const next = [...state.panes];
            next[i] = value;
            onChange({ panes: next });
        });
        const open = document.createElement('button');
        open.type = 'button';
        open.className = 'pane-open';
        open.textContent = '↗';
        open.title = 'Open this data set in the single view, with its readouts';
        open.setAttribute('aria-label', `Open pane ${i + 1} in the single view`);
        open.addEventListener('click', () => openPane(i));
        head.append(select.node, open);
        const chartEl = document.createElement('div');
        const summary = document.createElement('p');
        summary.className = 'pane-summary';
        root.append(head, chartEl, summary);
        galleryGrid.append(root);
        return { source: null, root, chartEl, chart: createMainChart(chartEl, { compact: true }), summary, select,
            view: null, key: null };
    }

    /** As many panes as state.panes, keeping the ones there are (and what they show). */
    function buildPanes() {
        while (panes.length > state.panes.length)
            panes.pop().root.remove();
        while (panes.length < state.panes.length)
            panes.push(makePane(panes.length));
        panes.forEach((pane, i) => {
            pane.source = state.panes[i];
            pane.select.set(pane.source);
        });
        paneCount.value = String(state.panes.length);
        galleryGrid.classList.toggle('three', state.panes.length >= THREE_ACROSS);
    }

    function openPane(i) {
        const source = state.panes[i];
        const spec = SIGNALS[source];
        Object.assign(state, { view: 'single', source, xCol: null, yCol: null,
            ...(spec ? { n: Math.min(spec.n, MAX_N), sigma: spec.sigma } : {}) });
        rebuildControls();
        update();
        scheduleHash();
    }

    /**
     * One line under a pane: n, the region's size (a band's ED, Aₙ's τ), the fit's ED and pieces, and only where
     * the fit (or the true f of simulated data) leaves the region: {line, outside} (outside '' when nothing leaves).
     * The full region label and the data's notes are its tooltip.
     */
    function paneSummary(view) {
        const { data, result, phase2, truthCheck } = view;
        const region = result.region;
        const an = region.kind === 'An';
        const fit = phase2.fit;
        const unit = an ? 'intervals' : 'pts';
        const parts = [`n = ${fmtInt(data.n)}`, an ? `Aₙ τ = ${fmtShort3(result.an.params.tau)}`
            : `band ED ${fmtShort3(region.params.ed)}`, `fit ED ${fmtShort3(fit.ed)}`];
        if (fit.sparse) {
            const counts = fit.pieces.orders.filter(o => o.pieces > 0)
                .map(o => `${fmtInt(o.pieces)} ${o.order === 2 ? 'straight' : 'flat'}`);
            if (counts.length)
                parts.push(counts.join(', '));
        }
        const out = [];
        if (fit.leaving > 0)
            out.push(`fit ${fmtInt(fit.leaving)} ${unit} (${fmtShort3(fit.maxRatio)} h)`);
        if (truthCheck && !truthCheck.ok)
            out.push(`true f ${fmtInt(truthCheck.outside)} ${unit}`);
        // each phrase kept whole (no-break spaces), so a wrapped line breaks between them
        const whole = text => text.replaceAll(' ', '\u00a0');
        return { line: parts.join(PANE_SUMMARY_SEP),
            outside: out.length ? `${whole(`outside: ${out[0]}`)}${out.slice(1).map(o => `, ${whole(o)}`).join('')}`
                : '' };
    }

    function drawPane(pane) {
        const view = pane.view;
        if (!view)
            return;
        pane.root.classList.remove('stale');
        pane.select.node.title = view.data.label ?? '';
        const problem = view.data.error ?? (view.result.error
            ? `No ${state.region === 'An' ? 'Aₙ' : 'band'}: ${view.result.error}`
            : view.fitError ? `No fit: ${view.fitError}` : null);
        pane.chartEl.hidden = Boolean(problem);
        pane.summary.classList.toggle('error', Boolean(problem));
        if (problem) {
            pane.summary.textContent = problem;
            pane.summary.title = '';
            return;
        }
        drawInto(pane.chart, view);
        const beyond = pane.chart.bandBeyond();
        const where = view.result.region.kind === 'An' ? 'Aₙ' : 'the band';
        const { line, outside } = paneSummary(view);
        const fit = view.phase2.fit;
        // an excursion is never cut off: the line may wrap to show it
        pane.summary.replaceChildren(line);
        pane.summary.classList.toggle('outside', Boolean(outside));
        if (outside) {
            const warn = document.createElement('span');
            warn.className = 'pane-outside';
            warn.textContent = outside;
            pane.summary.append(PANE_SUMMARY_SEP, warn);
        }
        pane.summary.title = [line + (outside ? PANE_SUMMARY_SEP + outside : ''), view.result.region.label,
            fit.leaving === 0 ? `The fit stays inside ${where}.`
                : `The fit leaves ${where} at ${fmtInt(fit.leaving)} ${view.result.region.kind === 'An' ? 'intervals'
                    : 'check-grid points'}, by up to ${fmt(fit.maxRatio)} half-widths.`,
            // a pane has no axis to zoom: where its y range leaves part of the band out, its tooltip says so
            ...(beyond ? [`The band reaches beyond the pane's y range, from ${fmt(beyond[0])} to ${fmt(beyond[1])}; `
                + 'open the pane (↗) to zoom out.'] : []),
            ...view.data.notes].join('\n');
    }

    /**
     * One legend for the gallery: every pane's items once. A band's label names its ED and Aₙ's boxes their
     * interval length, which differ by pane: the panes' summaries give them, the legend the kind.
     */
    function drawGalleryLegend() {
        const items = new Map();
        for (const pane of panes) {
            if (!pane.view?.phase2 || pane.chartEl.hidden)
                continue;
            for (const item of pane.chart.legendItems()) {
                let label = item.label;
                if (item.box)
                    label = label.replace(/,\s*ED [^)]*\)/, ')');
                else if (item.glyph === '▭')
                    label = label.replace(/\s*\([^)]*\)/, '');
                if (!items.has(label))
                    items.set(label, { ...item, label });
            }
        }
        // the data and true f first, as in a single chart's legend, whichever pane has them
        const first = ['data', 'true f'];
        const rank = item => (first.includes(item.label) ? first.indexOf(item.label) : first.length);
        drawLegend(galleryLegend, [...items.values()].sort((a, b) => rank(a) - rank(b)));
    }

    async function updateGallery() {
        const run = ++galleryRun;
        document.body.dataset.ready = 'false';
        controls.sync(state, {});
        buildPanes();
        // only the panes whose data set or settings changed are recomputed; the others keep their fit
        const todo = panes.filter(pane => pane.key !== paneKey(pane.source));
        for (const pane of todo)
            pane.root.classList.add('stale');
        for (let i = 0; i < todo.length; i++) {
            const pane = todo[i];
            status.classed('error', false).text(`Gallery: computing ${pane.select.node.textContent} `
                + `(${i + 1} of ${todo.length})…`);
            // let the page paint the panes done so far before the next (a band can take a second)
            await new Promise(resolve => requestAnimationFrame(() => setTimeout(resolve, 0)));
            if (run !== galleryRun)
                return;
            const st = paneState(pane.source);
            let view = computeView(st);
            if (view.data.pending) {
                await ensureText(view.data.id);
                if (run !== galleryRun)
                    return;
                view = computeView(st);
            }
            pane.view = view;
            pane.key = paneKey(pane.source);
            drawPane(pane);
        }
        drawGalleryLegend();
        const note = linkNote ? ` ${linkNote}` : '';
        status.classed('error', Boolean(linkNote)).text(`Gallery of ${panes.length} data sets, each with the settings `
            + `on the left; hover a chart for its values, or open it (↗) for its readouts.${note}`);
        document.body.dataset.ready = 'true';
    }

    // --- URL hash: written (debounced, replaceState) after every change; read on load and on hashchange.
    let hashTimer = null;
    let writtenHash = location.hash;
    let dataOmitted = 0;
    let hashSeq = 0;
    async function writeHash() {
        clearTimeout(hashTimer);
        hashTimer = null;
        const seq = ++hashSeq;
        const result = await stateToHash(state, DEFAULTS);
        if (seq !== hashSeq)
            return;
        dataOmitted = result.dataOmitted;
        if (result.hash !== writtenHash) {
            writtenHash = result.hash;
            history.replaceState(null, '', result.hash || location.pathname + location.search);
        }
    }
    function scheduleHash() {
        linkNote = null;
        clearTimeout(hashTimer);
        hashTimer = setTimeout(writeHash, HASH_DEBOUNCE);
    }
    window.addEventListener('hashchange', async () => {
        if (location.hash === writtenHash)
            return;
        const next = await hashToState(location.hash, DEFAULTS);
        writtenHash = location.hash;
        Object.assign(state, next.state);
        linkNote = dropMissingSource() ?? rejectedNote(next.rejected);
        state.panes = availablePanes(state.panes, examples).panes;
        settingsHistory.record(settingsOf(state), performance.now(), { coalesce: false });
        syncHistory();
        rebuildControls();
        update();
    });

    // --- toolbar
    const message = document.getElementById('toolbar-message');
    let messageTimer = null;
    function say(text) {
        message.textContent = text;
        clearTimeout(messageTimer);
        messageTimer = setTimeout(() => {
            message.textContent = '';
        }, MESSAGE_MS);
    }
    document.getElementById('copy-link').addEventListener('click', async () => {
        await writeHash();
        const omitted = dataOmitted
            ? ` without your data (${fmt(dataOmitted / 1024)} KB is too long for a link; paste it again after opening)`
            : '';
        try {
            await navigator.clipboard.writeText(location.href);
            say(`Link copied${omitted}.`);
        }
        catch {
            say(`Copy the address bar to share this view${omitted}.`);
        }
    });

    const exportMenu = document.getElementById('export-menu');
    async function exportAs(kind) {
        if (state.view === 'gallery') {
            say('Export works in the single view: open a pane there with ↗.');
            return;
        }
        if (!current?.phase2) {
            say('Nothing to export until there is a fit.');
            return;
        }
        const { data, result, phase2 } = current;
        const base = exportBase(state);
        if (kind === 'observations' || kind === 'grid') {
            const tables = fitTables({ x: data.x, y: data.y, fAt: data.fAt, names: exportNames(state, data),
                ...exportLayers(result, phase2, data) });
            const columns = tables[kind === 'grid' ? 'grid' : 'observations'];
            const name = `${base}-${kind}.csv`;
            download(new Blob([toCsv(columns)], { type: 'text/csv' }), name);
            say(`Saved ${name} (${fmtInt(columns[0].values.length)} rows).`);
            return;
        }
        if (kind === 'gif' || kind === 'anim-svg') {
            await exportStory(kind, base);
            return;
        }
        const svg = chart.toSvg({ title: data.label });
        if (kind === 'svg') {
            download(new Blob([svg.text], { type: 'image/svg+xml' }), `${base}.svg`);
            say(`Saved ${base}.svg.`);
            return;
        }
        try {
            const image = await rasterize(svg, IMAGE_TYPES[kind], IMAGE_SCALE);
            const name = `${base}.${EXTENSIONS[kind]}`;
            download(image.blob, name);
            say(`Saved ${name} (${image.width} × ${image.height} px).`);
        }
        catch (err) {
            say(`Could not make the image: ${err.message}`);
        }
    }
    /** The fit built up step by step (story.js), as an animated GIF or SVG. */
    async function exportStory(kind, base) {
        if (current.result.an && current.phase2)
            anLevels(current.result, current.phase2, current.data);
        const { steps, error } = storySteps(current, state);
        if (error) {
            say(error);
            return;
        }
        const details = document.getElementById('export-details').checked;
        const loop = document.getElementById('export-loop').checked;
        const plays = loop ? 'looping' : 'played once';
        try {
            const story = storyFrames(chartModel(current).model, steps, { details });
            const durations = steps.map(step => step.seconds);
            const seconds = durations.reduce((a, b) => a + b, 0);
            if (kind === 'anim-svg') {
                const name = `${base}-steps.svg`;
                download(new Blob([animatedSvg(story, durations, { loop })], { type: 'image/svg+xml' }), name);
                say(`Saved ${name} (${story.frames.length} frames, ${fmt(seconds)} s, ${plays}).`);
                return;
            }
            say('Making the GIF…');
            const gif = await animatedGif(story, durations, { loop });
            const name = `${base}-steps.gif`;
            download(gif.blob, name);
            say(`Saved ${name} (${gif.width} × ${gif.height} px, ${story.frames.length} frames, ${fmt(seconds)} s, `
                + `${plays}, ${gif.colors} colors, ${fmtInt(Math.round(gif.blob.size / 1024))} KB).`);
        }
        catch (err) {
            say(`Could not make the animation: ${err.message}`);
        }
    }
    exportMenu.addEventListener('click', event => {
        const item = event.target.closest('[data-export]');
        if (!item)
            return;
        exportMenu.open = false;
        exportAs(item.dataset.export);
    });
    document.addEventListener('click', event => {
        if (exportMenu.open && !exportMenu.contains(event.target))
            exportMenu.open = false;
    });
    document.addEventListener('keydown', event => {
        if (event.key === 'Escape' && exportMenu.open) {
            exportMenu.open = false;
            exportMenu.querySelector('summary').focus();
        }
    });
    for (const button of document.querySelectorAll('#view-toggle [data-view]')) {
        button.addEventListener('click', () => {
            if (state.view !== button.dataset.view)
                onChange({ view: button.dataset.view });
        });
    }
    // --- settings history: Reset, Undo and Redo change the settings, never the data sets
    const resetButton = document.getElementById('settings-reset');
    const undoButton = document.getElementById('settings-undo');
    const redoButton = document.getElementById('settings-redo');
    const mac = /Mac|iPhone|iPad/.test(navigator.platform);
    const undoKeys = mac ? '⌘Z' : 'Ctrl+Z';
    const redoKeys = mac ? '⇧⌘Z' : 'Ctrl+Shift+Z or Ctrl+Y';
    resetButton.title = 'Reset the settings to their defaults (the data sets stay as they are; Undo brings them back)';
    function syncHistory() {
        undoButton.disabled = !settingsHistory.canUndo();
        redoButton.disabled = !settingsHistory.canRedo();
        resetButton.disabled = JSON.stringify(settingsOf(state)) === JSON.stringify(settingsOf(DEFAULTS));
        undoButton.title = `Undo the last change to the settings (${undoKeys})`;
        redoButton.title = `Redo (${redoKeys})`;
    }
    function applySettings(snapshot) {
        if (!snapshot)
            return;
        Object.assign(state, snapshot);
        syncHistory();
        rebuildControls();
        update();
        scheduleHash();
    }
    resetButton.addEventListener('click', () => {
        const defaults = settingsOf(DEFAULTS);
        if (settingsHistory.record(defaults, performance.now(), { coalesce: false }))
            applySettings(defaults);
    });
    undoButton.addEventListener('click', () => applySettings(settingsHistory.undo()));
    redoButton.addEventListener('click', () => applySettings(settingsHistory.redo()));
    // the keys act on the settings unless a text field has focus, which keeps its own undo
    const typing = target => target instanceof HTMLTextAreaElement || (target instanceof HTMLInputElement
        && !['range', 'checkbox', 'radio', 'button', 'file'].includes(target.type)) || target?.isContentEditable;
    document.addEventListener('keydown', event => {
        if (!(event.metaKey || event.ctrlKey) || event.altKey || typing(event.target))
            return;
        const key = event.key.toLowerCase();
        const redo = (key === 'z' && event.shiftKey) || (key === 'y' && !mac && !event.shiftKey);
        if (key === 'z' && !event.shiftKey) {
            event.preventDefault();
            applySettings(settingsHistory.undo());
        }
        else if (redo) {
            event.preventDefault();
            applySettings(settingsHistory.redo());
        }
    });
    syncHistory();
    const about = document.getElementById('about');
    document.getElementById('about-open').addEventListener('click', () => about.showModal());

    window.addEventListener('resize', draw);
    onThemeChange(draw);
    update();
}

startup().catch(err => {
    d3.select('#status').classed('error', true).text(`Error: ${err.message}`);
    console.error(err);
});
