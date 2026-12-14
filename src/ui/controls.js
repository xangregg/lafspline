// Control panel: data source (examples, simulated signals, pasted or dropped CSV), the phase-1 region's settings and
// the phase-2 fit's knobs, in the order they act. Explanations sit behind ⓘ icons (info.js) to keep the panel
// compact; text that depends on the data (the λ GCV chose, a*) is updated in them by sync. Patterned on the controls
// of the project the copied modules came from (VENDORED.md; el, field, debounce are the same helpers). Emits partial
// state patches.

import { SIGNALS, readsSigma, startSeed } from '../core/signals.js';
import { LOG_LAMBDA_RANGE } from '../core/pspline.js';
import { lambdaSourceName, MIN_POINTS_PER_PERIOD } from '../core/thumb.js';
import { makeAnchors, anchorTuples } from '../core/anchors.js';
import {
    MAX_N, MAX_SEGMENTS, LOG_KAPPA_RANGE, EPSILON_RANGE, AN_MAX_SEGMENTS, TAU_RANGE,
    BEND_LENGTH_RANGE, FLAT_WIDTH_RANGE, SHAPE_COST_RANGE, POWER_RANGE, FEATURE_SCALE_START, BOOT_REGIONS,
    DATA_WEIGHT_RANGE, LEVELING_RANGE, LEVEL_SPAN_RANGE, LEVEL_SPAN_TO_RANGE, STRAIGHTENING_RANGE, STRAIGHT_SPAN_RANGE,
    STRAIGHT_TOLERANCE_RANGE, PIECE_FLAT_RANGE, PIECE_LENGTH_RANGE,
} from './urlstate.js';
import { fmtExp } from './format.js';
import { infoIcon, setInfo } from './info.js';
import { sourcePicker } from './picker.js';
import { adaptiveSteps, nextValue, DECADE_STEPS } from './stepping.js';

const DEBOUNCE = 300; // ms for typed input
const USER = 'user';
const SOURCE_MODES = [['example', 'Example'], ['file', 'File'], ['text', 'Text']];
const SPREADSHEET_FILE = /\.(xlsx|xlsm|xls|ods|numbers)$/i; // workbooks, which only their own apps read

// The Data section's choice between File and Text, and the file's name, outlive a rebuild of the controls (undo,
// reset, a link): the state says only that the data are the user's, not how they arrived.
let userMode = 'text';
let fileLabel = '';
let fileNote = ''; // why the last file dropped or opened was not read
let lastExample = null; // the source Example goes back to
const AMBITION_STEP = 0.1; // decades
const FLAT_STEP = 0.05;
const BEND_LENGTH_STEP = 0.005; // fraction of the x range
const POWER_STEP = 0.05; // the power penalty's q
// leveled differences: the fit's feature scale on its slider (a link may hold more: urlstate.js FIT_SCALE_RANGE),
// and the leveling's spans
const FIT_SCALE_SLIDER = [0.05, 1]; // share of the x range
const FIT_SCALE_STEP = 0.01;
const LEVEL_SPAN_STEP = 0.01; // share of the x range
// a steady trend is leveled whole where it rises less than this × span × (1 − span) × the leveling across the x
// range, in median half-widths (fit.js fitLeveled)
const LEVEL_RISE_FACTOR = 12;
const LOG_LAMBDA_STEP = 0.1; // natural log units on the given-λ slider
const FEATURE_SCALE_STEP = 0.01; // share of the x range on the feature-scale slider
const AN_SHARE_STEP = 0.01; // share of the x range on Aₙ's shortest-interval slider
// Coverage α on its slider. The top stops short of 1: at α = 1 every region takes the largest of its Monte Carlo
// draws, which is no 100% region. A link may still hold up to 0.999 (urlstate.js).
const ALPHA_SLIDER = [0.5, 0.99];
const ALPHA_STEP = 0.01;
// ε's spinner steps by EPSILON_FINE below EPSILON_COARSE_FROM and by EPSILON_COARSE from there up
const EPSILON_FINE = 0.01;
const EPSILON_COARSE = 0.1;
const EPSILON_COARSE_FROM = 0.1;
const EPSILON_STEPS = Object.freeze([[EPSILON_COARSE_FROM, EPSILON_FINE], [Infinity, EPSILON_COARSE]]);
const FEATURE_SCALE_MIN = 0.02; // the slider's low end: finer than a few knot spacings the basis cannot follow
// The sliders span less than a link may hold (urlstate.js AMBITION_RANGE, FEATURE_SCALE_RANGE, AN_SHARE_RANGE), for
// finer steps where the useful values are; a value beyond the span shows its thumb at the nearer end, and its own
// value beside it.
const AMBITION_SLIDER = [-6, 1]; // decades of a/a*
const RATIO_SLIDER = [-5, 3]; // log₁₀ a/ε
const DECADES_SAME = 0.05; // decades: closer to a* than this reads as at a*
const FEATURE_SCALE_MAX = 0.4; // share of the x range
const AN_SHARE_MAX = 0.3; // share of the x range
const UNDERSMOOTH_OPTIONS = [
    [1, 'none: λ as chosen'],
    [1 / 4, 'λ × 1/4 (default)'],
    [1 / 16, 'λ × 1/16'],
    [1 / 64, 'λ × 1/64'],
];
const LAMBDA_OPTIONS = [
    ['gcv', 'chosen by GCV'],
    ['aic', 'chosen by AIC'],
    ['silverman', 'Silverman\'s rule (x spread)'],
    ['rot', 'Fan & Gijbels\' rule of thumb'],
    ['scale', 'by feature scale'],
    ['given', 'given (slider)'],
];
const COVARIANCE_OPTIONS = [
    ['bayes', 'Bayesian (covers smooth f)'],
    ['sandwich', 'sandwich (covers E f̂)'],
];
const DIFF_OPTIONS = [[1, '1: toward flat'], [2, '2: toward straight'], [3, '3: toward quadratic']];
const REGION_OPTIONS = [
    ['band', 'P-spline band'],
    ['boot', 'bootstrap band'],
    ['bootPct', 'pointwise percentile band (for comparison)'],
    ['bootCap', 'bootstrap band capped at the refits (for comparison)'],
    ['An', 'Aₙ (multiresolution)'],
];
const WEIGHT_OPTIONS = [
    ['matched', 'like resampled counts'],
    ['dirichlet', 'Dirichlet'],
];
const FAMILY_OPTIONS = [
    ['blocks', 'blocks (the paper\'s, lengths doubling)'],
    ['quarter', 'overlapping, ¼-width steps'],
    ['every', 'overlapping, every position'],
    ['all', 'all intervals (small n)'],
];
const BOX_OPTIONS = [
    ['tightest', 'the level of the tightest box'],
    ['all', 'all levels (outlines)'],
    ['off', 'none'],
];
const AMBITION_FROM_OPTIONS = [
    ['ratio', 'a/ε (against the center pull)'],
    ['star', 'decades from a*'],
];
const PENALTY_OPTIONS = [
    ['quadratic', 'squared differences'],
    ['sparse', 'number of bends or steps'],
    ['shaped', 'shaped bends'],
    ['power', '|second differences|^q'],
    ['leveled', 'leveled differences'],
    ['pieces', 'flat and sloped pieces'],
];

