# Targets

One file per data set (`<id>.json`) saying what a good fit shows there. `tools/targets.mjs` scores a fit against
its target; the scores are what a search over the app's settings will minimize.

A target is a list of **features**. Each is a statement about the fitted curve on one stretch of x (`from`, `to`,
in the units of the x axis), with a `weight` saying how much it matters (1 when left out). Stretches may overlap,
and x left uncovered is not judged.

The drafts were prefilled from the fit at the app's defaults (`npm run targets:draft`), so each describes that fit
and scores 0 against it. A draft becomes a judgment when you correct it and set `"reviewed": true`. Drafting never
overwrites a reviewed file (`-- --force` replaces the others).

## Local data sets

The data sets in `localdata/` (this machine only, ignored by git) have targets too. They are kept beside the
data, in `localdata/targets/<id>.json` with an `index.json` of their own, so nothing about unpublished data is
committed; everything else here applies to them as it stands. On the command line such a data set is
`local:<id>`, as in the app's links (`--data local:kyoto-cherry-blossom`). Drafting, scoring and the search
include the local data sets that are there, and say how many; `--no-local` leaves them out, for numbers that do
not depend on the machine.

## In the app

When a data set has a target, the app shows its score under the chart: the share of the target missed by the fit
drawn (0 to 1, see Scores below), at the settings as they are, so it moves as you move them. Served by `npm run serve` on this machine, the panel
also has **Edit target** (or **Add a target**): a row per feature with its kind, stretch, weight and violation,
bars on the chart for the stretches, and for the selected row a knob on the x axis at each end (a `band`: two
more on the y axis; a `max` or `min`: two more along the top of the plot, for its area). **Save** writes the file here (a local data set's: in `localdata/targets/`) and `index.json`, the list of targets the app reads; other
servers get a download instead. A target is not a setting: it is not in links or the undo history.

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

Heights are in half-widths of the region, the scale of what the data can tell apart. For `flat`, `straight` and
`band`, which ask where the fit is on the stretch, it is the region's half-width there (**local**: the median of
its half-widths over the stretch); for the rest it is the median half-width of the whole region.

| `kind` | What it asks of the fit on the stretch | Violation |
|---|---|---|
| `flat` | level | its range of values there, in local half-widths (0.05 is allowed) |
| `straight` | a straight line at any slope | its largest distance from the line through its two ends, in local half-widths (0.05 is allowed) |
| `bow` | its average second derivative there, as a height, is between `lo` and `hi` (either may be left out) | how far the bow is outside the range |
| `bending` | all its bending there, whichever way, as the same height, is between `lo` and `hi` (either may be left out) | how far the bending is outside the range, as a share: (bending − `hi`) / (`hi` + 1) over, (`lo` − bending) / `lo` under |
| `up`, `down` | moves that way and does not turn back | how far it turns back, plus 1 if it does not move that way at all |
| `not-falling`, `not-rising` | does not turn back; may be level | how far it turns back |
| `max`, `min` | its highest or lowest over the local area `area: [from, to]` lies on the stretch | the distance in x from the stretch to that top or bottom, as a share of the way from the stretch to the area's end: 0 to 1 |
| `band` | stays between `lo` and `hi` (y values) | its largest excursion outside, in local half-widths |
| `bends` | the number of bends with their middle there is within `count: [least, most]` | 1 / (most + 1) for each bend too many, 1 / least for each too few |

The local half-width matters where the region is much wider than usual, at the ends or where the data are
sparse. A fit can move several median half-widths there without leaving the region, so in median half-widths a
`band` or a `flat` would be missed (1) long before the fit is near the region's edge; in local ones it is missed
when the fit is a half-width of the region there outside. It works the other way where the region is narrow: the same
distance in y counts for more. Each of these violations says the local half-width in y, so it can be checked on
the chart.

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
  soft bend and a kink inside the stretch read the same. To ask for softness, use a narrow stretch with an upper
  limit, or two stretches side by side;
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

A `bends` count is violated by a share of what was asked, so that a fit one bend over is told from a fit ten
over. Each bend over the most costs 1 / (most + 1): with at most 3, one too many is 0.25, and 7 bends or more
miss the feature; with none allowed, the first bend misses it. Each bend short of the least costs 1 / least, so a
fit with none of them misses it.

All but `bends` are read from the curve itself; `bends` uses the fitter's own count, as the app's readout does.

