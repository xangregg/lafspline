// The picker of a data set: a button that drops a grid of thumbnails, in place of a menu the examples and signals
// have outgrown. Each cell is a data set's short label over a small picture of its observations and, where one was
// written, its fit at the app's defaults (data/thumbnails.json, src/core/thumbnail.js); the full label of the cell
// under the pointer or with the focus is in a line of the popup, since a title shows on neither focus nor touch.
// A section (examples, local data, simulated signals) starts a new row.
//
// One popup serves every picker of the page (the control panel's and one above each gallery pane), as info.js's
// one tip serves every icon: its thumbnails are built once. Nothing here touches the DOM when the module loads, so
// that the pure parts (the sections, the filter's match, the moves of the arrow keys) are tested in Node.
//
// A thumbnail is not the chart: it is the fit at the defaults (a signal at its own n, noise and starting seed),
// whatever the settings now. The popup says so, and says which cells have no curve.

import { SIGNALS, START_SEED, startSeed } from '../core/signals.js';
import { thumbnail, THUMB_WIDTH, THUMB_HEIGHT } from '../core/thumbnail.js';

const THUMBNAILS = 'data/thumbnails.json';
const EXAMPLE_PREFIX = 'example:';
const LOCAL_PREFIX = 'local:';
const GAP = 4; // px between the button and its popup
const MARGIN = 8; // px kept clear of the viewport edges
const DOT_WIDTH = 2; // px: an observation's pixel is drawn as a round dot this wide
const NOTHING = 'Choose a data set'; // the button's text when its source is not a data set of the list

const SVG = 'http://www.w3.org/2000/svg';

/**
 * @typedef {object} PickerEntry
 * @property {string} source  the app's name for the data set: example:<id>, local:<id> or a signal's key
 * @property {string} short  the label over the thumbnail
 * @property {string} label  the full label
 */

/**
 * The picker's sections in the order shown: the bundled examples, the local data sets, the simulated signals.
 * A section without entries is left out.
 *
 * @param {Array<{id: string, label: string, short?: string}>} examples  data/index.json's entries
 * @param {Array<{id: string, label: string, short?: string}>} local  the data sets of localdata/
 * @returns {Array<{title: string, entries: PickerEntry[]}>}
 */
export function pickerSections(examples, local) {
    const entry = prefix => e => ({ source: prefix + e.id, short: e.short || e.label, label: e.label });
    const sections = [
        { title: 'Examples', entries: examples.map(entry(EXAMPLE_PREFIX)) },
        { title: 'Local data (not published)', entries: local.map(entry(LOCAL_PREFIX)) },
        { title: 'Simulated', entries: Object.entries(SIGNALS)
            .map(([key, spec]) => ({ source: key, short: spec.short || spec.label, label: spec.label })) },
    ];
    return sections.filter(section => section.entries.length > 0);
}

/**
 * The data sets before and after one, in the picker's order (pickerSections), for stepping through them: none
 * before the first or after the last, and none either way for a source the picker does not list (the user's own
 * data).
 *
 * @param {Array<{id: string, label: string, short?: string}>} examples  data/index.json's entries
 * @param {Array<{id: string, label: string, short?: string}>} local  the data sets of localdata/
 * @param {string} source  the data set on show
 * @returns {{previous: PickerEntry|null, next: PickerEntry|null}}
 */
export function pickerNeighbors(examples, local, source) {
    const entries = pickerSections(examples, local).flatMap(section => section.entries);
    const at = entries.findIndex(entry => entry.source === source);
    if (at < 0)
        return { previous: null, next: null };
    return { previous: entries[at - 1] ?? null, next: entries[at + 1] ?? null };
}

/**
 * The signals that start at a seed of their own, for the popup's note: ' (Exam pass: seed 11)', or '' if none.
 *
 * @returns {string}
 */
export function seedsOfTheirOwn() {
    const own = Object.keys(SIGNALS).filter(name => startSeed(name) !== START_SEED)
        .map(name => `${SIGNALS[name].short}: seed ${startSeed(name)}`);
    return own.length ? ` (${own.join('; ')})` : '';
}

/**
 * Whether the filter's text keeps an entry: every word of it is somewhere in the entry's short or full label,
 * letter case aside. An empty filter keeps all.
 *
 * @param {{short: string, label: string}} entry
 * @param {string} query
 * @returns {boolean}
 */
