// Makes a covering array of the knobs' grids, a design for tools/explore-settings.mjs: a list of settings in
// which every combination of values of any `strength` knobs occurs at least once (strength 3: every triple). It
// is far smaller than the full grid and still shows what any two or three knobs do together.
//
// The knobs are nested: some act only at some values of another (screen-knobs.mjs knobApplies: the shape costs
// under shaped bends, q under the power penalty, leveled differences' knobs under them and a/ε and the share
// toward flat under every other penalty, the feature scale or the undersmoothing with the choice of λ it goes
// with, and each region's own knobs with that region, the choice of λ among the two bands'). A plain covering
// array would count a bend length as covered in a row whose penalty has no bends.
// Here a combination counts only in a row where all its knobs act, combinations that can never act together are
// left out (a bend length with q, a feature scale with an undersmoothing), and a knob that does not act in a row
// has its default there, so that every row is one setting and no two are the same (settingKey).
//
// The array is built a row at a time (as AETG does: Cohen, Dalal, Fredman & Patton 1997). For each row a few
// candidates are made, each from a combination not yet covered: its values are set, then the knobs that decide
// which others act, then the rest in random order, each at the value that covers the most new combinations with
// the knobs already set. The candidate that covers the most becomes the row. That is greedy, so the array is
// not the smallest there is: on the eight number knobs of the fit under shaped bends it has 1,320 rows at
// strength 3, where no array has fewer than 1,053 (the three longest grids: 13 × 9 × 9), and on all
// nineteen 3,625, where none has fewer than 2,313 (see targets/README.md). Randomness is seeded
// (core/rng.js): a seed gives one array.
//
// O(rows × candidates × knobs × values × C(knobs − 1, strength − 1)) table lookups, and a byte per combination
// (C(knobs, strength) × values^strength): some 39 s at strength 3 on the nineteen knobs (17 s on the
// fourteen there were before leveled differences' five), 50 times what strength 2 takes. Strength 4 is refused:
// its array would have no fewer than 13 × 9 × 9 × 9 = 9,477 rows, each to be scored.
//
// Usage: node tools/covering-design.mjs --out <file.csv> [--strength 3] [--seed 1] [--knobs logRatio,flat,...]
//        [--grid fitScale=0.1:0.13:0.16]... [--candidates 200]
//   --out: the design, a CSV file with a column `setting` and a column per knob holding the 1-based level of its
//   value on the knob's grid (KNOB_VALUES), which targets:explore reads with --levels;
//   --strength: 2 or 3 (3); --seed: of the random choices (1); --knobs: the knobs in the design (all but which
//   region and each region's own knobs, METHOD_KNOBS, which are in a design that names them); the others
//   stay at their defaults when the design is scored, so a knob that never acts with them there is refused (q
//   without penalty); --candidates: rows tried for each row kept (200);
//   --grid: the values of one of the design's knobs in place of its grid's, separated by colons and holding the
//   knob's default (a row where the knob does not act has it); may be repeated. A design with one is written as
//   values, not levels, and read by targets:explore without --levels.

import { writeFileSync } from 'node:fs';
import { createRng } from '../src/core/rng.js';
import { KNOB_DEFAULTS, KNOB_VALUES, METHOD_KNOBS, knobApplies, settingKey } from './screen-knobs.mjs';

export const DEFAULT_STRENGTH = 3;
// Rows tried for each row kept. On the fourteen knobs there were before leveled differences' five, at strength 3:
// 50 gave 2,817 rows in 4 s, 200 gave 2,714 in 17 s, 1000 gave 2,675 in 88 s. A row costs about a second to
// score, so 200 pays and 1000 hardly does. (Not measured again on the nineteen: 200 give 3,625 in 39 s.)
export const DEFAULT_CANDIDATES = 200;
// The knobs of a design that names none: all but which region and each region's own (see the usage).
export const DEFAULT_KNOBS = Object.freeze(Object.keys(KNOB_VALUES).filter(name => !METHOD_KNOBS.includes(name)));
const MAX_STRENGTH = 3; // an array of strength 4 has at least 9,477 rows (the four longest grids): too many to score
const REQUIRED = 1; // a combination's state: to be covered,
const COVERED = 2; // covered; 0: it can never act, and is not asked for