## Scores

A fit's score on a data set is the share of the target it misses, from 0 (every feature shown) to 1 (all missed):

- each feature's violation counts up to 1. Heights are in half-widths of the region (see Features), the scale of
  what the data can tell apart, so a feature off by 1 is missed, and how much further off it is does not outweigh
  the rest. The violations of `max`, `min`, `bends` and `bending` are shares, 1 for a miss;
- the violations, times their weights, are added up and divided by the sum of the weights. So a weight says how
  much a feature matters beside the others of its target, and a data set does not count for more because more
  was written about it;
- a fit that leaves the region, or fails, scores 1.

Over several data sets the scores are combined by their mean, with the worst beside it, so that a better mean
bought by ruining one data set shows. A data set counts once: a simulated signal's score is its mean over the
seeds asked for. A target's own `"weight"` (1 when left out) makes its data set count for more or less in the mean.

Only reviewed targets enter the mean a search over the settings will minimize. The drafts describe the fit at the
defaults and score 0 there, so they would hold any search at the defaults; they are reported apart.

`npm run targets:score` shows all this for the default settings, with each data set's violated features. Options
go after `--`:

- `--reviewed`: the reviewed targets only;
- `--seeds 1,2,3`: the simulated signals at these seeds;
- `--set logRatio=-2.3,flat=0.2`: these settings instead, with the defaults' scores and the change beside them;
- `--data ozone-annual,step`: these data sets only;
- `--no-local`: without the data sets in `localdata/`.

## Searching the settings

`npm run targets:search` looks for the phase-2 settings the reviewed targets like best: it minimizes their mean
score, starting from the defaults.

- **How:** each round scores every other value of every knob on the screen's grids (`KNOB_VALUES` in
  `tools/screen-knobs.mjs`) with the rest held, and makes the one move that lowers the score most. It stops when
  no move lowers the score by more than 0.001, the last digit the report shows; smaller gains are a fit shifting
  a hair inside a violation, not a feature won. On a plateau it stays put, so a knob the targets do not care
  about keeps its default.
- **What it finds:** a local optimum on those grids. A gain that needs two knobs moved at once is not found, nor
  a value between two grid values. The regions stay at the app's defaults.
- **What it prints:** the moves, the result beside the defaults (and which knobs ended at the end of their
  grid), each knob's score across its grid at the result, and every target at the result beside the defaults,
  drafts included, so what the result does to the data sets not yet judged shows. It ends with the `--set` to
  score the result again and a link for the app (which has no rounding limit setting).
- **With few reviewed targets** the result is what suits those data sets, and the report says so. With none it
  refuses.

Options, after `--`: `--data`, `--seeds`, `--no-local` and `--set` (where to start) as for the scores;
`--knobs logRatio,flat` to move only those; `--rounds 20` for the most moves; `--gain 0.001` for what a move must gain.

`--csv <folder>` also writes the result as tables, one CSV file each, to explore in a statistics package. They
hold the report's numbers at full precision, and what the report leaves out: every feature at the defaults and
at the result, violated or not.

| File | One row per |
|---|---|
| `moves.csv` | step of the search (0 is the start): the knob moved and the score after it |
| `knobs.csv` | knob: its default and its result |
| `profile.csv` | value on a knob's grid: the score there at the result, the others held |
| `data-sets.csv` | data set: its score at the defaults and at the result |
| `runs.csv` | data set and seed: both scores, and both fits' bends, extremes, inflections and steps |
| `features.csv` | feature, per data set and seed: its violation, penalty and reading at both settings |

A violation is as measured; a penalty is capped at 1 and multiplied by the feature's weight. A value that is not
a finite number (the rounding limit's Infinity) is empty in its numeric column and spelled out in the `_label`
column beside it. The tables include the local data sets unless `--no-local` is given, so write them where git
does not look: a folder under `localdata/` is ignored (`--csv localdata/search-results/<name>`).

The drafts give every feature weight 1 except the bend count over the whole range (0.25, at most as many bends as
the default fit has): it is there so that a tidier fit wins among fits that show the same features. One bend too
many then costs a data set 0.25 / (most + 1) of its total weight, which over many data sets can be less than
what the search asks of a move (`--gain`).

The targets of the simulated signals (`step`, `sine`, ...) were drafted from seed 1 and are meant for the signal,
whatever the seed.
