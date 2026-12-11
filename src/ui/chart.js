// Main chart: data points (canvas, so n in the thousands stays fast), true signal and fit lines plus
// axes (SVG on top), a crosshair tooltip, and an optional highlighted interval driven by the residual
// view. Several fits can be drawn; the primary one is thicker and its extremes are marked.

import * as d3 from 'd3';
import { MARGIN, xScale, cellIndex, sizeCanvas } from './layout.js';
import { themeColors, cssColor } from './theme.js';
import { showTooltip, hideTooltip } from './tooltip.js';
import { limitedRange, cutsBand } from './yrange.js';

const HEIGHT = 340; // px
const COMPACT_HEIGHT = 215; // px, a gallery pane's plot
const COMPACT_MARGIN = { top: 6, right: 6, bottom: 6, left: 6 }; // px: no axes
const TITLE_ROOM = 14; // px added below and to the left of a full chart's plot for the axis titles
const TITLE_X_BASELINE = 4; // px above the chart's bottom edge: the x title's baseline (room for descenders)
const TITLE_Y_BASELINE = 12; // px from the left edge: the rotated y title's baseline, its letters to the left
const TITLED_MARGIN = { ...MARGIN, bottom: MARGIN.bottom + TITLE_ROOM, left: MARGIN.left + TITLE_ROOM };
const POINT_ALPHA = 0.55;
const MARK_ROW = 9; // px above the x axis for extreme-plateau marks
const MARK_SIZE = 42; // d3.symbol area, px²
const MARK_INSET = 2; // px trimmed from each end of a plateau mark so adjacent plateaus stay distinct
const MAX_MARKS = 100; // above this many extremes the marks are an unreadable band; the count is in the legend
const PRIMARY_WIDTH = 2.5; // px
const OVERLAY_WIDTH = 1.5; // px
// A spacing more than GAP_FACTOR × the median spacing is a gap: a step fit has no supported value there,
// so instead of a jump at the cell boundary (the midpoint) it gets a dotted connector between the data.
const GAP_FACTOR = 3;
const LONE_TICK = 3; // px half-width of the tick for a single point stranded between gaps
const KINK_RADIUS = 4; // px
const ANCHOR_SIZE = 64; // d3.symbol area of an anchor's diamond, px²
const ANCHOR_TICK = 16; // px, half-length of the tick showing an anchor's set slope
const REPLICATE_WIDTH = 0.75; // px, a bootstrap refit in the spaghetti layer
const REPLICATE_ALPHA = 0.14; // of each refit's line: about 7 overlapping refits read as solid
const RUG_LENGTH = 6; // px, a data x tick along the bottom of the plot (interactive charts)
const RUG_ALPHA = 0.6; // so stacked ticks read darker where the data are dense
// Pan and zoom (interactive charts only). A view is display only: the fits and regions are unchanged.
const WHEEL_RATE = 0.002; // zoom per px of wheel travel: a 100 px notch scales the span by e^0.2 ≈ 1.22
const PINCH_GAIN = 10; // a pinch (ctrl-wheel) reports small deltas; scale them up to a wheel's pace
const LINE_PX = 16; // px per wheel line (deltaMode 1)
const PAGE_PX = 400; // px per wheel page (deltaMode 2)
const MIN_SPAN = 1e-4; // narrowest view, as a share of the full span
const MAX_SPAN = 10; // widest view, in full spans
const MIN_BOX = 5; // px: a shift-drag box narrower than this leaves that axis alone
// Target marks (interactive charts only): the stretches of a target's features and the knobs that move one.
const TARGET_BAR = 4; // px: height of a feature's bar along the bottom of the plot
const TARGET_LANE = 6; // px from one feature's bar to the next above it
const TARGET_KNOB = 7; // px: radius of a knob on an axis
const TARGET_KNOB_HIT = 12; // px: radius around a knob that takes its drag, over the bars and the axis strip under it
const TARGET_REACH = 1; // px: height of the line through a max or min feature's bar that shows its local area
const TARGET_ARC_POINTS = 32; // segments a bow's limit arc is drawn with
const MIN_HEIGHT = 200; // px, the shortest plot the resize grip allows
const MAX_HEIGHT = 1200; // px, the tallest
const HEIGHT_KEY = 'lafspline:chart-height'; // localStorage key for the viewer's chosen plot height
const SVG_NS = 'http://www.w3.org/2000/svg';
// Image export (toSvg): the legend's layout, which the page leaves to CSS flexbox
const LEGEND_KEY_GAP = 5; // px between a legend key and its label
const LEGEND_ITEM_GAP = 14; // px between legend items
const LEGEND_LINE = 1.45; // legend row height, in font sizes
const TITLE_GAP = 6; // px below the title
// computed styles copied onto the exported SVG's elements, so it needs no style sheet
const PAINT_PROPS = ['fill', 'stroke'];
const STYLE_PROPS = ['stroke-width', 'stroke-dasharray', 'opacity', 'font-size', 'font-family', 'font-weight'];
const fmt = d3.format('.4~g');
// Below this magnitude tick labels get no thousands separator, so years read 1880, not 1,880 (style guides
// also leave four-digit numbers ungrouped). Larger values keep d3's default grouping.
const UNGROUPED_BELOW = 1e4;

// d3's default tick format is ',f' with a precision fitted to the tick step; 'f' is the same without grouping.
function tickFormat(scale, count) {
    const [a, b] = scale.domain();
    return Math.max(Math.abs(a), Math.abs(b)) < UNGROUPED_BELOW
        ? scale.tickFormat(count, 'f')
        : scale.tickFormat(count);
}

/**
 * @typedef {object} ChartModel
 * @property {Float64Array} x       sorted x
 * @property {Float64Array} y
 * @property {Float64Array|null} f  true signal at x (simulated data only)
 * @property {ChartFit[]} fits      fits to draw, primary last
 * @property {{type: 'max'|'min', start: number, end: number}[]} extremes  local extremes of the primary
 * @property {Float64Array} edges   cell edges (layout.cellEdges)
 * @property {{lb: Float64Array, ub: Float64Array, label: string, x?: Float64Array}|null} band  confidence band; at
 *     the data x, or at its own sorted abscissae x (which must include every data x; the band then also sets the
 *     y scale)
 * @property {{lb: Float64Array, ub: Float64Array, label: string}|null} [exact]  exact LP bounds, dashed
 * @property {string|null} [boxesLabel]  legend text for the Aₙ boxes layer (null: no legend item)
 * @property {{points: Array<{x: number, y: number}>, label: string, plural: string}} [markers]  features of the
 *     primary fit (kinks, inflections) marked with circles at (x, y), named in the legend and tooltip
 * @property {{x: Float64Array, y: Float64Array, slope?: Float64Array}|null} [anchors]  points the primary fit
 *     passes through, marked with diamonds, with a short tick at the slope where one is set (NaN: free); they and
 *     the fits' own x widen the x axis past the data
 * @property {{x: Float64Array, curves: Float64Array, count: number, of: number}|null} [replicates]  a sample of a
 *     bootstrap band's refits at their sorted abscissae x, refit b at [b·G, (b + 1)·G), count of the band's `of`
 * @property {Set<string>} [hidden]  layers not drawn: 'data', 'truth' (f), 'band', 'replicates', or a fit's key. They leave the
 *     legend but still set the scales (so toggling one does not move the others) and keep their rows in the tooltip.
 */

/**
 * @typedef {object} BoxesSpec  Aₙ constraint boxes to draw (see region.constraintBoxes)
 * @property {Array<{boxes: import('../core/region.js').ConstraintBoxes, emphasize: number}>} levels
 * @property {boolean} faint     outlines only, no fit ticks (for many levels at once)
 * @property {boolean} [ticks]   false: the boxes alone, as Aₙ is before any fit, with no ticks and no violations
 *                               marked (default: ticks unless faint)
 * @property {number} limit      ratio above which a box is violated
 * @property {string} fitColorVar  CSS custom property for the fit-mean ticks
 */

/**
 * @typedef {object} ChartFit
 * @property {string} key
 * @property {string} label
 * @property {Float64Array} g        fit at x (or at the fit's own x)
 * @property {Float64Array} [x]      the fit's own sorted abscissae (a smooth curve on a grid that includes every data
 *                                   x); drawn as a line, not as steps
 * @property {boolean} step          draw as a step function over the cells (piecewise-constant fits)
 * @property {{start: number, end: number}[]} runs  runs of equal g (for step drawing)
 * @property {string} colorVar       CSS custom property holding the color
 * @property {boolean} primary
 * @property {boolean} [afterBand]   its legend item follows the band's, so the band's item does not move when this
 *                                   fit is shown or hidden (the phase-2 fit, added after the band)
 * @property {number[]} [breakAfter]  observation indices i after which the fit jumps (no line from i to i + 1;
 *                                    a dotted connector shows the gap instead)
 */