const TIPS = {
    source: 'Where the data come from:\n'
        + '- **Example**: bundled data sets, simulated signals (a curve with Gaussian noise added, or 1 or 0 '
        + 'drawn with the curve as the probability of 1; the last eleven with unevenly spaced x or noise that '
        + 'changes along x, one of them counts with the curve as their mean and five of them stand-ins for data '
        + 'sets that cannot be shared), and data sets kept on '
        + 'this machine (localdata/, listed only when served locally). The button opens them as a grid of '
        + 'thumbnails, each the observations and the fit at the default settings: click one, or type to filter '
        + 'and use the arrow keys and Enter.\n'
        + '- **File**: a CSV or TSV file from this computer.\n'
        + '- **Text**: CSV or TSV typed or pasted, or cells copied from a spreadsheet (tab-separated).\n'
        + 'A file or text dropped anywhere on this area is read as well.',
    n: 'Number of observations, evenly spaced from 0 to 1 with both ends, or across the signal\'s own x range. '
        + 'The x range is the same at every n. Other signals '
        + 'draw their x instead, most of them at low x or at the middle, or none in a gap; the note under Data '
        + 'in the readouts has the formula. A stand-in keeps its x range at any n.',
    sigma: 'Standard deviation of the Gaussian noise added to the signal. A signal that draws 1 or 0, or '
        + 'counts, or has a recipe of its own (the stand-ins) has none. '
        + 'Where a signal\'s noise changes along x, this is its sd where the signal\'s own multiplier is 1, and '
        + 'the note under Data has the multiplier.',
    seed: 'Seed of the simulated data: the same seed gives the same noise, and the same x where a signal '
        + 'draws them.',
    xCol: 'The column for x; (row number) uses the order of the rows.',
    yCol: 'The column for y.',
    regionHead: 'Phase 1: a confidence region for f, from the data alone. The fit (phase 2) must stay inside it.',
    region: 'The region the fit must stay inside:\n'
        + '- **P-spline band**: a simultaneous band around a P-spline fit, which covers f if f is smooth.\n'
        + '- **Bootstrap band**: around the same fit, from refits with random fractional weights on the observations, '
        + 'so it can be asymmetric and wider where the noise is; it covers the smoothed f.\n'
        + '- **Pointwise percentile band** (for comparison): at each x, the central 95% of the same refits. It is '
        + 'the usual quick bootstrap band, but it holds at each x separately, not for the whole curve: in '
        + 'simulations the whole smoothed f was inside it in only 0–11.5% of samples (and even point by point in '
        + '84–94%), so a fit kept inside it is held far too tightly. About half as wide as the bootstrap band.\n'
        + '- **Bootstrap band capped at the refits** (for comparison): the bootstrap band, with each edge pulled in '
        + 'to the lowest or highest refit at that x, so it is never wider than any refit reaches. It still holds '
        + 'every refit the band holds, but the refits spread less than the fit truly varies (the bootstrap band '
        + 'corrects for this by studentizing them), most of all across gaps in x, so in simulations it covered the '
        + 'smoothed f in only 5–90% of samples, against 92.5–98% for the band.\n'
        + '- **Aₙ** (Davies, Kovac & Meise 2009): bounds on the sums of the residuals over intervals of the '
        + 'observations, assuming nothing about the smoothness of f.',
    alphaBand: 'The probability that the band contains f at every point of the check grid at once (the data x and '
        + '4 points per segment), by Monte Carlo with B = 1000.',
    alphaBoot: 'The probability that the band contains the smoothed f at every point of the check grid at once (the '
        + 'data x and 4 points per segment), by the bootstrap with B = 2000 replicates (1000 above 1000 '
        + 'observations).',
    alphaPct: 'The share of the refits inside the band at each point of the check grid separately (not at every '
        + 'point at once, as for the bootstrap band), from B = 2000 refits (1000 above 1000 observations).',
    alphaCap: 'The coverage the bootstrap band is built for, before its edges are capped at the refits; capped, it '
        + 'covers less (see region).',
    weights: 'Every observation gets a positive weight in each replicate, and the weights sum to n.\n'
        + '- **Like resampled counts**: the same mean, variance and skewness (about a fifth of the weights are below '
        + '0.1, as a count is 0 with probability 0.37); it held its coverage best in simulations.\n'
        + '- **Dirichlet**: the Bayesian bootstrap of Rubin (1981), or fractional-random-weight bootstrap; its weights '
        + 'are twice as skewed as counts. With skewed noise its band\'s asymmetry came nearer the truth, but its '
        + 'coverage was lower.',
    alphaAn: 'τ is calibrated by Monte Carlo so that Aₙ contains f with this probability.',
    family: 'The intervals of observations Aₙ checks:\n'
        + '- **Blocks**: the paper\'s, of lengths 1, 2, 4, … in fixed positions.\n'
        + '- **Overlapping**: windows of each length shifted by ¼ of the length or by one observation, which catch '
        + 'runs of residuals that straddle block edges.\n'
        + '- **All**: every interval (at most 300 distinct x).\n'
        + 'Denser families need a larger τ for the same coverage.',
    anShare: 'Every interval Aₙ checks spans at least this share of the x range (an interval spans from midway to '
        + 'the previous x to midway to the next, so where x is sparse a lone observation can be enough). Of the '
        + 'paper\'s blocks, those that span enough stay as they are; runs of shorter blocks are merged with each other '
        + 'into parts about equally wide, and a run too short even then is widened over its neighbors. So Aₙ answers '
        + 'only to features at least this wide, much as the band\'s feature scale does. 8% by default; "all" keeps '
        + 'every interval as it is, the paper\'s family.\n'
        + 'With fewer intervals a calibrated τ is smaller, so the wide intervals are tighter. In simulations, 5% held '
        + 'f about as often as every interval did under Gaussian noise (92.8–99.3%) and more often under skewed or '
        + 'uneven noise (16–56% at n = 500, against 0–2.5%), where single observations fall outside the Gaussian '
        + 'tail.',
    calibrate: 'Choose τ by simulating Aₙ\'s multiscale statistic on pure noise for this n, design and intervals, '
        + 'so that the coverage is α. Otherwise τ is given.',
    tau: 'Aₙ\'s threshold is c = σ̂·√(τ log n). The paper\'s default is 3; its coverage then depends on n and the '
        + 'intervals.',
    boxes: 'Each box spans an interval of observations, at the mean of y there ± c/√|I|; its tick is the fit\'s mean '
        + 'over the interval, which must lie inside.\n'
        + '- **Tightest**: the level of the interval with the largest ratio.\n'
        + '- **All levels**: every interval, as outlines.\n'
        + '- **None**: no boxes.',
    covariance: 'The covariance the band is built from:\n'
        + '- **Bayesian**: σ̂²(BᵀB + λDᵀD)⁻¹, which widens the band for the smoothing bias on average, so it covers '
        + 'a smooth f.\n'
        + '- **Sandwich**: the frequentist covariance, which covers only the smoother\'s mean E f̂.',
    lambda: 'The smoothing parameter of the band\'s P-spline: the weight on the squared differences of its '
        + 'coefficients. A larger λ gives a smoother fit and a narrower band.\n'
        + '- **GCV**: chosen by generalized cross-validation.\n'
        + '- **AIC**: chosen by Akaike\'s information criterion.\n'
        + '- **Silverman\'s rule**: the normal-reference kernel width 0.9·min(sd, IQR/1.34)·n^(−1/5) of x, from the '
        + 'spread of x and n alone; it knows nothing of y.\n'
        + '- **Fan & Gijbels\' rule of thumb**: the kernel width that would be best for local linear regression if '
        + 'f were the quartic fitted to the data, from that quartic\'s residual σ and curvature.\n'
        + '- **By feature scale**: the λ at which a sine whose period is the given share of the x range keeps half '
        + 'its amplitude: features longer than that are followed, shorter ones smoothed away. From x alone, so a '
        + 'scale means the same on every data set, except that a period must span at least '
        + `${MIN_POINTS_PER_PERIOD} observations; no undersmoothing.\n`
        + '- **Given**: set with the slider.\n'
        + 'The rules give a kernel width, and λ is the one whose P-spline has the same effective dimension as a '
        + 'Gaussian local linear smoother of that width. They are here for comparison: the bands\' coverage was '
        + 'simulated with GCV.',
    logLambda: `Natural log of λ, over the range GCV searches (${LOG_LAMBDA_RANGE[0]} to ${LOG_LAMBDA_RANGE[1]}).`,
    featureScale: 'The shortest features of interest, as a share of the x range: λ is set so that a sine of this '
        + 'period keeps half its amplitude in the band\'s P-spline. Smaller follows more detail, with a wider band. '
        + `It is raised to span at least ${MIN_POINTS_PER_PERIOD} observations (${MIN_POINTS_PER_PERIOD}/n of the `
        + 'range), since shorter waves are noise to the P-spline. Below about three knot spacings (7.5% with 40 '
        + 'segments) the basis cannot follow it.',
    undersmooth: 'Multiplies the chosen λ. A smaller λ follows bends more closely, so the band covers them too, at '
        + 'the cost of a wider band; with 1/4 or 1/16 the P-spline band contained smooth test signals in 94–98.5% of '
        + 'simulations.',
    diff: 'Order of the coefficient differences in the band\'s penalty: a large λ pulls the P-spline toward a '
        + 'polynomial of degree order − 1.\n'
        + '- **1**: toward a constant.\n'
        + '- **2**: toward a straight line.\n'
        + '- **3**: toward a quadratic.',
    nseg: 'Equal segments of the cubic B-spline basis, for the band and the fit. Empty: automatic, about half the '
        + 'number of distinct x, at most 40.',
    nsegAn: ` For Aₙ at most ${AN_MAX_SEGMENTS}: its long intervals make each solve dense.`,
    fitHead: 'Phase 2: a second P-spline, penalized severely for leaving the region, slightly for distance from its '
        + 'center, and for ambition: pressure toward straight (or flat) lines. Leveled differences can add the '
        + 'least squares of the observations themselves (data term ω).',
    penalty: 'What ambition penalizes:\n'
        + '- **Squared differences**: the fit gets straighter (or flatter) everywhere, smoothly.\n'
        + '- **Number of bends or steps**: every bend (or step) costs the same, whatever its size or direction, so '
        + 'the cheapest turn is one sharp corner: straight (or flat) pieces joined by short bends (or steps). By the '
        + 'adaptive ridge, which approximates the count.\n'
        + '- **Shaped bends**: the same count, plus three costs on the shape of the fit, each with its knob below. '
        + 'A bend pays for its sharpness, so a large turn (the top of a wave) spreads into a rounded bend while a '
        + 'small one stays short (bend length); each local maximum or minimum costs extra (per extremum), and so does '
        + 'each change of bending direction (per inflection), so the fit rises and levels off where the region lets '
        + 'it. With all three at 0 it is the number of bends.\n'
        + '- **|Second differences|^q**: their sizes to a power q between 0 and 2, toward straight (and toward flat '
        + 'with the first differences\' share).\n'
        + '- **Leveled differences** (the default): closest to an ordinary P-spline. Squared second differences '
        + 'again, their weight set by a feature scale, with a cost on the rise of every span of x that takes '
        + 'small rises out whole (leveling, by) and, if asked for, a least-squares term on the observations '
        + 'beside the pull to the region\'s center (data term ω). One convex problem; the fit is smooth, with no '
        + 'exactly straight pieces, and level only where the leveling takes a rise out.\n'
        + '- **Flat and sloped pieces**: not a spline but straight pieces joined end to end. A flat piece costs '
        + 'little, and less the longer it is; a sloped piece costs more, and more the longer it is, so a rise is '
        + 'a sharp step between flat stretches unless a long slope is cheaper than the steps the region would '
        + 'need. The region is hard: the fit never leaves it. By dynamic programming, exact over knots at the check '
        + 'grid\'s points and a fine ladder of levels (not over every level, so a flat piece that must fit a '
        + 'window narrower than a rung can be missed). A prototype: Aₙ and anchors are not taken.',
    pieceRatio: 'The ambition a over ε for flat and sloped pieces: a sloped piece costs at least a, against ε times '
        + 'the mean squared distance from the region\'s center in half-widths. Inside the region that mean is at '
        + 'most 1, so from about 1 up the pieces decide and the pull only breaks ties; below, the fit adds pieces '
        + 'to follow the center. It starts at 10^−1.6 (about 0.025), where a step the region does not force is '
        + 'taken once it brings that mean down by about 0.025. There is no a*: the region is hard.',
    pieceFlat: 'What a flat piece costs at length 0 (φ), in sloped pieces\' fixed costs: a flat piece of length L '
        + 'costs φ·ℓ/(ℓ + L), a sloped one 1 + L/ℓ, with L a share of the x range. 0: flat pieces are free.',
    pieceLength: 'The length ℓ, a share of the x range, by which pieces\' costs change: a flat piece this long '
        + 'costs half of what a short one does, and a sloped one twice its fixed cost. A slope across all of x costs '
        + '1 + 1/ℓ, so a small ℓ makes a long slope dear, and a trend becomes a staircase of sharp steps where the '
        + 'region allows; a large ℓ lets it stay one slope.',
    fitScale: 'The ambition of leveled differences, as the shortest features the fit keeps: a share of the x '
        + 'range, like the band\'s feature scale. The ambition is a = (ε + ω)·(T/2π)⁴, at which a sine of period T '
        + 'would be halved inside the region where its half-width is the median; shorter waves are smoothed away '
        + 'more, longer ones kept. The region still holds the fit, so a feature the region insists on stays '
        + 'whatever the scale, and past a* the fit leaves the region.',
    dataWeight: 'ω, the weight of the least squares of the observations, in the units of ε: ω = ε pulls the fit '
        + 'toward the observations as hard as ε pulls it toward the region\'s center where the half-width is the '
        + 'median. 0 by default: there is no data term, and the data enter through the region alone. '
        + 'With one, little ambition takes the fit toward the observations\' own B-spline regression, held by '
        + 'the region, not toward the center.',
    leveling: 'How much of the fit is leveled (0: none, and the penalty is the squared second differences '
        + 'alone). Turned up, slow drifts and wiggles go where the region leaves room, and more of the fit is '
        + 'level.\n'
        + 'Beside its bends the fit pays for the rise or fall of every span of x of the length below, wherever the '
        + 'span lies: for the rise itself, not its square. A small rise is then cheaper to take out whole than to '
        + 'keep, and a large one stays, a little reduced.\n'
        + 'The number is a distance in half-widths of the region (its median). A steady trend keeps its slope and '
        + 'has each of its two ends moved toward the other by up to about this much; one that rises less than '
        + 'about 12 × span × (1 − span) × this across the whole x range is leveled whole (with a longest span '
        + 'above the span, the mean of the two lengths in place of the first "span"); the last line here has that '
        + 'rise for the settings in use.\n'
        + 'This cost does not shrink with the feature scale: a large number holds the fit outside the region '
        + 'whatever the scale, and the panel then says so.',
    levelSpan: 'The length of the spans whose rise is charged, as a share of the x range: the scale of what is '
        + 'leveled. A level stretch is made of whole spans, so none is shorter than this, and a rise narrower '
        + 'than a span is widened toward a span\'s length where the region leaves room, so a short span keeps '
        + 'steps sharper.\n'
        + 'The span and the number above trade off: a longer span levels more at the same number (the rise '
        + 'leveled whole grows with span × (1 − span)), and a shorter span with a larger number levels about as '
        + 'much.',
    levelSpanTo: 'Spans of several lengths, if wanted. At or below the leveling span, the default: spans of '
        + 'that one length. Above it: spans of every length from the leveling span to this one (evenly spaced, '
        + 'at most 8 lengths, each counted alike), so that no one length marks the fit. The longer spans level '
        + 'more at the same number: the rise that is leveled whole grows with the mean of the two lengths, as '
        + 'the leveling\'s explanation shows.',
    straightening: 'How much of the fit is straightened (0: none; 0.15 by default). Turned up, wiggles and gentle '
        + 'curves go where the region leaves room, and more of the fit is exactly straight.\n'
        + 'The same idea as the leveling, on the bends in place of the rises: the fit pays for how much it turns '
        + 'within every span of x of the length below, wherever the span lies, for the turn itself, not its square. '
        + 'A small turn is then cheaper to take out whole than to keep. A straight line costs nothing, so unlike '
        + 'the leveling it does not move a steady trend\'s ends; a curve that bends one way keeps straight sides '
        + 'and gathers its bend between them, and a bend tighter than a span is widened.\n'
        + 'The number is in half-widths of the region: on a parabola held to stay one it is about how far the '
        + 'middle would move toward its chord. Without a tolerance, 0.05 and more widened tight bends (a step, '
        + 'the Nile\'s drop) more than it straightened lines; with one, 0.15 on spans of 20% did best on the '
        + 'targets. Like the leveling it does not shrink with the feature scale.',
    straightSpan: 'The length of the spans whose turn is charged, as a share of the x range. A straight stretch '
        + 'is made of whole spans, so none is shorter than this, and a bend tighter than a span is widened toward '
        + 'a span\'s length where the region leaves room, so a short span keeps bends sharper.',
    straightTolerance: 'Where a span\'s cost levels off, as its distance off a straight line in half-widths of the '
        + 'region (0: it does not; 0.1 by default). A span that is off straight by less than this is straightened as '
        + 'without it; one that is off by more costs about the same however much more, so a bend that cannot '
        + 'practically be made straight (a step, a sharp drop) is left to the other costs and not widened. The '
        + 'leveling off is smooth: at this distance the next bit costs about a third of what it does near '
        + 'straight, at three times it a twentieth. With it the fit is a minimum near the fit without the spans, '
        + 'not the only one.',
    q: 'The power on the size of each second difference:\n'
        + '- **2**: the squared differences.\n'
        + '- **1**: ℓ₁ trend filtering, straight pieces joined by kinks.\n'
        + '- **Toward 0**: the number of bends.\n'
        + 'A smaller q concentrates the turning into fewer, sharper bends; a larger one spreads it out. Below 1 the '
        + 'fit is a local optimum. With a share toward flat, the first differences get the same power: flat pieces '
        + 'and steps.',
    bendLength: 'How round shaped bends are: a bend curves so that it leaves its tangent line by one half-width of '
        + 'the region (its median) over this fraction of the x range. 0 gives the sharp bends of the plain count. A '
        + 'bend\'s width grows with how far it turns, and the region limits it. Rounding\'s cost levels off for a '
        + 'turn the region forces to be sharp, such as a spike narrower than this length, so such a turn does not '
        + 'dominate the fit.',
    extremumCost: 'Extra cost of each local maximum or minimum, in plain bends. The fit tries stretches forced '
        + 'monotone and keeps one when the whole cost falls, so a fit that can rise and level off inside the region '
        + 'does so instead of peaking and falling back. 0: extremes cost nothing extra.',
    inflectionCost: 'Extra cost of each change of bending direction (an inflection), in plain bends: discourages '
        + 'wiggles even where the fit keeps rising. The fit tries stretches kept bending one way, as for extremes.',
    localMoves: 'A prototype. The usual search often stops at steps and bends that its own cost scores worse than '
        + 'a nearby arrangement (a step spread over several segments, a level stretch inside a slope). With this on, '
        + 'the fit then tries every arrangement one move away by an exact refit and keeps the best, until none is '
        + 'better. About 2.5 times slower, more for thousands of observations. Needs a share toward flat above 0% '
        + 'and below 100%. a* still comes from the usual search.',
    flatWidth: 'A prototype. A level stretch is favored the same wherever it lies. With a power p other than 0 '
        + 'here, a sloped piece costs its usual share toward flat times (the region\'s half-width there ÷ its '
        + 'median half-width)^−p where the region is wider than its median, and the same as now elsewhere. Above '
        + '0, level stretches earn less where the region is wide: a level stretch fits there as well as a slope '
        + 'does, so the fit can show a step the data do not. Below 0 they earn more there: where the region is '
        + 'wide, as at the ends of the data, there is less support for anything but level. On the reviewed '
        + 'targets 0.4 to 0.8 took the step out of the rise of the dog ages and kept the level stretches the '
        + 'targets ask for; 0.7 to 0.8 and −0.5 each scored a little better than 0, and 0.25, 1 and −1 worse '
        + '(with the bootstrap band; not tried on Aₙ). Needs a share toward flat above 0%.',
    extremeTurns: 'A prototype. Usually an extremum is charged once per bend whose two sides slope in opposite '
        + 'directions, so a turn inside one wide bend (a narrow spike, or a wave fitted as a single bend) is free. '
        + 'With this on, every turn of the fit is charged, wherever its bends end.',
    ratio: 'The ambition a over ε, the weight on the distance from the region\'s center: inside the region these '
        + 'two are the whole trade-off, and both are unitless, so a/ε means the same on any data set. With a '
        + 'count of bends or steps, a plain bend is kept only if it lowers the mean squared distance from the '
        + 'center, in half-widths, by more than a/ε times (1 − toward flat), a step by a/ε times toward flat. '
        + 'Above a*, the largest ambition before the fit leaves the region, the fit leaves it.',
    ambitionFrom: 'How the ambition knob is measured:\n'
        + '• a/ε: against the pull toward the region\'s center (ε), the same meaning on every data set.\n'
        + '• decades from a*: from the largest ambition before the fit leaves the region. 0 is the simplest fit '
        + 'inside, but the same setting can mean little ambition on one data set and a lot on another.',
    ambition: 'Decades from a*, the largest ambition before the fit leaves the region by more than 1% of its '
        + 'half-width. 0 is the simplest fit inside; below it the fit follows more detail, above it the fit '
        + 'leaves the region.',
    flat: 'Share of the ambition on first differences (toward flat) rather than second (toward straight). With '
        + 'shaped bends, the steps are counted plainly and their corners are not rounded; the bends of longer '
        + 'slopes are.',
    kappa: 'Weight on the squared distance outside the region, per squared half-width: larger makes the region '
        + 'harder.',
    epsilon: 'Weight on the squared distance from the region\'s center: a slight pull inside the region, which also '
        + 'makes the fit unique. 0.1 by default, from 0.01 to 1; the arrows step by 0.01 below 0.1 and by 0.1 above.',
    anchors: 'Points the fit must pass through, as x, y separated by semicolons (0, 0; 16, 1). A third number '
        + 'sets the fit\'s slope there too: 0 makes it level off (10, 1, 0). They are imposed exactly in every '
        + 'solve but are not data: the region knows nothing of them, so one the data disagree with pushes the fit '
        + 'out of the region, and the check says so. Beyond the data the fit reaches an anchor by a straight line, '
        + 'the tangent at the nearer end, so a slope there is that line\'s.',
    bounds: 'Lower and upper bounds on the fit (either may be empty), such as 0 and 1 for a proportion. Each of the '
        + 'band\'s boxes is intersected with them, and the fit is checked against the result. If the true curve '
        + 'lies within the bounds, the intersection holds it whenever the band does. For bands only: an Aₙ box '
        + 'bounds an interval mean, not the values.',
    displayHead: 'What the chart draws. A hidden layer still sets the axes, keeps its values in the tooltip and its '
        + 'readouts; nothing is refitted.',
    showTruth: 'The signal the data were simulated from.',
    showData: 'The observations.',
    showCenter: 'The P-spline the band is built around (for the P-spline band, its center).',
    showBand: 'The phase-1 confidence band the fit must stay inside.',
    showFit: 'The least ambitious fit inside the region (phase 2).',
    showReplicates: 'A sample of the bootstrap band\'s refits, each the P-spline refitted with the data reweighted at '
        + 'random, drawn as thin lines: where they fan out, the fit is poorly pinned down (few points, or points '
        + 'with large leverage). The band is set so that a fraction α of all the refits stay inside it at every '
        + 'point at once (studentized by their own noise level), so at 95% about 1 in 20 leaves it somewhere; where '
        + 'it is conservative, fewer do. And they are not reflected, as the band is: where the refits lean one way, '
        + 'the band reaches further the other way. The tooltip gives their range at x.',
};