export function pickerMatches(entry, query) {
    const text = `${entry.short} ${entry.label}`.toLowerCase();
    return query.toLowerCase().split(/\s+/).filter(Boolean).every(word => text.includes(word));
}

/**
 * Where an arrow key, Home or End takes the focus in the grid. The cells shown are numbered through the
 * sections in order, each section's rows filling from the left, `columns` to a row. Left and right go through
 * that order (so from a row's end to the next row's start); up and down keep the column, going into the row of
 * the section before or after at a section's edge, and to a row's last cell where it is shorter than the column.
 * At the grid's edges the focus stays.
 *
 * @param {number[]} counts  the cells shown in each section, in order (0 for one the filter emptied)
 * @param {number} index  the focused cell among those shown, from 0
 * @param {string} key  a KeyboardEvent's key
 * @param {number} columns  cells to a row, at least 1
 * @returns {number}  the cell to focus; `index` for a key that does not move
 */
export function pickerMove(counts, index, key, columns) {
    const total = counts.reduce((sum, count) => sum + count, 0);
    if (total === 0)
        return index;
    if (key === 'Home')
        return 0;
    if (key === 'End')
        return total - 1;
    if (key === 'ArrowLeft')
        return Math.max(0, index - 1);
    if (key === 'ArrowRight')
        return Math.min(total - 1, index + 1);
    if (key !== 'ArrowUp' && key !== 'ArrowDown')
        return index;
    let section = 0;
    let start = 0; // the first cell of the section the focus is in
    while (index >= start + counts[section]) {
        start += counts[section];
        section++;
    }
    const at = index - start;
    const column = at % columns;
    const step = key === 'ArrowDown' ? 1 : -1;
    const row = Math.floor(at / columns) + step;
    const rows = Math.ceil(counts[section] / columns);
    if (row >= 0 && row < rows)
        return start + Math.min(row * columns + column, counts[section] - 1);
    // the section before or after that shows a cell
    let other = section + step;
    while (other >= 0 && other < counts.length && counts[other] === 0)
        other += step;
    if (other < 0 || other >= counts.length)
        return index;
    let otherStart = 0;
    for (let s = 0; s < other; s++)
        otherStart += counts[s];
    const otherRow = step > 0 ? 0 : Math.ceil(counts[other] / columns) - 1;
    return otherStart + Math.min(otherRow * columns + column, counts[other] - 1);
}

/**
 * A thumbnail's points as one SVG path: a line of no length at each pixel, which a round line cap draws as a dot.
 *
 * @param {number[]} points  px: x₀, y₀, x₁, y₁, …
 * @returns {string}
 */
export function pointsPath(points) {
    let d = '';
    for (let k = 0; k < points.length; k += 2)
        d += `M${points[k]} ${points[k + 1]}h0`;
    return d;
}

// --- what the thumbnails are drawn from

let loadedThumbnails = null; // the promise of data/thumbnails.json's thumbnails, by source
let extras = { localUrl: null, dataOf: null };

/**
 * Where the picker gets what data/thumbnails.json does not hold. Called once by the page, before a picker opens.
 *
 * @param {object} sources
 * @param {string|null} [sources.localUrl]  the local data sets' thumbnails (localdata/thumbnails.json), if the
 *     file is there; nothing guards it against a change of the data, so a thumbnail of it is used only where its
 *     points are the data's
 * @param {(function(string): Promise<{x: Float64Array, y: Float64Array}|null>)|null} [sources.dataOf]  a data
 *     set's observations by source (null when it cannot be read), for the points of one without a thumbnail
 */
export function setPickerSources({ localUrl = null, dataOf = null }) {
    extras = { localUrl, dataOf };
}

async function fetchThumbnails(url) {
    try {
        const response = await fetch(url);
        if (!response.ok)
            throw new Error(`HTTP ${response.status}`);
        return (await response.json()).thumbnails ?? {};
    }
    catch (err) {
        console.warn(`No thumbnails from ${url} (${err.message ?? err}); the picker draws the observations alone`);
        return {};
    }
}

const sameNumbers = (a, b) => a.length === b.length && a.every((v, i) => v === b[i]);

/**
 * The thumbnail to draw for a data set: the written one; for a local data set the written one only if its points
 * are those of the data as they are now (else the points alone, the file being older than the data, or its frame
 * widened by a curve); for one without a written thumbnail the points alone.
 *
 * @returns {Promise<{points: number[], fit: number[]|null}|null>}  null when there is nothing to draw
 */