/** The k-element subsets of 0..n−1, each ascending. */
function subsets(n, k) {
    const out = [];
    const walk = (from, chosen) => {
        if (chosen.length === k) {
            out.push([...chosen]);
            return;
        }
        for (let i = from; i < n; i++) {
            chosen.push(i);
            walk(i + 1, chosen);
            chosen.pop();
        }
    };
    walk(0, []);
    return out;
}

/**
 * The values a knob has in a design: those given for it, else its grid's (KNOB_VALUES).
 *
 * @param {string} name
 * @param {Object<string, (number|string)[]>} [grids]  the values given, by knob
 * @returns {readonly (number|string)[]}
 */
function gridOf(name, grids) {
    return grids?.[name] ?? KNOB_VALUES[name];
}

/**
 * The knobs whose value decides whether another knob acts, found by trying each value of each knob at the
 * defaults. A knob that some other acts by only together with a second, and never by itself at the defaults,
 * would not be found this way; none is: where two knobs decide together (a feature scale acts with λ by feature
 * scale in a band), each also decides alone at the defaults. The values tried are the knob's whole grid, not a
 * design's own values of it.
 *
 * @param {string[]} names  the design's knobs
 * @returns {string[]}
 */
export function decidingKnobs(names) {
    const acts = knobs => Object.keys(KNOB_DEFAULTS).map(name => knobApplies(name, knobs)).join();
    const base = acts(KNOB_DEFAULTS);
    return names.filter(name => KNOB_VALUES[name].some(value => acts({ ...KNOB_DEFAULTS, [name]: value }) !== base));
}

/**
 * The ways of setting the deciding knobs, each with which of the design's knobs act there. A deciding knob may
 * itself not act (the choice of λ under Aₙ): the ways that differ only in such a knob are one setting, and the
 * one kept has the knob at its default.
 *
 * @param {string[]} names
 * @param {Object<string, (number|string)[]>} [grids]
 * @returns {{values: Object<string, number|string>, acts: boolean[]}[]}  acts: per knob of names
 */
function decidingCases(names, grids) {
    const deciding = decidingKnobs(names);
    let cases = [{}];
    for (const name of deciding)
        cases = cases.flatMap(values => gridOf(name, grids).map(value => ({ ...values, [name]: value })));
    return cases.map(values => {
        const knobs = { ...KNOB_DEFAULTS, ...values };
        return { values, acts: names.map(name => knobApplies(name, knobs)) };
    }).filter(({ values, acts }) => deciding.every(name => acts[names.indexOf(name)]
        || values[name] === KNOB_DEFAULTS[name]));
}

/**
 * A covering array of the knobs' grids that respects their nesting (see the header).
 *
 * @param {{knobs?: string[], strength?: number, seed?: number, candidates?: number,
 *     grids?: Object<string, (number|string)[]>}} [opts]  knobs: those in the design (DEFAULT_KNOBS); grids: the
 *     values of some of them in place of their grids', each holding the knob's default, which a row where the
 *     knob does not act has
 * @returns {{knobs: string[], strength: number, settings: (typeof KNOB_DEFAULTS)[], combinations: number}}
 *     settings: the rows, each a full setting whose knobs outside the design, and those that do not act in it,
 *     are at their defaults; combinations: how many the array covers, each at least once
 */