function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
        if (k === 'text')
            node.textContent = v;
        else if (k in node && typeof v !== 'string')
            node[k] = v;
        else
            node.setAttribute(k, v);
    }
    node.append(...children);
    return node;
}

/**
 * The number input for ε, whose spinner and arrow keys step by EPSILON_FINE below EPSILON_COARSE_FROM and by
 * EPSILON_COARSE from there up: 0.09 ↑ 0.1 ↑ 0.2, and 0.2 ↓ 0.1 ↓ 0.09 (stepping.js adaptiveSteps). Its min is 0,
 * not EPSILON_RANGE[0], so a step down from the low end is seen, and pulled back to it.
 *
 * @param {number} value                    starting ε
 * @param {(patch: object) => void} apply   debounced state update
 * @returns {HTMLInputElement}
 */
function epsilonInput(value, apply) {
    const [lo, hi] = EPSILON_RANGE;
    const input = el('input', { type: 'number', min: '0', max: String(hi), step: 'any', value: String(value) });
    const tidy = v => Number(Math.min(hi, Math.max(lo, v)).toFixed(10));
    adaptiveSteps(input, (v, up) => nextValue(v, up, EPSILON_STEPS, lo, hi), { fine: EPSILON_FINE });
    input.addEventListener('input', () => {
        const v = input.valueAsNumber;
        if (Number.isFinite(v) && v >= lo && v <= hi)
            apply({ epsilon: v });
    });
    // a typed value outside the range is pulled to the nearer end once the edit is done
    input.addEventListener('change', () => {
        const v = input.valueAsNumber;
        if (Number.isFinite(v) && tidy(v) !== v) {
            input.value = String(tidy(v));
            apply({ epsilon: tidy(v) });
        }
    });
    return input;
}