async function thumbnailOf(source, bundled, local) {
    if (!source.startsWith(LOCAL_PREFIX) && bundled[source])
        return bundled[source];
    const data = extras.dataOf ? await extras.dataOf(source) : null;
    if (!data)
        return null;
    const live = thumbnail(data.x, data.y);
    const written = local[source];
    if (written && sameNumbers(written.points, live.points))
        return written;
    return live;
}

// --- the popup, one for the page

let popup = null; // {root, filter, label, note, cells: [{entry, button, section, curve}], …}
let builtFor = null; // the lists the popup's cells were built from
let owner = null; // the picker whose popup is open
let watcher = null; // closes the popup when its button leaves the page

const make = (tag, attrs = {}, children = []) => {
    const n = document.createElement(tag);
    for (const [key, value] of Object.entries(attrs)) {
        if (key === 'text')
            n.textContent = value;
        else
            n.setAttribute(key, value);
    }
    n.append(...children);
    return n;
};

function drawThumbnail(cell, t) {
    const svg = cell.button.querySelector('svg');
    svg.replaceChildren();
    if (!t)
        return;
    const dots = document.createElementNS(SVG, 'path');
    dots.setAttribute('class', 'picker-points');
    dots.setAttribute('stroke-width', String(DOT_WIDTH));
    dots.setAttribute('d', pointsPath(t.points));
    svg.append(dots);
    if (t.fit) {
        const line = document.createElementNS(SVG, 'polyline');
        line.setAttribute('class', 'picker-fit');
        line.setAttribute('points', t.fit.join(' '));
        svg.append(line);
    }
    cell.curve = Boolean(t.fit);
}

/** Draw every cell's thumbnail, and say in the popup's note which have no curve. */
async function fillThumbnails(p) {
    loadedThumbnails ??= fetchThumbnails(THUMBNAILS);
    const [bundled, local] = await Promise.all([loadedThumbnails,
        extras.localUrl ? fetchThumbnails(extras.localUrl) : {}]);
    await Promise.all(p.cells.map(async cell => {
        try {
            drawThumbnail(cell, await thumbnailOf(cell.entry.source, bundled, local));
        }
        catch (err) {
            console.warn(`No thumbnail for ${cell.entry.source}: ${err.message ?? err}`);
        }
        cell.button.classList.toggle('no-fit', !cell.curve);
    }));
    const without = p.cells.filter(cell => !cell.curve).length;
    p.note.textContent = 'A thumbnail has every observation, one dot for those that share a pixel, and the fit at '
        + 'the default settings, not at the settings now; a simulated signal is drawn at its own n and noise, seed '
        + `${START_SEED}${seedsOfTheirOwn()}.`
        + (without ? ` ${without} ${without === 1 ? 'has' : 'have'} no curve: no fit was written for `
            + `${without === 1 ? 'it' : 'them'}.` : '');
}

