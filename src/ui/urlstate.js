// App state ⇄ URL hash, for shareable links and reloads.
//
// Only settings that differ from the defaults are written, as readable key=value pairs
// (#alpha=0.9&logRatio=-1&source=sine). Pasted data goes in `data`, deflate-compressed
// and base64url-encoded, when the result is short enough for a link; larger data is left out and the
// caller says so. Reading validates every value against the same ranges the controls allow and drops
// anything else, so a hand-edited or stale link can never put the app in an impossible state.
// No DOM use: runs in Node for tests (CompressionStream is global in Node ≥ 18 and in browsers).
// Copied with the field table rewritten for lafspline's state (see VENDORED.md).

import { SIGNALS, readsSigma, startSeed } from '../core/signals.js';
import { LOG_LAMBDA_RANGE } from '../core/pspline.js';
import { WEIGHTS } from '../core/bootstrap.js';
import { makeAnchors, anchorTuples } from '../core/anchors.js';

const MAX_DATA_CHARS = 8000; // encoded data longer than this stays out of the link (chat apps truncate long URLs)
// pasted data unpacked from a link, at most: far above what MAX_DATA_CHARS packs, so a crafted link cannot inflate
// to gigabytes in the reader's tab
const MAX_UNPACKED_BYTES = 1 << 20; // bytes
export const MAX_N = 5000; // simulated sample size cap, used by controls.js
export const MAX_SEGMENTS = 400; // phase-1 basis segments, used by controls.js
export const AMBITION_RANGE = [-8, 4]; // decades of a/a* (fit.js leavingAmbition); the slider spans less
export const LOG_RATIO_RANGE = [-8, 8]; // log₁₀ a/ε; the slider spans less
export const AMBITION_FROM = ['ratio', 'star']; // the ambition knob's measure (main.js)
export const LOG_KAPPA_RANGE = [1, 8]; // log₁₀ κ
export const EPSILON_RANGE = [0.01, 1]; // ε, the pull toward the region's center (fit.js); below 0.01 changed little
export const UNDERSMOOTH_VALUES = [1, 1 / 4, 1 / 16, 1 / 64];
export const PENALTIES = ['quadratic', 'sparse', 'shaped', 'power', 'leveled', 'pieces']; // ambition penalty:
// squared differences, their count, the count of bends with rounding (fit.js fitShaped), Σ|second differences|^q
// (fit.js fitPower), squared differences at a feature scale with a cost on the rise of spans (fit.js fitLeveled),
// or flat and sloped pieces (pieces.js fitPieces)
// flat and sloped pieces: a flat piece's cost at length 0 (sloped pieces' fixed costs) and the length that sets
// how costs change with length (share of the x range)
export const PIECE_FLAT_RANGE = [0, 10];
export const PIECE_LENGTH_RANGE = [0.01, 100];
// leveled differences: the fit's feature scale (share of the x range; fit.js scaleAmbition) and the data term's
// weight ω
export const FIT_SCALE_RANGE = [0.01, 4];
export const DATA_WEIGHT_RANGE = [0, 100];
// the leveling (fit.js fitLeveled's unsquared spans): its weight (median half-widths; 0: none),
// the spans' length and their longest length (shares of the x range; a longest below the length means one
// length). Until 2026-12-07 the penalty was tapered differences, named for weights toward the ends of x that
// were taken out: penalty=tapered and its fields taperInner, taperSpan and taperSpanTo are read as today's
// (LEGACY), while the four fields of the ends (taperReach, taperStraight, taperFlat, taperLevel) are read as
// invalid and the link without them
// a penalty's name in older links, read as today's
const LEGACY_PENALTIES = { tapered: 'leveled' };
export const LEVELING_RANGE = [0, 100];
export const LEVEL_SPAN_RANGE = [0.02, 0.5];
export const LEVEL_SPAN_TO_RANGE = [0, 0.5];
// the straightening (fit.js fitLeveled's windows on the curvature, PLAN §1.4h): its weight (median half-widths;
// 0: none), the windows' length (a share of the x range) and where a window's cost levels off (its distance off
// straight, median half-widths; 0: it does not)
export const STRAIGHTENING_RANGE = [0, 100];
export const STRAIGHT_SPAN_RANGE = [0.02, 0.5];
export const STRAIGHT_TOLERANCE_RANGE = [0, 100];
export const POWER_RANGE = [0.1, 2]; // q of the power penalty
export const BEND_LENGTH_RANGE = [0, 0.25]; // shaped bends' length L, fraction of the x range
// shaped bends' prototype: the power of the region's relative width that the share toward flat is divided by
// (below 0: multiplied by)
export const FLAT_WIDTH_RANGE = [-3, 3];
export const SHAPE_COST_RANGE = [0, 20]; // shaped bends' extremum and inflection costs, in plain bends
export const FAMILIES = ['blocks', 'quarter', 'every', 'all']; // Aₙ intervals
export const AN_SHARE_RANGE = [0, 0.5]; // Aₙ's shortest interval, share of the x range (0: every interval)
export const AN_SHARE_START = 0.08; // share of the x range: Aₙ's default shortest interval (PLAN open question 6)
export const BOX_VIEWS = ['tightest', 'all', 'off']; // Aₙ boxes drawn on the chart
export const AN_MAX_SEGMENTS = 100; // phase-2 basis for Aₙ: its long intervals make the Newton system dense
export const TAU_RANGE = [0.1, 20];
// P-spline band, bootstrap band, its two comparison constructions (bootstrap.js CONSTRUCTIONS), Aₙ
export const REGIONS = ['band', 'boot', 'bootPct', 'bootCap', 'An'];
// the regions built from bootstrap refits, and the construction each uses
export const BOOT_REGIONS = { boot: 'band', bootPct: 'percentile', bootCap: 'capped' };
export const VIEWS = ['single', 'gallery']; // one chart with its readouts, or several data sets at once
export const FEATURE_SCALE_RANGE = [0.01, 1]; // λ by feature scale: a share of the x range (thumb.js scaleLambda)
// share of the x range: the app's default, and the scale on choosing λ by feature scale, always (0.08 until
// 2026-12-09)
export const FEATURE_SCALE_START = 0.06;
export const PANE_COUNTS = [4, 6, 8, 12]; // gallery panes, two per row (12: three, main.js THREE_ACROSS)

