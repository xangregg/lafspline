# Targets

One file per data set (`<id>.json`) saying what a good fit shows there. `tools/targets.mjs` scores a fit against
its target; the scores are what a search over the app's settings will minimize.

A target is a list of **features**. Each is a statement about the fitted curve on one stretch of x (`from`, `to`,
in the units of the x axis), with a `weight` saying how much it matters (1 when left out) and a `scale` saying how
strictly its violation is counted (1 when left out; see Scores). Stretches may overlap, and x left uncovered is
not judged.

The drafts were prefilled from the fit under shaped bends at the app's defaults (`npm run targets:draft`; shaped
bends were the default penalty until 2026-12-07, and a draft is still made from their fit, which counts its
bends), so each describes that fit and scores 0 against it. A draft becomes a judgment when you correct it and set `"reviewed": true`. Drafting never
overwrites a reviewed file (`-- --force` replaces the others).

## Local data sets

The data sets in `localdata/` (this machine only, ignored by git) have targets too. They are kept beside the
data, in `localdata/targets/<id>.json` with an `index.json` of their own, so nothing about unpublished data is
committed; everything else here applies to them as it stands. On the command line such a data set is
`local:<id>`, as in the app's links (`--data local:my-data`).

**They do not count in the scores** (since 2026-12-09): `targets:score`, `targets:search` and `targets:explore`
leave them out, so that a score, a search and a design's tables can be made again from the repository alone,
whatever a machine has in `localdata/`. That directory is for checks by hand and for staging a data set before
its terms are read. To score them too, for such a check, ask: `--with-local`, or name one in `--data`; the output
then says that its numbers have them and cannot be made again from the repository. `--no-local`, which was the
way to leave them out when they were in by default, is still read. Drafting is not scoring and takes them
(`targets:draft`; `--no-local` leaves them out): a data set staged there needs its target. Numbers written
before this that say "39 reviewed targets" had the local ones among them, and the log of a design scored with
them does not go on. On the repository's 35 reviewed targets at seeds 1 to 5 the defaults read 0.081 + 0.2 ×
0.193 = 0.119 (0.116 with the four local ones), the defaults before, the bootstrap band at 8%, 0.095 + 0.2 ×
0.184 = 0.132 (0.125), better than today's by more than 0.01 on 6 data sets and worse on 11, and shaped bends
0.062 + 0.2 × 0.211 = 0.105 (0.103), which leveled differences trail by more than 0.01 on 19 and lead on 14.
The searches behind today's defaults were run with the local data sets; none has been run again without them.

**The exam pass rates are a signal** (since 2026-12-09): `exam-pass`, 1 or 0 by hours of study drawn with the
probability 1/(1 + e^(−3(hours − 3))) at 200 evenly spaced hours from 0.5 to 6.5 (`src/core/signals.js`), in
place of the example `exam-pass-simulated`, which was one draw at hours drawn at random of a curve with a slope
of 1.5 where this one's is 3 (below: "A tighter transition"). So its score is a mean over seeds, as every
signal's, and the app draws its truth. Its target is the example's, with the new id
and view link and nothing else changed: the stretches are in hours as before. That target was made on the one
draw, which the fit at the defaults scored 0.009 on; on the signal it scores 0.221, 0.091, 0.149, 0.064 and
0.070 at seeds 1 to 5, 0.119 on average, and the true curve itself 0.078 to 0.097, missing three features on
every seed: the two level stretches, which a logistic curve rises through (0.03 to 0.17 over the first), and
the band at the start, which it leaves at its end (0.07 at 1.29 hours against a limit of 0.05). That was at the
slope of 1.5, and it is the signal that changed, not the target (below). The suite is the same 35 reviewed
targets and its numbers move with this one: the defaults read
0.084 + 0.2 × 0.193 = 0.123 (0.119 before), the bootstrap band at 8% 0.098 + 0.2 × 0.184 = 0.134 (0.132) and
shaped bends 0.064 + 0.2 × 0.210 = 0.106 (0.105); the counts of data sets better and worse are as they were (6
and 11; 19 and 14). The log of a design scored before does not go on: its fingerprint holds the data sets' ids.
What the app now shows, having the truth: the default region, a 90% band that assumes Gaussian noise with one
σ, does not hold the true curve everywhere on 5 of seeds 1 to 10 (at 16, 4, 13, 8 and 7 of its 359 grid points,
by up to 1.37 half-widths, on the rise), where a 90% band may miss on one seed in ten. The readouts say so in
red; nothing was changed for it. These numbers are the signal's at a slope of 1.5, as it was moved.

**A tighter transition** (the same day): the slope of the log odds is 3 an hour, from 1.5, so the probability
of passing goes from 10% to 90% within 1.46 hours where it took 2.93. The reason is the target, which calls
the curve level up to 1.96 hours and from 4.54. At 3 the true curve shows all of it but the first level
stretch, which it still rises through a little (0.11 to 0.14 half-widths), and scores 0.013 to 0.018 at seeds
1 to 5, from 0.078 to 0.097; the target stands as reviewed. The fit at the defaults scores 0.069, 0.052, 0.056,
0.027 and 0.007 there, 0.042 on average, and the suite reads 0.082 + 0.2 × 0.194 = 0.121 at the defaults,
0.096 + 0.2 × 0.184 = 0.132 in the bootstrap band at 8% and 0.061 + 0.2 × 0.212 = 0.103 under shaped bends (19
data sets worse than shaped bends and 14 better, 6 and 11 for the old region, as before). A slope of 5 was tried
first and not kept: the true curve then shows every feature of the target (0 at seeds 1 to 10; at 4.5 too, at
4 up to 0.005) and the default fit scores 0.014, but the data are all 0 or all 1 over stretches so long that
the bootstrap band, which resamples them, has a half-width of exactly 0 somewhere on 4 of seeds 1 to 10 at 8%
(6 at 4.5, 2 at 4, 1 at 3, none at 1.5), and the fit refuses such a region ("half-widths must be positive"),
which scores 1: three seeds of five failed, and that band read 0.153 on the suite. At 3 none of seeds 1 to 5
fails. What the truth on the chart shows at 3: the default band misses the true curve somewhere on 9 of seeds
1 to 10 (at 2 to 22 of its 359 grid points, by up to 1.87 half-widths; 7 of 10 at a slope of 5, 5 at 1.5). Its
one σ is wrong on both sides of the rise, too wide where nearly every student fails or passes and too narrow
between. Nothing was changed in either region for it.

Two of the six local data sets the reviewed targets had were bundled on 2026-12-09, once their terms were read:
the actin fiber distances (`fibers-distance`, from a paper under CC BY 4.0) and Kyoto's cherry blossom dates
(`kyoto-cherry-blossom`, bundled on the non-commercial, share-alike terms of the repository it was taken from;
its `source` line has what was read). Their targets moved here with them, unchanged but for the view link, and
every run's score is what it was (the 75 runs of the defaults, line for line). Results written before that
count them among the "local data sets" and have them as `local:<id>` in their tables, and a `--no-local` score
from before has 33 reviewed targets where one from now on has 35. The log of a design scored before does not go
on: its fingerprint holds the data sets' ids. The four that stay local are not cleared for redistribution.