export function coveringDesign(opts = {}) {
    const names = opts.knobs ?? [...DEFAULT_KNOBS];
    const { grids } = opts;
    const strength = opts.strength ?? DEFAULT_STRENGTH;
    const candidates = opts.candidates ?? DEFAULT_CANDIDATES;
    if (!(Number.isInteger(strength) && strength >= 2 && strength <= MAX_STRENGTH))
        throw new Error(`strength ${strength}: 2 to ${MAX_STRENGTH}`);
    if (names.length < strength || names.some(name => !(name in KNOB_VALUES)) || new Set(names).size !== names.length)
        throw new Error(`the knobs must be at least ${strength} of ${Object.keys(KNOB_VALUES).join(', ')}, each once`);
    if (!(Number.isInteger(candidates) && candidates >= 1))
        throw new Error('candidates: a whole number, 1 or more');
    for (const [name, given] of Object.entries(grids ?? {})) {
        if (!names.includes(name) || !Array.isArray(given) || new Set(given).size !== given.length
            || !given.includes(KNOB_DEFAULTS[name])
            || !given.every(value => (typeof KNOB_DEFAULTS[name] === 'string' ? KNOB_VALUES[name].includes(value)
                : Number.isFinite(value)))) {
            throw new Error(`the values given for ${name} must be those of a knob in the design, each once and of `
                + `its kind, its default (${KNOB_DEFAULTS[name]}) among them`);
        }
    }
    const rng = createRng(opts.seed ?? 1);
    const pick = n => Math.min(n - 1, Math.floor(rng.uniform() * n));
    const K = names.length;
    const values = names.map(name => gridOf(name, grids));
    const sizes = values.map(grid => grid.length);
    const defaultAt = names.map((name, k) => values[k].indexOf(KNOB_DEFAULTS[name]));
    const cases = decidingCases(names, grids);
    const deciding = decidingKnobs(names).map(name => names.indexOf(name));
    // targets:explore --levels wants every level of every knob in the design, and such a knob has one
    const idle = names.filter((_, k) => !cases.some(({ acts }) => acts[k]));
    if (idle.length > 0)
        throw new Error(`${idle.join(', ')} would never act in this design: add the knob it goes with or leave it out`);

    // every set of `strength` knobs, with where its combinations' states start in one array
    const sets = subsets(K, strength);
    const offsets = [];
    let total = 0;
    for (const set of sets) {
        offsets.push(total);
        total += set.reduce((a, k) => a * sizes[k], 1);
    }
    const state = new Uint8Array(total);
    const setsWith = names.map((_, k) => sets.map((set, s) => (set.includes(k) ? s : -1)).filter(s => s >= 0));
    /** A combination's place in state: set s, each of its knobs at the level given (levels: per knob). */
    const placeOf = (s, levels) => {
        let at = 0;
        for (const k of sets[s])
            at = at * sizes[k] + levels[k];
        return offsets[s] + at;
    };
    /** The set and the levels (per knob of the set) of the combination at a place. */
    const combinationAt = place => {
        let s = sets.length - 1;
        while (offsets[s] > place)
            s--;
        const levels = new Array(strength);
        let rest = place - offsets[s];
        for (let i = strength - 1; i >= 0; i--) {
            levels[i] = rest % sizes[sets[s][i]];
            rest = Math.floor(rest / sizes[sets[s][i]]);
        }
        return { set: sets[s], levels };
    };
    /** The cases of the deciding knobs under which every knob of a combination acts at its level. */
    const casesFor = (set, levels) => cases.filter(({ values: way, acts }) => set.every((k, i) => acts[k]
        && (!(names[k] in way) || way[names[k]] === values[k][levels[i]])));

    // a combination is asked for when some row can hold it with all its knobs acting
    let required = 0;
    for (let place = 0; place < total; place++) {
        const { set, levels } = combinationAt(place);
        if (casesFor(set, levels).length > 0) {
            state[place] = REQUIRED;
            required++;
        }
    }
    // the combinations in random order: each candidate row starts from the next one not yet covered
    const order = Int32Array.from({ length: total }, (_, place) => place).filter(place => state[place] === REQUIRED);
    for (let i = order.length - 1; i > 0; i--) {
        const j = pick(i + 1);
        [order[i], order[j]] = [order[j], order[i]];
    }

    /** The new combinations a knob at a level would cover with the acting knobs already set (level ≥ 0). */
    const gain = (k, level, levels, acts) => {
        let count = 0;
        const before = levels[k];
        levels[k] = level;
        for (const s of setsWith[k]) {
            if (sets[s].every(other => levels[other] >= 0 && acts[other]) && state[placeOf(s, levels)] === REQUIRED)
                count++;
        }
        levels[k] = before;
        return count;
    };
    /** A row grown from a combination: {levels, acts, covers}, covers the new combinations it holds. */
    const candidate = place => {
        const seed = combinationAt(place);
        const levels = new Array(K).fill(-1);
        seed.set.forEach((k, i) => {
            levels[k] = seed.levels[i];
        });
        // the deciding knobs, under one of the cases the combination can act in
        const fits = casesFor(seed.set, seed.levels);
        const { values: way, acts } = fits[pick(fits.length)];
        for (const k of deciding)
            levels[k] = values[k].indexOf(way[names[k]]);
        // the rest in random order: a knob that does not act gets its default, another its most useful level
        const rest = names.map((_, k) => k).filter(k => levels[k] < 0);
        for (let i = rest.length - 1; i > 0; i--) {
            const j = pick(i + 1);
            [rest[i], rest[j]] = [rest[j], rest[i]];
        }
        for (const k of rest) {
            if (!acts[k]) {
                levels[k] = defaultAt[k];
                continue;
            }
            let best = -1;
            let tied = [];
            for (let level = 0; level < sizes[k]; level++) {
                const g = gain(k, level, levels, acts);
                if (g > best) {
                    best = g;
                    tied = [level];
                }
                else if (g === best)
                    tied.push(level);
            }
            levels[k] = tied[pick(tied.length)];
        }
        // a knob of the combination or a deciding knob is never inert here; the others that are have their default
        let covers = 0;
        sets.forEach((set, s) => {
            if (set.every(k => acts[k]) && state[placeOf(s, levels)] === REQUIRED)
                covers++;
        });
        return { levels, acts, covers };
    };

    const settings = [];
    let next = 0;
    let left = required;
    while (left > 0) {
        let best = null;
        let tried = 0;
        for (let at = next; at < order.length && tried < candidates; at++) {
            if (state[order[at]] !== REQUIRED)
                continue;
            const row = candidate(order[at]);
            tried++;
            if (!best || row.covers > best.covers)
                best = row;
        }
        sets.forEach((set, s) => {
            const place = placeOf(s, best.levels);
            if (set.every(k => best.acts[k]) && state[place] === REQUIRED) {
                state[place] = COVERED;
                left--;
            }
        });
        while (next < order.length && state[order[next]] !== REQUIRED)
            next++;
        const knobs = { ...KNOB_DEFAULTS };
        names.forEach((name, k) => {
            knobs[name] = values[k][best.levels[k]];
        });
        settings.push(knobs);
    }
    return { knobs: names, strength, settings, combinations: required };
}