/**
 * Anchors typed as "x, y; x, y, slope" (whitespace free), as sorted [x, y] or [x, y, slope] tuples; null if the
 * text does not parse or two share an x. Empty text is no anchors.
 */
function parseAnchors(text) {
    const parts = text.split(';').map(p => p.trim()).filter(p => p !== '');
    const tuples = [];
    for (const part of parts) {
        const nums = part.split(/[\s,]+/).filter(t => t !== '').map(Number);
        if ((nums.length !== 2 && nums.length !== 3) || !nums.every(Number.isFinite))
            return null;
        tuples.push(nums);
    }
    try {
        return anchorTuples(makeAnchors(tuples));
    }
    catch {
        return null;
    }
}

/**
 * A labeled control. tip: the explanation behind an ⓘ after the label, a string or an icon from infoIcon (to
 * update it later).
 */
function field(labelText, input, tip) {
    const head = el('span', { class: 'field-label' }, [labelText]);
    if (tip)
        head.append(tip instanceof Node ? tip : infoIcon(tip, labelText));
    return el('label', { class: 'field' }, [head, input]);
}

function check(input, labelText, tip) {
    return el('label', { class: 'check' }, [input, ` ${labelText}`, infoIcon(tip, labelText)]);
}

function heading(text, tip) {
    return el('h2', {}, [text, infoIcon(tip, text)]);
}

function debounce(fn, ms) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), ms);
    };
}

/**
 * A select of the built-in data sources: the example data sets, the local ones and the simulated signals. Values are
 * 'example:id', 'local:id' or a SIGNALS key (the user's data, 'user', come from the File and Text segments).
 *
 * @param {{id: string, label: string}[]} examples
 * @param {{id: string, label: string}[]} local
 * @returns {HTMLSelectElement}
 */