const MAX_COLUMN = 10000; // column index sanity cap
const USER = 'user';

const enumOf = values => ({
    write: v => String(v),
    read: s => (values.includes(s) ? s : undefined),
});
const num = (min, max = Infinity) => ({
    write: v => String(v),
    read: s => {
        const v = Number(s);
        return s !== '' && Number.isFinite(v) && v >= min && v <= max ? v : undefined;
    },
});
const int = (min, max) => ({
    write: v => String(v),
    read: s => {
        const v = Number(s);
        return s !== '' && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
    },
});
// anchors as x_y or x_y_slope joined by * (characters URLSearchParams leaves unencoded, unlike , ; and ~), checked
// as the core checks them
const anchorList = {
    write: v => v.map(t => t.join('_')).join('*'),
    read: s => {
        if (s === '')
            return [];
        const tuples = s.split('*').map(p => p.split('_'));
        if (!tuples.every(t => (t.length === 2 || t.length === 3) && t.every(v => v !== '')))
            return undefined;
        try {
            return anchorTuples(makeAnchors(tuples.map(t => t.map(Number))));
        }
        catch {
            return undefined;
        }
    },
};
const bool = {
    write: v => (v ? '1' : '0'),
    read: s => (s === '1' ? true : s === '0' ? false : undefined),
};

/**
 * n, σ and the seed a simulated signal starts with: its own σ, its own n capped at MAX_N, and its starting seed
 * (signals.js startSeed: 1 but for the exam pass rates).
 *
 * @param {string} source  key of SIGNALS
 * @returns {{n: number, sigma: number, seed: number}|null}  null for user data
 */
export function signalDefaults(source) {
    const spec = SIGNALS[source];
    return spec ? { n: Math.min(spec.n, MAX_N), sigma: spec.sigma, seed: startSeed(source) } : null;
}

// bundled data sets (data/) and local ones (localdata/, this machine only); the app checks the id exists
const EXAMPLE = /^(example|local):[a-z0-9][a-z0-9-]*$/;

const isSource = s => Boolean(SIGNALS[s]) || s === USER || EXAMPLE.test(s);

