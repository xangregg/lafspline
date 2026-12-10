// The y range the main chart starts from: all of the observations, the true f, the fits and the anchors, and of
// the confidence band as much as lies near them. Where x is sparse a band can be many times as tall as the data
// (the ozone readings by wind speed: 6.8 times), and an axis that covered it whole left the data and the fit in
// a strip in the middle. The band is not changed, only how much of it the axis shows before the viewer zooms:
// the chart says when it is cut, and zooming out shows the rest. No DOM and no d3, so that Node tests it.

// How far the band may stretch the y axis beyond the range of everything else, on each side, as a share of that
// range: at 0.2 the observations and the fits fill at least 71% of the range returned (1/1.4). The chart then
// rounds the range out to its ticks, so on its axis they can fill less (the ozone readings: 64% of −40 to 220).
// 0.5 was tried first: it left those readings 42% of −100 to 300.
export const REGION_REACH = 0.2;

/**
 * The y range to draw: the range of everything but the band, widened to the band's on each side by at most
 * `reach` times its own length. Each side is limited by itself, so the range moves steadily as a band widens and
 * stops at the limit. A core range of no length (every value the same) has nothing to measure the band against
 * and takes the band whole.
 *
 * @param {[number, number]} core  the range of the observations, the true f, the fits and the anchors; finite
 * @param {[number, number]|null} band  the range of the band's finite edges, or null without a band
 * @param {number} [reach]  the share of core's length the band may add on each side, at least 0
 * @returns {[number, number]}  covers core; covers band where band is within the limit
 */
export function limitedRange(core, band, reach = REGION_REACH) {
    const [lo, hi] = core;
    if (!band)
        return [lo, hi];
    const room = hi > lo ? reach * (hi - lo) : Infinity;
    return [Math.min(lo, Math.max(band[0], lo - room)), Math.max(hi, Math.min(band[1], hi + room))];
}

/**
 * Whether a y range leaves part of the band out.
 *
 * @param {[number, number]} range
 * @param {[number, number]|null} band
 * @returns {boolean}
 */
export function cutsBand(range, band) {
    return Boolean(band) && (band[0] < range[0] || band[1] > range[1]);
}