/**
 * Leveled differences: the rise across the whole x range below which the leveling takes a steady trend out
 * whole (fit.js fitLeveled: 12·span²·(1 − span)·M over a span). A line of slope b pays ν·s·|b| for its windows of
 * length s, with ν = 2·(ε + ω)·M·(1 − span) whatever the lengths, against ε·b²/12 for leaving a level center;
 * with several lengths, evenly spaced and counted alike, s is their mean. Measured on a line it is a soft edge
 * at short spans, where the squared bends round the fit: at a span of 10% a tenth of the rise is left just below
 * it, at 20% and more a hundredth.
 *
 * @param {{leveling: number, levelSpan: number, levelSpanTo: number}} st  the leveling M (median half-widths),
 *     its span and its longest span (shares of the x range; a longest at or below the span: the one length)
 * @returns {number}  median half-widths
 */
export function leveledRise(st) {
    const longest = Math.max(st.levelSpan, st.levelSpanTo);
    return LEVEL_RISE_FACTOR * (1 - st.levelSpan) * (st.levelSpan + longest) / 2 * st.leveling;
}

/**
 * Build the controls.
 *
 * @param {HTMLElement} container
 * @param {object} state    initial state (see main.js)
 * @param {function(object): void} onChange  receives a partial state patch
 * @param {Array<{id: string, label: string}>} [examples]  bundled data sets (data/index.json)
 * @param {Array<{id: string, label: string}>} [local]  data sets in localdata/ (this machine only)
 * @returns {{sync: function(object, {columns?: string[], nsegAuto?: number|null, lambdaChosen?: number|null,
 *     lambdaUsed?: number|null, scaleRaised?: {scale: number, minPoints: number, n: number}|null,
 *     ambition?: {a: number, star: number, capped: boolean, unreachable: boolean, clamped: boolean,
 *     sparse: boolean}|null}): void}}  sync refreshes the parts that depend on state or data (each defaults to
 *     none: [] or null); lambdaChosen is the λ GCV or AIC chose, lambdaUsed the band's λ (after undersmoothing),
 *     scaleRaised the feature scale used when the n-based floor raised it (scaleLambda)
 */