function buildPopup(examples, local) {
    const filter = make('input', { type: 'search', class: 'picker-filter', placeholder: 'Filter',
        'aria-label': 'Filter the data sets by name', autocomplete: 'off', spellcheck: 'false' });
    const label = make('p', { class: 'picker-label', 'aria-live': 'polite' });
    const none = make('p', { class: 'picker-none', text: 'No data set has that in its name.' });
    none.hidden = true;
    const body = make('div', { class: 'picker-body' });
    const note = make('p', { class: 'picker-note' });
    const cells = [];
    const sections = pickerSections(examples, local).map(({ title, entries }) => {
        const grid = make('div', { class: 'picker-grid' });
        const section = { grid, root: null };
        for (const entry of entries) {
            const svg = document.createElementNS(SVG, 'svg');
            svg.setAttribute('viewBox', `0 0 ${THUMB_WIDTH} ${THUMB_HEIGHT}`);
            svg.setAttribute('width', String(THUMB_WIDTH));
            svg.setAttribute('height', String(THUMB_HEIGHT));
            svg.setAttribute('aria-hidden', 'true');
            const button = make('button', { type: 'button', class: 'picker-cell', tabindex: '-1',
                'aria-label': entry.label, 'data-source': entry.source },
            [make('span', { class: 'picker-short', text: entry.short }), svg]);
            grid.append(button);
            cells.push({ entry, button, section, curve: false });
        }
        section.root = make('section', { role: 'group', 'aria-label': title }, [make('h3', { text: title }), grid]);
        return section;
    });
    body.append(...sections.map(section => section.root), none);
    // the popup takes the focus of a click on its own ground, so that its keys (Escape) still reach it after one
    const root = make('div', { class: 'picker-popup', role: 'dialog', 'aria-label': 'Choose a data set',
        tabindex: '-1' }, [make('div', { class: 'picker-top' }, [filter, label]), body, note]);
    root.hidden = true;
    document.body.append(root);
    const p = { root, filter, label, body, none, note, cells, sections };

    const cellOf = e => {
        const button = e.target.closest?.('.picker-cell');
        return button ? cells.find(cell => cell.button === button) : null;
    };
    const shown = () => cells.filter(cell => !cell.button.hidden);
    const focusCell = cell => {
        for (const other of cells)
            other.button.tabIndex = other === cell ? 0 : -1;
        cell.button.focus();
    };
    const applyFilter = () => {
        for (const cell of cells)
            cell.button.hidden = !pickerMatches(cell.entry, filter.value);
        for (const section of sections)
            section.root.hidden = !cells.some(cell => cell.section === section && !cell.button.hidden);
        none.hidden = shown().length > 0;
        // one cell is always in the tab order: the chosen one if it shows, else the first that does
        const visible = shown();
        const stop = visible.find(cell => cell.entry.source === owner?.get()) ?? visible[0];
        for (const cell of cells)
            cell.button.tabIndex = cell === stop ? 0 : -1;
    };
    p.applyFilter = applyFilter;
    p.focusCell = focusCell;
    p.shown = shown;
    const say = cell => {
        const chosen = cells.find(c => c.entry.source === owner?.get());
        label.textContent = (cell ?? chosen)?.entry.label ?? '';
    };
    p.say = say;

    filter.addEventListener('input', applyFilter);
    root.addEventListener('pointerover', e => {
        const cell = cellOf(e);
        if (cell)
            say(cell);
    });
    root.addEventListener('pointerout', e => {
        if (cellOf(e))
            say(cells.find(cell => cell.button === document.activeElement) ?? null);
    });
    root.addEventListener('focusin', e => say(cellOf(e)));
    root.addEventListener('click', e => {
        const cell = cellOf(e);
        if (cell)
            choose(cell.entry.source);
    });
    root.addEventListener('keydown', e => {
        if (e.key === 'Escape') {
            e.preventDefault();
            closePopup(true);
            return;
        }
        const cell = cellOf(e);
        const visible = shown();
        // Tab goes between the filter and the grid and not out of the popup, which is the last thing in the page:
        // the focus would leave the page from it. Escape is the way out.
        if (e.key === 'Tab') {
            e.preventDefault();
            const stop = visible.find(c => c.button.tabIndex === 0);
            if (e.target === filter && stop)
                focusCell(stop);
            else
                filter.focus();
            return;
        }
        if (e.target === filter) {
            // from the filter: down into the grid, Enter for the first cell that is left
            if (e.key === 'ArrowDown' && visible.length) {
                e.preventDefault();
                focusCell(visible.find(c => c.button.tabIndex === 0) ?? visible[0]);
            }
            else if (e.key === 'Enter' && visible.length) {
                e.preventDefault();
                choose(visible[0].entry.source);
            }
            return;
        }
        if (!cell)
            return;
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            choose(cell.entry.source);
            return;
        }
        if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) {
            e.preventDefault();
            const counts = sections.map(section => visible.filter(c => c.section === section).length);
            const columns = getComputedStyle(cell.section.grid).gridTemplateColumns.split(' ').length;
            focusCell(visible[pickerMove(counts, visible.indexOf(cell), e.key, Math.max(1, columns))]);
            return;
        }
        // typing on a cell goes to the filter
        const typed = e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;
        if (typed || (e.key === 'Backspace' && filter.value)) {
            e.preventDefault();
            filter.value = typed ? filter.value + e.key : filter.value.slice(0, -1);
            filter.focus();
            applyFilter();
        }
    });
    fillThumbnails(p);
    return p;
}

function place(p, button) {
    const r = button.getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    const vh = document.documentElement.clientHeight;
    p.root.style.maxHeight = `${vh - 2 * MARGIN}px`;
    const { width, height } = p.root.getBoundingClientRect();
    const left = Math.max(MARGIN, Math.min(r.left, vw - width - MARGIN));
    // under the button; where the viewport is too short for that, as far up as it takes to show it whole
    const top = Math.max(MARGIN, Math.min(r.bottom + GAP, vh - height - MARGIN));
    p.root.style.left = `${left + window.scrollX}px`;
    p.root.style.top = `${top + window.scrollY}px`;
}