// Every persisted state key with its codec, in link order. Ranges match the inputs in controls.js. The settings
// come first and the data source after them, since its value (example%3Agapminder-2007) is long and seldom edited
// by hand; hashToState reads the source first wherever it is.
const FIELDS = {
    region: enumOf(REGIONS),
    family: enumOf(FAMILIES),
    anShare: num(...AN_SHARE_RANGE),
    calibrate: bool,
    tau: num(...TAU_RANGE),
    boxes: enumOf(BOX_VIEWS),
    alpha: num(0.5, 0.999),
    covariance: enumOf(['bayes', 'sandwich']),
    bootWeights: enumOf(WEIGHTS),
    lambdaMode: enumOf(['gcv', 'aic', 'silverman', 'rot', 'scale', 'given']),
    logLambda: num(...LOG_LAMBDA_RANGE),
    featureScale: num(...FEATURE_SCALE_RANGE),
    // written as the divisor (16 for λ × 1/16): a slash would be percent-encoded in the link
    undersmooth: {
        write: v => String(Math.round(1 / v)),
        read: s => UNDERSMOOTH_VALUES.find(v => s === String(Math.round(1 / v))),
    },
    nseg: {
        write: v => (v === null ? 'auto' : String(v)),
        read: s => {
            if (s === 'auto')
                return null;
            const v = Number(s);
            return s !== '' && Number.isInteger(v) && v >= 3 && v <= MAX_SEGMENTS ? v : undefined;
        },
    },
    diff: int(1, 3),
    penalty: {
        ...enumOf(PENALTIES),
        read: s => enumOf(PENALTIES).read(LEGACY_PENALTIES[s] ?? s),
    },
    ambitionFrom: enumOf(AMBITION_FROM),
    logRatio: num(...LOG_RATIO_RANGE),
    ambition: num(...AMBITION_RANGE),
    flat: num(0, 1),
    bendLength: num(...BEND_LENGTH_RANGE),
    extremumCost: num(...SHAPE_COST_RANGE),
    inflectionCost: num(...SHAPE_COST_RANGE),
    localMoves: bool,
    flatWidth: num(...FLAT_WIDTH_RANGE),
    extremeTurns: bool,
    q: num(...POWER_RANGE),
    pieceFlat: num(...PIECE_FLAT_RANGE),
    pieceLength: num(...PIECE_LENGTH_RANGE),
    pieceRatio: num(...LOG_RATIO_RANGE),
    fitScale: num(...FIT_SCALE_RANGE),
    dataWeight: num(...DATA_WEIGHT_RANGE),
    leveling: num(...LEVELING_RANGE),
    levelSpan: num(...LEVEL_SPAN_RANGE),
    levelSpanTo: num(...LEVEL_SPAN_TO_RANGE),
    straightening: num(...STRAIGHTENING_RANGE),
    straightSpan: num(...STRAIGHT_SPAN_RANGE),
    straightTolerance: num(...STRAIGHT_TOLERANCE_RANGE),
    logKappa: num(...LOG_KAPPA_RANGE),
    epsilon: num(...EPSILON_RANGE),
    anchors: anchorList,
    lower: num(-Infinity),
    upper: num(-Infinity),
    showData: bool,
    showCenter: bool,
    showBand: bool,
    showReplicates: bool,
    showFit: bool,
    source: {
        write: v => v,
        read: s => (isSource(s) ? s : undefined),
    },
    n: int(3, MAX_N),
    sigma: num(0),
    seed: int(-1e9, 1e9),
    showTruth: bool,
    xCol: int(-1, MAX_COLUMN),
    yCol: int(0, MAX_COLUMN),
    // last in a link (before only the pasted data), so the settings ahead of them are easier to edit by hand
    view: enumOf(VIEWS),
    // the gallery's data sets, comma-separated: simulated signals and data files (pasted data has one slot, the
    // single view's)
    panes: {
        write: v => v.join(','),
        read: s => {
            const list = s.split(',');
            return PANE_COUNTS.includes(list.length) && list.every(p => isSource(p) && p !== USER) ? list
                : undefined;
        },
    },
};
// Keys older links used, read into today's: ε was given as log₁₀ ε until 2026-11, and leveled differences'
// fields had the names of tapered differences until 2026-12-07.
const LEGACY = {
    logEpsilon: s => ['epsilon', FIELDS.epsilon.read(String(10 ** Number(s)))],
    taperInner: s => ['leveling', FIELDS.leveling.read(s)],
    taperSpan: s => ['levelSpan', FIELDS.levelSpan.read(s)],
    taperSpanTo: s => ['levelSpanTo', FIELDS.levelSpanTo.read(s)],
};
const USER_ONLY = new Set(['xCol', 'yCol']);
const SIMULATED_ONLY = new Set(['n', 'sigma', 'seed', 'showTruth']);
const GALLERY_ONLY = new Set(['panes']);
const GALLERY_SIMULATED = new Set(['seed', 'showTruth']);
// Settings left out of a link while another one makes them unused: only the ambition knob in use is written,
// and an older link's ambition (decades from a*) is read as that measure (hashToState).
const INACTIVE = {
    logRatio: st => st.ambitionFrom !== 'ratio',
    ambition: st => st.ambitionFrom !== 'star',
    // a signal that draws 1 or 0 with probability f, or counts with mean f, has no σ to set
    sigma: st => Boolean(SIGNALS[st.source]) && !readsSigma(st.source),
};

// n and σ default to the chosen signal's starting values, so a link names them only when changed.
function defaultFor(key, st, defaults) {
    const sim = signalDefaults(st.source);
    if (sim && key === 'n')
        return sim.n;
    if (sim && key === 'sigma')
        return sim.sigma;
    if (sim && key === 'seed')
        return sim.seed;
    return defaults[key];
}

function toBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i++)
        bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(s) {
    const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(bin, ch => ch.charCodeAt(0));
}