Each of those four has a simulated stand-in among the examples since 2026-12-09 (`tools/make-stand-ins.mjs`, see
`data/README.md`): `yield-plateau-simulated`, `age-groups-simulated`, `level-fall-simulated` and
`share-rise-simulated`. Its target is the original's, carried over with its stretches moved to the stand-in's x
range and marked not reviewed, so the tools list it with the drafts and leave it out of the mean a search
minimizes until it has been looked at; unlike a draft it does not describe the fit at the defaults, and like
one it is replaced by `npm run targets:draft -- --force`. The limits in y that a target carries (a band's) are
the original's, which the stand-in's scale makes apt. One stand-in is not on its original's scale,
`level-fall-simulated`, whose original's terms bar anything derived from it: its axis and scale are its own
(periods 1 to 50, scores near 100 falling toward 40), and its target's stretches and band were moved there by a
straight-line map, the angles left as they were. The truth of each stand-in scores 0 against its target (a
test holds that, in the half-widths of the region at today's defaults). The stand-ins were made once and not
adjusted after scoring, with that one exception: `level-fall-simulated` was on its original's years and scale
at first (it read 0.066 at the defaults there) and was moved once, for distance from its original and not for
a score. At the defaults and eight settings around them (shaped bends, the fit's feature scale at 0.1 and
0.2, a leveling of 0.5, the region's feature scale at 0.08, the bootstrap band at 8%, the sandwich covariance, a
coverage of 0.95), original against stand-in:

| | original | stand-in |
|---|---|---|
| a fast rise to a plateau | 0.000 at all nine | 0.000 at all nine |
| three age groups | 0.073 (0.019 to 0.075) | 0.060 (0.056 to 0.141) |
| a level, a fall, a lower level | 0.120 (0.066 to 0.190) | 0.091 (0.051 to 0.190) |
| flat, then a steady rise | 0.040 (0.037 to 0.043) | 0.031 (0.020 to 0.045) |

(the defaults' score, then the range over the nine). They are of the same size, and both move most under shaped
bends on the third; the stand-in of the third is somewhat easier at the defaults, and the second's two disagree about the
bootstrap band (0.019 against 0.130) and shaped bends (0.068 against 0.141). A stand-in is another data set of
its shape, not a copy that scores alike. The originals do not count in the scores (above), so once the
stand-ins' targets are reviewed each of these four shapes counts once, through its stand-in.

**The stand-ins are signals since 2026-12-10** (`src/core/standins.js`): `yield-plateau`, `age-groups`,
`level-fall` and `share-rise`, in place of the four files, their script and the `-simulated` ids, so a target is
scored on several draws and not on one draw's noise; the numbers above are the files', on their one draw. The
targets are the same, renamed, and still not reviewed. A target's stretches may not reach outside the data's x
range, so every draw of a stand-in has one range, whatever the seed and the n: nutrient levels 5 to 95 (the
exponential was cut at 100 and is cut at 95), ages 22 to 72, periods 1 to 50 (every period at any n of 50 or
more, one score each and the rest by the periods' weights), shares 1 to 90 (drawn again outside); the lowest and
the highest x drawn are placed at the ends. The recipes are otherwise the files': the same curves, noise and
densities of x, without the files' rounding. The draws are not the files'. Each truth scores 0 against its
target at seeds 1 to 5 (the test, as before in the region at today's defaults), and the fit at the defaults
reads, as a mean over those seeds: `yield-plateau` 0.000 (0 on each), `age-groups` 0.095 (0.000 to 0.232),
`level-fall` 0.042 (0.007 to 0.073), `share-rise` 0.040 (0.011 to 0.090). The age groups, 30 people, move most
from draw to draw, which one file could not show. The suite of 35 reviewed targets does not hold them and
reads 0.121 as before. A link to one of the old examples shows the default with the note that the data set is
not in this version.

**Signals are scored at several sizes since 2026-12-10**, so that a search does not suit its settings to one n:
at its own n and, for most, a third and a sixth of it (`src/core/signals.js` `signalSizes`), each at every seed,
and a signal's score is the mean over all of those draws, so each data set still counts once. Two that are small
already take larger sizes, three and six times their n: the age groups (30 people) and the scores by period
(about five a period). Two leave sizes out because the target cannot be seen there: the narrow box has no sixth
(one observation is in the box at n = 83, 3 at 167 and 10 at 500, and the fit at the defaults reads 0.54 against
0.28 at n), and exp(5t) is scored at its own n alone (at a third and a sixth the true curve itself leaves its
target, 0.51 and 0.60 against 0.31: the target's bows are counted in half-widths of the band, which is wider at
a smaller n, so the same curve bows by fewer of them, 11 over the whole range at a sixth and 25 at n). The rule for a size, held by a test (`test/sizes.test.js`): at seeds 1 to 5 the true
curve scores there no worse than at the signal's own n by more than 0.02; that is necessary and not enough,
which the box shows, so a size is also a judgment. It is not "the true curve scores 0": at their own n the true
curve reads 0.25 on the ramp (its flat start spans 0.30 half-widths where 0.164 are allowed, and its sharpest
bend), 0.39 on HeaviSine (one stretch that may not fall) and 0.31 on exp(5t) (bows smaller than asked), against
reviewed targets that describe a good fit there, and those were left as they are. `--own-n` scores each signal at its own n alone, as before;
a draft is made at its own n. The examples are files and have one size.

For that the x range of a signal may not depend on n or on the seed, a target's stretches being in x: the even
design is tᵢ = i/(n − 1) from 0 to 1 with both ends, where it was the paper's i/n from 1/n to 1, and a signal
with drawn x has its lowest x placed at 0 and its highest at 1, as the stand-ins have theirs at the ends of
their ranges. The even signals' noise is what it was and their x moved by less than 1/n, so their draws changed
a little: the suite at each signal's own n reads 0.083 + 0.2 × 0.193 = 0.122, where it read 0.121. With the
sizes it reads 0.089 + 0.2 × 0.204 = 0.130 at the defaults and 0.073 + 0.2 × 0.222 = 0.117 under shaped bends
(0.104 at own n), which leveled differences trail by more than 0.01 on 18 of the 35 and lead on 13. Every number
above this paragraph is at each signal's own n on the paper's design, and the log of a design scored before does
not go on. What the sizes show at the defaults, as a mean over seeds 1 to 5 at n/6, n/3 and n: the sine 0.129,
0.072, 0.022; Cleveland's curve 0.377, 0.309, 0.155; the line 0.178, 0.139, 0.123; the step 0.181, 0.155, 0.220.
Larger sizes were read too and are not scored, but for the two above: the step, the box and the ramp get worse
as n grows (the step 0.318 at 3n and 0.418 at 6n), and the true curve itself begins to miss a little at 3n and
6n on the exam pass rates and the yield (up to 0.063); why was not looked into. In the bootstrap band (`--set
region=boot`) the suite with the sizes reads 0.101 + 0.2 × 0.198 = 0.141 and no region fails at a size that
did not fail before: the one failure is the exam pass rates at their own n and seed 5 (a half-width of 0). The
tables of a search or a design have a column `n` beside `seed`.

**A fifth stand-in, `crowded-top`** (2026-12-11): a rate against a share, sparse and flat at low shares and
crowded at the top, where it rises and spreads out. Set by hand in round numbers off a summary of a data set
that cannot be shared, in bins of x (`src/core/standins.js` CROWD): 200 units from 10 to 100%, 40% of them
within 2 points of 100 (2·U³ below it, so most at the very top) and the rest 2 points and an exponential of mean
15 below; a mean of 1.5 + 1.5·e^(−(100 − share)/10); lognormal noise of mean 1 whose log has an sd of 0.25 at a
rate of 1.5 and 0.4 at 3, so the spread grows with the rate (an sd of about 0.4 at the low end and 1.2 at the
top) and is skewed to the high side. Its target is a draft from its fit at seed 1, not reviewed, with one change
by hand: the level stretch the draft gave, 10 to 82.7, is where the true curve has risen 0.27 already, and it
was cut back to 70 (risen 0.07), so that the truth meets it (0 at its three sizes and seeds 1 to 5 but 0.001 at
n = 33, seed 2). The fit at the defaults scores 0.021 on average over its sizes and seeds, 0.285 on its worst
draw (n = 33, seed 2). The suite of 35 reviewed targets does not count it and reads as before.

## In the app

When a data set has a target, the app shows its score under the chart: how much of the target the fit drawn
misses (0 to 1, see Scores below), at the settings as they are, so it moves as you move them. Served from this machine (`npm run serve`), the panel
is the target's editor, always open where the data set has a target (or **Add a target** where it has none): a row
per feature with its kind, stretch, weight, scale and violation,
bars on the chart for the stretches. No row is selected when a data set is opened; a click on a row or its bar
selects it, and a second click (on the row, not in one of its fields, or on the bar) leaves it. Under the rows a
hint says what the selected feature's kind asks and how it is read, or with none selected how to select one
(since 2026-12-11; it was a paragraph on every kind at once). For the selected row there is a knob on the x axis
at each end (a `band`: two
more on the y axis; a `max` or `min`: two more along the top of the plot, for its area). A selected `bow` is
drawn on the chart as well: the chord of the fit over the stretch, an arc for each limit, the range between them
shaded, and a dashed arc for the fit's own reading, red when it is outside. An arc is the parabola with that bow
on the chord, so its distance from the chord at the middle is the limit in median half-widths; the knob there
moves the limit. The arcs show how much the fit may bend, not where it must run: the fit is judged by its
reading, not by staying between them. A selected `sharpest` marks the piece of the fit that turns most, and from
the piece's end draws directions: straight on (thin), each limit with a knob to drag, the turns allowed shaded
between them, and dashed the direction the fit leaves in, red when it is outside. The directions are those of the
frame the bend is read in (see Features), so the angle on screen is the degrees given only when the view has
that frame's shape.
Under the violated features the panel says how much of the phase-1 fit's bending the fit keeps (see Bending
under Scores), with the two bendings in half-widths; it is not part of the score.
**Save** writes the file here (a local data set's: in `localdata/targets/`) and `index.json`, the list of targets the app reads; other
servers get a download instead. Leaving a data set, for another or for the gallery, saves its target if it was
changed (since 2026-12-11), and the panel says so; where that save fails (a server that does not take writes, or
a target that is not valid) the changes stay in the page, the panel says so, and nothing is downloaded. **Revert**
puts a target back as last saved, which is the way to leave changes unsaved. Closing or reloading the page does not
save. A target is not a setting: it is not in links or the undo history. The arrows **←** and **→** beside them
(since 2026-12-12) go to the data set before or after this one in the picker's order (the examples, the local data
sets, the simulated signals), naming it in their tip, for reviewing the targets in turn; leaving saves as above.
They are there too where a data set has no target yet.

## Reviewing a file

Open its `view` link in the app (`npm run serve`), compare the fit with the features, then, in the editor or in
the file:

- raise the weight of what must be right and lower the weight of what matters little;
- delete features you don't care about;
- correct what the default fit gets wrong (the straight line: `straight` over the whole range, `bends` `[0, 0]`);
- move or widen stretches;
- set `"reviewed": true`. `note`, on the file or on a feature, is for anything worth remembering.

`ozone-annual.json` is a reviewed example with weights: the minimum weighs 5, the fall before it and not falling
after it 1, the rise after it 0.5, and a straight start to the fall 0.25.

## Features

Heights are in half-widths of the region, the scale of what the data can tell apart: always the same region, the
yardstick (the P-spline band with Bayesian covariance at 90%, λ by a feature scale of 6%), whatever region a fit
is made in or the app shows (since 2026-12-12; the panel says when the region on show is another).
For `flat`, `straight`,
`convex`, `concave` and `band`, which ask where the fit is on the stretch, it is the region's half-width there (**local**: the median of
its half-widths over the stretch); for the rest it is the median half-width of the whole region. A `sharpest`
alone is not a height: it is a turn in degrees, read in a frame as wide as the x range and as tall as the data's
y range.

| `kind` | What it asks of the fit on the stretch | Violation |
|---|---|---|
| `flat` | level | its range of values there, in local half-widths (0.025 is allowed; 0.05 until 2026-12-12) |
| `straight` | a straight line at any slope | its largest distance from the line through its two ends, as a share of that line's rise, or of a local half-width where it rises less (1% is allowed, 2% until 2026-12-12; 21% off is a miss) |
| `convex`, `concave` | bends one way only, or not at all: `convex` up (its slope never falls), `concave` down (its slope never rises), at any amount of bend | its largest distance from its convex hull (under it) or concave hull (over it), in local half-widths (0.05 is allowed) |
| `bow` | its average second derivative there, as a height, is between `lo` and `hi` (either may be left out) | how far the bow is outside the range, as a share of its width `hi` − `lo` (with one end open, of the other limit's size; 0.1 at least), so a bow off by the width of its range is a miss |
| `bending` | all its bending there, whichever way, as the same height, is between `lo` and `hi` (either may be left out) | how far the bending is outside the range, as a share: (bending − `hi`) / (`hi` + 1) over, (`lo` − bending) / `lo` under |
| `sharpest` | its sharpest bend there, the most it turns over any piece of its curve 5% of the frame's width long, in degrees, is between `lo` and `hi` (either may be left out; `hi` above 0, both 180 at most) | how many degrees the turn is outside the range, at 0.05 a degree, so 20° off is a miss |
| `up`, `down` | moves that way and does not turn back | how far it turns back, plus 1 if it does not move that way at all |
| `not-falling`, `not-rising` | does not turn back; may be level | how far it turns back |
| `max`, `min` | its highest or lowest over the local area `area: [from, to]` lies on the stretch | the distance in x from the stretch to that top or bottom, as a share of the way from the stretch to the area's end: 0 to 1 |
| `band` | stays between `lo` and `hi` (y values) | its distance outside, averaged over the stretch, in local half-widths |
| `bends` | the number of bends with their middle there is within `count: [least, most]` | 1 / (most + 1) for each bend too many, 1 / least for each too few |

The local half-width matters where the region is much wider than usual, at the ends or where the data are
sparse. A fit can move several median half-widths there without leaving the region, so in median half-widths a
`band` or a `flat` would be missed (1) long before the fit is near the region's edge; in local ones a `flat` is
missed when the fit spans a half-width of the region there, and a `band` when it is that far outside on average.
It works the other way where the region is narrow: the same distance in y counts for more. Each of these
violations says the local half-width in y, so it can be checked on the chart.

A `band` counts how far the fit is outside and over how much of the stretch: its distance outside `lo` to `hi`
(0 where it is inside) averaged over x. A fit outside all along by a half-width is missed; one that leaves at
one end costs that end's share of the stretch times how far out it is there, so a fit a half-width out over a
tenth of the stretch scores 0.1, and a short excursion costs little. (It was the largest distance outside, by
which a fit that left at one end scored as one that missed the band altogether.) The reading says the largest
distance too, and the share of the stretch where the fit is outside. Where a short excursion matters, give it a
stretch of its own.

A `max` or `min` has two ranges: the stretch, where the highest or lowest must lie, and around it the area it is
the highest or lowest of (the whole x range when `area` is left out). The top or bottom is wherever the fit is
within 0.05 of its highest or lowest over the area, so a level one counts whole: a fall that ends level has its
minimum where it is level, and a fit that rises or falls right through the area scores close to 1. Nothing here
asks the fit to turn; `up` and `down` beside the stretch do.

A `bow` generalizes `straight` to "bends this much": a little for a soft transition, a lot for the corner of a
step. It is the fit's average second derivative over the stretch, written as a height so that it has no units of
its own: how far a parabola bending that much is from its chord at the middle of the stretch (average × length²
/ 8), in median half-widths, positive where the slope increases. So `straight` is a bow of 0 (what `straight`
allows, 0.05, is in local half-widths). Three things follow from the definition:

- the average is the slope at `to` less the slope at `from`, over the length, so only the two end slopes count: a
  soft bend and a kink inside the stretch read the same. To ask for softness, add a `sharpest` with an upper
  limit;
- a stretch across a whole step, level at both ends, reads 0. A high bow at a step means a stretch over one of
  its corners;
- as a height it grows with the square of the stretch's length, so a range belongs to its stretch. The editor
  shows the fit's bow now beside the range, and the violation's tooltip gives the same average with x in shares
  of the x range, which does not depend on the length.

`bending` is for the amount of bend where the number of bends says little: a smooth fit of a sine or an
exponential is made of many small bends, and a count takes them for more than a few sharp ones. It adds up the
sizes of all the changes of the fit's slope over the stretch, whichever way they go, where the bow has their net,
and is written as the same height. So:

- where the fit bends one way only, its bending is the size of its bow; it is more by twice what the fit bends
  the other way. A bow and a bending on the same stretch say how much the fit bends and how much it wiggles;
- over a stretch where the fit turns back and forth, the bow reads about 0 and the bending says how much: a
  sine's four turns read some 90 over the whole range, and a fit that cuts their corners reads less;
- it says how much, not where: a series of bows says where;
- an upper limit over the whole range does what a bend count was for, a tidier fit among fits that show the same
  features, without taking a smooth curve for an untidy one.

Like the bow it grows with the stretch's length, and over a long stretch it is many half-widths, so its violation
is a share of what was asked and not a height: (bending − `hi`) / (`hi` + 1) over the range, (`lo` − bending) /
`lo` under it. With none allowed (`hi`: 0) a bending of 1 is a miss, as for `straight`. A simulated signal's
bending changes a little with the seed (the region's width does), so leave room: the sine's default fit reads 72
to 80 over seeds 1 to 5.

`sharpest` is for how a bend is made: spread over its stretch, or all at one place. A `bow` and a `bending` read
the same for both, since each adds up the changes of slope over the whole stretch. The sharpest bend is the most
the fit's direction turns over any piece of its curve of one fixed length inside the stretch, in degrees. A bend
spread over a long stretch puts little of its turn in any one piece; a kink puts all of it in one.

Length along a curve and direction need x and y in one unit, so the fit is read as a shape, in a **frame** as
wide as the x range and as tall as the data's y range: about the chart as first drawn. In it a direction of 45°
crosses the frame from corner to corner, and a piece is 5% of the frame's width long (`SHARP_WINDOW`): 5% of the
x range where the fit is level, and less of x the steeper it is. The piece has a fixed length along the curve and
not a fixed width in x because that is where the eye finds a bend: where a level fit starts to climb it turns by
most of a right angle in a short length, while further up, where its slope may change more, it only goes from
steep to steeper. (Read by its change of slope over a fixed width, the Oklahoma earthquakes' climb had its
sharpest bend halfway up, past the elbow.) So:

- an upper limit asks for a soft bend, wherever on the stretch it is: the fit may bend as much as the `bow`
  beside it asks, but not all at once. A lower limit asks for a corner, as at a step;
- the piece does not change with the stretch, so one limit means the same on any stretch of a data set, and the
  reading does not grow with the stretch's length as a bow's does;
- it is a size, with no direction: a `bow` on the same stretch says which way;
- the reading has a ceiling. The graph of a function turns less than 180°, and a corner between level and a
  steep rise turns less than 90°: a step's true corner reads 90°, the default fit's 77° to 79°. Where the fit is
  steep on both sides of a turn, as at a narrow peak, the reading is near the ceiling whether the top is round
  or pointed, and a limit cannot ask for a softer one: at a turn of sin(4πt) the true curve reads 96° to 99° and
  the default fit 75° to 123° over seeds 1 to 5;
- it does tell a soft bend from a sharp one where the curve is not steep on both sides. Over seeds 1 to 5 the
  default fit reads 48° to 67° on the logistic ramp, whose true curve reads 23°, and 9° to 13° on the
  exponential's rise (true: 5°);
- a bend that fits inside one piece reads the same as a kink, the turn being read from the directions at the
  piece's two ends. The fitter's bend length is in shares of the x range, and its default (0.05) is the piece's
  length where the fit is level, so a shorter bend length shows only in part: on the exponential's rise 10° to
  21° at 0.02 against 9° to 13° at 0.05, on the ramp 64° to 68° against 48° to 67°, and at the sine's turn not
  at all. A shorter piece (`SHARP_WINDOW`) would tell them apart further down, and read more noise;
- the fit's own small turns count: a straight line's default fit goes level at one end and reads 25° to 29°
  there. Leave room, as for `bending`, and look at where the piece is;
- the frame's height is the data's y range, so an outlier in y makes every direction flatter, and on a
  simulated signal the reading changes a little with the seed.

Its violation is 0.05 a degree outside the range (`SHARP_COST`), so a bend 20° sharper than allowed, or 20° short
of a corner asked for, is a miss. Until 2026-12-11 it was a share of the limit, (turn − `hi`) / `hi` over and
(`lo` − turn) / `lo` under, which at the limits written (35° to 117°) was about 0.01 a degree: a bend 10° off a
limit of 95° cost 0.1, and a search hardly saw it. It was then 0.1 a degree for a day, by which 45% of the
sharpest bends missed at the defaults counted in full (misses of 5° to 10° being common at the limits written
before), and was halved. `hi` must be above 0; for no bend at all there is
`straight`.

A `bow`'s violation is a share of its range for the same reason (2026-12-11): its distance outside in half-widths,
which it was, cost little on the narrow ranges most bows have (0.02 off a range of 0 to 0.1 cost 0.02; when
violated, the median bow cost 0.049 at the defaults) and all on the wide ones (5 off 30 to 50). Now the miss is
divided by `hi` − `lo`, or with one end open by the size of the other limit, and by 0.1 at least
(`BOW_SPAN_FLOOR`), so a range of one value or a limit of 0 does not divide by 0.

`convex` and `concave` (2026-12-11) say which way a stretch bends without saying how much, which a `bow` with
one end at 0 said before: a `bow` still asks for an amount, and a `sharpest` for how smooth the bend is (a kink is
convex). A fit is read by its distance from its hull, the greatest convex curve under it for `convex`, the least
concave curve over it for `concave`, and not by the share of the stretch whose curvature has the wrong sign,
which was asked for first: where a fit is nearly straight its curvature flips sign at random. On the one-way
bows of the reviewed targets, at the defaults and seed 1, the wrong sign covered 35% to 70% of four stretches
whose fits are within 0.01 to 0.04 local half-widths of their hulls, and still 27% to 37% when a bend had to be
of some size to count; the distance from the hull flags the one stretch with a hump that can be seen (CO2
growth, 1970.8 to 2007.8: 0.21). A straight stretch is both convex and concave. The reading also gives the share
of the stretch where the fit is more than 0.05 from its hull.

A `bends` count is violated by a share of what was asked, so that a fit one bend over is told from a fit ten
over. Each bend over the most costs 1 / (most + 1): with at most 3, one too many is 0.25, and 7 bends or more
miss the feature; with none allowed, the first bend misses it. Each bend short of the least costs 1 / least, so a
fit with none of them misses it.

All but `bends` are read from the curve itself; `bends` uses the fitter's own count, as the app's readout does.

## Scores

A fit's score on a data set is how much of the target it misses, from 0 (every feature shown) to 1 (all missed):

- each feature's violation counts up to 1. Heights are in half-widths of the region (see Features), the scale of
  what the data can tell apart, so a feature off by 1 is missed, and how much further off it is does not outweigh
  the rest. The violations of `max`, `min`, `bends`, `bending` and `bow` are shares, 1 for a miss, and a `sharpest`'s is
  0.05 a degree;
- a feature's `"scale"` (1 when left out, since 2026-12-12) says how strictly it is read, for a feature the
  region's half-width judges too leniently, where the region is wide beside what is a miss of it by eye:
  Montana's monthly deaths have half-widths of about 8, so a fit that misses the 1997 spike by about a death is
  0.15 half-widths off, and the data set scored 0.077 at the defaults with that miss the largest of its three.
  Raising its weight cannot do this: the score is an average of the violations by weight, never more than the
  largest. Where the kind is read in half-widths against a tolerance (`flat`, `convex`, `concave`, and turning
  back for `up`, `down`, `not-falling` and `not-rising`), what is read is multiplied by the scale before the
  tolerance comes off, so the scale is the number of the feature's units to a half-width: the fit's last 10% of x
  there rises 0.04 half-widths, within flat's tolerance however it was multiplied after it, and at a scale of 4
  spans 0.16, 0.135 beyond. Elsewhere the violation is multiplied by it: at 4, the spike's 0.15 counts 0.60. The
  report shows the reading at the scale (`spans 0.16 at scale 4, 0.14 beyond the tolerance`, `0.15 × scale 4 =
  0.60`);
- the score is the violations' root mean square, each counting by its weight: √(Σ weight × violation² / Σ weight).
  So a weight says how much a feature matters beside the others of its target, and a data set does not count
  for more because more was written about it. Until 2026-12-11 it was the mean, Σ weight × violation / Σ weight,
  by which a miss among many features that are met was diluted by their number: one miss among six equal
  features read 1/6 = 0.167, so a thorough target counted each miss for less in the suite than a sketchy one.
  By the root mean square it reads √(1/6) = 0.41, and violations that are all the same size read as they did.
  Every feature still counts, unlike a score from the worst few. The suite of 35 reviewed targets at seeds 1 to
  5 reads 0.180 at the defaults (0.099 by the mean), the worst the Nile at 0.651 (0.428); the largest changes,
  0.18 to 0.25 each, are the xkcd curve, the bike rentals, the Nile, the methane growth, Cleveland's curve and
  the box. The truth's small misses read about 2.2 times higher, and the two tests that bound them went from
  0.02 to 0.045;
- a fit that leaves the region, or fails, scores 1.

Over several data sets the scores are combined by their mean, with the worst beside it, so that a better mean
bought by ruining one data set shows. A data set counts once: a simulated signal's score is its mean over the
seeds asked for. A target's own `"weight"` (1 when left out) makes its data set count for more or less in the mean.
It leaves the data set's own score as it is: a search ranks settings the same whether a data set weighs 3 or its
score is multiplied by 3, as the weights add up to the same at every setting. A feature's scale changes the score
itself.

Only reviewed targets enter the mean a search over the settings minimizes (with their bending on top, below).
The drafts describe the fit they were made from (shaped bends at the defaults) and score 0 there, so they would
hold any search at that setting; they are reported apart.

`npm run targets:score` shows all this for the default settings, with each data set's violated features. Options
go after `--`:

- `--reviewed`: the reviewed targets only;
- `--seeds 1,2,3`: the simulated signals at these seeds;
- `--set logRatio=-2.3,flat=0.2`: these settings instead, with the defaults' scores and the change beside them;
- `--data ozone-annual,step`: these data sets only;
- `--with-local`: with the data sets in `localdata/` too, which are left out otherwise (Local data sets, above);
- `--bending-weight 0.1`: the weight of the bending share in what a search minimizes, which is printed under the
  scores (0.2 unless given; see below).

### Bending, the implicit target

Two things are asked of every fit whatever its target says. It stays inside the region (or it scores 1). And it
is no more ambitious than it needs to be, which no feature can say: of two fits that show a target's features
alike, the one that bends less is the better. So every fit's **bending share** is read and shown beside its
score: the fit's bending over the whole x range (as the `bending` feature reads it, whichever way it bends) as a
share of the phase-1 fit's, the curve that follows the data without restraint. 0 is a straight line, 1 a fit
that bends as much as phase 1 found; a fit with sharper corners than the phase-1 fit can pass 1.

- **Why a share:** the bending alone does not compare between data sets. At the defaults it runs from none to
  some 330 half-widths, as the data ask.
- **The phase-1 fit** is the P-spline the region is built around, what the chart draws as the phase-1 fit. One
  that bends less than 1 half-width counts as bending 1, so that the share is not the ratio of two bendings the
  data cannot tell from none.
- **It is not part of a score.** A score stays what the target says is missed. A data set's bending share is the
  mean over its seeds, and a setting's the mean over the reviewed data sets, combined as the scores are.
- **A weight makes it count.** A search minimizes the mean score + w × the mean bending share, and the scores
  and the design tool print that sum beside the score. w is 0.2 unless `--bending-weight` gives another
  (`BENDING_WEIGHT` in `tools/targets.mjs`); at 0 the search minimizes the score alone. A fit that fails counts
  as a share of 1 there.
- **It trades against the targets, and the weight decides.** The settings the targets like best bend more than
  the app's defaults of the time did (those before 2026-12-06, see Searching the settings), on the very data
  sets they improve. Measured on the 39 reviewed targets (seeds 1 to 5), those defaults kept 0.21 of the bending
  and the two best regions of a covering array of the grids 0.26 and 0.29, with scores some 0.02 lower: a weight
  of about 0.05 breaks ties between settings that score alike, and from about 0.25 to 0.45 the bending outweighs
  what those targets gain. The default, 0.2, is just below that.
- **What it does not see:** it counts wanted bending too (a target that asks for a corner works against it
  there), and only the bending half of ambition: a steep straight line bends nothing and is not flat. On a
  plateau of a knob, where the fits are the same, so is the share.

## Searching the settings

`npm run targets:search` looks for the settings the reviewed targets like best, of the fit and of its region (The
knobs, below): it minimizes their mean score with 0.2 × their mean bending share on top (see Bending, under
Scores), starting from the defaults.

- **How:** each round scores every other value of every knob on the screen's grids (`KNOB_VALUES` in
  `tools/screen-knobs.mjs`) with the rest held, and makes the one move that lowers the score most. It stops when
  no move lowers the score by more than 0.001, the last digit the report shows; smaller gains are a fit shifting
  a hair inside a violation, not a feature won. On a plateau it stays put, so a knob the targets do not care
  about keeps its default.
- **What it finds:** a local optimum on those grids. A gain that needs two knobs moved at once is not found, nor
  a value between two grid values, but for the knobs that are moved together (The knobs).
- **What it prints:** the moves, the result beside the defaults (and which knobs ended at the end of their
  grid), each knob's score across its grid at the result, and every target at the result beside the defaults,
  drafts included, so what the result does to the data sets not yet judged shows. It ends with the `--set` to
  score the result again and a link for the app (which has no rounding limit setting).
- **With few reviewed targets** the result is what suits those data sets, and the report says so. With none it
  refuses.

### The knobs

The search and the design tool move these (`KNOB_DEFAULTS` and `KNOB_VALUES` in `tools/screen-knobs.mjs`; the
names are the app's, so `--set` and a link read alike). In a design given as levels, level 1 is the first value
listed.

| knob | default | values | acts |
|---|---|---|---|
| `logRatio` | −2 | −4, −3.5, −3, −2.75, −2.5, −2.25, −2, −1.75, −1.5, −1.25, −1, −0.5, 0 | every penalty but leveled differences and pieces |
| `flat` | 0.2 | 0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.4, 0.5 | every penalty but leveled differences and pieces |
| `bendLength` | 0.01 | 0.01, 0.02, 0.03, 0.04, 0.05, 0.06, 0.08, 0.1, 0.15 | shaped bends |
| `extremumCost` | 2 | 0, 0.5, 1, 1.5, 2, 2.5, 3, 4, 6 | shaped bends |
| `inflectionCost` | 2 | 0, 0.5, 1, 1.5, 2, 3, 4 | shaped bends |
| `roundingLimit` | 0.2 | 0.05, 0.1, 0.15, 0.2, 0.3, 0.5, 1 | shaped bends (not a setting of the app) |
| `epsilon` | 0.1 (0.01 until 2026-12-12) | 0.01, 0.03, 0.1, 0.3, 1 | every penalty but pieces |
| `logKappa` | 5 (3.5 until 2026-12-12) | 3, 3.5, 4, 5, 6 | every penalty but pieces |
| `penalty` | leveled (shaped until 2026-12-07) | shaped, sparse, power, quadratic, leveled, pieces | always |
| `q` | 1 | 0.25, 0.5, 0.75, 1, 1.5 | the power penalty |
| `fitScale` | 0.16 (0.13 until 2026-12-12) | 0.08, 0.1, 0.13, 0.16, 0.2, 0.25, 0.3, 0.4, 0.6 | leveled differences |
| `dataWeight` | 0 (0.01 from 2026-12-12 to 2026-12-13) | 0, 0.001, 0.01, 0.03, 0.1, 0.3, 1 | leveled differences |
| `leveling` | 0.2 (0.25 until 2026-12-12, then 0.2, 0.15 and 0.2 that day) | 0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.5, 1 | leveled differences |
| `levelSpan` | 0.1 | 0.1, 0.15, 0.2, 0.3, 0.4 | leveled differences |
| `levelSpanTo` | 0 | 0, 0.25, 0.4, 0.5 | leveled differences |
| `straightening` | 0.15 (since 2026-12-12; 0.05 earlier that day) | 0, 0.0025, 0.005, 0.01, 0.02, 0.05, 0.1, 0.15, 0.2 | leveled differences |
| `straightSpan` | 0.2 (since 2026-12-12; 0.1 earlier that day) | 0.03, 0.05, 0.1, 0.2, 0.3 | leveled differences |
| `straightTolerance` | 0.1 (since 2026-12-12) | 0, 0.05, 0.1, 0.2, 0.5, 1 | leveled differences |
| `pieceRatio` | −1.6 (since 2026-12-13; 0 before) | −3, −2.5, −2, −1.6, −1, −0.5, 0, 0.5, 1, 1.5, 2 | flat and sloped pieces |
| `pieceFlat` | 0.25 (since 2026-12-13; 0.2 before) | 0, 0.05, 0.1, 0.25, 0.3, 0.5, 1 | flat and sloped pieces |
| `pieceLength` | 0.1 | 0.03, 0.05, 0.1, 0.2, 0.3, 0.5, 1, 2, 5, 10 | flat and sloped pieces |
| `alpha` | 0.9 | 0.7, 0.8, 0.85, 0.9, 0.95, 0.99 | always |
| `lambdaMode` | scale | scale, gcv, aic, silverman, rot | the two bands |
| `featureScale` | 0.06 | 0.04, 0.06, 0.08, 0.1, 0.15, 0.2, 0.3 | the two bands, λ by feature scale |
| `undersmooth` | 0.25 | 1/64, 1/16, 1/4, 1 | the two bands, every other choice of λ |
| `region` | band | boot, band, An | always |
| `bootWeights` | matched | matched, dirichlet | the bootstrap band |
| `covariance` | bayes | bayes, sandwich | the P-spline band |
| `diff` | 2 | 1, 2, 3 | the two bands |
| `family` | blocks | blocks, quarter, every | Aₙ |
| `anShare` | 0.08 | 0, 0.04, 0.08, 0.15 | Aₙ |

The last ten make the region. `region` says which: the bootstrap band, the P-spline band or Aₙ, not the two
constructions the app has for comparison (the pointwise percentile band and the band capped at the refits).
`alpha` is its coverage. The two bands share how their P-spline's λ is chosen, with the feature scale or the
undersmoothing that goes with the choice, and the order of its penalty (`diff`); the bootstrap band has its
weights and the P-spline band its covariance. Aₙ has its intervals (`family`, without the family of every
interval, which is refused above 300 distinct x) and the shortest of them as a share of the x range (`anShare`);
its τ is calibrated for the coverage, as in the app by default. The last six were added on 2026-12-09
(`METHOD_KNOBS`): a design has them when its `--knobs` name them, and the search does not move them. `penalty` is the ambition penalty and
`q` the power penalty's exponent. The five after `q` are leveled differences' (PLAN §1.4d to §1.4f): `fitScale`
is their ambition, as the shortest features the fit keeps, in place of `logRatio`; `dataWeight` the weight ω of
the observations' least squares; and the leveling, a cost on the rise of every span of x: `leveling`, in
median half-widths, on spans of length `levelSpan`, or of lengths up to `levelSpanTo`. Until 2026-12-07 the
penalty was tapered differences (`penalty=tapered`, with `taperInner`, `taperSpan` and `taperSpanTo` for the
three knobs of the leveling), named for a taper, heavier costs within a reach of each end of x, that had four
knobs more (`taperReach`, `taperStraight`, `taperFlat`, `taperLevel`); they were taken out, then the taper itself
from the fitter (see "The ends' knobs are taken out", below), and the penalty was renamed for what is left. The
three after the straightening's are flat and sloped pieces' (PLAN §1.4i, added to the tools on 2026-12-13): their
own a/ε (log₁₀), the cost φ of a flat piece at length 0 and the length ℓ by which flat pieces get cheaper and
sloped ones dearer. Their region is hard and their ambition is ε·10^`pieceRatio`, so neither `epsilon` nor
`logKappa` acts under them, nor `logRatio` and `flat`; they need a band, and a fit in Aₙ fails (scores 1). A
`--set`, an `--add` or a design's column under an old name is refused (it is not a knob, or not a penalty), and
the log of a design scored under the old names does not go on (a setting's key has the names); the app still
reads a link written with them.

- **A knob that does not act** at a setting (the last column) changes nothing there. Two settings that differ
  only in such knobs are one setting: the search does not move those knobs, the design tool scores the setting
  once, and the tables name them in `inert`, where their values say nothing. Whether a knob acts is read from
  the penalty, the region and the choice of λ, each as it is written: under Aₙ neither the choice of λ nor
  what goes with it acts, whatever choice is written there. Among leveled differences' knobs some values leave another knob nothing
  to act on (`leveling` 0: the two span lengths; a `levelSpanTo` at or below `levelSpan`: the one length);
  such settings are scored as the separate settings they are written as, and give the same fit.
- **Knobs moved together.** The ambition a/ε is on another scale under each penalty, so another penalty at the
  same `logRatio` would always lose: the quadratic penalty at shaped bends' default leaves the region on 13 of
  the 33 bundled data sets. The search scores each other penalty at every `logRatio` of the grid and counts it
  by the best, and each other choice of λ by its best feature scale or undersmoothing (`LINKED_KNOBS` in
  `tools/search-settings.mjs`); a move sets every knob moved along, and the report says `with` what. Leveled
  differences are scored at every `fitScale`, which is their ambition, and flat and sloped pieces at every
  `pieceRatio`.
- **`q` is moved with `logRatio` too.** Under the power penalty the `logRatio` a `q` likes best rises as `q`
  falls. On the reviewed targets at seeds 1 to 5, with `flat` 0.15 and `featureScale` 0.06 (score + 0.2 ×
  bending, the best of the `logRatio` values tried for each `q`, some of them off the grids):

  | `q` | 0.1 | 0.15 | 0.2 | 0.25 | 0.3 | 0.35 | 0.4 | 0.5 | 0.75 | 1 | 1.5 |
  |---|---|---|---|---|---|---|---|---|---|---|---|
  | best `logRatio` | 0.5 | 0 | −0.25 | −0.5 | −0.75 | −0.75 | −1 | −1.5 | −2.25 | −2.75 | −4 |
  | score there | 0.150 | 0.132 | 0.121 | 0.111 | 0.127 | 0.129 | 0.139 | 0.168 | 0.196 | 0.204 | 0.243 |

  Moved alone from `q` 0.25 at `logRatio` −0.5, the grid's other values read 0.222, 0.417, 0.606 and 0.707, far
  worse than they are. Below 0.25 nothing is gained, so the grid ends there; `q` 1.5 has its best at the low end
  of the `logRatio` grid.
- **Links chain.** A linked knob's value counts by its own links in turn: another penalty is scored at every
  `logRatio`, and at every `q` that acts under it with every `logRatio` (65 settings for the power penalty), and
  a move sets all three. From the defaults the power penalty so reads 0.132, with `q` 0.25 and `logRatio` −0.5;
  at the default `q` of 1 it read 0.206, and the search still makes no move from the defaults (0.117).
- **A linked value is flattered a little,** and unevenly. It counts by the best of a grid of scores, and the
  score is jumpy from one setting to the next: the 0.111 above stands on a ridge that reads 0.12 to 0.13 beside
  it. The power penalty counts by the best of 65 scores, the sparse and the quadratic one by the best of 13,
  leveled differences by the best of 9 (their `fitScale`s), and the penalty the search stands at by its one.
  From the defaults as they were before 2026-12-07 (a scale of 0.25, a reach of 0.4, 0.1 on spans of 0.2)
  leveled differences so read 0.161, with `fitScale` 0.13, against 0.190 at their default scale of 0.25, and
  that is one data set: Oklahoma's fit is outside its region by more than 1% from a scale of
  0.16 up (largest ratio 1.013 there, 1.007 at 0.13) and scores 1 there, 0.119 below. Without it the scales
  from 0.08 to 0.3 read alike (0.161 at 0.08, 0.1 and 0.13; 0.186, 0.188, 0.190 and 0.193 from 0.16 to 0.3,
  0.023 of each Oklahoma's), then worse (0.227 at 0.4, 0.311 at 0.6).
- **`dataWeight` and `epsilon` move leveled differences' ambition too.** At a held `fitScale` the ambition is
  (ε + ω)·(fitScale/2π)⁴, so a `dataWeight` of 0.1 in place of 0.01 is 5.5 times the ambition beside the heavier
  data term. The search moves each alone, as it moves `epsilon` with a/ε held under the other penalties; no
  link from `dataWeight` to `fitScale` has been measured to be needed. With no data term, the default, every
  cost of leveled differences is in units of ε, and `epsilon` acts through κ/ε alone: on a fit that reaches its
  region's edge, and by little (the reviewed targets score the same to three digits at 0.01 and 0.02).
- **A fit is measured with the yardstick,** one fixed region, whatever region it was made in: the P-spline band
  with Bayesian covariance at 90%, λ by a feature scale of 6% (`src/core/targets.js` `YARDSTICK`), per data set
  and seed. It is made in its setting's own region and must stay inside that one (else it scores 1). But a
  target's limits are in half-widths, and over these grids the median half-width runs from some 0.6 to 1.3 times
  the default's: in its own half-widths a wide region's fit would miss less for no other reason than that its unit
  is larger, and a region that nearly closes on a level stretch would magnify its drift. So the features, and the
  bending share and the phase-1 fit it is a share of, are read in the yardstick. Until 2026-12-12 the yardstick
  was the region at the defaults of the day, which moved every limit when a default did: it was the bootstrap
  band at 8% until 2026-12-09 (below, "The P-spline band is the default region") and the P-spline band at 6%
  since, and no score from before then can be set beside one from after. On 2026-12-12 it was fixed as that
  band, so it no longer follows the defaults, and the app's score panel reads it too (it read the region on show
  until then). `score_own_region` in the tables is the score in the setting's own half-widths.
- **A fit in Aₙ is read as a curve.** Aₙ is not a band: its boxes are intervals of observations, each holding
  the fit's mean there, and it has no half-widths along x and no phase-1 fit. A fit made in it stays inside or
  leaves by its own boxes (the largest ratio is Aₙ's |w(I)|/c), and is then read from its coefficients on the
  yardstick's check grid, where its features and its bending are measured as every fit's are; the app scores it
  so too (since 2026-12-12; before, it had no score there).
  `score_own_region`, `half_ratio` and `region_ed` are empty for it. The leveling is in median half-widths, and
  under Aₙ that is the median over its boxes, wide intervals and narrow ones alike: the same `leveling` is not
  the same pull there as in a band. The calibration of τ, a simulation of the multiscale statistic on the data
  set's x and intervals, is kept by the intervals and used at every coverage.
- **Nothing counts what a region claims.** A lower coverage, or a stiffer first fit, gives a narrower region
  for a weaker statement about the data. The targets judge the fits made in it and nothing else does, so a
  setting that wins by a region that says less is the reader's to weigh.
- **The data term needs the observations.** Leveled differences with a `dataWeight` above 0 fit the data
  beside the region, so the scoring hands the fit each run's x and y (`fitAt`'s `proto.data`); a study that
  calls `fitAt` with a region alone is refused there.
- **Bend counts are judged for shaped bends only,** as in the app. Under another penalty a target's `bends`
  feature is not judged and the score is over its other features: 13 of the 39 reviewed targets have one, about
  a sixth of their weight. A penalty other than shaped bends is so judged on a little less.
- **Regions cost more than fits:** some 7 times the fits of a setting. They are kept, per data set and seed, by
  their knobs, so a search makes each once; a design whose rows nearly all have their own region knobs takes
  several times as long as one that leaves them out.

**The app's defaults are a result of it** (2026-12-06). A covering array of the grids (Scoring a design) gave the
region to start in, and a search from its best neighborhood, at weight 0.2, ended at `flat` 0.2, `bendLength`
0.01, `inflectionCost` 2, `logKappa` 3.5 and `epsilon` 0.01, with `logRatio` −2 and `extremumCost` 2 as they
were. Before, the five were 0.15, 0.05, 1, 4 and 0.1.

- On the 39 reviewed targets at seeds 1 to 5 the mean score went from 0.087 to 0.066 and the bending share from
  0.21 to 0.26: 0.130 to 0.117 as the search counts it. A single setting's score is partly luck, so the two
  were also read as the mean over 32 settings near each: 0.131 around the defaults before and 0.118 around the
  search's start, which differs from its result in `logKappa` alone (6).
- `flat`, `bendLength` and `inflectionCost` carry it. `logKappa` and `epsilon` are on a plateau: with them at 4
  and 0.1, as before, the result reads 0.119, a difference within what a single setting's score moves by
  chance.
- The search also ended at a rounding limit of 0.05. The app has no such setting and the fitter's 0.2 stays:
  the two score alike here (no run differs by more than 0.0002), a bend this short being hardly rounded.
- Not every data set gains: `chicago-deaths-temperature`, `bike-sharing-temperature`, `dog-ages` and `sine`
  score worse than before, on the limits of their sharpest bends.
- The readings of "the default fit" quoted under Features (its bending on the sine, its sharpest bends on the
  step, the ramp and the exponential) were taken at the defaults before. With a bend length of 0.01 the default
  fit's bends are sharper than those readings say.
- A search from the defaults now starts here, and a `--set` or `--add` that names only some knobs leaves the
  others at these values, not at those it had when it was written.

**So are leveled differences' defaults** (2026-12-07, when they were tapered differences: the tables and the
scripts kept with them have `penalty=tapered`, `taperInner`, `taperSpan` and `taperSpanTo` for what is written
here as `leveled`, `leveling`, `levelSpan` and `levelSpanTo`): `fitScale` 0.13, `taperReach` 0, `leveling` 0.25 and
`levelSpan` 0.1, from 0.25, 0.4, 0.1 and 0.2. On the 39 reviewed targets at seeds 1 to 5 they read 0.093 + 0.2 ×
0.250 = 0.143, from 0.151 + 0.2 × 0.197 = 0.190 (shaped bends at the defaults: 0.109).

- The design was a covering array of strength 3 held at this penalty: 859 settings of thirteen knobs, the nine of
  leveled differences with `epsilon` and `logKappa` on their grids, the fit's feature scale at 0.04, 0.06, 0.8 and
  1 beside its grid's nine values, and the region at three values each of `featureScale` (0.06, 0.08, 0.1) and
  `alpha` (0.85, 0.9, 0.95). `tools/covering-design.mjs` covers the committed grids with the penalty free, so a
  script kept with the design made it (`localdata/covering/tapered3-design.mjs`: no knob is nested with the
  penalty held), written as values and scored without `--levels`. No fit failed; 137 of 64,650 runs did not
  settle. The travel and the bend of PLAN §1.4g, which the fitter then had, were off.
- Over the whole array the median setting reads 0.283 and the best 0.143. What separates them: a weight outside
  the region of 10⁵ or more (at `logKappa` 3 and 3.5 a setting has 30 and 22 of its 75 runs outside their
  regions on average, at 5 and 6 it has 6 and 2), a fit's feature scale of 0.25 or less, and some cost on the
  spans inside (`leveling` 0 is the worst value of any knob). Among the settings with all three the scores are
  a plateau, 0.189 at the median, on which a knob's values have medians from 0.179 to 0.211.
- Coordinate searches on the design's grids from its four best rows, from the defaults before and from a setting
  picked by eye (`fitScale` 0.16, `dataWeight` 0.1, `taperReach` 0.15, `taperStraight` 2, `taperFlat` 1,
  `levelSpan` 0.15, `levelSpanTo` 0.25: 0.184) ended at 0.136 to 0.145, each with the mean over its one-step
  neighbors within 0.01 of it (0.140 to 0.155; 0.184 and 0.191 around the two starts named). The four best
  (0.136 to 0.141) have a scale of 0.08 or 0.13, 0.15 to 0.25 on spans of 10% to 15% of one length, and a reach
  of at most 0.15; the two that ended at 0.145 kept a reach of 0.4, one of them with 0.1 on spans of 20%.
- The defaults are the best of them with the region's knobs, `epsilon` and `logKappa` as they were: all free
  the search read 0.136 with `featureScale` 0.06, `alpha` 0.85, `epsilon` 0.03 and `logKappa` 5, of which the
  region's two are worth 0.007 and the fit's two nothing (0.1427 with them and without). Every search moved to
  that feature scale and that coverage, the ends of the three values tried; smaller ones were not tried, and
  the region's defaults, which shaped bends share, stay.
- Each knob moved alone from these defaults, the sum: `fitScale` 0.149, 0.148, 0.147, 0.145 from 0.04 to 0.1,
  **0.143** at 0.13, 0.145 at 0.16, then 0.173, 0.177, 0.183, 0.213, 0.269, 0.351 and 0.427 from 0.2 to 1;
  `dataWeight` 0.146 at 0, 0.144 at 0.001, **0.143** at 0.01, 0.149, 0.177, 0.182 and 0.197 from 0.03 to 1;
  `taperReach` **0.143**, 0.142, 0.144, 0.147, 0.151, 0.156 and 0.167 from 0 to 0.5; `leveling` 0.423, 0.265,
  0.198 and 0.167 from 0 to 0.15, **0.143** at 0.25, 0.151 and 0.166 at 0.5 and 1; `levelSpan` **0.143**, 0.151,
  0.164, 0.190 and 0.204 from 0.1 to 0.4; `levelSpanTo` 0.161, 0.186 and 0.196 at 0.25, 0.4 and 0.5. Spans of
  3%, 5% and 7% with 0.25, 0.5 or 1 on them (and `epsilon` 0.03, `logKappa` 5) read 0.143 to 0.193, the best
  with 0.5 on spans of 5% or 7%: nothing is gained below 10%.
- Half of the gain is Oklahoma's fit coming back inside its region, where it scored 1: without that data set
  the defaults before read 0.163 and these 0.141. Its fit leaves again from a scale of 0.2 up (0.173 there,
  0.146 without it).
- Against the setting picked by eye, the better: Oklahoma, two local data sets, the exponential, GISTEMP, the
  Nile (0.256 to 0.158) and corn rainfall; the worse: ozone and wind (0.017 to 0.076), nostalgia music (0.020 to
  0.072), gapminder, Tukey's coal and the exam pass rates. Against shaped bends the steps stay the weak place: the box 0.416 against 0.218, the
  step 0.273 against 0.132, heavisine 0.366 against 0.144, the Nile 0.158 against 0.037.
- With a reach of 0 the three costs at the ends (`taperStraight`, `taperFlat`, `taperLevel`) have nothing to act
  on at the defaults. The fitter's own defaults (`fit.js` `LEVELING_DEFAULTS`) are as they were, as shaped bends'
  are: the app and the tools pass every value. (They have had the spans' three values alone since the taper
  was taken out, below.)
- **The ends' knobs are taken out** (2026-12-07, after the data term went off: fewer moving parts).
  `taperReach`, `taperStraight`, `taperFlat` and `taperLevel` are no longer settings of the app, fields of a
  link or knobs of these tools, and the taper at the ends is then taken out of the fitter too (`fit.js`:
  the weights toward the ends, the cost on slopes there and the spans from an end, with their tests; commit
  716c68c has them). No fit moved at either step: the five
  settings scored for the data term read as they did after each, every number of their 450 runs equal (the
  defaults 0.102 + 0.2 × 0.224 = 0.146); and across the fitter's change the fits, their a* and their objective
  on sixteen cases are the same to the last bit. What is given up is what the reach's profile above shows, nothing within the
  score's noise (0.142 at a reach of 5% against 0.143 at none, 0.167 at 50%), and the setting picked by eye,
  which had a reach of 15%: 0.184, so no loss. The searches and the profiles above are of the nine knobs there
  were, and stand as measured. A link with one of the four fields is read without it, and the app says which
  it ignored; a `--set`, an `--add` or a design's column that names one is refused (it is not a knob), and the
  log of a design scored before does not go on (a setting's key has four names fewer). What the three knobs
  that remain do, as the app now words them: `leveling` ("leveling, by") is a distance in median half-widths,
  by which each end of a steady trend moves toward the other at most, and a trend that rises less than
  12 × span × (1 − span) × it across the whole x range is leveled whole (0.27 half-widths at the defaults;
  with several lengths, 12 × (1 − span) × their mean length × it); `levelSpan` ("leveling span") is the
  length compared over, so no level stretch is shorter and a rise narrower than it is widened; `levelSpanTo`
  ("longest span") asks for several lengths. Measured on a line in a region too wide to hold it, at the
  defaults: a trend of half that rise keeps none of it, one just below it a tenth, one of twice it 40% and one
  of six times it 68%, with each end moved in by 0.3 to 0.65 of `leveling` and by 1.0 of it at six times;
  with spans of 20% or more, or of several lengths, the edge is sharp (1% kept just below it, 6% to 8% just
  above).
- A link, a `--set` or an `--add` written before that leaves out one of the four knobs now reads it at the new
  value.
- **The data term is off by default** (`dataWeight` 0, decided 2026-12-07 after the search: one moving part
  fewer). The numbers above are with it at 0.01, as it was. At 0 the defaults read 0.102 + 0.2 × 0.224 = 0.146
  (0.143 without Oklahoma, 0.133 there against 0.052), 0.003 more than with it, which is less than neighboring
  settings differ by: the fit bends a tenth less and misses the targets a little more. What `dataWeight` sets
  is the share of the pull that goes to the observations and not to the region's center, ω/(ε + ω): none
  0.146, a third 0.142, a half 0.143, two thirds 0.147. The two fits lie 0.02 of a half-width apart on average
  (the median over the bundled data sets at seed 1) and 0.1 where they differ most, mostly at an end of x; the
  most 0.44 (the commute's right end). Better with the data term at 0.01: Oklahoma, ozone and wind (0.147 to
  0.076), the exponential, the Nile (0.208 to 0.158), dog ages and the exam pass rates; better without: GISTEMP,
  Montana's death rate, nostalgia music.
- The tables are in `localdata/search-results/` (`2026-12-07-tapered3`, with `-climb`, `-probe`, `-omega`,
  `-no-ends`, `-no-ends-fitter` and `-renamed`), on this machine only: the folders keep the penalty's name of
  the time, and all but the last have its knobs' too.

**The default penalty is leveled differences** (decided 2026-12-07; `penalty` in the app's state and in
`KNOB_DEFAULTS`). No fit moved: a setting is the fit it was. What moved is what "the defaults" are.
- **The scores.** On the 39 reviewed targets at seeds 1 to 5 the defaults now read 0.102 + 0.2 × 0.224 = 0.146;
  shaped bends at their defaults, the defaults before, read 0.058 + 0.2 × 0.256 = 0.109. Leveled differences
  score worse on 25 of the 39 by more than 0.01, better on 11 and within 0.01 on 3. The largest losses are the
  data sets with steps: the box 0.218 to 0.443, heavisine 0.144 to 0.367, the Nile 0.037 to 0.208, the step
  0.132 to 0.274; then Oklahoma (0.006 to 0.133), Cleveland's curve, ozone and wind, and the line (0.042 to
  0.151). The largest gains are on smooth curves: Chicago's deaths by temperature 0.167 to 0, methane's growth
  0.090 to 0, Arctic sea ice 0.068 to 0.013, chess recall 0.053 to 0. A target's count of bends, and what else
  reads counted bends, is not judged on a smooth fit.
- **"The defaults" in everything above** this note, and in the tables kept from before, are shaped bends at the
  defaults, with leveled differences a setting among others; the numbers stand as measured.
- **A link, a `--set` or an `--add` that names no penalty** is now read under leveled differences. One written
  for shaped bends, or for another penalty's `logRatio` and `flat`, names knobs that do not act there, and the
  setting is the defaults': the score, the search and the design's scoring print a note naming those knobs.
  Shaped bends at their defaults are `--set penalty=shaped`. A log of a design scored before goes on (a
  setting's key holds its values, not what differs from the defaults; tried on the five settings above: 5
  already there, none to score).
- **The screen** (`npm run screen:knobs`) stays on shaped bends (`SCREEN_BASE`: the defaults with
  `penalty=shaped`): its signatures are counts of bends, and six of its eight knobs do not act under leveled
  differences. **Drafts** are still made from the fit under shaped bends (`DRAFT_KNOBS`), which counts the
  bends a draft's last feature needs; a draft so scores 0 there and not at the defaults.
- **A design** (`npm run targets:design`) whose knobs do not include `penalty` is now one of leveled
  differences: shaped bends' knobs, `logRatio` and `flat` never act in it and are refused, so the design of the
  eight number knobs under shaped bends (Scoring a design, below) now needs `penalty` among its knobs.

Options, after `--`: `--data`, `--seeds`, `--with-local` and `--set` (where to start) as for the scores;
`--knobs logRatio,flat` to move only those; `--rounds 20` for the most moves; `--gain 0.001` for what a move must gain;
`--bending-weight 0.1` for another weight of the bending share than 0.2 (0: the score alone). The "score" of a
move, of the result and of a knob's grid is the sum that is minimized, and the report says so; the table of the
targets at the end has their own scores.

`--csv <folder>` also writes the result as tables, one CSV file each, to explore in a statistics package. They
hold the report's numbers at full precision, and what the report leaves out: every feature at the defaults and
at the result, violated or not, and every setting the search scored, with each data set's score there.

| File | One row per |
|---|---|
| `moves.csv` | step of the search (0 is the start): the knob moved, the knobs moved along `with` it, and the score after it (what was minimized) |
| `knobs.csv` | knob: its default and its result |
| `profile.csv` | value on a knob's grid: the score there at the result, the others held, but for those moved along `with` it |
| `data-sets.csv` | data set: its score and its bending share at the defaults and at the result |
| `runs.csv` | data set and seed: both scores, both bending shares, and both fits' bends, extremes, inflections and steps |
| `features.csv` | feature, per data set and seed: its violation, penalty and reading at both settings |
| `settings.csv` | setting the search scored, data set and seed: a column per knob, the score there, the fit's bending share, its bends, extremes, inflections and steps, and how the fit went |

`runs.csv` and `features.csv` are at two settings only, the defaults and the result (which `knobs.csv` gives);
`settings.csv` has them all, the reviewed data sets at each. The search scores the start, every other value of
every knob around it, and the same around each setting it moves to, so the settings lie along the knobs' axes
through those points, not on a full grid. `differs_from_start` and `differs_from_result` name the knobs a setting
has otherwise than there: the rows with one knob in `differs_from_result` are that knob's profile at the result,
per data set and seed. `setting_score` is the setting's overall score, the mean (over the
reviewed data sets, a signal's score its mean over the seeds, each data set by its target's weight); it is the
same on every row of a setting. `setting_bending` is the setting's mean bending share, combined the same way: a
search minimizes `setting_score` + its bending weight × `setting_bending`, so any weight can be tried from the
two columns. A run's own share is `bending_share`, with the two bendings it is the ratio of beside it,
in half-widths: `bending_fit` and `bending_phase1` (the share divides by at least 1).

How a fit went is in the last columns of `settings.csv`, empty where the fit failed:

- `clamped`: 1 when the ambition asked for (epsilon × 10^logRatio) was above the top of its range. The fit is
  then the one at the top, whatever `logRatio` and `epsilon` were, so such rows are one fit under several
  settings: a plateau across them is not the knobs having no effect.
- `settled`: 0 when the fitter's search stopped before its support stopped changing (an approximate fit).
- `max_ratio`: the fit's largest distance from the region's center, in half-widths there (above 1 it leaves).
- `ed`: the fit's effective dimension. `flat_share`: the share of the x range it is level on. Both, like
  `max_ratio`, are of the fit in its setting's own region.
- `half_ratio`: the median half-width of the setting's region over that of the region at the defaults (1 at the
  default region knobs). `region_ed`: the effective dimension of the setting's phase-1 fit.
- `bends`, `extremes`, `inflections`, `steps`: as the fit's penalty counts them. Shaped bends count all four;
  the count of differences and the power penalty count bends and steps; the quadratic penalty counts nothing.
- `ms`: the fit's time, which depends on the machine and what else it was doing.

A knob that is a name (`penalty`, `lambdaMode`) has the name in its column. A violation is as measured; a penalty
is capped at 1 and multiplied by the feature's weight. A value that is not a
finite number (a rounding limit of Infinity, which `--set` can give; the grids have none) is empty in its numeric
column and spelled out in the `_label` column beside it. With `--with-local` the tables include the local data
sets: write them where git does not look, a folder under `localdata/`, which is ignored
(`--csv localdata/search-results/<name>`).

**A search with the region's method and its own knobs** (2026-12-09; nothing was changed by it, and the tables
are in `localdata/search-results/2026-12-09-regions3` and `-regions3-climb`, on this machine only). The search
for leveled differences' defaults moved two region knobs, the coverage and the feature scale at three values
each, in the bootstrap band. This one has which region (`region`), each region's own knobs and every choice of
λ, and holds the fit near its defaults.

- **The design:** a covering array of strength 3 on fourteen knobs, 557 settings: `region` (187 bootstrap band,
  195 P-spline band, 175 Aₙ), `alpha` at its grid's six values, `lambdaMode` at its five, `featureScale` at
  0.04, 0.05, 0.06, 0.08, 0.1 and 0.15, `undersmooth`, `diff`, `bootWeights`, `covariance` and `family` on their
  grids, `anShare` at 0, 0.02, 0.04, 0.08 and 0.15; and of the fit `fitScale` at 0.08, 0.1, 0.13, 0.16 and 0.2,
  `leveling` at 0.1, 0.15, 0.25, 0.35 and 0.5, `levelSpan` at 0.07, 0.1, 0.15 and 0.2 and `logKappa` at 3, 3.5,
  4 and 5 (`targets:design` with `--grid`). Left at their defaults: the data term and the longest span, which
  are off, and `epsilon`, which without a data term acts through κ/ε alone. A feature scale of 0.03 was left out
  after a pilot: it gives the region 0.04 gives, λ being at the end of its range from there down (the phase-1
  fit's effective dimension is the basis's 43 on most data sets).
- **Scored** on the 39 reviewed targets at seeds 1 to 5: 41,850 runs in 7 minutes on 12 threads, none failed,
  none unsettled, 598 leaving their region (563 of them in Aₙ, 381 with every interval kept and 116 with a
  shortest share of 0.02; 23 in the P-spline band and 12 in the bootstrap band). A setting takes a worker
  about 24 s in the bootstrap band, 7 s in Aₙ and 1 to 2 s in the P-spline band.
- **Over the array** (score + 0.2 × bending; the defaults 0.146): the bootstrap band's settings have a median
  of 0.171 and a best of 0.142, the P-spline band's 0.163 and 0.131, Aₙ's 0.189 and 0.144. The rules of thumb
  for λ are behind in both bands (medians 0.184 and 0.191 for `rot` and `silverman` in the bootstrap band, 0.165
  by feature scale; 0.178, 0.186 and 0.157 in the P-spline band), and none of either band's six best rows has
  one. Aₙ with
  every interval kept (`anShare` 0) reads 0.31 at best: its fits leave it; 0.04 is its best share (median
  0.164, against 0.190 at 0.02 and 0.176 at 0.08).
- **Climbs** on the design's grids from the best rows of each region and from each region at the defaults, the
  region held, a move of the choice of λ tried with every value of what goes with it
  (`localdata/search-results/2026-12-09-regions3-climb/climb.mjs`). Where each ended, with the mean over its
  one-step neighbors:

  | region | coverage free | neighbors | coverage held at 0.9 | neighbors |
  |---|---|---|---|---|
  | P-spline band | 0.128: `alpha` 0.8, `featureScale` 0.06, `covariance` sandwich, `fitScale` 0.1 | 0.131 | 0.129: `featureScale` 0.06, `covariance` sandwich, `diff` 3, `fitScale` 0.1 | 0.133 |
  | bootstrap band | 0.134: `alpha` 0.8, `featureScale` 0.06, `fitScale` 0.1 | 0.138 | 0.136: `featureScale` 0.06, `fitScale` 0.1 | 0.140 |
  | Aₙ | 0.142: `anShare` 0.04, `leveling` 0.35 or 0.5, `levelSpan` 0.07, `fitScale` 0.08 to 0.13, `alpha` 0.9 or 0.95 | 0.146 | 0.142: the same, with `fitScale` 0.08 and `leveling` 0.5 | 0.148 |

  In the P-spline band two climbs ended at the setting in the table and the three others at 0.128 to 0.130
  (neighbors 0.132 to 0.133). The bootstrap band's two from rows of the design ended at 0.133 (`alpha` 0.7,
  `featureScale` 0.06, `fitScale` 0.1, a leveling of 0.5 on spans of 0.07; neighbors 0.136) and 0.136 (`alpha`
  0.85, `featureScale` 0.06, `fitScale` 0.08, 0.35 on spans of 0.07; neighbors 0.138).
- **What moves in every region** is the fit's feature scale, 0.13 to 0.1 or 0.08, and in both bands the
  region's, 0.08 to 0.06: the two together are the bootstrap band's whole gain at its coverage of 0.9 (0.146
  to 0.136; the band's scale alone 0.140, the fit's alone 0.142). Only the fit's leaves the region at the
  defaults, the yardstick, as it is: a change of the band's scale or of the region would change what every
  target's limits are read in, the targets would want another look, and the numbers here would not be what the
  new defaults read. The band's scale has its lowest inside its grid: in the P-spline
  band, at the result with the coverage held, 0.137 at 0.05, 0.128 at 0.055, 0.129 at 0.06, 0.132 at 0.065,
  0.134 at 0.07, 0.135 at 0.075 and 0.136 at 0.08. That is close to where the basis stops answering: at 0.06 the
  phase-1 fit's effective dimension is 34 to 35 of the basis's 43 (27 at 0.08), and at 0.05 it is the basis's.
  The region is wider there, not narrower: its median half-width is 1.16 to 1.22 times the default region's.
- **The coverage is worth little.** With the rest at a result, 0.7 to 0.85 read alike and 0.9 is 0.002 to
  0.003 behind (P-spline band 0.1286, 0.1276, 0.1278, 0.1309, 0.1335 and 0.1371 from 0.7 to 0.99; bootstrap
  band 0.1342, 0.1336, 0.1351, 0.1360, 0.1406 and 0.1485). Nothing counts what a region claims, so that is a
  gain for a weaker statement, and smaller than neighboring settings differ by.
- **The P-spline band against the bootstrap band:** with nothing else moved it reads 0.138 against 0.146, at
  their results with the coverage held 0.129 against 0.136. Of that, the sandwich covariance is 0.006 (0.135
  with the Bayesian one); it covers the smoother's mean and not f, so it too says less. Per data set, the
  P-spline band at its result against the bootstrap band at its: better by more than 0.01 on 12 (ozone and
  wind 0.147 to 0.007, the exam pass rates 0.143 to 0.031, the commute 0.311 to 0.213, the box 0.316 to 0.247)
  and worse on 7 (Oklahoma 0.048 to 0.134, fuel economy by horsepower 0.012 to 0.069, three local data sets).
  Against the defaults it is better on 15 and worse on 6, the largest gains the box (0.443 to 0.247) and
  heavisine (0.367 to 0.173). The bending share goes from 0.224 at the defaults to 0.257.
- **What does nothing near the defaults:** the weight outside the region (`logKappa` 3 to 5 read the same to
  four digits at every result: the fits stay inside). In the bootstrap band the weights like resampled counts
  are 0.007 to 0.010 ahead of Dirichlet's; orders 1 and 2 of the bands' penalty read alike in the bootstrap band
  and order 3 is 0.007 to 0.008 behind, and in the P-spline band the three are within 0.004. From the defaults
  the leveling stays at 0.25 on spans of 0.1 in the two bands (0.15 reads 0.009 to 0.018 worse, 0.35 0.003 to
  0.007); under Aₙ, where
  its unit is the median of the boxes' half-widths, it goes to 0.35 or 0.5 on spans of 0.07.
- **To weigh:** the gains are 0.010 in the bootstrap band and 0.017 with the P-spline band, where the search
  for these defaults found 0.047 and a result's one-step neighbors read 0.003 to 0.005 above it; the fits are
  measured with the bootstrap band at the defaults, the yardstick the targets' limits were reviewed in; and the
  band's feature scale that wins is near the basis's limit, where the first fit is close to an unpenalized
  spline. Every number in this section is in that yardstick, with the defaults of that day: the bootstrap band
  at a feature scale of 8%.

**The P-spline band is the default region** (2026-12-09, from the search above): `region` is `band` and
`featureScale` 0.06 in the app's state (`main.js`, `urlstate.js` `FEATURE_SCALE_START`) and in the tools
(`KNOB_DEFAULTS`, `REGION_DEFAULTS`); the bootstrap band at 8% before. The covariance stays the Bayesian one,
the convention for penalized splines (mgcv's intervals; Wahba 1983, Nychka 1988, Marra & Wood 2012), though the
sandwich scored 0.002 to 0.006 better: that one covers the smoother's mean, not f. The fit's knobs are as they
were, its feature scale of 0.13 among them.

- **The yardstick moved with it.** A fit is measured with the region at the defaults, so every limit in
  half-widths is now read in the P-spline band's at 6%, whose median half-width is about 1.2 times the bootstrap
  band's at 8%. The two settings in both (39 reviewed targets, seeds 1 to 5):

  | setting | in the bootstrap band at 8% (until 2026-12-09) | in the P-spline band at 6% (since) |
  |---|---|---|
  | the bootstrap band at 8%, the defaults before | 0.102 + 0.2 × 0.224 = 0.146 | 0.090 + 0.2 × 0.176 = 0.125 |
  | the P-spline band at 6%, the defaults | 0.087 + 0.2 × 0.239 = 0.135 | 0.078 + 0.2 × 0.186 = **0.116** |

  So "the defaults" read 0.116 where they read 0.146: 0.011 of that is the change of region, in the half-widths
  of before, and 0.019 the larger unit, which no fit earned. Every score in this file from before that day, "the defaults" among them, is of
  the bootstrap band at 8% and in its half-widths.
- **No fit moved.** A setting's score in its own region does not read the yardstick: for each of the two
  settings it is the same on all 75 runs before the change and after, as are which runs leave and the fits'
  effective dimensions; at the defaults the score is the one in its own region on all 75.
- **Per data set,** in today's yardstick, the defaults against those before: better by more than 0.01 on 12
  (the commute 0.232 to 0.077, the box 0.384 to 0.243, heavisine 0.320 to 0.181, ozone and wind 0.095 to 0,
  dog ages 0.088 to 0.031) and worse on 8 (xkcd's curve fitting 0 to 0.200, methane's growth 0 to 0.077, three
  local data sets, GISTEMP, Montana's death rate, the sine).
- **Around the defaults,** in today's yardstick: the band's feature scale 0.123 at 0.05, **0.116** at 0.06,
  0.119 at 0.07 and 0.121 at 0.08; the sandwich covariance 0.114; the fit's feature scale at 0.1 0.115; both
  with a band's penalty of order 3, where the search ended with the coverage held, 0.111; the bootstrap band at
  6% 0.120, and 0.118 with the fit's scale at 0.1. Shaped bends at the defaults read 0.064 + 0.2 × 0.198 =
  0.103: leveled differences are worse than them by more than 0.01 on 19 of the 39 and better on 15, the
  largest losses still the steps (the box 0.067 to 0.243, the Nile 0.037 to 0.200, heavisine 0.033 to 0.181,
  the step 0.094 to 0.220).
- **What the band assumes, and says.** It claims f itself, if f is smooth and the noise independent Gaussian
  with one σ; the bootstrap band claimed the smoother's mean and allowed other noise. The app notes where the
  data doubt that: its σ̂ check has a note on five of the 26 examples bundled before the stand-ins, at the defaults
  (Oklahoma's earthquakes most, σ̂ 8.3 times what neighboring observations show), and the note names the
  bootstrap band. Of the four stand-ins bundled since, one is flagged, the scores by period, for residuals that
  alternate around the band's fit; its original is flagged too.
  The claim cites the coverage simulated at this scale (`npm run sim:band -- --configs bayes:s0.06`: a line, a
  sine and a logistic ramp at n = 100 and 500 held in 96.5 to 97.5% of 400 samples at the 95% level; `band.js`).
  On few observations the scale is floored by n (`thumb.js` `scaleLambda`): the Nile's 100 give the same band
  at 6% as at 8%.
- **What follows.** The targets were reviewed in the bootstrap band's half-widths and have not been looked over
  in the new ones: a limit of so many half-widths allows about a fifth more than it did. A link that names no
  region, the view link of every target among them, shows the P-spline band at 6%; the bootstrap band as it was
  is `region=boot&featureScale=0.08`, in a link and in a `--set`. A design's log written before does not go on
  (its fingerprint holds the default region). A region's own knob named where it does not act is said so
  (`bootWeights` now, `covariance` before). A setting's region is made in 1 to 2 s for a setting's 75 runs,
  where the bootstrap band took 24 s on a worker, so a search from the defaults is that much faster. The tables
  are in `localdata/search-results/2026-12-09-band-default` and `-band-default-shaped`, on this machine only.

**The leveling is 0.2** (2026-12-12, from 0.25): `leveling` in the app's state (`main.js`) and in the tools
(`KNOB_DEFAULTS`), and 0.2 is on its grid. It comes from a search with λ by the feature scale held (not GCV's,
which reads about as well but adds a third smoothing and does best on the lines), with the four simulated lines
at a weight of 0.5 and each signal and size drawing noise of its own. From the defaults it moved the leveling
to 0.15 (0.193 to 0.186) and the fit's feature scale to 0.16 (0.184); no other knob gained. As 0.2 was not on
the grid, the leveling at 0.15, 0.2 and 0.25 and the feature scale at 0.13, 0.16 and 0.2 were scored at seeds
1 to 5 and at seeds 6 to 10, which the search did not see:

| leveling | `fitScale` 0.13 | 0.16 | 0.2 |
|---|---|---|---|
| 0.15 | 0.186 / 0.188 | 0.184 / 0.186 | 0.189 / 0.191 |
| 0.2 | **0.183 / 0.184** | 0.183 / 0.184 | 0.191 / 0.192 |
| 0.25 (before) | 0.193 / 0.193 | 0.194 / 0.194 | 0.200 / 0.201 |

The feature scale stays at 0.13, as 0.16 reads the same. At seeds 1 to 5 the new defaults read 0.137 + 0.2 ×
0.228 = 0.183, against 0.149 + 0.2 × 0.218 = 0.193; λ by GCV, the rest as they were, reads 0.181 and 0.185.
Per data set the gains are largest on methane's growth (0.282 to 0.016) and xkcd's curve fitting (0.157 to
0.001), then 0.03 to 0.08 on sine-skewed, Tukey's coal, the nostalgia music, the sine, the annual ozone, Lees
Ferry, the Nile, Cleveland's curve and the Kyoto blossoms; the losses, 0.02 to 0.04, on bike sharing, the
ramp, the ramp with a gap, the sparse plateau, the age groups, the noise and the very noisy line. The tables are
in `localdata/search-results/2026-12-11-climb-scale-lines-half`, on this machine only.

**A broad scan, and new defaults** (2026-12-12, by Xan). A covering array of strength 3 over the fit's and the
region's knobs (868 settings: the three regions at feature scales of 0.04 to 0.2 and coverages of 0.85, 0.9 and
0.95; leveled differences, shaped bends and squared differences; most of the fit's knobs over wide grids, a few
values of the rest) was scored on the reviewed targets at seeds 1 to 5. No setting of it read below the defaults
(0.224); by median, coverage 0.9 and leveled differences did best, a feature scale of 0.04 and no leveling worst.
Climbs from five of its best rows (one knob at a time on the design's grids, the region and the penalty held)
ended above the defaults but one, from a row at coverage 0.85 (0.217). From its end with the coverage held at 0.9
and the straightening's grid taken past 0.1, a climb ended at ε 0.1, log₁₀ κ 5, the data term ω 0.01, the fit's
feature scale 0.16, the leveling 0.2 and the straightening 0.15 on spans of 0.2 (τ 0.1 as before), now the
defaults of the app and the tools:

| setting | seeds 1 to 5 | seeds 6 to 10 | neighborhood mean | median |
|---|---|---|---|---|
| the defaults before | 0.184 + 0.2 × 0.200 = 0.224 | 0.185 + 0.2 × 0.201 = 0.225 | 0.2284 | 0.2269 |
| the new defaults | 0.178 + 0.2 × 0.201 = 0.218 | 0.179 + 0.2 × 0.203 = 0.219 | 0.2213 | 0.2189 |

The neighborhood is the setting and its 14 neighbors halfway to the next grid value of the region's feature
scale, the fit's, the leveling, its span and the straightening's amount, span and tolerance, one at a time. No
midpoint beside the new defaults gains more than 0.002 (the leveling's span at 0.075 and the leveling at 0.175
come closest), and 11 of its 14 neighbors read below the old defaults themselves, so it is not a ridge. The
straightening reads 0.2209, 0.2183 and 0.2198 at 0.1, 0.15 and 0.2. Per data set (seeds 6 to 10) the gains are
the lines (the line 0.562 to 0.317, the very noisy line 0.397 to 0.240, the sparse middle 0.349 to 0.225), CO2
growth (0.282 to 0.063), the noise (0.380 to 0.184) and the rural commutes (0.133 to 0.050); the losses
Montana's monthly deaths (0.252 to 0.419), xkcd's curve fitting (0.036 to 0.184), Tukey's coal (0.079 to 0.205),
the sine (0.243 to 0.355), and by 0.05 to 0.08 chess recall, bike sharing, the Kyoto blossoms and Cleveland's
curve (0.713 to 0.767): more straightening and leveling make the lines straight and the noise flat, and
take some of every curved data set's bends. Shaped bends read the same at the new ε and κ (0.261 against 0.260).
A link that names none of these knobs now shows the new defaults. At both centers the region's feature scale at
0.05 reads 0.023 to 0.026 worse than at 0.06, nearly all of it the Chapel Hill bus rides (0.14 to 0.64): a jump
of one data set's region, beside the default. The tables are in `localdata/search-results/2026-12-12-broad3`
and `2026-12-12-broad3-climb`, on this machine only.

**The data term off again** (2026-12-13, by Xan). At the defaults of the broad scan ω reads, as score + 0.2 ×
bending (seeds 1 to 5; 6 to 10):

| ω | 0 | 0.01 | 0.015 | 0.02 | 0.03 | 0.05 |
|---|---|---|---|---|---|---|
| seeds 1 to 5 | 0.2197 | 0.2183 | 0.2180 | 0.2175 | 0.2178 | 0.2193 |
| seeds 6 to 10 | 0.2208 | 0.2193 | 0.2187 | 0.2180 | 0.2179 | 0.2183 |

Each step up lowers the mean score and raises the bending by about as much at weight 0.2. Fibers' distances
gains most (0.143 at 0, 0.058 at 0.01, 0.021 at 0.02), then Tukey's coal, the Kyoto blossoms, Central England's
temperatures and ozone; the sparse plateau, the line with a thin middle, the ramp and GISTEMP lose. The gain of
0.0015 is less than neighboring settings differ by, and the center ε pulls toward is already a least-squares fit
of the same observations, so the data term is off again: one moving part fewer, and ε then acts through κ/ε
alone. A climb from the defaults with ω held at 0 (the coverage held at 0.9) moved nothing: every other knob reads
best at its default as at ω 0.01, each grid value 0.000 to 0.004 above its value there; ε 0.01 and 0.1 read the
same (0.2198 and 0.2197), as do log₁₀ κ 3.5 and 5. Over the defaults and their 17 one-step neighbors the mean is
0.2373, against 0.2352 at ω 0.01. The climb is in `localdata/search-results/2026-12-13-omega0-climb`.

A smoother center was tried first, the pull's target a P-spline of the observations at 2 or 3 times the
band's feature scale (the scale it used, raised for small n), the band's edges held: it read 0.244 and 0.290
(0.246 and 0.289 at seeds 6 to 10). The fit already smooths the center (where the center moved by 0.43
half-widths at most in the median data set, the fit moved by 0.04), and what of the move reaches it is the real
features the smoother center rounds: Tukey's coal misses its trough and peak (0.205 to 0.628), the Nile's drop
rounds off (0.141 to 0.484), methane's growth 0.002 to 0.267, while the lines and ramps gain 0.02 to 0.08.

**Flat and sloped pieces are scored** (2026-12-13, by Xan; PLAN §1.4i). The targets' tools know the sixth
penalty, `penalty=pieces`, with its three knobs (The knobs, above). On the 49 reviewed targets at seeds 1 to 5,
score + 0.2 × bending:

| setting | score | bending | sum |
|---|---|---|---|
| leveled differences, the defaults | 0.180 | 0.196 | 0.219 |
| pieces at the app's defaults: a/ε 1, φ 0.2, ℓ 0.1 | 0.494 | 1.374 | 0.769 |
| first search: a/ε 10⁻¹, φ 0.05, ℓ 1 | 0.246 | 0.284 | 0.303 |
| second search, from the first on wider grids: a/ε 10^−1.5, φ 0.2, ℓ 10 | 0.212 | 0.234 | 0.258 |

The first search ended at the low end of `pieceRatio`'s grid and the high end of `pieceLength`'s, which were widened
(to −3 and to 10). At the second's result `pieceRatio` reads 0.415, 0.258 and 0.308 at −2, −1.5 and −1 (a minimum one cell of a half-decade grid wide, so
0.258 is a point, not a neighborhood's mean); `pieceFlat`
lies flat from 0 to 0.3 (0.258 to 0.268); `pieceLength` falls all the way, 0.630, 0.338, 0.286, 0.266, 0.260 and
0.258 at 0.1, 0.5, 1, 2, 5 and 10. That last is the finding: the targets do not want a sloped piece to cost more the
longer it is. At ℓ 10 every sloped piece costs about 1 and every flat one about φ, so the fit is the fewest pieces,
flat ones a fifth the price. Against leveled differences the result is better by more than 0.001 on 19 data sets
(Cleveland's curve 0.406 against 0.755, the box 0.077 against 0.354, the step, share-rise, the line, one straight
piece on 14 of its 15 draws, the sine, heavisine, Montana's monthly deaths, corn, Colorado), worse on 27 (the exam
pass rates 0.448 against 0.154, arch-edges, ramp-gap, level-fall, the smooth climbs of methane and ozone, auto mpg,
commutes, Montana's death rate) and within 0.001 on 3 (the Nile among them). No fit failed in any of these scorings.
The app's defaults were left as they were. Later that day they moved, by eye in the gallery and not for the score, to
a/ε 10^−1.6 and φ 0.25, where the pull can add a step the region does not force (at a/ε 1 it never could: the whole
pull inside the region is at most ε). They read 0.375 + 0.2 × 1.154 = 0.606, and 0.384 + 0.2 × 1.054 = 0.595 at a
feature scale of 10%. The grids have −1.6 in place of −1.5 and 0.25 in place of 0.2, so the searches' −1.5 and 0.2
are now between grid values.

## Scoring a design

The search moves one knob at a time, so its settings say nothing of what two or three knobs do together, or of
the odd corners where a fit fails, leaves the region or changes in a jump. `npm run targets:explore` scores a
whole design instead: settings made elsewhere or here (a covering array, a space-filling design, a random sample;
Making a covering array, below) and
given as a CSV file with a column per knob. It minimizes nothing; every setting is scored as the search scores
it, on the reviewed targets.

```
npm run targets:explore -- --design <file.csv> --out localdata/search-results/<name> --levels --jobs 8 \
    --seeds 1,2,3,4,5 --add bendLength=0.02,extremumCost=1.5
```

- `--design`: a header line, then a line per setting. A knob without a column stays at its default; a column
  `setting` numbers the rows (else they are numbered from 1). A knob that is a name has the name in its cells
  (`sparse`, `gcv`), or its level with `--levels`.
- `--levels`: the cells are levels, not values: 1 is the first value of the knob's grid (`KNOB_VALUES` in
  `tools/screen-knobs.mjs`), 2 the second. Every level of every knob in the design must occur, so a design made
  for grids of another size is refused. Without `--levels` the cells are the values themselves, on the grids or
  not.
- `--add`: one more setting, written as `--set` is; it may be repeated. The defaults are always added. These
  rows have `source` `added` and `defaults` (the design's have `design`), and tie the table to the search: the
  defaults score here what they score there.
- `--jobs`: worker threads (4 unless given). A setting takes seconds, since every data set and seed is fitted.
- `--out`: the folder for `settings.csv` and `settings.jsonl`. `--data`, `--seeds`, `--with-local`: as for the
  scores.
- `--bending-weight`: the report lists the settings lowest by the score + this weight × the bending share (0.2
  unless given, as the search has it). The tables are the same whatever it is.

`settings.csv` has one row per setting, data set and seed, with the columns of the search's table of that name
(`setting_score`, `setting_bending`, the knobs, the run and how its fit went) and, beside each knob's value, its level on the grid
(`<knob>_level`, empty for a value off the grid). The rows are in the design's order. `inert` names the knobs
that do not act at a row's setting; rows that differ only in those were scored once and share their numbers.

`settings.jsonl` gets a line as each setting is done, with every feature's violation and penalty. A run that was
stopped goes on from it when started again with the same folder; it is refused if the data sets, seeds or
targets have changed since, or how a kind of feature is scored, what is kept of a run or which knobs there are
(use another folder),
because mixed scores would pass for one run.

### Making a covering array

`npm run targets:design` makes a design here, with no other software: a covering array of the grids, in which
every combination of values of any three knobs occurs at least once (`--strength 2`: of any two). It is far
smaller than the full grid and still has every pair and triple of values to compare.

```
npm run targets:design -- --out localdata/covering/<name>.csv --strength 3 --seed 1 --knobs logRatio,flat,penalty
```

- The file has a `setting` column and levels: score it with `--levels`, and with `--seeds 1,2,3,4,5` to score
  it as the search scores (the design tool takes seed 1 alone unless told). The array of the fourteen knobs
  there were before leveled differences' took 30 minutes on 8 threads at five seeds, 13 at one; the
  nineteen knobs' array has not been scored.
- The knobs are nested (The knobs, above), and the array respects that. A combination counts only in a row where
  all its knobs act: a bend length in a row whose penalty has no bends covers nothing. Combinations that can
  never act together (a bend length with `q`, a feature scale with an undersmoothing, `logRatio` with
  `fitScale`) are not asked for. A knob
  that does not act in a row has its default there, so every row is one setting and no two are the same.
- `--knobs`: the knobs of the design. Unless given, all but which region and each region's own (`region`,
  `bootWeights`, `covariance`, `diff`, `family`, `anShare`), which are in a design that names them: the nineteen
  there were before those. The others stay at their defaults when it is scored, so
  a knob that could never act beside them is refused (`q` without `penalty`).
- `--grid fitScale=0.1:0.13:0.16`: the values of one of the design's knobs in place of its grid's, for a design
  near a setting or beyond a grid; it may be repeated. The values must hold the knob's default, which a row
  where the knob does not act has. A design with a `--grid` is written as values, not levels: score it without
  `--levels`.
- The region nests twice: the choice of λ acts in the two bands, and the feature scale or the undersmoothing
  with its choice there. Under Aₙ none of the three acts, and its rows have all three at their defaults.
- `--seed`: of the random choices; a seed gives one array. `--candidates 200`: rows tried for each row kept;
  more gives a slightly smaller array, more slowly.
- The tool checks its result apart from the making (every combination that can act is looked for among the
  rows) and writes nothing if the check fails.
- The array is built a row at a time, greedily, so it is not the smallest there is. Strength 3 on the eight
  number knobs of the fit under shaped bends (`logRatio`, `flat`, the four shape costs, `epsilon`, `logKappa`):
  1,320 rows, where no array has fewer than 1,053 (the three longest grids, 13 × 9 × 9) and the one a
  statistics package made has 1,554 (it passes the same check). On all nineteen: 3,625 rows in 39 s (1,693
  with shaped bends, 735 with the power penalty, 149 sparse, 147 quadratic, 901 with leveled differences),
  where none has fewer than 2,313 (1,053 shaped, 13 × 9 × 5 = 585 for `q` under the power penalty, 13 × 9 = 117
  under each of the sparse and the quadratic one, 9 × 7 × 7 = 441 leveled). Strength 2 on all nineteen: 326
  rows. With the four knobs of the ends, which leveled differences had until 2026-12-07 as tapered differences, the
  twenty-three gave 3,716 rows in 65 s (1,007 leveled) and 329 at strength 2; before leveled differences'
  knobs, the fourteen gave 2,714 rows over 138 regions, and 223 at strength 2.
- A design of the knobs as they were is still to be had with `--knobs`, but `penalty` now has five values: its
  rows with leveled differences have their knobs at the defaults, and a design made before, with four levels of
  `penalty`, is refused by `--levels` (it does not use every level). The log of a design scored before does not
  go on either: a setting now has five knobs more (its fingerprint), and one scored with the ends' four has
  those too many. Nor does one scored before 2026-12-09, when which region and each region's own became knobs,
  six more.
- The defaults need not be among the rows; the design tool adds them either way.

A design says how the score answers to the knobs over the whole space; it does not find the best setting, and
the best of some thousand settings on nineteen knobs is not near the optimum unless the score is flat there. Start a
search from a good row with `--set` to see where it leads.

The drafts give every feature weight 1 except the bend count over the whole range (0.25, at most as many bends as
the default fit has): it is there so that a tidier fit wins among fits that show the same features. One bend too
many then costs a data set 0.25 / (most + 1) of its total weight, which over many data sets can be less than
what the search asks of a move (`--gain`).

The targets of the simulated signals (`step`, `sine`, ...) were drafted from seed 1 and are meant for the signal,
whatever the seed.