/**
 * @param {HTMLElement} container
 * @param {{compact?: boolean, height?: number, interactive?: boolean}} [opts]  compact: a gallery pane, shorter, with
 *     no axes, grid lines or legend of its own (legendItems gives the items for drawLegend); height: the plot's height
 *     in px, for a frame of a given size (the animated export), instead of the default; interactive: the axes pan and
 *     zoom and a grip below the plot sets its height (remembered in this browser), as on the page's main chart
 * @returns {{render: function(ChartModel): void, highlight: function({lo: number, hi: number}|null): void,
 *     setBoxes: function(BoxesSpec|null): void, setTargets: function(object|null): void, toSvg: function({title?: string}=): ({text: string, width: number,
 *     height: number}|null), legendItems: function(): object[]}}
 */
export function createMainChart(container, opts = {}) {
    const compact = opts.compact ?? false;
    const interactive = (opts.interactive ?? false) && !compact;
    let H = opts.height ?? (compact ? COMPACT_HEIGHT : interactive ? storedHeight() : HEIGHT);
    const M = compact ? COMPACT_MARGIN : TITLED_MARGIN;
    container.classList.add('chart');
    if (compact)
        container.classList.add('compact');
    // a compact chart's legend is drawn once for the gallery (drawLegend), not above each chart
    const legend = d3.select(container).append('div').attr('class', 'legend').attr('hidden', compact ? '' : null);
    const plot = d3.select(container).append('div').attr('class', 'plot').style('height', `${H}px`);
    // grid lines in an SVG layer of their own under the canvases, so they are behind the points and boxes
    const gridSvg = plot.append('svg').attr('class', 'grid-layer');
    const canvas = plot.append('canvas').node();
    const boxCanvas = plot.append('canvas').node(); // Aₙ boxes: above the points, below the lines
    const svg = plot.append('svg');
    const clipId = `plot-clip-${Math.random().toString(36).slice(2)}`;
    const clipRect = svg.append('clipPath').attr('id', clipId).append('rect');
    const gGrid = gridSvg.append('g').attr('class', 'grid');
    const gBand = svg.append('g').attr('class', 'band').attr('clip-path', `url(#${clipId})`);
    const gReplicates = svg.append('g').attr('class', 'replicates').attr('clip-path', `url(#${clipId})`);
    const gRug = svg.append('g').attr('class', 'rug').attr('clip-path', `url(#${clipId})`);
    const gHighlight = svg.append('rect').attr('class', 'interval-highlight').attr('visibility', 'hidden')
        .attr('clip-path', `url(#${clipId})`);
    const gGaps = svg.append('g').attr('class', 'gap-connectors').attr('clip-path', `url(#${clipId})`);
    const gLines = svg.append('g').attr('clip-path', `url(#${clipId})`);
    const gKinks = svg.append('g').attr('class', 'kink-marks').attr('clip-path', `url(#${clipId})`);
    const gAnchors = svg.append('g').attr('class', 'anchor-marks').attr('clip-path', `url(#${clipId})`);
    const gMarks = svg.append('g').attr('class', 'extreme-marks').attr('clip-path', `url(#${clipId})`);
    const gAxisX = svg.append('g').attr('class', 'axis');
    const gAxisY = svg.append('g').attr('class', 'axis');
    // axis titles: the variables' names, or the data file's xlabel and ylabel; a compact chart has none
    const gTitles = svg.append('g').attr('class', 'axis-titles');
    const titleX = compact ? null : gTitles.append('text').attr('class', 'axis-title').attr('text-anchor', 'middle');
    const titleY = compact ? null : gTitles.append('text').attr('class', 'axis-title').attr('text-anchor', 'middle');
    const cross = svg.append('g').attr('class', 'crosshair').attr('visibility', 'hidden');
    const crossLine = cross.append('line');
    const crossDot = cross.append('circle').attr('r', 4);
    const zoomBox = svg.append('rect').attr('class', 'zoom-box').attr('visibility', 'hidden');
    const overlay = svg.append('rect').attr('class', 'overlay');
    // transparent strips over the axes, which take drags and wheel turns for that axis alone
    const hitX = interactive ? svg.append('rect').attr('class', 'axis-hit x') : null;
    const hitY = interactive ? svg.append('rect').attr('class', 'axis-hit y') : null;
    // above the axis strips, so a knob takes the drag that would otherwise pan the axis under it
    const gTargets = interactive ? svg.append('g').attr('class', 'target-marks') : null;
    // a bow's limit arcs and a sharpest bend's directions, clipped to the plot and under the bars and knobs (which
    // sit on its edges, unclipped)
    const gTargetArcs = gTargets ? gTargets.append('g').attr('clip-path', `url(#${clipId})`) : null;
    // the knobs, kept above the bars (a bar added later would otherwise be drawn over them and take their clicks)
    const gKnobs = gTargets ? gTargets.append('g').attr('class', 'target-knobs') : null;
    const resetButton = interactive
        ? plot.append('button').attr('type', 'button').attr('class', 'reset-view').attr('hidden', '')
            .text('Reset axes').attr('title', 'Show all the data again (or double-click the plot)')
        : null;
    // said under the plot while the axis it starts from leaves part of the band out
    const cutNote = interactive ? d3.select(container).append('p').attr('class', 'band-cut').attr('hidden', '') : null;
    const cutText = cutNote ? cutNote.append('span') : null;
    const cutButton = cutNote
        ? cutNote.append('button').attr('type', 'button').text('Show all of it')
            .attr('title', 'Zoom the y axis out to the whole band (Reset axes, or a double-click, comes back)')
        : null;
    if (interactive) {
        d3.select(container).append('div').attr('class', 'plot-foot')
            .call(foot => foot.append('span').attr('class', 'plot-hint')
                .text('Drag to pan, shift-drag to zoom to a box; scroll over an axis, or pinch, to zoom; '
                    + 'double-click to reset'))
            .call(foot => foot.append('div').attr('class', 'resize-grip')
                .attr('title', 'Drag to change the chart\'s height (double-click: the default height)'));
    }

    let model = null;
    let sx = null;
    let sy = null;
    let width = 0;
    let boxSpec = null;
    let legendItems = [];
    // the zoomed domains; null shows the axis's full range, as computed from the model
    let view = { x: null, y: null };
    let fullX = null;
    let fullY = null;
    // the band's own y range (null without a band), and the range that shows it whole: the y axis starts from
    // less where the band is far taller than the data (yrange.js), and zooms out as far as this allows
    let bandY = null;
    let wholeY = null;
    let drag = null;
    let frame = 0;
    let targetSpec = null;
    let knobDrag = null; // the knob being dragged: its datum

    // Each box spans its interval's cells horizontally and mean_I(y) ± c/√|I| vertically; the tick is
    // the fit's mean over the interval. A tick outside its box is a violated constraint. The shapes are listed
    // once and drawn on the canvas or written into an exported SVG.
    function boxShapes() {
        if (!boxSpec || !model)
            return [];
        const colors = themeColors();
        const tickColor = cssColor(boxSpec.fitColorVar);
        const checked = boxSpec.ticks !== false;
        const edges = model.edges;
        const shapes = [];
        for (const { boxes, emphasize } of boxSpec.levels) {
            for (let k = 0; k < boxes.lo.length; k++) {
                const x0 = sx(edges[boxes.lo[k]]);
                const x1 = sx(edges[boxes.hi[k] + 1]);
                const top = sy(boxes.yMean[k] + boxes.half[k]);
                const bottom = sy(boxes.yMean[k] - boxes.half[k]);
                const violated = checked && boxes.ratios[k] > boxSpec.limit;
                const w = Math.max(1, x1 - x0);
                shapes.push({
                    x: x0, y: top, w, h: bottom - top,
                    fill: violated ? colors.violation : colors.ink,
                    fillAlpha: violated ? 0.18 : boxSpec.faint ? 0 : 0.07,
                    stroke: violated ? colors.violation : colors['ink-2'],
                    strokeAlpha: violated ? 0.9 : boxSpec.faint ? 0.12 : 0.55,
                    lineWidth: k === emphasize ? 2 : 1,
                    tick: boxSpec.faint || !checked ? null : {
                        y: sy(boxes.gMean[k]),
                        color: violated ? colors.violation : tickColor,
                        width: k === emphasize ? 3 : 2,
                    },
                });
            }
        }
        return shapes;
    }

    function drawBoxes() {
        const ctx = sizeCanvas(boxCanvas, width, H);
        ctx.clearRect(0, 0, width, H);
        const shapes = boxShapes();
        if (!shapes.length)
            return;
        ctx.save();
        ctx.beginPath();
        ctx.rect(M.left, M.top, width - M.left - M.right, H - M.top - M.bottom);
        ctx.clip();
        for (const b of shapes) {
            ctx.globalAlpha = b.fillAlpha;
            ctx.fillStyle = b.fill;
            ctx.fillRect(b.x, b.y, b.w, b.h);
            ctx.globalAlpha = b.strokeAlpha;
            ctx.strokeStyle = b.stroke;
            ctx.lineWidth = b.lineWidth;
            ctx.strokeRect(b.x + 0.5, b.y + 0.5, Math.max(0, b.w - 1), b.h);
            if (b.tick) {
                ctx.globalAlpha = 1;
                ctx.strokeStyle = b.tick.color;
                ctx.lineWidth = b.tick.width;
                ctx.beginPath();
                ctx.moveTo(b.x, b.tick.y);
                ctx.lineTo(b.x + b.w, b.tick.y);
                ctx.stroke();
            }
        }
        ctx.restore();
    }

    /**
     * Show or clear Aₙ constraint boxes without redrawing the rest of the chart (cheap on hover).
     *
     * @param {BoxesSpec|null} spec
     */
    function setBoxes(spec) {
        boxSpec = spec;
        drawBoxes();
    }

    function render(m) {
        // a different data set starts from its full range; new fits of the same data keep the view (simulated data
        // are rebuilt on every change, so the x and y values are compared, not the arrays)
        if (model && !(sameValues(m.x, model.x) && sameValues(m.y, model.y)))
            view = { x: null, y: null };
        model = m;
        // Anything showing values from the previous model is now stale.
        cross.attr('visibility', 'hidden');
        gHighlight.attr('visibility', 'hidden');
        hideTooltip();
        draw();
    }

    function draw() {
        const m = model;
        width = container.clientWidth;
        const colors = themeColors();
        const { x, y, f, edges } = m;
        const n = x.length;
        const hidden = m.hidden ?? new Set();
        sx = xScale(edges, width, M);
        // anchors beyond the data, and a fit widened to reach them, stay on the chart
        const anchors = m.anchors ?? null;
        const xEnds = [...sx.domain(), ...(anchors ? anchors.x : [])];
        for (const fit of m.fits) {
            if (fit.x)
                xEnds.push(fit.x[0], fit.x[fit.x.length - 1]);
        }
        sx.domain(d3.extent(xEnds));
        fullX = sx.domain();
        if (view.x)
            sx.domain(view.x);
        let lo = d3.min(y);
        let hi = d3.max(y);
        if (f) {
            lo = Math.min(lo, d3.min(f));
            hi = Math.max(hi, d3.max(f));
        }
        // fits can leave the data's range (e.g. a smooth fit extrapolating below 0); never clip them away
        for (const fit of m.fits) {
            lo = Math.min(lo, d3.min(fit.g));
            hi = Math.max(hi, d3.max(fit.g));
        }
        if (anchors) {
            lo = Math.min(lo, d3.min(anchors.y));
            hi = Math.max(hi, d3.max(anchors.y));
        }
        // the band sets the scale too, as far as it is near the rest: a band many times as tall as the data
        // (sparse x) would leave them in a strip. Zooming out shows the rest of it.
        bandY = null;
        if (m.band?.x) {
            const edges = [...m.band.lb, ...m.band.ub].filter(Number.isFinite);
            if (edges.length)
                bandY = d3.extent(edges);
        }
        sy = d3.scaleLinear().domain(limitedRange([lo, hi], bandY)).nice().range([H - M.bottom, M.top]);
        fullY = sy.domain();
        wholeY = bandY ? [Math.min(fullY[0], bandY[0]), Math.max(fullY[1], bandY[1])] : fullY;
        if (view.y)
            sy.domain(view.y);
        if (cutNote) {
            const cut = !view.y && !hidden.has('band') && cutsBand(fullY, bandY);
            cutNote.attr('hidden', cut ? null : '');
            if (cut) {
                cutText.text(`The band reaches beyond this y axis, from ${fmt(bandY[0])} to ${fmt(bandY[1])}: `
                    + 'scroll over the y axis to zoom out. ');
            }
        }

        plot.style('height', `${H}px`);
        svg.attr('width', width).attr('height', H);
        gridSvg.attr('width', width).attr('height', H);
        crossLine.attr('y1', M.top).attr('y2', H - M.bottom);
        // a chart narrower than its margins (for a moment while a pane opens) has no plot area, not a negative one
        const plotWidth = Math.max(0, width - M.left - M.right);
        clipRect.attr('x', M.left).attr('y', M.top)
            .attr('width', plotWidth).attr('height', H - M.top - M.bottom);
        overlay.attr('x', M.left).attr('width', plotWidth).attr('y', M.top).attr('height', H - M.top - M.bottom);
        if (interactive) {
            hitX.attr('x', M.left).attr('width', plotWidth).attr('y', H - M.bottom).attr('height', M.bottom);
            hitY.attr('x', 0).attr('width', M.left).attr('y', M.top).attr('height', H - M.top - M.bottom);
            resetButton.attr('hidden', view.x || view.y ? null : '')
                .style('top', `${M.top + 4}px`).style('right', `${M.right + 4}px`);
        }
        // a compact chart has no axes or grid lines: its values are in the tooltip
        if (!compact) {
            gAxisX.attr('transform', `translate(0,${H - M.bottom})`)
                .call(d3.axisBottom(sx).ticks(width / 90).tickFormat(tickFormat(sx, width / 90)).tickSizeOuter(0));
            gAxisY.attr('transform', `translate(${M.left},0)`)
                .call(d3.axisLeft(sy).ticks(H / 50).tickFormat(tickFormat(sy, H / 50)).tickSizeOuter(0));
            titleX.attr('x', M.left + plotWidth / 2).attr('y', H - TITLE_X_BASELINE).text(m.xLabel ?? '');
            // rotated a quarter turn, so its baseline runs up the left edge with the letters facing the plot
            titleY.attr('transform', `translate(${TITLE_Y_BASELINE},${(M.top + H - M.bottom) / 2}) `
                + 'rotate(-90)').text(m.yLabel ?? '');
            gGrid.selectAll('line').data(sy.ticks(H / 50)).join('line')
                .attr('x1', M.left).attr('x2', width - M.right)
                .attr('y1', d => sy(d)).attr('y2', d => sy(d));
        }

        const ctx = sizeCanvas(canvas, width, H);
        ctx.clearRect(0, 0, width, H);
        ctx.fillStyle = colors.muted;
        ctx.globalAlpha = POINT_ALPHA;
        const r = pointRadius(n);
        // zoomed in, points fall outside the plot: keep them off the axes
        ctx.save();
        ctx.beginPath();
        ctx.rect(M.left, M.top, plotWidth, H - M.top - M.bottom);
        ctx.clip();
        for (let i = 0; i < (hidden.has('data') ? 0 : n); i++) {
            ctx.beginPath();
            ctx.arc(sx(x[i]), sy(y[i]), r, 0, 2 * Math.PI);
            ctx.fill();
        }
        ctx.restore();
        ctx.globalAlpha = 1;

        const line = v => d3.line().x((_, i) => sx(x[i])).y((_, i) => sy(v[i]))(v);

        // Band: infinite bounds are drawn to just past the plot edge (the tooltip shows ±∞). Where
        // lb > ub the band is empty: the assumption is inconsistent with the data there.
        gBand.selectAll('*').remove();
        if (m.band && !hidden.has('band')) {
            const [y0, y1] = sy.range(); // bottom, top in px
            const clampPx = v => Math.max(y1 - 10, Math.min(y0 + 10, sy(v)));
            const px = v => (v === Infinity ? y1 - 10 : v === -Infinity ? y0 + 10 : clampPx(v));
            const { lb, ub } = m.band;
            const bx = m.band.x ?? x;
            const ok = i => lb[i] <= ub[i];
            gBand.append('path').attr('class', 'band-fill')
                .attr('d', d3.area().defined((_, i) => ok(i)).x((_, i) => sx(bx[i]))
                    .y0((_, i) => px(lb[i])).y1((_, i) => px(ub[i]))(lb));
            gBand.append('path').attr('class', 'band-empty')
                .attr('d', d3.area().defined((_, i) => !ok(i)).x((_, i) => sx(bx[i]))
                    .y0((_, i) => px(ub[i])).y1((_, i) => px(lb[i]))(lb));
            for (const v of [lb, ub]) {
                gBand.append('path').attr('class', 'band-edge')
                    .attr('d', d3.line().defined(i => Number.isFinite(v[i])).x(i => sx(bx[i])).y(i => px(v[i]))(d3.range(bx.length)));
            }
            if (m.exact) {
                for (const v of [m.exact.lb, m.exact.ub]) {
                    gBand.append('path').attr('class', 'band-exact')
                        .attr('d', d3.line().defined(i => Number.isFinite(v[i])).x(i => sx(x[i])).y(i => px(v[i]))(d3.range(n)));
                }
            }
        }
        // a sample of the bootstrap refits, all in one path: a hundred curves of hundreds of points each
        gReplicates.selectAll('*').remove();
        const reps = m.replicates && !hidden.has('replicates') ? m.replicates : null;
        if (reps) {
            const G = reps.x.length;
            const px = reps.x.map(v => sx(v));
            let d = '';
            for (let b = 0; b < reps.count; b++) {
                for (let j = 0; j < G; j++)
                    d += `${j ? 'L' : 'M'}${round2(px[j])},${round2(sy(reps.curves[b * G + j]))}`;
            }
            gReplicates.append('path').attr('d', d).attr('fill', 'none')
                .attr('stroke', colors['ink-2']).attr('stroke-opacity', REPLICATE_ALPHA)
                .attr('stroke-width', REPLICATE_WIDTH).attr('stroke-linejoin', 'round');
        }
        // a rug of the data's x along the bottom of the plot, so gaps and stranded points show even where the
        // points overlap
        gRug.selectAll('*').remove();
        if (interactive && !hidden.has('data')) {
            const base = H - M.bottom;
            let d = '';
            for (let i = 0; i < n; i++)
                d += `M${round2(sx(x[i]))},${base}v${-RUG_LENGTH}`;
            gRug.append('path').attr('d', d).attr('stroke', colors.muted).attr('stroke-width', 1)
                .attr('stroke-opacity', RUG_ALPHA);
        }

        // gapAfter[i]: the spacing x[i] → x[i+1] is a gap (see GAP_FACTOR)
        const spacings = [];
        for (let i = 1; i < n; i++) {
            if (x[i] > x[i - 1])
                spacings.push(x[i] - x[i - 1]);
        }
        spacings.sort((a, b) => a - b);
        const typical = spacings.length ? spacings[Math.floor(spacings.length / 2)] : 0;
        const gapAfter = new Uint8Array(Math.max(0, n - 1));
        let anyGap = false;
        for (let i = 0; i + 1 < n; i++) {
            if (typical > 0 && x[i + 1] - x[i] > GAP_FACTOR * typical) {
                gapAfter[i] = 1;
                anyGap = true;
            }
        }

        // A piecewise-constant fit is drawn over each observation's cell, so plateaus show their extent,
        // except across gaps, where the solid line stops at the data and a dotted connector bridges it.
        const steps = fit => {
            let d = '';
            let dots = '';
            let prev = null;
            const segment = (a, b, yv) => {
                // a lone point between gaps would have zero width; give it a short tick
                if (b - a < 1e-9)
                    return `M${a - LONE_TICK},${yv}H${b + LONE_TICK}`;
                return `M${a},${yv}H${b}`;
            };
            for (const r of fit.runs) {
                const yv = sy(fit.g[r.start]);
                const gapBefore = r.start > 0 && gapAfter[r.start - 1];
                let a = gapBefore ? sx(x[r.start]) : sx(edges[r.start]);
                if (prev) {
                    if (gapBefore)
                        dots += `M${prev.x},${prev.y}L${a},${yv}`;
                    else
                        d += `M${prev.x},${prev.y}V${yv}`; // jump at the shared cell edge
                }
                for (let i = r.start; i < r.end; i++) {
                    if (gapAfter[i]) {
                        const left = sx(x[i]);
                        const right = sx(x[i + 1]);
                        d += segment(a, left, yv);
                        dots += `M${left},${yv}L${right},${yv}`;
                        a = right;
                    }
                }
                const gapAfterRun = r.end < n - 1 && gapAfter[r.end];
                const b = gapAfterRun ? sx(x[r.end]) : sx(edges[r.end + 1]);
                d += segment(a, b, yv);
                prev = { x: b, y: yv };
            }
            return { d, dots };
        };
        const series = [];
        if (f && !hidden.has('truth'))
            series.push({ key: 'truth', label: 'true f', d: line(f), color: colors['series-2'], width: 1.5 });
        const gapPaths = [];
        for (const fit of m.fits) {
            if (hidden.has(fit.key))
                continue;
            const color = cssColor(fit.colorVar);
            let d;
            if (fit.x) {
                d = d3.line().x((_, j) => sx(fit.x[j])).y(v => sy(v))(fit.g);
            }
            else if (fit.step) {
                const st = steps(fit);
                d = st.d;
                if (st.dots)
                    gapPaths.push({ key: fit.key, d: st.dots, color });
            }
            else if (fit.breakAfter?.length) {
                // A break is a jump somewhere between two x: cut the line there and connect with dots.
                const cut = new Set(fit.breakAfter);
                const pts = [];
                for (let i = 0; i < n; i++) {
                    pts.push([x[i], fit.g[i]]);
                    if (cut.has(i))
                        pts.push(null);
                }
                d = d3.line().defined(p => p !== null).x(p => sx(p[0])).y(p => sy(p[1]))(pts);
                const dots = fit.breakAfter.map(i =>
                    `M${sx(x[i])},${sy(fit.g[i])}L${sx(x[i + 1])},${sy(fit.g[i + 1])}`).join('');
                gapPaths.push({ key: `${fit.key}-breaks`, d: dots, color, isBreak: true });
            }
            else {
                d = line(fit.g);
            }
            series.push({ key: fit.key, label: fit.label, d, color, width: fit.primary ? PRIMARY_WIDTH : OVERLAY_WIDTH,
                afterBand: fit.afterBand ?? false });
        }
        gGaps.selectAll('path').data(gapPaths, g => g.key).join('path')
            .attr('class', 'gap-connector')
            .attr('stroke', g => g.color)
            .attr('d', g => g.d);
        gLines.selectAll('path').data(series, d => d.key).join('path')
            .attr('fill', 'none')
            .attr('stroke', d => d.color)
            .attr('stroke-width', d => d.width)
            .attr('stroke-linejoin', 'round')
            .attr('d', d => d.d);

        const primaryFit = m.fits.find(fit => fit.primary);
        const markers = primaryFit && m.markers ? m.markers.points : [];
        gKinks.selectAll('circle').data(markers).join('circle')
            .attr('r', KINK_RADIUS)
            .attr('cx', p => sx(p.x))
            .attr('cy', p => sy(p.y))
            .attr('fill', colors.surface)
            .attr('stroke', primaryFit ? cssColor(primaryFit.colorVar) : colors.ink)
            .attr('stroke-width', 1.5);

        const anchorPoints = anchors && primaryFit && !hidden.has(primaryFit.key)
            ? Array.from(anchors.x, (v, k) => ({ x: v, y: anchors.y[k], slope: anchors.slope?.[k] ?? NaN })) : [];
        // a set slope as a short tick through the diamond, drawn in pixels so it reads the same at any zoom
        const ticks = anchorPoints.filter(p => !Number.isNaN(p.slope)).map(p => {
            const dx = sx(p.x + 1) - sx(p.x);
            const dy = sy(p.y + p.slope) - sy(p.y);
            const r = ANCHOR_TICK / Math.hypot(dx, dy);
            return { x1: sx(p.x) - r * dx, y1: sy(p.y) - r * dy, x2: sx(p.x) + r * dx, y2: sy(p.y) + r * dy };
        });
        // in ink: the tick lies along the fit, so in the fit's color it would not show
        gAnchors.selectAll('line').data(ticks).join('line')
            .attr('x1', t => t.x1).attr('y1', t => t.y1).attr('x2', t => t.x2).attr('y2', t => t.y2)
            .attr('stroke', colors.ink)
            .attr('stroke-width', 1.5)
            .attr('stroke-linecap', 'round');
        gAnchors.selectAll('path').data(anchorPoints).join('path')
            .attr('d', d3.symbol(d3.symbolDiamond, ANCHOR_SIZE)())
            .attr('transform', p => `translate(${sx(p.x)},${sy(p.y)})`)
            .attr('fill', primaryFit ? cssColor(primaryFit.colorVar) : colors.ink)
            .attr('stroke', colors.surface)
            .attr('stroke-width', 1.5);

        const markY = H - M.bottom - MARK_ROW;
        const shown = m.extremes.length <= MAX_MARKS ? m.extremes : [];
        const marks = gMarks.selectAll('g.mark').data(shown).join(enter => {
            const e = enter.append('g').attr('class', 'mark');
            e.append('line');
            e.append('path');
            return e;
        });
        // A plateau's extent stops at the data on the side of a gap, like the step line.
        const span = d => {
            const a = d.start > 0 && gapAfter[d.start - 1] ? x[d.start] : edges[d.start];
            const b = d.end < n - 1 && gapAfter[d.end] ? x[d.end] : edges[d.end + 1];
            return [sx(a), sx(b)];
        };
        marks.select('line')
            .attr('x1', d => {
                const [a, b] = span(d);
                return Math.min(a + MARK_INSET, (a + b) / 2);
            })
            .attr('x2', d => {
                const [a, b] = span(d);
                return Math.max(b - MARK_INSET, (a + b) / 2);
            })
            .attr('y1', markY).attr('y2', markY)
            .attr('stroke', colors.ink);
        marks.select('path')
            .attr('d', d3.symbol(d3.symbolTriangle, MARK_SIZE)())
            .attr('transform', d => {
                const [a, b] = span(d);
                return `translate(${(a + b) / 2},${markY})${d.type === 'min' ? ' rotate(180)' : ''}`;
            })
            .attr('fill', colors.ink);

        const items = [...(hidden.has('data') ? [] : [{ label: 'data', color: colors.muted, dot: true }]),
            ...series.filter(s => !s.afterBand)];
        const bandShown = m.band && !hidden.has('band');
        if (bandShown)
            items.push({ label: m.band.label, color: colors['band'], box: true });
        if (bandShown && m.exact)
            items.push({ label: m.exact.label, color: colors.ink, glyph: '┄' });
        if (reps) {
            items.push({ label: `bootstrap refits (${reps.count} of ${reps.of}, not reflected)`,
                color: colors['ink-2'] });
        }
        items.push(...series.filter(s => s.afterBand));
        if (gapPaths.some(g => !g.isBreak) && anyGap)
            items.push({ label: 'gap in x: step fit undefined between the data', color: colors['ink-2'], glyph: '┈' });
        if (gapPaths.some(g => g.isBreak))
            items.push({ label: 'break: the fit jumps somewhere in this gap', color: colors['ink-2'], glyph: '┈' });
        if (markers.length) {
            items.push({ label: `${markers.length === 1 ? m.markers.label : m.markers.plural} (${markers.length})`,
                color: primaryFit ? cssColor(primaryFit.colorVar) : colors.ink, glyph: '○' });
        }
        if (anchorPoints.length) {
            items.push({ label: anchorPoints.length === 1 ? 'anchor: the fit passes through it'
                : `anchors (${anchorPoints.length}): the fit passes through them`,
            color: cssColor(primaryFit.colorVar), glyph: '◆' });
        }
        if (m.boxesLabel)
            items.push({ label: m.boxesLabel, color: colors['ink-2'], glyph: '▭' });
        if (shown.length)
            items.push({ label: 'local max / min plateau', color: colors.ink, glyph: '▲▼' });
        else if (m.extremes.length)
            items.push({ label: `${m.extremes.length} local extremes (marks hidden)`, color: colors.ink, glyph: '▲▼' });
        drawLegend(legend.node(), items);
        legendItems = items;
        drawBoxes();
        drawTargets();
    }

    /**
     * A target's features on the chart (targets.js): each stretch as a bar along the bottom of the plot, in a lane
     * of its own, and the selected one shaded over the plot (a band: between its two y values) with a knob on the
     * x axis at each end, and for a band two more on the y axis. A max or min also shows its local area: a thin
     * line through its bar, and when selected a fainter span with a knob at each end along the top of the plot (not
     * on the x axis, where an area's end may coincide with the stretch's). Dragging a knob reports the value under
     * the pointer; the caller clamps and rounds it and sets the marks again. Not part of the exported SVG.
     *
     * A selected feature with arcs (a bow) shows its limits as heights on the fit: the chord from
     * (x0, y0) to (x1, y1), and for each of lo, hi and fit that is given the parabola through the chord's ends
     * that is value · scale below it at the middle (above for a negative product). lo and hi are solid, with the
     * space between them shaded and a knob at the middle of each; fit, the fit's own reading, is dashed. A knob
     * dragged reports the value whose arc passes under the pointer.
     *
     * A selected feature with turns (a sharpest bend) shows its limits as directions: the piece of curve through
     * `points` is marked, and from `pivot` a line runs to end(value) for a turn of 0 (straight on, thin), for lo
     * and hi (solid, a knob at the end of each) and for fit (dashed); the turns of `span`, those allowed, are
     * shaded as a fan of `fan` such lines. A knob dragged reports value(x, y), the turn whose line passes under
     * the pointer. The caller owns the geometry, which is that of the frame the turn is read in, not the view's.
     *
     * @param {{features: {from: number, to: number, kind: string, lo?: number, hi?: number, area?: number[],
     *     arcs?: {x0: number, y0: number, x1: number, y1: number, scale: number, fit: number, lo?: number,
     *     hi?: number, name: string}, turns?: {points: number[][], pivot: number[], fit: number, lo?: number,
     *     hi?: number, span: number[], fan: number, name: string, unit: string, note: string,
     *     end: function(number): number[], value: function(number, number): number}, violated: boolean}[],
     *     selected: number, editable: boolean, onSelect: function(number): void,
     *     onMove: function(string, number): void}|null} spec  onMove: the field ('from', 'to', 'lo', 'hi',
     *     'area0', 'area1') and its value at the pointer, in data units (for a feature with arcs or turns, lo and
     *     hi in their units); arcs.scale: units of y per unit of lo, hi and fit; turns.points, pivot and end's
     *     result: [x, y] in data units
     */
    function setTargets(spec) {
        targetSpec = spec;
        if (model && sx)
            drawTargets();
    }

    /**
     * A drag begun by a mousedown alone, followed on the window until the button is let go. Safari sends no
     * pointerdown for the first press after a native menu (a <select>) was used: the menu kept that press's
     * pointerup, so Safari takes the button for still down and sends the next press as a mousedown alone, with no
     * pointer to capture. Pointer events still come meanwhile, so `move` and `up` may run twice for one change.
     */
    function followMouse(move, up) {
        const end = event => {
            window.removeEventListener('mousemove', move);
            window.removeEventListener('mouseup', end);
            up(event);
        };
        window.addEventListener('mousemove', move);
        window.addEventListener('mouseup', end);
    }

    /** A knob's drag begun, by a pointerdown or (Safari, after a native menu) a mousedown alone. */
    function knobStart(node, d) {
        knobDrag = d;
        d3.select(node).classed('dragging', true);
        hideTooltip();
        cross.attr('visibility', 'hidden');
    }

    /** The dragged knob's value under the pointer, reported to the target's editor. */
    function knobMove(event) {
        if (!knobDrag)
            return;
        const [mx, my] = d3.pointer(event, svg.node());
        const onX = knobDrag.field !== 'lo' && knobDrag.field !== 'hi';
        const x = sx.invert(mx);
        const y = sy.invert(my);
        // a limit drawn as an arc or a direction: the value whose line is under the pointer, not the y there
        targetSpec.onMove(knobDrag.field, knobDrag.toValue ? knobDrag.toValue(x, y) : (onX ? x : y));
    }

    function knobEnd(node) {
        knobDrag = null;
        d3.select(node).classed('dragging', false);
    }

    function drawTargets() {
        if (!gTargets)
            return;
        const spec = targetSpec;
        const left = M.left;
        const right = Math.max(left, width - M.right);
        const bottom = H - M.bottom;
        const px = v => Math.min(Math.max(sx(v), left), right);
        const py = v => Math.min(Math.max(sy(v), M.top), bottom);
        const features = spec ? spec.features.map((f, index) => ({ ...f, index })) : [];
        gTargets.selectAll('rect.target-bar').data(features).join('rect')
            .attr('class', d => `target-bar${d.violated ? ' violated' : ''}`
                + `${d.index === spec.selected ? ' selected' : ''}`)
            .attr('x', d => px(d.from)).attr('width', d => Math.max(px(d.to) - px(d.from), 0))
            .attr('y', d => bottom - TARGET_LANE * (d.index + 1)).attr('height', TARGET_BAR)
            .on('click', (event, d) => spec.onSelect(d.index))
            .selectAll('title').data(d => [d]).join('title').text(d => `${d.kind} ${d.from} – ${d.to}`);
        gTargets.selectAll('rect.target-reach').data(features.filter(d => d.area)).join('rect')
            .attr('class', d => `target-reach${d.violated ? ' violated' : ''}`)
            .attr('x', d => px(d.area[0])).attr('width', d => Math.max(px(d.area[1]) - px(d.area[0]), 0))
            .attr('y', d => bottom - TARGET_LANE * (d.index + 1) + (TARGET_BAR - TARGET_REACH) / 2)
            .attr('height', TARGET_REACH);
        const chosen = features.filter(d => d.index === spec.selected);
        gTargets.selectAll('rect.target-area').data(chosen.filter(d => d.area)).join('rect')
            .attr('class', 'target-area')
            .attr('x', d => px(d.area[0])).attr('width', d => Math.max(px(d.area[1]) - px(d.area[0]), 0))
            .attr('y', M.top).attr('height', Math.max(bottom - M.top, 0));
        gTargets.selectAll('rect.target-span').data(chosen).join('rect').attr('class', 'target-span')
            .attr('x', d => px(d.from)).attr('width', d => Math.max(px(d.to) - px(d.from), 0))
            .attr('y', d => (d.kind === 'band' ? py(d.hi) : M.top))
            .attr('height', d => Math.max((d.kind === 'band' ? py(d.lo) - py(d.hi) : bottom - M.top), 0));
        const knobs = [];
        for (const d of spec?.editable ? chosen : []) {
            for (const field of ['from', 'to']) {
                if (sx(d[field]) >= left - 0.5 && sx(d[field]) <= right + 0.5)
                    knobs.push({ field, cx: sx(d[field]), cy: bottom });
            }
            for (const k of d.area ? [0, 1] : []) {
                if (sx(d.area[k]) >= left - 0.5 && sx(d.area[k]) <= right + 0.5)
                    knobs.push({ field: `area${k}`, cx: sx(d.area[k]), cy: M.top });
            }
            for (const field of d.kind === 'band' ? ['lo', 'hi'] : []) {
                if (sy(d[field]) >= M.top - 0.5 && sy(d[field]) <= bottom + 0.5)
                    knobs.push({ field, cx: left, cy: sy(d[field]) });
            }
        }
        // a bow's limits: arcs on the chord between the fit's two ends, each this far from it at the middle
        const arcs = [];
        const lenses = [];
        const chords = [];
        for (const d of chosen.filter(f => f.arcs)) {
            const a = d.arcs;
            const xm = (a.x0 + a.x1) / 2;
            const ym = (a.y0 + a.y1) / 2;
            const points = value => Array.from({ length: TARGET_ARC_POINTS + 1 }, (_, k) => {
                const t = k / TARGET_ARC_POINTS;
                return [sx(a.x0 + t * (a.x1 - a.x0)), sy(a.y0 + t * (a.y1 - a.y0) - value * a.scale * 4 * t * (1 - t))];
            });
            const path = pts => `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}`;
            chords.push(path([[sx(a.x0), sy(a.y0)], [sx(a.x1), sy(a.y1)]]));
            for (const field of ['lo', 'hi'].filter(name => a[name] !== undefined)) {
                arcs.push({ key: field, d: path(points(a[field])),
                    title: `${a.name} at ${field === 'lo' ? 'least' : 'most'} ${a[field]} half-widths` });
                const cx = sx(xm);
                const cy = sy(ym - a[field] * a.scale);
                if (spec.editable && cx >= left - 0.5 && cx <= right + 0.5 && cy >= M.top - 0.5 && cy <= bottom + 0.5)
                    knobs.push({ field, cx, cy, toValue: (x, y) => (ym - y) / a.scale });
            }
            if (a.lo !== undefined && a.hi !== undefined)
                lenses.push(`${path(points(a.lo))}L${path(points(a.hi).reverse()).slice(1)}Z`);
            arcs.push({ key: `fit${d.violated ? ' violated' : ''}`, d: path(points(a.fit)),
                title: `the fit's ${a.name} now: ${Number(a.fit.toFixed(2))} half-widths` });
        }
        // a sharpest bend's limits: directions from the end of the piece of curve that turns most
        const pieces = [];
        for (const d of chosen.filter(f => f.turns)) {
            const t = d.turns;
            const at = ([x, y]) => [sx(x), sy(y)];
            const path = pts => `M${pts.map(([x, y]) => `${x.toFixed(1)},${y.toFixed(1)}`).join('L')}`;
            const ray = value => path([at(t.pivot), at(t.end(value))]);
            pieces.push(path(t.points.map(at)));
            chords.push(ray(0));
            const [a, b] = t.span;
            if (b > a) {
                const fan = Array.from({ length: t.fan + 1 }, (_, k) => at(t.end(a + (b - a) * k / t.fan)));
                lenses.push(`${path([at(t.pivot), ...fan])}Z`);
            }
            for (const field of ['lo', 'hi'].filter(name => t[name] !== undefined)) {
                arcs.push({ key: field, d: ray(t[field]),
                    title: `${t.name} at ${field === 'lo' ? 'least' : 'most'} ${t[field]}${t.unit}, ${t.note}` });
                const [cx, cy] = at(t.end(t[field]));
                if (spec.editable && cx >= left - 0.5 && cx <= right + 0.5 && cy >= M.top - 0.5 && cy <= bottom + 0.5)
                    knobs.push({ field, cx, cy, toValue: t.value });
            }
            arcs.push({ key: `fit${d.violated ? ' violated' : ''}`, d: ray(t.fit),
                title: `the fit's ${t.name} now: ${Number(t.fit.toFixed(1))}${t.unit}, ${t.note}` });
        }
        gTargetArcs.selectAll('path.target-piece').data(pieces).join('path').attr('class', 'target-piece')
            .attr('d', d => d);
        gTargetArcs.selectAll('path.target-lens').data(lenses).join('path').attr('class', 'target-lens')
            .attr('d', d => d);
        gTargetArcs.selectAll('path.target-chord').data(chords).join('path').attr('class', 'target-chord')
            .attr('d', d => d);
        gTargetArcs.selectAll('path.target-arc').data(arcs).join('path').attr('class', d => `target-arc ${d.key}`)
            .attr('d', d => d.d)
            .selectAll('title').data(d => [d]).join('title').text(d => d.title);
        // each knob a group: the dot drawn, and a wider transparent circle that takes the drag, so a press a few
        // pixels off the dot moves it, where it would select another feature's bar or pan the axis under it
        gKnobs.raise();
        gKnobs.selectAll('g.target-knob').data(knobs, d => d.field).join(
            enter => enter.append('g').attr('class', d => `target-knob ${d.field}`)
                .call(g => g.append('circle').attr('class', 'knob-hit').attr('r', TARGET_KNOB_HIT))
                .call(g => g.append('circle').attr('class', 'knob-dot').attr('r', TARGET_KNOB))
                .on('pointerenter', () => {
                    if (drag)
                        return;
                    hideTooltip();
                    cross.attr('visibility', 'hidden');
                })
                .on('pointerdown', function (event, d) {
                    if (event.button !== 0)
                        return;
                    event.preventDefault();
                    event.stopPropagation();
                    this.setPointerCapture(event.pointerId);
                    knobStart(this, d);
                })
                // a press that comes as a mousedown alone (Safari, after a native menu; see followMouse)
                .on('mousedown', function (event, d) {
                    if (event.button !== 0 || knobDrag)
                        return;
                    event.preventDefault();
                    event.stopPropagation();
                    knobStart(this, d);
                    followMouse(knobMove, () => knobEnd(this));
                })
                .on('pointermove', knobMove)
                .on('pointerup pointercancel', function () {
                    knobEnd(this);
                }))
            .attr('transform', d => `translate(${d.cx},${d.cy})`);
    }

    /**
     * The chart as a standalone SVG document, as drawn now: a title, the legend, the points and Aₙ boxes (canvas
     * layers on the page) as vector shapes, and the SVG layers with their computed styles written in, so it needs
     * neither the page's style sheet nor its fonts' CSS. The crosshair and hover highlight are left out.
     *
     * @param {{title?: string}} [opts]
     * @returns {{text: string, width: number, height: number}|null}  null before the first render
     */
    function toSvg(opts = {}) {
        if (!model)
            return null;
        const colors = themeColors();
        const legendStyle = getComputedStyle(legend.node());
        const fontSize = parseFloat(legendStyle.fontSize);
        const font = legendStyle.fontFamily;
        const ctx = document.createElement('canvas').getContext('2d');
        const textWidth = (text, weight = 'normal') => {
            ctx.font = `${weight} ${fontSize}px ${font}`;
            return ctx.measureText(text).width;
        };
        const out = svgEl('svg', { xmlns: SVG_NS, width, 'font-family': font, 'font-size': fontSize });
        out.append(svgEl('rect', { width: '100%', height: '100%', fill: colors.surface }));
        const lineHeight = fontSize * LEGEND_LINE;
        let top = 0;
        if (opts.title) {
            out.append(svgText(opts.title, { x: 0, y: fontSize * 1.1, 'font-size': fontSize * 1.1,
                'font-weight': 600, ...paint('fill', colors.ink) }));
            top = fontSize * 1.1 * LEGEND_LINE + TITLE_GAP;
        }
        // legend rows, wrapped at the chart's width as the page's flexbox does; a label too long for a row of its
        // own wraps at spaces onto further rows
        let lx = 0;
        let row = 0;
        for (const item of legendItems) {
            const keyWidth = item.glyph ? textWidth(item.glyph) : item.box ? 14 : item.dot ? 8 : 16;
            const room = width - keyWidth - LEGEND_KEY_GAP;
            const lines = wrapWords(item.label, room, textWidth);
            const itemWidth = keyWidth + LEGEND_KEY_GAP + Math.max(...lines.map(l => textWidth(l)));
            if (lx > 0 && (lx + itemWidth > width || lines.length > 1)) {
                lx = 0;
                row++;
            }
            const mid = top + row * lineHeight + lineHeight / 2;
            const ink = paint('fill', item.color);
            if (item.glyph)
                out.append(svgText(item.glyph, { x: lx, y: mid, 'dominant-baseline': 'central', ...ink }));
            else if (item.box)
                out.append(svgEl('rect', { x: lx, y: mid - 5, width: 14, height: 10, rx: 2, ...ink }));
            else if (item.dot)
                out.append(svgEl('circle', { cx: lx + 4, cy: mid, r: 4, ...ink }));
            else
                out.append(svgEl('rect', { x: lx, y: mid - 1, width: 16, height: 2, rx: 1, ...ink }));
            lines.forEach((line, k) => {
                out.append(svgText(line, { x: lx + keyWidth + LEGEND_KEY_GAP, y: mid + k * lineHeight,
                    'dominant-baseline': 'central', ...paint('fill', legendStyle.color) }));
            });
            row += lines.length - 1;
            lx = lines.length > 1 ? width : lx + itemWidth + LEGEND_ITEM_GAP;
        }
        top += legendItems.length ? (row + 1) * lineHeight + parseFloat(legendStyle.marginBottom) : 0;
        const height = Math.ceil(top + H);
        out.setAttribute('height', height);
        out.setAttribute('viewBox', `0 0 ${width} ${height}`);

        const plotG = svgEl('g', { transform: `translate(0,${top})` });
        out.append(plotG);
        const grid = gGrid.node().cloneNode(true);
        inlineStyles(gGrid.node(), grid);
        plotG.append(grid);
        const hidden = model.hidden ?? new Set();
        if (!hidden.has('data')) {
            const points = svgEl('g', { ...paint('fill', colors.muted, POINT_ALPHA), 'clip-path': `url(#${clipId})` });
            const r = pointRadius(model.x.length);
            for (let i = 0; i < model.x.length; i++)
                points.append(svgEl('circle', { cx: round2(sx(model.x[i])), cy: round2(sy(model.y[i])), r }));
            plotG.append(points);
        }
        const shapes = boxShapes();
        if (shapes.length) {
            const boxG = svgEl('g', { 'clip-path': `url(#${clipId})` });
            for (const b of shapes) {
                boxG.append(svgEl('rect', { x: b.x + 0.5, y: b.y + 0.5, width: Math.max(0, b.w - 1), height: b.h,
                    ...paint('fill', b.fill, b.fillAlpha), ...paint('stroke', b.stroke, b.strokeAlpha),
                    'stroke-width': b.lineWidth }));
                if (b.tick) {
                    boxG.append(svgEl('line', { x1: b.x, x2: b.x + b.w, y1: b.tick.y, y2: b.tick.y,
                        ...paint('stroke', b.tick.color), 'stroke-width': b.tick.width }));
                }
            }
            plotG.append(boxG);
        }
        const skip = new Set([gHighlight.node(), cross.node(), overlay.node(), zoomBox.node(), hitX?.node(),
            hitY?.node(), gTargets?.node()]);
        for (const node of svg.node().children) {
            if (skip.has(node))
                continue;
            const copy = node.cloneNode(true);
            inlineStyles(node, copy);
            // clip-path definitions go first, as on the page
            if (node.tagName === 'clipPath')
                plotG.prepend(copy);
            else
                plotG.append(copy);
        }
        return { text: new XMLSerializer().serializeToString(out), width, height };
    }

    function highlight(interval) {
        if (!interval || !model) {
            gHighlight.attr('visibility', 'hidden');
            return;
        }
        const x0 = sx(model.edges[interval.lo]);
        const x1 = sx(model.edges[interval.hi + 1]);
        gHighlight.attr('visibility', 'visible')
            .attr('x', x0).attr('width', Math.max(1, x1 - x0))
            .attr('y', M.top).attr('height', H - M.top - M.bottom);
    }

    // Index into a series given at its own abscissae xs (which include every data x) for observation i; with no
    // xs the series is at the data x.
    function atX(xs, i) {
        return xs ? d3.bisectLeft(xs, model.x[i]) : i;
    }

    overlay.on('pointermove', event => {
        // a knob dragged without capture (from a mousedown alone) passes over the plot: no crosshair then
        if (!model || drag || knobDrag)
            return;
        const [px] = d3.pointer(event);
        const i = cellIndex(model.edges, sx.invert(px));
        const cx = sx(model.x[i]);
        cross.attr('visibility', 'visible');
        cross.select('line').attr('x1', cx).attr('x2', cx);
        crossDot.attr('cx', cx).attr('cy', sy(model.y[i]));
        const colors = themeColors();
        const rows = [[fmt(model.y[i]), 'y', colors.muted]];
        if (model.f)
            rows.push([fmt(model.f[i]), 'true f', colors['series-2']]);
        for (const fit of [...model.fits].reverse())
            rows.push([fmt(fit.g[atX(fit.x, i)]), fit.label, cssColor(fit.colorVar)]);
        if (model.band) {
            const b = model.band;
            const k = atX(b.x, i);
            const show = v => (v === Infinity ? '+∞' : v === -Infinity ? '−∞' : fmt(v));
            rows.push([`[${show(b.lb[k])}, ${show(b.ub[k])}]`, b.lb[k] > b.ub[k] ? 'band (empty here)' : 'band']);
            if (model.exact)
                rows.push([`[${show(model.exact.lb[i])}, ${show(model.exact.ub[i])}]`, 'exact LP bounds']);
        }
        const reps = model.replicates;
        if (reps && !(model.hidden ?? new Set()).has('replicates')) {
            const G = reps.x.length;
            const k = atX(reps.x, i);
            let lo = Infinity;
            let hi = -Infinity;
            for (let b = 0; b < reps.count; b++) {
                lo = Math.min(lo, reps.curves[b * G + k]);
                hi = Math.max(hi, reps.curves[b * G + k]);
            }
            rows.push([`[${fmt(lo)}, ${fmt(hi)}]`, `${reps.count} bootstrap refits (least, greatest)`]);
        }
        if (boxSpec && boxSpec.levels.length === 1) {
            const b = boxSpec.levels[0].boxes;
            const k = d3.bisectRight(b.lo, i) - 1;
            if (k >= 0 && i <= b.hi[k]) {
                const len = b.hi[k] - b.lo[k] + 1;
                rows.push([`${fmt(b.gMean[k])} in [${fmt(b.yMean[k] - b.half[k])}, ${fmt(b.yMean[k] + b.half[k])}]`,
                    `fit mean over its Aₙ box (#${b.lo[k] + 1}–${b.hi[k] + 1}, |I| = ${len})`]);
            }
        }
        const ext = model.extremes.find(e => e.start <= i && i <= e.end);
        const notes = [];
        if (ext) {
            notes.push(`In a local ${ext.type === 'max' ? 'maximum' : 'minimum'} plateau: #${ext.start + 1}–${ext.end + 1}, `
                + `x ∈ [${fmt(model.x[ext.start])}, ${fmt(model.x[ext.end])}]`);
        }
        for (const p of model.markers?.points ?? []) {
            if (cellIndex(model.edges, p.x) === i)
                notes.push(`A ${model.markers.label} of the fit at x = ${fmt(p.x)}.`);
        }
        const primaryBreaks = model.fits.find(fit => fit.primary)?.breakAfter ?? [];
        for (const b of primaryBreaks) {
            if (b === i || b + 1 === i)
                notes.push(`The fit jumps somewhere between x = ${fmt(model.x[b])} and ${fmt(model.x[b + 1])} (a break).`);
        }
        const note = notes.length ? notes.join(' ') : undefined;
        showTooltip(event.pageX, event.pageY, `x = ${fmt(model.x[i])}  (#${i + 1})`, rows, note);
    });
    overlay.on('pointerleave', () => {
        cross.attr('visibility', 'hidden');
        hideTooltip();
    });

    if (interactive)
        attachViewControls();

    /**
     * Pan, zoom and resize, by the conventions of map and plotting libraries: drag pans, shift-drag zooms to a box,
     * double-click resets. A plain wheel over the plot still scrolls the page (a chart that captures it traps the
     * reader mid-page), so the plot zooms only to a pinch or ctrl/⌘-wheel; over an axis, where nothing else wants
     * the wheel, a plain wheel zooms that axis alone, as a drag there pans it alone. Touch keeps scrolling the page.
     */
    function attachViewControls() {
        const schedule = () => {
            if (!frame) {
                frame = requestAnimationFrame(() => {
                    frame = 0;
                    if (model)
                        draw();
                });
            }
        };
        // `whole` is what the widest view is measured from, where it is more than the full range: the y range
        // with all of the band
        const clampSpan = (domain, full, whole = full) => {
            const fullSpan = full[1] - full[0];
            const span = domain[1] - domain[0];
            const target = Math.min(MAX_SPAN * (whole[1] - whole[0]), Math.max(MIN_SPAN * fullSpan, span));
            if (target === span)
                return domain;
            const mid = (domain[0] + domain[1]) / 2;
            return [mid - target / 2, mid + target / 2];
        };
        // the domain scaled by s about the data value under pixel p
        const zoomAbout = (scale, p, s, full, whole = full) => {
            const c = scale.invert(p);
            const [a, b] = scale.domain();
            return clampSpan([c + (a - c) * s, c + (b - c) * s], full, whole);
        };
        const setView = next => {
            view = next;
            hideTooltip();
            cross.attr('visibility', 'hidden');
            schedule();
        };
        cutButton.on('click', () => setView({ x: view.x, y: d3.scaleLinear().domain(wholeY).nice().domain() }));

        const onWheel = (event, axes) => {
            if (!model || (axes === 'xy' && !(event.ctrlKey || event.metaKey)))
                return;
            event.preventDefault();
            const unit = event.deltaMode === 1 ? LINE_PX : event.deltaMode === 2 ? PAGE_PX : 1;
            const s = Math.exp(event.deltaY * unit * WHEEL_RATE * (event.ctrlKey ? PINCH_GAIN : 1));
            const [px, py] = d3.pointer(event, svg.node());
            setView({
                x: axes.includes('x') ? zoomAbout(sx, px, s, fullX) : view.x,
                y: axes.includes('y') ? zoomAbout(sy, py, s, fullY, wholeY) : view.y,
            });
        };

        // a pointerdown, or a mousedown alone (Safari, after a native menu; see followMouse), which a pointerdown
        // that is let through would have suppressed
        const onDown = (event, axes) => {
            const mouseOnly = !('pointerId' in event);
            if (!model || event.button !== 0 || event.pointerType === 'touch' || (mouseOnly && drag))
                return;
            event.preventDefault();
            if (mouseOnly)
                followMouse(onMove, onUp);
            else
                event.currentTarget.setPointerCapture(event.pointerId);
            const [px, py] = d3.pointer(event, svg.node());
            drag = { axes, box: axes === 'xy' && event.shiftKey, px, py, sx: sx.copy(), sy: sy.copy(),
                target: event.currentTarget };
            d3.select(drag.target).classed('dragging', true);
            hideTooltip();
            cross.attr('visibility', 'hidden');
        };
        const onMove = event => {
            if (!drag)
                return;
            const [px, py] = d3.pointer(event, svg.node());
            if (drag.box) {
                const [x0, x1] = [drag.px, px].sort((a, b) => a - b);
                const [y0, y1] = [drag.py, py].sort((a, b) => a - b);
                zoomBox.attr('visibility', 'visible')
                    .attr('x', x0).attr('width', x1 - x0).attr('y', y0).attr('height', y1 - y0);
                return;
            }
            const shift = (scale, from, to) => {
                const d = scale.invert(from) - scale.invert(to);
                return scale.domain().map(v => v + d);
            };
            setView({
                x: drag.axes.includes('x') && px !== drag.px ? shift(drag.sx, drag.px, px) : view.x,
                y: drag.axes.includes('y') && py !== drag.py ? shift(drag.sy, drag.py, py) : view.y,
            });
        };
        const onUp = event => {
            if (!drag)
                return;
            const d = drag;
            drag = null;
            d3.select(d.target).classed('dragging', false);
            if (!d.box)
                return;
            zoomBox.attr('visibility', 'hidden');
            const [px, py] = d3.pointer(event, svg.node());
            const span = (scale, a, b) => clampSpan([scale.invert(a), scale.invert(b)].sort((u, v) => u - v),
                scale === d.sx ? fullX : fullY, scale === d.sx ? fullX : wholeY);
            setView({
                x: Math.abs(px - d.px) >= MIN_BOX ? span(d.sx, d.px, px) : view.x,
                y: Math.abs(py - d.py) >= MIN_BOX ? span(d.sy, d.py, py) : view.y,
            });
        };
        for (const [el, axes] of [[overlay, 'xy'], [hitX, 'x'], [hitY, 'y']]) {
            el.node().addEventListener('wheel', event => onWheel(event, axes), { passive: false });
            el.on('pointerdown', event => onDown(event, axes))
                .on('mousedown', event => onDown(event, axes))
                .on('pointermove.view', onMove)
                .on('pointerup', onUp)
                .on('pointercancel', onUp)
                .on('dblclick', () => setView({ x: axes === 'y' ? view.x : null, y: axes === 'x' ? view.y : null }));
        }
        resetButton.on('click', () => setView({ x: null, y: null }));

        // the grip below the plot sets its height; the choice is kept in this browser
        const grip = d3.select(container).select('.resize-grip');
        let resize = null;
        const gripMove = event => {
            if (!resize)
                return;
            H = Math.round(Math.min(MAX_HEIGHT, Math.max(MIN_HEIGHT, resize.h + event.clientY - resize.y)));
            schedule();
        };
        const gripUp = () => {
            if (!resize)
                return;
            resize = null;
            grip.classed('dragging', false);
            storeHeight(H);
        };
        // a pointerdown, or a mousedown alone (Safari, after a native menu; see followMouse)
        const gripDown = event => {
            const mouseOnly = !('pointerId' in event);
            if (event.button !== 0 || (mouseOnly && resize))
                return;
            event.preventDefault();
            if (mouseOnly)
                followMouse(gripMove, gripUp);
            else
                grip.node().setPointerCapture(event.pointerId);
            resize = { y: event.clientY, h: H };
            grip.classed('dragging', true);
        };
        grip.on('pointerdown', gripDown)
            .on('mousedown', gripDown)
            .on('pointermove', gripMove)
            .on('pointerup pointercancel', gripUp)
            .on('dblclick', () => {
                H = HEIGHT;
                storeHeight(null);
                schedule();
            });
    }

    // Redraw when the container's width changes by itself, not only on a window resize: a gallery going from two
    // panes across to three (or back) narrows every pane, and the panes whose fit is kept are not rendered again.
    // A hidden container (width 0) waits until it is shown, and a change of height alone (the legend wrapping) or
    // a width already drawn does nothing.
    new ResizeObserver(() => {
        const w = container.clientWidth;
        if (model && w > 0 && w !== width)
            draw();
    }).observe(container);

    return { render, highlight, setBoxes, setTargets, toSvg, legendItems: () => legendItems,
        // the band's y range where the y axis as drawn leaves part of it out, else null (a gallery pane says so)
        bandBeyond: () => (model && !(model.hidden ?? new Set()).has('band') && cutsBand(sy.domain(), bandY)
            ? bandY : null) };
}