/**
 * The combinations a design leaves uncovered, found without the generator's bookkeeping: every combination of
 * values of `strength` knobs that some setting could hold with all those knobs acting is looked for among the
 * design's rows, in a row where they all act. O(C(knobs, strength) × values^strength × cases) lookups.
 *
 * @param {(typeof KNOB_DEFAULTS)[]} settings
 * @param {string[]} names  the design's knobs
 * @param {number} strength
 * @param {Object<string, (number|string)[]>} [grids]  the values of some knobs in place of their grids'
 * @returns {{missing: Object<string, number|string>[], asked: number}}  missing: the combinations not found, each
 *     as the knobs' values; asked: how many were looked for
 */
export function uncovered(settings, names, strength, grids) {
    const held = new Set();
    const keyOf = (set, values) => set.map((name, i) => `${name}=${values[i]}`).join(',');
    const sets = subsets(names.length, strength).map(set => set.map(k => names[k]));
    for (const knobs of settings) {
        for (const set of sets) {
            if (set.every(name => knobApplies(name, knobs)))
                held.add(keyOf(set, set.map(name => knobs[name])));
        }
    }
    // a knob outside the design stays at its default, so only the design's own decide what acts
    const deciding = decidingKnobs(names);
    let ways = [{}];
    for (const name of deciding)
        ways = ways.flatMap(values => gridOf(name, grids).map(value => ({ ...values, [name]: value })));
    const missing = [];
    let asked = 0;
    for (const set of sets) {
        let combos = [[]];
        for (const name of set)
            combos = combos.flatMap(values => gridOf(name, grids).map(value => [...values, value]));
        for (const values of combos) {
            const given = Object.fromEntries(set.map((name, i) => [name, values[i]]));
            // can the combination act: under some values of the deciding knobs that it does not itself give
            const can = ways.some(way => {
                const knobs = { ...KNOB_DEFAULTS, ...way, ...given };
                return set.every(name => knobApplies(name, knobs));
            });
            if (!can)
                continue;
            asked++;
            if (!held.has(keyOf(set, values)))
                missing.push(given);
        }
    }
    return { missing, asked };
}