export function createControls(container, state, onChange, examples = [], local = []) {
    const later = debounce(onChange, DEBOUNCE);
    // with decades, the spinner steps by 0.01 below 1, by 0.1 to 10 and by 1 above (stepping.js), not by attrs.step
    const numberInput = (key, attrs, parse = Number, decades = false) => {
        const input = el('input', { type: 'number', value: String(state[key] ?? ''), ...attrs });
        if (decades) {
            const lo = attrs.min ?? -Infinity;
            const hi = attrs.max ?? Infinity;
            adaptiveSteps(input, (v, up) => nextValue(v, up, DECADE_STEPS, lo, hi));
        }
        input.addEventListener('input', () => {
            const v = parse(input.value);
            if (input.value !== '' && Number.isFinite(v) && input.checkValidity())
                later({ [key]: v });
        });
        return input;
    };
    const select = (key, options, parse = v => v) => {
        const node = el('select', {}, options.map(([value, text]) => el('option', { value: String(value), text })));
        node.value = String(state[key]);
        node.addEventListener('change', () => onChange({ [key]: parse(node.value) }));
        return node;
    };
    const slider = (key, min, max, step, show) => {
        const input = el('input', { type: 'range', min: String(min), max: String(max), step: String(step) });
        input.value = String(state[key]);
        const out = el('output', { text: show(state[key]) });
        input.addEventListener('input', () => {
            const v = Number(input.value);
            out.textContent = show(v);
            onChange({ [key]: v });
        });
        const set = v => {
            input.value = String(v);
            out.textContent = show(v);
        };
        return { input, out, set, row: el('div', { class: 'slider' }, [input, out]) };
    };

    // --- data
    // the picker of a data set (picker.js); with the user's own data it names none, and its panel is hidden
    const source = sourcePicker(examples, local);
    source.node.id = 'source';
    source.set(state.source);
    source.onChange(value => {
        const patch = { source: value };
        const spec = SIGNALS[value];
        // a signal starts at its own n, noise and seed (a seed of its own where seed 1 draws an unlucky sample)
        if (spec) {
            patch.n = Math.min(spec.n, MAX_N);
            patch.sigma = spec.sigma;
            patch.seed = startSeed(value);
            nInput.value = String(patch.n);
            sigmaInput.value = String(patch.sigma);
            seedInput.value = String(patch.seed);
        }
        onChange(patch);
    });
    const nInput = numberInput('n', { min: 10, max: MAX_N, step: 1 }, v => Math.round(Number(v)));
    const sigmaInput = numberInput('sigma', { min: 0, step: 'any' }, Number, true);
    const seedInput = numberInput('seed', { step: 1, id: 'seed' }, v => Math.round(Number(v)));
    const newSeed = el('button', { type: 'button', text: 'New seed' });
    newSeed.addEventListener('click', () => {
        const seed = Math.floor(Math.random() * 1e6);
        seedInput.value = String(seed);
        onChange({ seed });
    });
    const sigmaField = field('noise σ', sigmaInput, TIPS.sigma);
    const sizeRow = el('div', { class: 'row' }, [field('n', nInput, TIPS.n), sigmaField]);
    const simBox = el('div', { class: 'group' }, [
        sizeRow,
        el('div', { class: 'row' }, [field('seed', seedInput, TIPS.seed), newSeed]),
    ]);
    const galleryNote = el('p', { class: 'field-hint gallery-note',
        text: 'Each pane chooses its data set above its chart. Simulated signals use their own n and noise and '
            + 'this seed; the other settings apply to every pane.' });

    // Example, File or Text, the last two both the user's data (source USER, userText); choosing File or Text
    // with no data yet leaves the chart as it is until data arrive
    let current = state;
    if (state.source !== USER)
        lastExample = state.source;
    const text = el('textarea', {
        rows: 6, spellcheck: false,
        placeholder: 'Paste CSV or TSV, or cells copied from a spreadsheet. A header row is optional.',
        'aria-label': 'Your data: CSV or TSV text',
    });
    text.value = state.userText;
    text.addEventListener('input', () => later({ source: USER, userText: text.value }));
    const file = el('input', { type: 'file', accept: '.csv,.tsv,.txt,text/csv,text/plain', hidden: true,
        'aria-label': 'Your data: a CSV or TSV file' });
    const openButton = el('button', { type: 'button', text: 'Open…' });
    openButton.addEventListener('click', () => file.click());
    const fileName = el('span', { class: 'file-name' });
    const fileProblem = el('p', { class: 'field-hint file-problem' });
    const xCol = el('select');
    const yCol = el('select');
    xCol.addEventListener('change', () => onChange({ xCol: Number(xCol.value) }));
    yCol.addEventListener('change', () => onChange({ yCol: Number(yCol.value) }));
    const columnsRow = el('div', { class: 'row' },
        [field('x column', xCol, TIPS.xCol), field('y column', yCol, TIPS.yCol)]);
    const examplePanel = el('div', {}, [source.node]);
    const filePanel = el('div', {}, [el('div', { class: 'file-row' }, [openButton, fileName, file]), fileProblem]);
    const textPanel = el('div', {}, [text]);
    const modeButtons = SOURCE_MODES.map(([value, label]) => el('button', { type: 'button', text: label,
        'aria-pressed': 'false', 'data-mode': value }));
    let mode = state.source === USER ? userMode : 'example';
    const showMode = m => {
        mode = m;
        for (const b of modeButtons)
            b.setAttribute('aria-pressed', String(b.dataset.mode === m));
        examplePanel.hidden = m !== 'example';
        filePanel.hidden = m !== 'file';
        textPanel.hidden = m !== 'text';
        columnsRow.hidden = m === 'example' || current.source !== USER;
        const has = current.userText.trim() !== '';
        fileName.textContent = fileLabel || (has ? 'using the data from Text' : 'no file opened');
        fileProblem.textContent = fileNote;
        fileProblem.hidden = !fileNote;
    };
    for (const b of modeButtons) {
        b.addEventListener('click', () => {
            const m = b.dataset.mode;
            if (m === 'example') {
                showMode(m);
                if (current.source === USER)
                    onChange({ source: lastExample ?? source.first });
                return;
            }
            userMode = m;
            showMode(m);
            if (current.source !== USER && current.userText.trim() !== '')
                onChange({ source: USER });
        });
    }
    const loadText = (t, how, name = '') => {
        text.value = t;
        userMode = how;
        fileLabel = name;
        fileNote = '';
        current = { ...current, source: USER, userText: t };
        showMode(how);
        onChange({ source: USER, userText: t, xCol: null, yCol: null });
    };
    file.addEventListener('change', async () => {
        const f = file.files[0];
        if (f)
            readFile(f);
        file.value = '';
    });
    async function readFile(f) {
        if (SPREADSHEET_FILE.test(f.name)) {
            fileNote = `${f.name} is a workbook, which can't be read here: save it as CSV, or copy its cells and paste `
                + 'them in Text.';
            userMode = 'file';
            showMode('file');
            return;
        }
        loadText(await f.text(), 'file', f.name);
    }
    source.onChange(value => {
        lastExample = value;
    });
    const modeBar = el('div', { class: 'segmented', role: 'group', 'aria-label': 'Data source' }, modeButtons);
    const sourceArea = el('div', { class: 'source-area' }, [
        field('source', modeBar, TIPS.source),
        examplePanel,
        filePanel,
        textPanel,
        columnsRow,
    ]);
    // the whole area takes a dropped file or text clipping (CSV, TSV, cells from a spreadsheet)
    const accepts = e => [...(e.dataTransfer?.types ?? [])].some(t => t === 'Files' || t === 'text/plain');
    sourceArea.addEventListener('dragover', e => {
        if (!accepts(e))
            return;
        e.preventDefault();
        sourceArea.classList.add('drop-target');
    });
    sourceArea.addEventListener('dragleave', e => {
        if (!sourceArea.contains(e.relatedTarget))
            sourceArea.classList.remove('drop-target');
    });
    sourceArea.addEventListener('drop', e => {
        sourceArea.classList.remove('drop-target');
        if (!accepts(e))
            return;
        e.preventDefault();
        const f = e.dataTransfer.files?.[0];
        if (f) {
            readFile(f);
            return;
        }
        const t = e.dataTransfer.getData('text/plain');
        if (t.trim() !== '')
            loadText(t, 'text');
    });
    showMode(mode);

    // --- region: Aₙ
    const regionKind = select('region', REGION_OPTIONS);
    const family = select('family', FAMILY_OPTIONS);
    const calibrate = el('input', { type: 'checkbox', checked: state.calibrate });
    calibrate.addEventListener('change', () => onChange({ calibrate: calibrate.checked }));
    const tauInput = numberInput('tau', { min: TAU_RANGE[0], max: TAU_RANGE[1], step: 0.1 });
    const tauField = field('τ', tauInput, TIPS.tau);
    const anShare = slider('anShare', 0, AN_SHARE_MAX, AN_SHARE_STEP,
        v => (v > 0 ? `${Math.round(100 * v)}%` : 'all'));
    const calibrateField = check(calibrate, 'calibrate τ for coverage α', TIPS.calibrate);
    const anBox = el('div', { class: 'group' }, [
        field('intervals', family, TIPS.family),
        field('shortest interval', anShare.row, TIPS.anShare),
    ]);

    // --- region: band
    // a link's α between the slider's steps (0.995) shows as given, not as the step the thumb snaps to
    const showAlpha = v => (Math.abs(100 * v - Math.round(100 * v)) < 1e-9 ? v.toFixed(2) : String(v));
    const alpha = slider('alpha', ALPHA_SLIDER[0], ALPHA_SLIDER[1], ALPHA_STEP, showAlpha);
    const alphaInfo = infoIcon(TIPS.alphaBand, 'coverage α');
    const alphaField = field('coverage α', alpha.row, alphaInfo);
    const covariance = select('covariance', COVARIANCE_OPTIONS);
    const covarianceField = field('covariance', covariance, TIPS.covariance);
    const weightsField = field('weights', select('bootWeights', WEIGHT_OPTIONS), TIPS.weights);
    const undersmooth = select('undersmooth', UNDERSMOOTH_OPTIONS, Number);
    let lambdaUsed = null; // the band's λ, so that switching to a given λ starts from it
    const lambdaMode = el('select', {}, LAMBDA_OPTIONS.map(([value, t]) => el('option', { value, text: t })));
    lambdaMode.value = state.lambdaMode;
    lambdaMode.addEventListener('change', () => {
        const patch = { lambdaMode: lambdaMode.value };
        if (lambdaMode.value === 'given' && lambdaUsed !== null) {
            const v = Math.round(Math.log(lambdaUsed) / LOG_LAMBDA_STEP) * LOG_LAMBDA_STEP;
            patch.logLambda = Number(Math.min(LOG_LAMBDA_RANGE[1], Math.max(LOG_LAMBDA_RANGE[0], v)).toFixed(1));
            logLambda.set(patch.logLambda);
        }
        // a fixed start, not the scale the current λ amounts to, so the same setting means the same on every data set
        if (lambdaMode.value === 'scale') {
            patch.featureScale = FEATURE_SCALE_START;
            featureScale.set(patch.featureScale);
        }
        onChange(patch);
    });
    const lambdaInfo = infoIcon(TIPS.lambda, 'λ');
    const logLambda = slider('logLambda', LOG_LAMBDA_RANGE[0], LOG_LAMBDA_RANGE[1], LOG_LAMBDA_STEP,
        v => v.toFixed(1));
    const logLambdaInfo = infoIcon(TIPS.logLambda, 'log λ');
    const logLambdaField = field('log λ', logLambda.row, logLambdaInfo);
    const undersmoothField = field('undersmoothing', undersmooth, TIPS.undersmooth);
    const featureScale = slider('featureScale', FEATURE_SCALE_MIN, FEATURE_SCALE_MAX, FEATURE_SCALE_STEP,
        v => `${Math.round(100 * v)}%`);
    const featureScaleInfo = infoIcon(TIPS.featureScale, 'feature scale');
    const featureScaleField = field('feature scale', featureScale.row, featureScaleInfo);
    // the scale in use when the band raises the slider's, at the right of the label line: beside the slider, a
    // value of changing width would move the slider under the pointer
    const featureScaleUsed = el('span', { class: 'field-note', title: 'The scale in use for these data (see ⓘ)' });
    featureScaleField.querySelector('.field-label').append(featureScaleUsed);
    const diff = select('diff', DIFF_OPTIONS, Number);
    const bandBox = el('div', { class: 'group' }, [
        weightsField,
        field('λ', lambdaMode, lambdaInfo),
        logLambdaField,
        featureScaleField,
        undersmoothField,
    ]);
    const diffField = field('penalty order', diff, TIPS.diff);
    const nsegInput = el('input', { type: 'number', min: 3, max: MAX_SEGMENTS, step: 1, placeholder: 'auto' });
    nsegInput.value = state.nseg === null ? '' : String(state.nseg);
    nsegInput.addEventListener('input', () => {
        if (nsegInput.value === '')
            later({ nseg: null });
        else if (nsegInput.checkValidity())
            later({ nseg: Math.round(Number(nsegInput.value)) });
    });
    const nsegInfo = infoIcon(TIPS.nseg, 'segments');
    // Settings rarely changed from their defaults, as in the Fit section's Advanced; each still shows only for the
    // regions it applies to.
    const regionAdvanced = el('details', {}, [
        el('summary', { text: 'Advanced' }),
        covarianceField,
        weightsField,
        diffField,
        field('segments', nsegInput, nsegInfo),
        calibrateField,
        tauField,
    ]);

    // --- fit
    const signed = v => (v > 0 ? `+${v.toFixed(1)}` : v < 0 ? `−${(-v).toFixed(1)}` : '0');
    const ambition = slider('ambition', AMBITION_SLIDER[0], AMBITION_SLIDER[1], AMBITION_STEP, signed);
    const ends = () => el('div', { class: 'slider-ends' }, [el('span', { text: '← detail' }),
        el('span', { text: 'simplicity →' })]);
    // each knob's tip gives the ambition in the other knob's measure
    const ambitionInfo = infoIcon(TIPS.ambition, 'ambition');
    const ambitionField = field('ambition (decades from a*)', el('div', {}, [ambition.row, ends()]), ambitionInfo);
    const ratio = slider('logRatio', RATIO_SLIDER[0], RATIO_SLIDER[1], AMBITION_STEP, v => fmtExp(10 ** v));
    const ratioInfo = infoIcon(TIPS.ratio, 'ambition a/ε');
    const ratioField = field('ambition (a/ε)', el('div', {}, [ratio.row, ends()]), ratioInfo);
    const ambitionFrom = select('ambitionFrom', AMBITION_FROM_OPTIONS);
    const penalty = select('penalty', PENALTY_OPTIONS);
    // flat and sloped pieces: their own a/ε, and the costs of their pieces
    const pieceRatio = slider('pieceRatio', RATIO_SLIDER[0], RATIO_SLIDER[1], AMBITION_STEP, v => fmtExp(10 ** v));
    const piecesBox = el('div', {}, [
        field('ambition (a/ε)', el('div', {}, [pieceRatio.row, ends()]), TIPS.pieceRatio),
        el('div', { class: 'row' }, [
            field('flat piece φ', numberInput('pieceFlat', { min: PIECE_FLAT_RANGE[0], max: PIECE_FLAT_RANGE[1],
                step: 'any' }, Number, true), TIPS.pieceFlat),
            field('piece length ℓ', numberInput('pieceLength', { min: PIECE_LENGTH_RANGE[0],
                max: PIECE_LENGTH_RANGE[1], step: 'any' }, Number, true), TIPS.pieceLength),
        ]),
    ]);
    const flat = slider('flat', 0, 1, FLAT_STEP, v => `${Math.round(100 * v)}%`);
    const flatField = field('toward flat', flat.row, TIPS.flat);
    const bendLength = slider('bendLength', BEND_LENGTH_RANGE[0], BEND_LENGTH_RANGE[1], BEND_LENGTH_STEP,
        v => v.toFixed(3));
    const bendLengthField = field('bend length', bendLength.row, TIPS.bendLength);
    const power = slider('q', POWER_RANGE[0], POWER_RANGE[1], POWER_STEP, v => v.toFixed(2));
    const powerField = field('power q', power.row, TIPS.q);
    const fitScale = slider('fitScale', FIT_SCALE_SLIDER[0], FIT_SCALE_SLIDER[1], FIT_SCALE_STEP,
        v => `${Math.round(100 * v)}%`);
    const fitScaleInfo = infoIcon(TIPS.fitScale, 'feature scale of the fit');
    const fitScaleField = field('feature scale of the fit', el('div', {}, [fitScale.row, ends()]), fitScaleInfo);
    const levelSpan = slider('levelSpan', LEVEL_SPAN_RANGE[0], LEVEL_SPAN_RANGE[1], LEVEL_SPAN_STEP,
        v => `${Math.round(100 * v)}%`);
    const levelSpanTo = slider('levelSpanTo', LEVEL_SPAN_TO_RANGE[0], LEVEL_SPAN_TO_RANGE[1], LEVEL_SPAN_STEP,
        v => `${Math.round(100 * v)}%`);
    const straightSpan = slider('straightSpan', STRAIGHT_SPAN_RANGE[0], STRAIGHT_SPAN_RANGE[1], LEVEL_SPAN_STEP,
        v => `${Math.round(100 * v)}%`);
    const levelingInfo = infoIcon(TIPS.leveling, 'leveling');
    // the data term and the longest span are rarely changed from their defaults (off): they sit in Advanced
    const dataWeightField = field('data term ω', numberInput('dataWeight', { min: DATA_WEIGHT_RANGE[0],
        max: DATA_WEIGHT_RANGE[1], step: 'any' }, Number, true), TIPS.dataWeight);
    const levelSpanToField = field('longest span', levelSpanTo.row, TIPS.levelSpanTo);
    const levelingBox = el('div', {}, [
        field('leveling, by', numberInput('leveling', { min: LEVELING_RANGE[0], max: LEVELING_RANGE[1],
            step: 'any' }, Number, true), levelingInfo),
        field('leveling span', levelSpan.row, TIPS.levelSpan),
        field('straightening, by', numberInput('straightening', { min: STRAIGHTENING_RANGE[0],
            max: STRAIGHTENING_RANGE[1], step: 'any' }, Number, true), TIPS.straightening),
        field('straightening span', straightSpan.row, TIPS.straightSpan),
        field('straightening tolerance', numberInput('straightTolerance', { min: STRAIGHT_TOLERANCE_RANGE[0],
            max: STRAIGHT_TOLERANCE_RANGE[1], step: 'any' }, Number, true), TIPS.straightTolerance),
    ]);
    const costAttrs = { min: SHAPE_COST_RANGE[0], max: SHAPE_COST_RANGE[1], step: 0.5 };
    const shapeCosts = el('div', { class: 'row' }, [
        field('per extremum', numberInput('extremumCost', costAttrs), TIPS.extremumCost),
        field('per inflection', numberInput('inflectionCost', costAttrs), TIPS.inflectionCost),
    ]);
    const prototype = (key, labelText) => {
        const input = el('input', { type: 'checkbox', checked: state[key] });
        input.addEventListener('change', () => onChange({ [key]: input.checked }));
        return { input, field: check(input, labelText, TIPS[key]) };
    };
    const localMoves = prototype('localMoves', 'local search (prototype)');
    const extremeTurns = prototype('extremeTurns', 'extremes by turns (prototype)');
    const flatWidth = numberInput('flatWidth', { min: FLAT_WIDTH_RANGE[0], max: FLAT_WIDTH_RANGE[1], step: 0.25 });
    const flatWidthField = field('flat by region width (prototype)', flatWidth, TIPS.flatWidth);
    const logKappa = numberInput('logKappa', { min: LOG_KAPPA_RANGE[0], max: LOG_KAPPA_RANGE[1], step: 0.5 });
    const epsilon = epsilonInput(state.epsilon, later);
    // anchors: typed as text, applied once the whole list parses; an empty box clears them
    const anchorsInput = el('input', { type: 'text', placeholder: 'x, y; x, y, slope', spellcheck: 'false',
        value: state.anchors.map(t => t.join(', ')).join('; ') });
    anchorsInput.addEventListener('input', () => {
        const tuples = parseAnchors(anchorsInput.value);
        anchorsInput.setCustomValidity(tuples ? ''
            : 'x, y or x, y, slope, separated by semicolons, x distinct');
        if (tuples)
            later({ anchors: tuples });
    });
    const boundInput = key => {
        const input = el('input', { type: 'number', step: 'any', placeholder: 'none',
            value: String(state[key] ?? '') });
        input.addEventListener('input', () => {
            if (input.value === '')
                later({ [key]: null });
            else if (Number.isFinite(input.valueAsNumber))
                later({ [key]: input.valueAsNumber });
        });
        return input;
    };
    const boundsField = field('bounds (lower, upper)', el('div', { class: 'row' },
        [boundInput('lower'), boundInput('upper')]), TIPS.bounds);
    const ambitionFromField = field('ambition measured as', ambitionFrom, TIPS.ambitionFrom);
    // Settings rarely changed from their defaults sit here rather than beside the penalty: leveled differences'
    // data term and longest span, the anchors and bounds, and shaped bends' knobs.
    const anchorsField = field('anchors', anchorsInput, TIPS.anchors);
    const advanced = el('details', {}, [
        el('summary', { text: 'Advanced' }),
        levelSpanToField,
        dataWeightField,
        anchorsField,
        boundsField,
        ambitionFromField,
        bendLengthField,
        shapeCosts,
        extremeTurns.field,
        localMoves.field,
        flatWidthField,
        el('div', { class: 'row' }, [field('log₁₀ κ', logKappa, TIPS.kappa),
            field('ε', epsilon, TIPS.epsilon)]),
    ]);

    // --- display: chart layers only (main.js redraws without refitting)
    const toggle = (key, labelText) => {
        const input = el('input', { type: 'checkbox', checked: state[key] });
        input.addEventListener('change', () => onChange({ [key]: input.checked }));
        return check(input, labelText, TIPS[key]);
    };
    const truthToggle = toggle('showTruth', 'true f');
    const centerToggle = toggle('showCenter', 'phase-1 fit');
    const bandToggle = toggle('showBand', 'confidence band');
    const replicatesToggle = toggle('showReplicates', 'bootstrap refits');
    const boxesField = field('Aₙ boxes', select('boxes', BOX_OPTIONS), TIPS.boxes);

    container.append(
        el('h2', { text: 'Data' }),
        sourceArea,
        galleryNote,
        simBox,
        heading('Region', TIPS.regionHead),
        field('region', regionKind, TIPS.region),
        anBox,
        bandBox,
        alphaField,
        regionAdvanced,
        heading('Fit', TIPS.fitHead),
        field('ambition penalty', penalty, TIPS.penalty),
        ratioField,
        ambitionField,
        flatField,
        powerField,
        fitScaleField,
        levelingBox,
        piecesBox,
        advanced,
        heading('Display', TIPS.displayHead),
        toggle('showData', 'data points'),
        truthToggle,
        centerToggle,
        bandToggle,
        replicatesToggle,
        boxesField,
        toggle('showFit', 'phase-2 fit'),
    );

    let lastColumns = null;
    let advancedInUse = false;
    function sync(st, { columns = [], nsegAuto = null, lambdaChosen = null, lambdaUsed: used = null,
        scaleRaised = null, ambition: amb = null }) {
        // the gallery's panes choose their own data; the seed and true f apply to its simulated ones
        const gallery = st.view === 'gallery';
        current = st;
        // the button names the data set shown: after the user's own data, Example goes to one it has not shown yet
        if (st.source !== USER && source.get() !== st.source)
            source.set(st.source);
        sourceArea.hidden = gallery;
        galleryNote.hidden = !gallery;
        simBox.hidden = !gallery && !SIGNALS[st.source];
        sizeRow.hidden = gallery;
        // 1 or 0 drawn with probability f, or counts with mean f: no σ to set
        sigmaField.hidden = Boolean(SIGNALS[st.source]) && !readsSigma(st.source);
        truthToggle.hidden = !gallery && !SIGNALS[st.source];
        showMode(mode);
        const key = columns.join('\u0000');
        if (key !== lastColumns) {
            lastColumns = key;
            xCol.replaceChildren(el('option', { value: '-1', text: '(row number)' }),
                ...columns.map((name, j) => el('option', { value: String(j), text: name })));
            yCol.replaceChildren(...columns.map((name, j) => el('option', { value: String(j), text: name })));
        }
        xCol.value = String(st.xCol);
        yCol.value = String(st.yCol);
        if (used !== null)
            lambdaUsed = used;
        const given = st.lambdaMode === 'given';
        const byScale = st.lambdaMode === 'scale';
        logLambdaField.hidden = !given;
        featureScaleField.hidden = !byScale;
        // the band uses a larger scale than the slider's when the data have too few points for it: the label line
        // shows the scale in use, and the tip says why
        const pct = v => `${+(100 * v).toPrecision(3)}%`;
        featureScaleUsed.hidden = !scaleRaised;
        featureScaleUsed.textContent = scaleRaised ? `→ ${pct(scaleRaised.scale)}` : '';
        setInfo(featureScaleInfo, TIPS.featureScale + (scaleRaised
            ? `\nRaised to ${pct(scaleRaised.scale)} for these data: a period spans at least `
                + `${scaleRaised.minPoints} of the ${scaleRaised.n} observations.`
            : ''));
        undersmoothField.hidden = given || byScale;
        const chosen = lambdaChosen !== null
            ? `\n${lambdaSourceName(st.lambdaMode)} chose λ = ${fmtExp(lambdaChosen)} (log λ = `
                + `${Math.log(lambdaChosen).toFixed(2)}) for these data.`
            : '';
        setInfo(lambdaInfo, TIPS.lambda + chosen);
        setInfo(logLambdaInfo, `${TIPS.logLambda} Now λ = ${fmtExp(Math.exp(st.logLambda))}.`);
        const an = st.region === 'An';
        anBox.hidden = !an;
        bandBox.hidden = an;
        diffField.hidden = an;
        calibrateField.hidden = !an;
        // Aₙ has no band or phase-1 fit to draw, only its boxes
        centerToggle.hidden = an;
        bandToggle.hidden = an;
        replicatesToggle.hidden = !BOOT_REGIONS[st.region];
        boxesField.hidden = !an;
        boundsField.hidden = an;
        tauField.hidden = !an || st.calibrate;
        alphaField.hidden = an && !st.calibrate;
        covarianceField.hidden = st.region !== 'band';
        weightsField.hidden = !BOOT_REGIONS[st.region];
        const alphaTip = { bootPct: TIPS.alphaPct, bootCap: TIPS.alphaCap }[st.region]
            ?? (BOOT_REGIONS[st.region] ? TIPS.alphaBoot : TIPS.alphaBand);
        setInfo(alphaInfo, an ? TIPS.alphaAn : alphaTip);
        nsegInput.placeholder = nsegAuto !== null ? `auto (${nsegAuto})` : 'auto';
        setInfo(nsegInfo, TIPS.nseg + (an ? TIPS.nsegAn : ''));
        if (document.activeElement !== alpha.input)
            alpha.set(st.alpha);
        let now = '';
        if (amb?.capped) {
            now = amb.sparse
                ? ` The fit never leaves the region: a* is the top of the range (${fmtExp(amb.star)}), where the fit `
                    + 'has no bends or steps, so above 0 nothing changes.'
                : ' The fit never leaves the region: a* is the largest ambition computed reliably '
                    + `(${fmtExp(amb.star)}), so above 0 nothing changes.`;
        }
        else if (amb) {
            now = ` Here a* = ${fmtExp(amb.star)}; now a = ${fmtExp(amb.a)}`
                + (amb.clamped ? (amb.sparse ? ' (the top of the range).' : ' (the largest computed reliably).') : '.');
        }
        const asRatio = amb ? ` a/ε = ${fmtExp(amb.a / st.epsilon)}: ${amb.sparse
            ? 'a plain bend is kept only if it lowers the mean squared distance from the center, in half-widths, '
                + `by more than ${fmtExp((1 - st.flat) * amb.a / st.epsilon)} (a/ε times 1 − toward flat), a step `
                + `by more than ${fmtExp(st.flat * amb.a / st.epsilon)}.`
            : 'the weight on the mean squared derivative (∫g″², or ∫g′² toward flat, x in [0, 1]) against the mean '
                + 'squared distance from the center, in half-widths.'}` : '';
        setInfo(ambitionInfo, TIPS.ambition + now + asRatio);
        // leveled differences have their own ambition knob, a feature scale, and no share toward flat
        // and so do flat and sloped pieces, their own a/ε (no a*: their region is hard)
        const leveled = st.penalty === 'leveled';
        const piecewise = st.penalty === 'pieces';
        const byRatio = st.ambitionFrom === 'ratio';
        ratioField.hidden = leveled || piecewise || !byRatio;
        ambitionField.hidden = leveled || piecewise || byRatio;
        ambitionFromField.hidden = leveled || piecewise;
        flatField.hidden = leveled || piecewise;
        piecesBox.hidden = !piecewise;
        fitScaleField.hidden = !leveled;
        levelingBox.hidden = !leveled;
        dataWeightField.hidden = !leveled;
        levelSpanToField.hidden = !leveled;
        // a setting moved into Advanced that is in use (from a link, say) is not left out of sight: Advanced opens
        // when one comes into use, and is otherwise left as the user set it
        const inUse = (leveled && (st.dataWeight > 0 || st.levelSpanTo > st.levelSpan)) || st.anchors.length > 0
            || (!an && (Number.isFinite(st.lower) || Number.isFinite(st.upper)));
        if (inUse && !advancedInUse)
            advanced.open = true;
        advancedInUse = inUse;
        if (document.activeElement !== fitScale.input)
            fitScale.set(st.fitScale);
        if (document.activeElement !== levelSpan.input)
            levelSpan.set(st.levelSpan);
        if (document.activeElement !== levelSpanTo.input)
            levelSpanTo.set(st.levelSpanTo);
        if (document.activeElement !== straightSpan.input)
            straightSpan.set(st.straightSpan);
        setInfo(levelingInfo, TIPS.leveling + (st.leveling > 0
            ? `\nNow a trend rising less than about ${fmtExp(leveledRise(st))} half-widths across x is leveled.`
            : '\nNow no leveling: squared second differences alone.'));
        let decades = '';
        if (amb && !amb.unreachable) {
            const d = Math.log10(amb.a / amb.star);
            const r = Math.abs(d) < DECADES_SAME ? '0' : Math.abs(d).toFixed(1);
            const where = amb.capped ? 'the top of the range' : 'a*';
            let text = r === '0' ? `at ${where}` : `${r} decades ${d > 0 ? 'above' : 'below'} ${where}`;
            if (amb.clamped)
                text = `beyond ${amb.sparse ? 'the top of the range' : 'the largest computed reliably'}; using that`;
            else if (amb.capped)
                text += ', where the fit still stays inside';
            decades = `\nNow a = ${fmtExp(amb.a)}, ${text}.`;
        }
        setInfo(ratioInfo, TIPS.ratio + (amb && !amb.capped && !amb.unreachable
            ? ` Here a* = ${fmtExp(amb.star)}, so a/ε = ${fmtExp(amb.star / st.epsilon)} at a*.` : '') + decades);
        setInfo(fitScaleInfo, TIPS.fitScale + decades);
        powerField.hidden = st.penalty !== 'power';
        bendLengthField.hidden = st.penalty !== 'shaped';
        shapeCosts.hidden = st.penalty !== 'shaped';
        localMoves.field.hidden = st.penalty !== 'shaped';
        extremeTurns.field.hidden = st.penalty !== 'shaped';
        flatWidthField.hidden = st.penalty !== 'shaped';
        localMoves.input.checked = st.localMoves;
        extremeTurns.input.checked = st.extremeTurns;
    }

    // a data set chosen elsewhere (the targets panel's previous and next), as if from the picker: a signal brings
    // its own n and noise
    const pick = value => {
        source.set(value);
        source.changed(value);
    };

    return { sync, pick };
}