async function pipe(bytes, stream) {
    const out = new Blob([bytes]).stream().pipeThrough(stream);
    return new Uint8Array(await new Response(out).arrayBuffer());
}

/**
 * Compress text for a URL: deflate-raw, then base64url.
 *
 * @param {string} text
 * @returns {Promise<string>}
 */
export async function packText(text) {
    return toBase64Url(await pipe(new TextEncoder().encode(text), new CompressionStream('deflate-raw')));
}

/**
 * Inverse of packText, read in chunks and stopped beyond MAX_UNPACKED_BYTES.
 *
 * @param {string} packed
 * @param {number} [maxBytes]  the most it unpacks (default MAX_UNPACKED_BYTES)
 * @returns {Promise<string>}  rejects on malformed input or past maxBytes
 */
export async function unpackText(packed, maxBytes = MAX_UNPACKED_BYTES) {
    const reader = new Blob([fromBase64Url(packed)]).stream()
        .pipeThrough(new DecompressionStream('deflate-raw')).getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done)
            break;
        total += value.length;
        if (total > maxBytes) {
            await reader.cancel();
            throw new RangeError(`unpackText: more than ${maxBytes} bytes`);
        }
        chunks.push(value);
    }
    const out = new Uint8Array(total);
    let at = 0;
    for (const chunk of chunks) {
        out.set(chunk, at);
        at += chunk.length;
    }
    return new TextDecoder().decode(out);
}

/**
 * The URL hash for a state.
 *
 * @param {object} st        app state (see main.js)
 * @param {object} defaults  the app's initial state
 * @returns {Promise<{hash: string, dataOmitted: number}>}  hash is '' or starts with '#';
 *     dataOmitted = length of pasted text left out of the link (0 if none)
 */
export async function stateToHash(st, defaults) {
    const params = new URLSearchParams();
    const isUser = st.source === USER;
    const isSimulated = Boolean(SIGNALS[st.source]);
    const isGallery = st.view === 'gallery';
    for (const [key, codec] of Object.entries(FIELDS)) {
        // the gallery's simulated panes use the seed and show their true f, whatever the single view's source
        const forGallery = isGallery && GALLERY_SIMULATED.has(key);
        if ((USER_ONLY.has(key) && !isUser) || (SIMULATED_ONLY.has(key) && !isSimulated && !forGallery)
            || (GALLERY_ONLY.has(key) && !isGallery) || INACTIVE[key]?.(st))
            continue;
        const value = st[key];
        if (value === undefined || (value === null && key !== 'nseg'))
            continue;
        // compared as written, so a list (panes) equal to its default is left out too
        const def = defaultFor(key, st, defaults);
        if (def === undefined || def === null ? value !== def : codec.write(value) !== codec.write(def))
            params.set(key, codec.write(value));
    }
    let dataOmitted = 0;
    if (isUser && st.userText) {
        const packed = await packText(st.userText);
        if (packed.length <= MAX_DATA_CHARS)
            params.set('data', packed);
        else
            dataOmitted = st.userText.length;
    }
    const s = params.toString();
    return { hash: s ? `#${s}` : '', dataOmitted };
}

/**
 * State patch from a URL hash: the defaults overridden by every valid value in the hash.
 * Invalid or unknown entries are ignored and listed in `rejected`.
 *
 * @param {string} hash      location.hash ('' or '#…')
 * @param {object} defaults  the app's initial state
 * @returns {Promise<{state: object, rejected: string[]}>}  a complete state
 */
export async function hashToState(hash, defaults) {
    const params = new URLSearchParams(hash.replace(/^#/, ''));
    const st = structuredClone(defaults);
    const rejected = [];
    const source = FIELDS.source.read(params.get('source') ?? '');
    if (source !== undefined)
        st.source = source;
    else if (params.has('source'))
        rejected.push('source');
    const sim = signalDefaults(st.source);
    if (sim) {
        st.n = sim.n;
        st.sigma = sim.sigma;
        st.seed = sim.seed;
    }
    for (const [key, raw] of params) {
        if (key === 'source' || key === 'data')
            continue;
        let name = key;
        let value;
        if (FIELDS[key])
            value = FIELDS[key].read(raw);
        else if (LEGACY[key] && raw !== '')
            [name, value] = LEGACY[key](raw);
        if (value === undefined)
            rejected.push(key);
        else
            st[name] = value;
    }
    // before 2026-11-21 the knob was always decades from a*: an older link that sets it keeps that measure
    if (!params.has('ambitionFrom') && FIELDS.ambition.read(params.get('ambition') ?? '') !== undefined)
        st.ambitionFrom = 'star';
    if (params.has('data')) {
        try {
            st.userText = await unpackText(params.get('data'));
        }
        catch {
            rejected.push('data');
        }
    }
    return { state: st, rejected };
}