/**
 * A design as CSV text for targets:explore --levels: a column `setting` numbering the rows from 1, and a column
 * per knob with the 1-based level of its value on the knob's grid. A design made with values of its own
 * (coveringDesign's grids) is written as values instead, for targets:explore without --levels.
 *
 * @param {(typeof KNOB_DEFAULTS)[]} settings
 * @param {string[]} names  the knobs written
 * @param {{values?: boolean}} [opts]  values: each knob's value, not its level
 * @returns {string}
 */
export function designText(settings, names, opts = {}) {
    const cell = (knobs, name) => (opts.values ? knobs[name] : KNOB_VALUES[name].indexOf(knobs[name]) + 1);
    const lines = settings.map((knobs, k) => [k + 1, ...names.map(name => cell(knobs, name))].join(','));
    return `${['setting', ...names].join(',')}\n${lines.join('\n')}\n`;
}

function parseArgs(argv) {
    const opts = { out: null, strength: DEFAULT_STRENGTH, seed: 1, knobs: [...DEFAULT_KNOBS],
        candidates: DEFAULT_CANDIDATES, grids: null };
    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--out')
            opts.out = argv[++i];
        else if (argv[i] === '--strength')
            opts.strength = Number(argv[++i]);
        else if (argv[i] === '--seed')
            opts.seed = Number(argv[++i]);
        else if (argv[i] === '--knobs')
            opts.knobs = argv[++i].split(',');
        else if (argv[i] === '--candidates')
            opts.candidates = Number(argv[++i]);
        else if (argv[i] === '--grid') {
            const [name, list = ''] = argv[++i].split('=');
            if (!(name in KNOB_VALUES) || list === '')
                throw new Error(`--grid ${argv[i]}: name=value:value:..., the name a knob's`);
            opts.grids ??= {};
            opts.grids[name] = list.split(':').map(value => (typeof KNOB_DEFAULTS[name] === 'string' ? value
                : Number(value)));
        }
        else
            throw new Error(`unknown argument ${argv[i]}`);
    }
    if (!opts.out)
        throw new Error('--out <file.csv> is needed');
    if (!Number.isFinite(opts.seed))
        throw new Error('--seed: a number');
    return opts;
}

function main() {
    const opts = parseArgs(process.argv.slice(2));
    const began = performance.now();
    const design = coveringDesign(opts);
    const { settings } = design;
    const check = uncovered(settings, design.knobs, design.strength, opts.grids);
    const distinct = new Set(settings.map(knobs => settingKey(knobs))).size;
    if (check.missing.length > 0 || check.asked !== design.combinations || distinct !== settings.length) {
        throw new Error(`the design does not check: ${check.missing.length} of ${check.asked} combinations are not `
            + `covered (${design.combinations} were asked for), ${settings.length - distinct} rows repeat another`);
    }
    writeFileSync(opts.out, designText(settings, design.knobs, { values: Boolean(opts.grids) }));
    console.log(`# A covering array of strength ${design.strength} on ${design.knobs.length} knobs `
        + `(${design.knobs.join(', ')}): ${settings.length} settings, seed ${opts.seed}.`);
    console.log(`Every one of the ${check.asked} combinations of ${design.strength} knobs' values that can act `
        + 'together is in a row where they do (checked apart from the making); no two rows are one setting.');
    for (const name of decidingKnobs(design.knobs)) {
        console.log(`${name}: ${gridOf(name, opts.grids).map(value => `${value} `
            + `${settings.filter(knobs => knobs[name] === value).length}`).join(', ')}`);
    }
    // the seeds are named: the design tool scores seed 1 alone unless told, and the search five
    console.log(`${opts.out}: ${opts.grids ? 'values' : 'levels'}, for npm run targets:explore -- --design `
        + `${opts.out}${opts.grids ? '' : ' --levels'} --seeds 1,2,3,4,5 --out <folder>`);
    console.log(`${((performance.now() - began) / 1000).toFixed(1)} s.`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
    try {
        main();
    }
    catch (err) {
        console.error(err.message ?? err);
        process.exit(1);
    }
}