function sameValues(a, b) {
    if (a === b)
        return true;
    if (a.length !== b.length)
        return false;
    for (let i = 0; i < a.length; i++) {
        if (a[i] !== b[i])
            return false;
    }
    return true;
}

// The viewer's chosen plot height, a convenience kept in this browser only; storage can be missing or blocked.
function storedHeight() {
    try {
        const h = Number(localStorage.getItem(HEIGHT_KEY));
        return h >= MIN_HEIGHT && h <= MAX_HEIGHT ? h : HEIGHT;
    }
    catch {
        return HEIGHT;
    }
}

function storeHeight(h) {
    try {
        if (h === null)
            localStorage.removeItem(HEIGHT_KEY);
        else
            localStorage.setItem(HEIGHT_KEY, String(h));
    }
    catch {
        // the height is still used for this visit
    }
}

/**
 * Legend items (as a chart's legendItems) drawn into a container: a key and a label each.
 *
 * @param {HTMLElement} container
 * @param {{label: string, color: string, dot?: boolean, box?: boolean, glyph?: string}[]} items
 */
export function drawLegend(container, items) {
    d3.select(container).selectAll('span.item').data(items, d => d.label).join(enter => {
        const s = enter.append('span').attr('class', 'item');
        s.append('span').attr('class', 'key');
        s.append('span').attr('class', 'label');
        return s;
    })
        .call(s => s.select('.key')
            .classed('box', d => Boolean(d.box))
            .classed('dot', d => Boolean(d.dot))
            .classed('glyph', d => Boolean(d.glyph))
            .text(d => d.glyph ?? '')
            .style('background', d => (d.glyph ? 'none' : d.color))
            .style('color', d => d.color))
        .call(s => s.select('.label').text(d => d.label));
}

