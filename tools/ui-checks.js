// In-page UI regression checks, run by `npm run check:ui` (tools/check-page.mjs --eval-file). Each failed check calls
// console.error, which check-page reports as a problem (exit status 1). Returns one {key, ok} per check (the 11th
// adds the gallery's columns at 8 and 12 panes); item 5 has three (targets, auto-save, step buttons).
//
// 1. A chart narrower than its margins draws no rect of negative width (an SVG error in the console). (Regression:
//    the plot's clip and hover rects got width −38 when the charts were squeezed below the margins, as they are for
//    a moment while the Claude desktop app's browser pane opens.)
// 2. A zoomed view of the main chart survives a change of a fit setting. (Regression: simulated data are rebuilt on
//    every change, and the chart took the new arrays for a new data set and reset the view.) Then a drag of the
//    plot and of the height grip that comes as mouse events alone, with no pointer events, pans the x axis and
//    changes the plot's height, and Reset axes and a drag back undo them (the height kept in this browser is put
//    back). (Regression: Safari sends a mousedown alone for the first press after a native menu was used, and the
//    drags heard pointerdown alone.)
// 3. An upper bound a newly computed band lies above says "No fit" in the readouts, and clearing it brings the fit
//    back. (Regression: the readouts read the region's ladder, which that path never computed, and threw.)
// 4. Anchors typed in the Fit section reach the chart as diamonds (a set slope as a tick) and the readouts as a row.
// 5. The data set's target is scored under the chart, and on this machine its editor is open with no button to
//    open or close it and no feature selected, its hint saying how to select one; a click on a row selects it and
//    the hint says what its kind asks (and a max's, once the kind is changed), a second click leaves it and the
//    hint is back. The selected feature's knob on the x axis moves a
//    feature's end, marks the target as unsaved, and Revert puts it back, and so does a press on it that comes as
//    mouse events alone (as in item 2); a max has knobs along the top of the plot
//    that move its area's ends; a bow has an arc on the chart for each limit, with a knob that moves the limit;
//    a sharpest bend has the piece of the fit that turns most marked, and a direction with a knob for its limit.
//    Then a changed target is saved when its data set is left: the check answers the save itself with a failure
//    (nothing is written), and the page sends the changed target, says it was not saved and that the changes are
//    kept, downloads nothing, and on coming back still has them, which Revert puts back. The arrows beside Save
//    and Revert go to the data set after and before this one in the picker's order, naming it, and the picker and
//    the link follow; the first data set's arrow back and the last's forward are disabled.
// 6. A link to a data set that is not here, put in the address of the open page, shows the default data set and
//    says so. (Regression: only a link the page was opened with was checked; on a change of the hash the name went
//    to the simulator as a signal's, which threw, and the page kept the chart of the data set before.)
// 7. Leveled differences, chosen by a link: the fit's own knobs take the place of a/ε and the share toward flat
//    (the data term and the longest span in Advanced, the rise leveled whole in the leveling's tip), the readouts
//    name the penalty and give its leveling and its data term, and the fit is inside the region.
// 8. The default region: a link that names none shows the P-spline band (Bayesian covariance) with λ by a feature
//    scale of 6%, the default since 2026-12-09, its claim citing the coverage simulated at that scale; the
//    bootstrap band at 8%, the default before, is a link with both fields.
//    A link to shaped bends brings the other knobs back, and a link that names no penalty shows leveled
//    differences, the default (since 2026-12-07; shaped bends before).
// 9. The picker of a data set (src/ui/picker.js), which took the menu's place: its button opens a grid with a cell
//    for every example and signal, each with its observations drawn and the chosen one marked and focused; a
//    cell under the pointer has its full label in the popup; the filter leaves the cells that match; the arrow
//    keys move the focus, Enter chooses (the button, the link and the chart follow) and Escape closes with
//    nothing changed and the focus back on the button. The exam pass rates start at a seed of their own (11, and
//    the popup's note says so), which their link does not write, and choosing another signal brings seed 1 back.
// 10. A band far taller than the data does not set the y axis the chart starts from (src/ui/yrange.js): on the
//    ozone readings by wind speed, whose band is several times the data's range, the axis stays near the data,
//    a note under the plot gives the band's range, its button zooms out to all of it (the note goes), and Reset
//    axes comes back; a data set whose band is near its data has no note. (The band at sparse x reached from
//    −577 to 560 over data from 1 to 168, which left the data and the fit in a strip.) The numbers checked
//    are that band's at today's default region: a change of the default can move them, and then the check is
//    what to look at.
// 11. Every gallery pane's chart is drawn as wide as its container after the panes change width without a window resize: when
//    the gallery's grid is narrowed by itself, and when 8 panes go to 12 and back. (Regression: twelve panes are
//    three across and eight two across, and the panes whose fit was kept were not drawn again, so they kept the
//    old width, wider or narrower than the pane.) Whether 12 panes are three across depends on the viewport; the
//    narrowed grid checks the redraw at any width, and the message says whether the columns changed.
// 12. A target is scored in the yardstick (core/targets.js YARDSTICK) whatever region is on show: on the crowded
//    top at the defaults the panel says its half-widths are the region on show's, and with the bootstrap band at 8%
//    that they are not, while the half-widths its readings are in stay the same. (The panel read a fit in the
//    region on show, and the bootstrap band nearly closes on some level stretches, which magnified their drift.)
//    A fit in Aₙ is scored too, in the same half-widths (it had no score in the app before 2026-12-12).
(async () => {
    const wait = ms => new Promise(r => setTimeout(r, ms));
    const results = [];

    const charts = document.getElementById('charts');
    charts.style.width = '40px';
    window.dispatchEvent(new Event('resize')); // the charts redraw on resize
    await wait(400);
    const negative = [...document.querySelectorAll('#charts rect')]
        .filter(r => parseFloat(r.getAttribute('width')) < 0).length;
    charts.style.width = '';
    window.dispatchEvent(new Event('resize'));
    await wait(400);
    if (negative)
        console.error(`${negative} rect(s) with a negative width in a chart narrower than its margins`);
    results.push({ key: 'narrow charts', ok: negative === 0 });

    const svg = () => document.querySelector('#main-chart .plot > svg:not(.grid-layer)');
    const yTicks = () => [...svg().querySelectorAll('.axis')][1].textContent;
    const full = yTicks();
    const hit = svg().querySelector('.axis-hit.y');
    const box = hit.getBoundingClientRect();
    hit.dispatchEvent(new WheelEvent('wheel', { deltaY: -300, clientX: box.x + 5, clientY: box.y + box.height / 2,
        bubbles: true, cancelable: true }));
    await wait(200);
    const zoomed = yTicks();
    const ranges = [...document.querySelectorAll('#controls input[type=range]')];
    const slider = ranges[ranges.length - 1];
    const before = slider.value;
    slider.value = String(Number(slider.value) + 3 * Number(slider.step || 0.01));
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(3000);
    const kept = zoomed !== full && yTicks() === zoomed;
    if (!kept)
        console.error(`the zoomed view was not kept across a settings change (${full} → ${zoomed} → ${yTicks()})`);
    results.push({ key: 'zoom kept', ok: kept });
    slider.value = before;
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    slider.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(3000);

    {
        // drags that come as mouse events alone: down on the element, moves and the release on the document
        const mouseDrag = async (node, dx, dy) => {
            const r = node.getBoundingClientRect();
            const x = r.x + r.width / 2;
            const y = r.y + r.height / 2;
            const fire = (target, type, mx, my) => target.dispatchEvent(new MouseEvent(type, { bubbles: true,
                cancelable: true, clientX: mx, clientY: my, button: 0, buttons: type === 'mouseup' ? 0 : 1 }));
            fire(node, 'mousedown', x, y);
            fire(document, 'mousemove', x + dx, y + dy);
            fire(document, 'mouseup', x + dx, y + dy);
            await wait(200);
        };
        const xTicks = () => [...svg().querySelectorAll('.axis')][0].textContent;
        const xBefore = xTicks();
        await mouseDrag(svg().querySelector('rect.overlay'), 60, 0);
        const panned = xTicks() !== xBefore;
        document.querySelector('#main-chart .reset-view').click();
        await wait(200);
        const HEIGHT_KEY = 'lafspline:chart-height';
        const stored = localStorage.getItem(HEIGHT_KEY);
        const height = () => svg().getBoundingClientRect().height;
        const hBefore = height();
        const grip = document.querySelector('#main-chart .resize-grip');
        await mouseDrag(grip, 0, 30);
        const taller = height() > hBefore;
        await mouseDrag(grip, 0, -30);
        const back = height() === hBefore;
        if (stored === null)
            localStorage.removeItem(HEIGHT_KEY);
        else
            localStorage.setItem(HEIGHT_KEY, stored);
        const ok = panned && taller && back;
        if (!ok) {
            console.error(`drags as mouse events alone: the plot panned ${panned}, the grip made it taller ${taller}, `
                + `and back ${back}`);
        }
        results.push({ key: 'mouse-only drags', ok });
    }

    const SETTLE = 3000; // ms: inputs are debounced, then the fit is recomputed
    const readoutText = () => document.getElementById('readouts').innerText;
    const type = async (input, value) => {
        input.value = value;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        await wait(SETTLE);
    };
    const field = label => [...document.querySelectorAll('#controls .field')]
        .find(f => f.querySelector('.field-label')?.textContent.trim().startsWith(label));
    const upper = field('bounds')?.querySelectorAll('input')[1];
    if (!upper) {
        console.error('no bounds inputs in the Fit section');
        results.push({ key: 'bounds', ok: false });
    }
    else {
        // a new region (another coverage) computed while the bounds fail, so nothing about it is cached yet
        const alpha = field('coverage')?.querySelector('input');
        const alphaBefore = alpha.value;
        await type(upper, '-1e9');
        await type(alpha, '0.93');
        const refused = /No fit: the region lies above the upper bound/.test(readoutText());
        await type(upper, '');
        await type(alpha, alphaBefore);
        const back = !/No fit/.test(readoutText()) && /fit [∈∉]|fit within/.test(readoutText());
        if (!refused || !back)
            console.error(`bounds: refused ${refused}, fit back after clearing ${back}`);
        results.push({ key: 'bounds', ok: refused && back });
    }
    const anchorsInput = field('anchors')?.querySelector('input');
    if (!anchorsInput) {
        console.error('no anchors input in the Fit section');
        results.push({ key: 'anchors', ok: false });
    }
    else {
        const box = svg().querySelector('.anchor-marks');
        await type(anchorsInput, '0.5, 0, 0; 0.25, 0.1');
        const drawn = box.querySelectorAll('path').length;
        const ticks = box.querySelectorAll('line').length;
        const row = readoutText().includes('(0.25, 0.1), (0.5, 0, level)'); // sorted by x
        await type(anchorsInput, '');
        const cleared = box.querySelectorAll('path, line').length === 0;
        const ok = drawn === 2 && ticks === 1 && row && cleared;
        if (!ok)
            console.error(`anchors: ${drawn} drawn, ${ticks} slope ticks, readout row ${row}, cleared ${cleared}`);
        results.push({ key: 'anchors', ok });
    }

    const panel = document.getElementById('targets-panel');
    const button = text => [...panel.querySelectorAll('button')].find(b => b.textContent.startsWith(text));
    const scoredText = /^Target score \d/.test(panel.innerText);
    // the bending share is shown with the two bendings it is the ratio of
    const bendingText = /Bending kept \d+\.\d+ of the phase-1 fit's: the fit bends \d/.test(panel.innerText);
    const open = Boolean(panel.querySelector('tr[data-index="0"]')) && !button('Edit target') && !button('Done');
    // a click on a row (not in one of its fields) selects it, and on the selected row leaves it
    const selectFirst = () => panel.querySelector('tr[data-index="0"]').click();
    const hintText = () => panel.querySelector('.target-hint')?.textContent ?? '';
    if (!scoredText || !bendingText || !open) {
        console.error(`targets: score shown ${scoredText}, bending shown ${bendingText}, editor open with no `
            + `button to open or close it ${open}`);
        results.push({ key: 'targets', ok: false });
    }
    else {
        const noneAtFirst = !panel.querySelector('tr.selected') && /^Click a row/.test(hintText());
        selectFirst();
        const firstKind = panel.querySelector('tr.selected select')?.value;
        const kindHint = Boolean(firstKind) && hintText().startsWith(`${firstKind} [`)
            && !/Click a row/.test(hintText());
        selectFirst();
        const left = !panel.querySelector('tr.selected') && /^Click a row/.test(hintText());
        selectFirst();
        const to = () => panel.querySelector('tr.selected input[data-field="to"]').value;
        const before = to();
        const knob = svg().querySelector('.target-knob.to');
        const r = knob.getBoundingClientRect();
        const fire = (type, dx) => knob.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true,
            clientX: r.x + r.width / 2 + dx, clientY: r.y + r.height / 2, button: 0, pointerId: 1,
            pointerType: 'mouse', isPrimary: true }));
        fire('pointerdown', 0);
        fire('pointermove', -15);
        fire('pointerup', -15);
        const moved = Number(to()) < Number(before);
        const unsaved = /unsaved changes/.test(panel.innerText);
        button('Revert').click();
        selectFirst();
        const reverted = !/unsaved changes/.test(panel.innerText) && to() === before;
        // a press that comes as a mousedown alone, with no pointerdown, also drags the knob: Safari sends that
        // for the first press after a native menu was used, which was lost when the knob heard pointerdown alone
        const mouseKnob = svg().querySelector('.target-knob.to');
        const m = mouseKnob.getBoundingClientRect();
        const mouse = (node, type, dx) => node.dispatchEvent(new MouseEvent(type, { bubbles: true,
            cancelable: true, clientX: m.x + m.width / 2 + dx, clientY: m.y + m.height / 2, button: 0,
            buttons: type === 'mouseup' ? 0 : 1 }));
        mouse(mouseKnob, 'mousedown', 0);
        const grabbed = mouseKnob.classList.contains('dragging');
        mouse(document, 'mousemove', -15);
        mouse(document, 'mouseup', -15);
        const mouseMoved = grabbed && Number(to()) < Number(before) && !mouseKnob.classList.contains('dragging');
        button('Revert').click();
        selectFirst();
        // a max has a local area: boxes in its row and knobs along the top of the plot, which move its ends
        const kind = panel.querySelector('tr.selected select');
        kind.value = 'max';
        kind.dispatchEvent(new Event('change', { bubbles: true }));
        const area = () => Number(panel.querySelector('tr.selected input[data-field="area1"]')?.value);
        const maxHint = /^max \[.*A max asks/.test(hintText());
        const areaBefore = area();
        const areaKnob = svg().querySelector('.target-knob.area1');
        let areaMoved = false;
        if (areaKnob) {
            const q = areaKnob.getBoundingClientRect();
            const drag = (type, dx) => areaKnob.dispatchEvent(new PointerEvent(type, { bubbles: true,
                cancelable: true, clientX: q.x + q.width / 2 + dx, clientY: q.y + q.height / 2, button: 0,
                pointerId: 1, pointerType: 'mouse', isPrimary: true }));
            drag('pointerdown', 0);
            drag('pointermove', 15);
            drag('pointerup', 15);
            areaMoved = area() > areaBefore;
        }
        button('Revert').click();
        selectFirst();
        // a bow's limits are arcs on the chart, with a knob each. A positive bow hangs below its chord, so the
        // upper limit's knob dragged down the screen raises the limit (and moves away from the lower one)
        const bowKind = panel.querySelector('tr.selected select');
        bowKind.value = 'bow';
        bowKind.dispatchEvent(new Event('change', { bubbles: true }));
        const hi = () => Number(panel.querySelector('tr.selected input[data-field="hi"]')?.value);
        const hiBefore = hi();
        const arcs = svg().querySelectorAll('.target-arc.lo, .target-arc.hi').length;
        const hiKnob = svg().querySelector('.target-knob.hi');
        let hiMoved = false;
        if (hiKnob) {
            const q = hiKnob.getBoundingClientRect();
            const drag = (type, dy) => hiKnob.dispatchEvent(new PointerEvent(type, { bubbles: true,
                cancelable: true, clientX: q.x + q.width / 2, clientY: q.y + q.height / 2 + dy, button: 0,
                pointerId: 1, pointerType: 'mouse', isPrimary: true }));
            drag('pointerdown', 0);
            drag('pointermove', 15);
            drag('pointerup', 15);
            hiMoved = hi() > hiBefore;
        }
        button('Revert').click();
        selectFirst();
        // a sharpest bend's limit is a direction from the end of the piece that turns most; its knob dragged
        // sets the limit to the turn of the line under the pointer, a whole number of degrees
        const sharpKind = panel.querySelector('tr.selected select');
        sharpKind.value = 'sharpest';
        sharpKind.dispatchEvent(new Event('change', { bubbles: true }));
        const turnBefore = hi();
        const piece = svg().querySelectorAll('.target-piece').length;
        const turnKnob = svg().querySelector('.target-knob.hi');
        let turnMoved = false;
        if (turnKnob) {
            const q = turnKnob.getBoundingClientRect();
            const drag = (type, dy) => turnKnob.dispatchEvent(new PointerEvent(type, { bubbles: true,
                cancelable: true, clientX: q.x + q.width / 2, clientY: q.y + q.height / 2 + dy, button: 0,
                pointerId: 1, pointerType: 'mouse', isPrimary: true }));
            drag('pointerdown', 0);
            drag('pointermove', 12);
            drag('pointerup', 12);
            turnMoved = hi() !== turnBefore && Number.isInteger(hi()) && hi() >= 1 && hi() <= 180;
        }
        button('Revert').click();
        const clean = !/unsaved changes/.test(panel.innerText);
        const ok = moved && unsaved && reverted && areaMoved && arcs === 2 && hiMoved && piece === 1 && turnMoved
            && clean && noneAtFirst && kindHint && left && maxHint && mouseMoved;
        if (!ok) {
            console.error(`targets: knob moved the end ${moved}, marked unsaved ${unsaved}, reverted ${reverted}, `
                + `area knob moved the area's end ${areaMoved}, a bow's limit arcs ${arcs}, its knob moved the `
                + `limit ${hiMoved}, a sharpest bend's piece ${piece}, its knob moved the limit ${turnMoved}, `
                + `nothing unsaved at the end ${clean}, none selected at first with the hint to select ${noneAtFirst}, `
                + `the ${firstKind} row's hint on selecting it ${kindHint}, left on a second click ${left}, a max's `
                + `hint ${maxHint}, a mousedown alone dragged the knob ${mouseMoved}`);
        }
        results.push({ key: 'targets', ok });

        // leaving the data set with the target changed saves it: the save is answered here with a failure, so
        // nothing is written and the page must keep the changes; no file is downloaded either
        const hashBefore = location.hash;
        selectFirst();
        const field = panel.querySelector('tr.selected input[data-field="to"]');
        const changedTo = String(Number((Number(field.value) - 0.01 * Math.abs(Number(field.value) || 1))
            .toPrecision(6)));
        field.value = changedTo;
        field.dispatchEvent(new Event('change', { bubbles: true }));
        const marked = /unsaved changes/.test(panel.innerText);
        const sent = [];
        let downloads = 0;
        const realFetch = window.fetch;
        const realObjectUrl = URL.createObjectURL;
        window.fetch = (url, init = {}) => {
            if (init.method === 'PUT') {
                sent.push({ url: String(url), body: String(init.body) });
                return Promise.resolve(new Response('refused by the check', { status: 500 }));
            }
            return realFetch(url, init);
        };
        URL.createObjectURL = blob => {
            downloads++;
            return realObjectUrl(blob);
        };
        try {
            location.hash = '#source=example%3Aozone-wind-new-york';
            await wait(2500);
        }
        finally {
            window.fetch = realFetch;
            URL.createObjectURL = realObjectUrl;
        }
        const put = sent.length === 1 && /^targets\/[a-z0-9-]+\.json$/.test(sent[0].url)
            && JSON.parse(sent[0].body).features.some(f => String(f.to) === changedTo);
        const said = /had changes when its data set was left: not saved \(HTTP 500\)\. The changes are kept/
            .test(panel.innerText);
        location.hash = hashBefore;
        await wait(2500);
        selectFirst();
        const kept = /unsaved changes/.test(panel.innerText)
            && panel.querySelector('tr.selected input[data-field="to"]')?.value === changedTo;
        button('Revert')?.click();
        const reverted2 = !/unsaved changes/.test(panel.innerText);
        const saveOk = marked && put && said && downloads === 0 && kept && reverted2;
        if (!saveOk) {
            console.error(`auto-save: marked unsaved ${marked}, ${sent.length} save(s) sent with the change ${put} `
                + `(${sent.map(s => s.url).join(', ')}), failure said ${said}, ${downloads} download(s), changes `
                + `kept on coming back ${kept}, reverted ${reverted2}`);
        }
        results.push({ key: 'auto-save', ok: saveOk });
    }

    {
        const before = location.hash;
        const panel = document.getElementById('targets-panel');
        const button = which => panel.querySelector(`.target-${which}`);
        const source = () => document.getElementById('source').value;
        const { SIGNALS } = await import('/src/core/signals.js');
        const first = (await (await fetch('/data/index.json')).json())[0].id;
        const last = Object.keys(SIGNALS).at(-1);
        location.hash = `#source=example%3A${first}`;
        await wait(2000);
        const atFirst = Boolean(button('next')) && button('previous').disabled && !button('next').disabled;
        const named = button('next').title;
        button('next').click();
        await wait(2000);
        const went = source() !== `example:${first}`;
        const said = went && named.endsWith(document.getElementById('source').textContent)
            && location.hash.includes(encodeURIComponent(source()));
        button('previous').click();
        await wait(2000);
        const back = source() === `example:${first}`;
        location.hash = `#source=${last}`;
        await wait(2000);
        const atLast = !button('previous').disabled && button('next').disabled;
        location.hash = before;
        await wait(1500);
        const ok = atFirst && went && said && back && atLast;
        if (!ok) {
            console.error(`step buttons: at the first data set back disabled and forward not ${atFirst}, forward `
                + `went on ${went}, naming it with the link following ${said}, back again ${back}, at the last `
                + `forward disabled ${atLast}`);
        }
        results.push({ key: 'step buttons', ok });
    }

    {
        const before = location.hash;
        const status = () => document.getElementById('status').textContent;
        location.hash = '#source=example%3Ano-such-data-set';
        await wait(1500);
        const said = /example data set 'no-such-data-set' is not in this version/.test(status());
        const drawn = Boolean(svg());
        location.hash = before;
        await wait(1500);
        const cleared = !/is not in this version/.test(status());
        if (!said || !drawn || !cleared)
            console.error(`missing source: note shown ${said}, chart drawn ${drawn}, note gone after ${cleared}`);
        results.push({ key: 'missing source', ok: said && drawn && cleared });
    }

    {
        const before = location.hash;
        const fieldOf = label => [...document.querySelectorAll('#controls .field-label')]
            .find(node => node.textContent.startsWith(label))?.closest('label, .field');
        const shown = label => {
            const node = fieldOf(label);
            return Boolean(node) && node.offsetParent !== null;
        };
        // in the Fit section's Advanced, open or closed: not hidden by the penalty
        const offered = label => {
            const node = fieldOf(label);
            return Boolean(node) && !node.closest('[hidden]') && Boolean(node.closest('details'));
        };
        const readouts = () => document.getElementById('readouts').innerText;
        // a link written when the penalty was tapered differences: its name and taperInner are read as today's, and
        // its two fields of the taper at the ends of x, whose knobs were taken out, are ignored
        location.hash = '#penalty=tapered&taperInner=0.5&taperReach=0.4&taperLevel=2';
        await wait(2500);
        const knobs = shown('feature scale of the fit') && offered('data term') && shown('leveling, by')
            && shown('leveling span') && offered('longest span') && !shown('ends:') && !shown('inside:')
            && !shown('ambition (a/ε)') && !shown('toward flat')
            && /rising less than about 0\.54 half-widths/.test(fieldOf('leveling, by').querySelector('.info')
                ?.dataset.tip ?? '');
        const text = readouts();
        // the row's note is in its tip: the leveling as set, and the rise it takes out whole
        const tip = [...document.querySelectorAll('#readouts dt')]
            .find(node => node.firstChild.textContent.trim() === 'level stretches')?.querySelector('.info')
            ?.dataset.tip ?? '';
        const rows = /leveled differences/.test(text)
            && /leveling by 0\.5 on spans of 10% of x: a steady trend that rises less than about 0\.54 /i.test(tip)
            && /data term ω/.test(text) && !/slopes at/.test(text) && !/^ends\b/m.test(text)
            && /level stretches\s*i?\s*(x ≤|x ≥|all of x|[\d.]+ to|none)/.test(text);
        const inside = /fit ∈ region|fit within the region/.test(text);
        // Regression: the level stretches were placed by the region's grid, which for Aₙ is one x per interval in
        // no order of x: the logistic ramp read "x ≤ 0.167 and x ≥ 0.458", a level right end that began before
        // the rise. They are shares of the spline's range: the ramp's two level ends, below 0.4 and above 0.6.
        // (And a stretch that reaches the right end read "0.763 to 1", its last span ending at 1 to rounding.)
        // Seed 2: since each signal has noise of its own (signals.js drawSeed, 2026-12-11), the fit at seed 1
        // levels only its left end (x ≤ 0.2625); seeds 2 to 4 level both
        location.hash = '#penalty=leveled&region=An&leveling=0.5&seed=2';
        await wait(4000);
        const level = readouts().match(/level stretches\s*i?\s*x ≤ ([\d.]+), x ≥ ([\d.]+)/);
        const placed = Boolean(level) && Number(level[1]) > 0 && Number(level[1]) <= 0.4 && Number(level[2]) >= 0.6
            && Number(level[2]) < 1;
        location.hash = '#penalty=shaped';
        await wait(2500);
        const back = shown('ambition (a/ε)') && shown('toward flat') && !shown('feature scale of the fit')
            && !shown('leveling, by') && !/leveled differences/.test(readouts());
        // no penalty in the link: the default
        location.hash = '';
        await wait(2500);
        const byDefault = shown('feature scale of the fit') && shown('leveling, by') && !shown('ambition (a/ε)')
            && !shown('toward flat') && /leveled differences/.test(readouts());
        location.hash = before;
        await wait(2500);
        if (!knobs || !rows || !inside || !placed || !back || !byDefault) {
            console.error(`leveled differences: knobs ${knobs}, readout rows ${rows}, fit inside ${inside}, level `
                + `ends placed under Aₙ ${placed} (${level ? level.slice(1).join(', ') : 'no row'}), the other knobs `
                + `back under shaped bends ${back}, the default with no penalty in the link ${byDefault}`);
        }
        results.push({ key: 'leveled differences', ok: knobs && rows && inside && placed && back && byDefault });
    }

    {
        const before = location.hash;
        const readouts = () => document.getElementById('readouts').innerText;
        const claim = () => readouts().split('\n').find(line => /^Contains /.test(line)) ?? '';
        const claimTip = () => document.querySelector('#readouts .info')?.dataset.tip ?? '';
        const scale = percent => new RegExp(`feature scale\\s*i?\\s*${percent}% of the x range`).test(readouts());
        location.hash = '';
        await wait(2500);
        const band = /^Contains f at every check-grid point .* noise independent Gaussian/.test(claim()) && scale(6);
        const cited = /from the Bayesian covariance/.test(claimTip())
            && /feature scale at 6% it contained a line/.test(claimTip()) && !/not this scale/.test(claimTip());
        location.hash = '#region=boot&featureScale=0.08';
        await wait(4000);
        const boot = /^Contains the P-spline's mean/.test(claim()) && scale(8);
        location.hash = before;
        await wait(2500);
        if (!band || !cited || !boot) {
            console.error(`the default region: the P-spline band at 6% with no region in the link ${band}, its claim `
                + `citing that scale's simulated coverage ${cited}, the bootstrap band at 8% by a link ${boot}`);
        }
        results.push({ key: 'default region', ok: band && cited && boot });
    }

    {
        const before = location.hash;
        const button = document.getElementById('source');
        const was = button.value;
        const press = (target, key) => target.dispatchEvent(new KeyboardEvent('keydown',
            { key, bubbles: true, cancelable: true }));
        button.click();
        await wait(1500); // the thumbnails are fetched when the popup is first opened
        const popup = document.querySelector('.picker-popup');
        const cells = [...(popup?.querySelectorAll('.picker-cell') ?? [])];
        const listed = (await (await fetch('data/index.json')).json()).length;
        const { SIGNALS } = await import(new URL('src/core/signals.js', document.baseURI).href);
        const local = cells.filter(cell => cell.dataset.source.startsWith('local:')).length;
        const all = Boolean(popup) && !popup.hidden && cells.length - local === listed + Object.keys(SIGNALS).length;
        const drawn = cells.every(cell => cell.querySelector('.picker-points')?.getAttribute('d'));
        const current = cells.filter(cell => cell.hasAttribute('aria-current'));
        const marked = current.length === 1 && current[0].dataset.source === was
            && document.activeElement === current[0];
        const label = () => popup.querySelector('.picker-label').textContent;
        const nile = cells.find(cell => cell.dataset.source === 'example:nile-flow');
        nile?.dispatchEvent(new PointerEvent('pointerover', { bubbles: true }));
        const named = Boolean(nile) && label() === nile.getAttribute('aria-label');
        const filter = popup.querySelector('.picker-filter');
        filter.value = 'nile';
        filter.dispatchEvent(new Event('input', { bubbles: true }));
        const left = cells.filter(cell => !cell.hidden);
        const filtered = left.length >= 1 && left.length < cells.length
            && left.every(cell => /nile/i.test(cell.textContent + cell.getAttribute('aria-label')));
        press(filter, 'ArrowDown');
        const entered = document.activeElement === left[0];
        press(left[0], 'Enter');
        await wait(2500);
        const chosen = popup.hidden && button.value === left[0].dataset.source
            && button.textContent === left[0].getAttribute('aria-label') && document.activeElement === button
            && location.hash.includes(encodeURIComponent(button.value))
            && document.getElementById('status').textContent.startsWith(button.textContent);
        // the arrows, then Escape: nothing chosen
        press(button, 'ArrowDown');
        await wait(100);
        const at = cells.indexOf(document.activeElement);
        press(cells[at], 'ArrowRight');
        const right = cells.indexOf(document.activeElement) === at + 1;
        press(document.activeElement, 'ArrowLeft');
        const back = cells.indexOf(document.activeElement) === at;
        const value = button.value;
        press(document.activeElement, 'Escape');
        const closed = popup.hidden && button.value === value && document.activeElement === button
            && button.getAttribute('aria-expanded') === 'false';
        // a signal's own seed: the exam pass rates start at 11, the ramp at 1
        const seed = document.getElementById('seed');
        const choose = async source => {
            press(button, 'ArrowDown');
            await wait(100);
            const cell = cells.find(c => c.dataset.source === source);
            cell.focus();
            press(cell, 'Enter');
            await wait(2500);
        };
        const noted = popup.querySelector('.picker-note').textContent.includes('Exam pass: seed 11');
        await choose('exam-pass');
        const exam = seed.value === '11' && location.hash.includes('source=exam-pass')
            && !location.hash.includes('seed=');
        await choose('ramp');
        const ramp = seed.value === '1' && !location.hash.includes('seed=');
        location.hash = before;
        await wait(2500);
        const ok = all && drawn && marked && named && filtered && entered && chosen && right && back && closed
            && noted && exam && ramp;
        if (!ok) {
            console.error(`the picker: a cell for every example and signal ${all}, each drawn ${drawn}, the chosen `
                + `one marked and focused ${marked}, the full label on hover ${named}, the filter ${filtered}, down `
                + `from the filter ${entered}, Enter chooses ${chosen}, right ${right} and left ${back}, Escape `
                + `closes ${closed}, the note names the exam's seed ${noted}, the exam at seed 11 ${exam} and the `
                + `ramp at 1 ${ramp}`);
        }
        results.push({ key: 'picker', ok });
    }

    {
        const before = location.hash;
        const ticks = () => [...svg().querySelectorAll('.axis')][1].querySelectorAll('.tick text');
        const ends = () => {
            const values = [...ticks()].map(t => Number(t.textContent.replace('−', '-').replace(/,/g, '')));
            return [Math.min(...values), Math.max(...values)];
        };
        const note = () => document.querySelector('#main-chart .band-cut');
        const quiet = note().hidden; // the data set the checks start from: its band is near its data
        location.hash = '#source=example%3Aozone-wind-new-york';
        await wait(2500);
        const [lo, hi] = ends();
        const near = lo >= -200 && hi <= 400; // the data are 1 to 168
        const told = !note().hidden && /from −5\d\d(\.\d+)? to 5\d\d/.test(note().textContent);
        note().querySelector('button').click();
        await wait(400);
        const [wlo, whi] = ends();
        const whole = wlo <= -500 && whi >= 500 && note().hidden;
        document.querySelector('#main-chart .reset-view').click();
        await wait(400);
        const [rlo, rhi] = ends();
        const reset = rlo === lo && rhi === hi && !note().hidden;
        location.hash = before;
        await wait(2500);
        const ok = quiet && near && told && whole && reset && note().hidden;
        if (!ok) {
            console.error(`a tall band and the y axis: no note where the band is near ${quiet}, the axis near the `
                + `data ${near} (${lo} to ${hi}), the note with the band's range ${told}, its button shows all `
                + `${whole} (${wlo} to ${whi}), Reset axes comes back ${reset}`);
        }
        results.push({ key: 'tall band', ok });
    }

    {
        const before = location.hash;
        const grid = document.getElementById('gallery-grid');
        const ready = async () => {
            await wait(100);
            for (let t = 0; t < 600 && document.body.dataset.ready !== 'true'; t++)
                await wait(100);
            await wait(200);
        };
        const frames = () => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
        // the panes whose chart is not drawn as wide as its container, as "pane: drawn/room" (empty when all are)
        const misfits = () => [...grid.querySelectorAll('.pane')].map((pane, i) => {
            const chart = pane.querySelector('.chart');
            const drawn = Number(chart.querySelector('.plot > svg:not(.grid-layer)')?.getAttribute('width'));
            return chart.hidden || drawn === chart.clientWidth ? '' : `${i + 1}: ${drawn}/${chart.clientWidth}`;
        }).filter(Boolean).join(', ');
        const columns = () => getComputedStyle(grid).gridTemplateColumns.split(' ').length;
        const setPanes = async k => {
            const select = document.getElementById('pane-count');
            select.value = String(k);
            select.dispatchEvent(new Event('change'));
            await ready();
        };
        location.hash = '#view=gallery';
        await ready();
        await setPanes(8);
        const eight = misfits();
        grid.style.width = `${Math.round(grid.clientWidth / 2)}px`;
        await frames();
        const narrowed = misfits();
        grid.style.width = '';
        await frames();
        const widened = misfits();
        const columnsAt8 = columns();
        await setPanes(12);
        const twelve = misfits();
        const columnsAt12 = columns();
        await setPanes(8);
        const back = misfits();
        location.hash = before;
        await wait(2500);
        const ok = !eight && !narrowed && !widened && !twelve && !back;
        if (!ok) {
            console.error(`gallery charts drawn at another width (pane: drawn/room): 8 panes [${eight}], the grid `
                + `narrowed [${narrowed}] and widened again [${widened}], 12 panes [${twelve}], 8 again [${back}]; `
                + `${columnsAt8} columns at 8 panes, ${columnsAt12} at 12`);
        }
        results.push({ key: 'pane widths', ok, columns: `${columnsAt8} → ${columnsAt12}` });
    }

    {
        const before = location.hash;
        const panel = document.getElementById('targets-panel');
        const read = () => ({ note: panel.querySelector('.target-yardstick')?.textContent ?? '',
            units: [...panel.querySelectorAll('tr[data-index] td[title]')]
                .map(td => td.title.match(/\(([\d.e+-]+) each\)/)?.[1]).filter(Boolean).join(' ') });
        location.hash = '#source=crowded-top';
        await wait(2500);
        const band = read();
        location.hash = '#source=crowded-top&region=boot&featureScale=0.08';
        await wait(4000);
        const boot = read();
        location.hash = '#source=crowded-top&region=An';
        await wait(4000);
        const an = read();
        const anScored = /^Target score \d/.test(panel.querySelector('.target-score')?.textContent ?? '');
        location.hash = before;
        await wait(1500);
        const onShow = /the region on show\.$/.test(band.note);
        const notOnShow = /not the region on show/.test(boot.note);
        const same = band.units !== '' && band.units === boot.units && band.units === an.units;
        const ok = onShow && notOnShow && same && anScored;
        if (!ok) {
            console.error(`yardstick: at the defaults the region on show ${onShow}, with the bootstrap band not `
                + `${notOnShow}, the same half-widths ${same} (${band.units} | ${boot.units} | ${an.units}), `
                + `a fit in Aₙ scored ${anScored}`);
        }
        results.push({ key: 'yardstick', ok });
    }

    return results;
})()