function openPopup(picker, examples, local) {
    if (owner)
        closePopup(false);
    if (!popup || builtFor?.examples !== examples || builtFor?.local !== local) {
        popup?.root.remove();
        popup = buildPopup(examples, local);
        builtFor = { examples, local };
        installPage();
    }
    owner = picker;
    picker.node.setAttribute('aria-expanded', 'true');
    popup.filter.value = '';
    popup.applyFilter();
    for (const cell of popup.cells) {
        if (cell.entry.source === picker.get())
            cell.button.setAttribute('aria-current', 'true');
        else
            cell.button.removeAttribute('aria-current');
    }
    popup.root.hidden = false;
    place(popup, picker.node);
    popup.say(null);
    const chosen = popup.cells.find(cell => cell.entry.source === picker.get());
    if (chosen) {
        popup.focusCell(chosen);
        chosen.button.scrollIntoView({ block: 'nearest' });
    }
    else {
        popup.filter.focus();
    }
    // a rebuild of the controls, a pane taken away or a link read can remove the button under an open popup
    watcher ??= new MutationObserver(() => {
        if (owner && !owner.node.isConnected)
            closePopup(false);
    });
    watcher.observe(document.body, { childList: true, subtree: true });
}

/** Close the popup; `refocus` puts the focus back on its button, if the button is still in the page. */
function closePopup(refocus) {
    if (!owner)
        return;
    const was = owner;
    owner = null;
    watcher?.disconnect();
    popup.root.hidden = true;
    was.node.setAttribute('aria-expanded', 'false');
    if (refocus && was.node.isConnected)
        was.node.focus();
}

function choose(source) {
    const picker = owner;
    closePopup(true);
    if (!picker || source === picker.get())
        return;
    picker.set(source);
    picker.changed(source);
}

let installed = false;

/** The page's own listeners: a press elsewhere and a resize close the popup. */
function installPage() {
    if (installed)
        return;
    installed = true;
    document.addEventListener('pointerdown', e => {
        if (owner && !popup.root.contains(e.target) && !owner.node.contains(e.target))
            closePopup(false);
    });
    window.addEventListener('resize', () => closePopup(false));
}

/**
 * A picker: a button showing the chosen data set's label, which opens the grid of thumbnails. It stands where a
 * <select> did: get and set its source (set fires no change), and hear of a choice made in the grid.
 *
 * @param {Array<{id: string, label: string, short?: string}>} examples  bundled data sets (data/index.json)
 * @param {Array<{id: string, label: string, short?: string}>} local  data sets in localdata/
 * @param {string} [name]  what the button chooses, for screen readers ("Data set in pane 2")
 * @returns {{node: HTMLButtonElement, get: function(): string, set: function(string): void, first: string,
 *     onChange: function(function(string): void): void}}  first is the first source of the list; set takes any
 *     source, one that is not in the list too (the user's own data), for which the button names no data set
 */
export function sourcePicker(examples, local, name = 'Data set') {
    const entries = pickerSections(examples, local).flatMap(section => section.entries);
    const listeners = [];
    const button = make('button', { type: 'button', class: 'picker-button', 'aria-haspopup': 'dialog',
        'aria-expanded': 'false' });
    let source = '';
    const picker = {
        node: button,
        first: entries[0]?.source ?? '',
        get: () => source,
        set: value => {
            source = value;
            const label = entries.find(entry => entry.source === value)?.label ?? NOTHING;
            button.value = value;
            button.textContent = label;
            button.setAttribute('aria-label', `${name}: ${label}`);
        },
        onChange: fn => listeners.push(fn),
        changed: value => {
            for (const fn of listeners)
                fn(value);
        },
    };
    picker.set(source);
    button.addEventListener('click', () => {
        if (owner === picker)
            closePopup(false);
        else
            openPopup(picker, examples, local);
    });
    button.addEventListener('keydown', e => {
        if (e.key === 'ArrowDown' && owner !== picker) {
            e.preventDefault();
            openPopup(picker, examples, local);
        }
    });
    // a picker made while another's button has left the page: its popup, if open, goes
    if (owner && !owner.node.isConnected)
        closePopup(false);
    return picker;
}