/** Point radius for n points, px: smaller when dense. */
function pointRadius(n) {
    return n > 2000 ? 1.5 : n > 500 ? 2 : 2.5;
}

function round2(v) {
    return Math.round(v * 100) / 100;
}

function svgEl(tag, attrs = {}) {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs))
        node.setAttribute(k, v);
    return node;
}

/** Text broken at spaces into lines at most `room` wide by measure (a single longer word keeps its own line). */
function wrapWords(text, room, measure) {
    const lines = [];
    let line = '';
    for (const word of text.split(' ')) {
        const next = line ? `${line} ${word}` : word;
        if (line && measure(next) > room) {
            lines.push(line);
            line = word;
        }
        else {
            line = next;
        }
    }
    lines.push(line);
    return lines;
}

function svgText(text, attrs) {
    const node = svgEl('text', attrs);
    node.textContent = text;
    return node;
}

/**
 * A fill or stroke as SVG 1.1 attributes: rgba() split into its color and an opacity (times alpha), which
 * editors that read only SVG 1.1 paint (Illustrator, Inkscape's older releases) understand.
 */
function paint(prop, color, alpha = 1) {
    const m = /^rgba\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)[,\s/]+([\d.]+)\s*\)$/.exec(color);
    if (m)
        return { [prop]: `rgb(${m[1]}, ${m[2]}, ${m[3]})`, [`${prop}-opacity`]: Number(m[4]) * alpha };
    return alpha === 1 ? { [prop]: color } : { [prop]: color, [`${prop}-opacity`]: alpha };
}

// Copy each element's computed paint and stroke styles onto its clone (same tree shape) as attributes.
function inlineStyles(orig, copy) {
    const cs = getComputedStyle(orig);
    for (const prop of PAINT_PROPS) {
        const value = cs.getPropertyValue(prop);
        if (!value)
            continue;
        const attrs = paint(prop, value, Number(cs.getPropertyValue(`${prop}-opacity`) || 1));
        for (const [k, v] of Object.entries(attrs))
            copy.setAttribute(k, v);
    }
    for (const prop of STYLE_PROPS) {
        const value = cs.getPropertyValue(prop);
        if (value && !(prop === 'opacity' && value === '1') && !(prop === 'stroke-dasharray' && value === 'none'))
            copy.setAttribute(prop, value);
    }
    copy.removeAttribute('class');
    for (let i = 0; i < orig.children.length; i++)
        inlineStyles(orig.children[i], copy.children[i]);
}
