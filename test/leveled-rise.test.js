// The number under leveled differences' "leveling, by" knob (src/ui/controls.js leveledRise): the rise across the
// x range below which a steady trend is leveled whole, against what the fitter does with such a trend.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitLeveled, scaleAmbition } from '../src/core/fit.js';
import { leveledRise } from '../src/ui/controls.js';

const G = 401; // check-grid points on [0, 1]
const EPSILON = 0.01;

/** The share of a line's rise that the fit keeps, in a region too wide to hold it (κ = 0, half-width 1). */
function keptShare(rise, st, fitScale) {
    const grid = Float64Array.from({ length: G }, (_, j) => j / (G - 1));
    const spec = { grid, c: grid.map(v => rise * (v - 0.5)), h: new Float64Array(G).fill(1), xl: 0, xr: 1, nseg: 40,
        deg: 3, kappa: 0, epsilon: EPSILON, lambda1: 0, lambda2: 0,
        leveling: { amount: st.leveling, span: st.levelSpan, spanTo: st.levelSpanTo } };
    const fit = fitLeveled(spec, { ambition: scaleAmbition(fitScale, EPSILON) });
    return (fit.g[G - 1] - fit.g[0]) / rise;
}

test('leveling: the rise the knob says is leveled whole is the fitter\'s, with one span length and with several', () => {
    // 12·span·(1 − span)·M, and with several lengths 12·(1 − span)·M times their mean
    assert.ok(Math.abs(leveledRise({ leveling: 0.25, levelSpan: 0.1, levelSpanTo: 0 }) - 0.27) < 1e-12);
    assert.ok(Math.abs(leveledRise({ leveling: 0.5, levelSpan: 0.2, levelSpanTo: 0.2 }) - 0.96) < 1e-12);
    assert.ok(Math.abs(leveledRise({ leveling: 0.25, levelSpan: 0.1, levelSpanTo: 0.25 }) - 0.4725) < 1e-12);
    assert.equal(leveledRise({ leveling: 0, levelSpan: 0.1, levelSpanTo: 0 }), 0);
    // a sharp edge with spans of 20% and with several lengths: a line just below it keeps under 2% of its rise,
    // one a quarter above it keeps 15% to 25% (measured 0.19 to 0.21)
    for (const [st, fitScale] of [[{ leveling: 0.5, levelSpan: 0.2, levelSpanTo: 0 }, 0.25],
        [{ leveling: 0.25, levelSpan: 0.1, levelSpanTo: 0.25 }, 0.13],
        [{ leveling: 0.5, levelSpan: 0.2, levelSpanTo: 0.4 }, 0.25]]) {
        const rise = leveledRise(st);
        const below = keptShare(0.95 * rise, st, fitScale);
        const above = keptShare(1.25 * rise, st, fitScale);
        assert.ok(below >= 0 && below < 0.02, `kept ${below} just below, span ${st.levelSpan} to ${st.levelSpanTo}`);
        assert.ok(above > 0.15 && above < 0.25, `kept ${above} above, span ${st.levelSpan} to ${st.levelSpanTo}`);
    }
    // a soft edge at the app's defaults (spans of 10%, a feature scale of 13%), as the Fit panel's tip says: half
    // of that rise is leveled, about a tenth of it is left just below, and twice it keeps about 40% (the same
    // shares at the leveling of 0.25 the defaults had until 2026-12-12: they scale with it)
    const defaults = { leveling: 0.2, levelSpan: 0.1, levelSpanTo: 0 };
    const rise = leveledRise(defaults);
    assert.ok(keptShare(0.5 * rise, defaults, 0.13) < 0.01);
    assert.ok(Math.abs(keptShare(0.95 * rise, defaults, 0.13) - 0.10) < 0.02);
    assert.ok(Math.abs(keptShare(2 * rise, defaults, 0.13) - 0.40) < 0.02);
});
