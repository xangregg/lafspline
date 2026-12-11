# Example data sets

Each `.csv` file here appears in the app's dataset list under **Examples** and in `npm run diagnose`.

## Adding one

1. Save the data as `data/<id>.csv`. The id is lower-case letters, digits and hyphens (e.g. `nile-flow.csv`).
2. Start the file with metadata lines, then an ordinary CSV (or TSV) table with a header row:

   ```
   # label: Nile annual flow at Aswan, 1871–1970
   # source: R datasets::Nile (Durbin & Koopman 2001); units 10⁸ m³
   # x: year
   # y: flow
   # note: level shift near 1898
   year,flow
   1871,1120
   1872,1160
   ```

   - `label` (required): the name in the dataset list.
   - `short` (required for a file here, optional in `localdata/`): a few words, 16 characters at most, for where
     the label does not fit, as above a thumbnail in the example picker (`# short: Nile flow`). No two examples
     or signals share one.
   - `source` (required): where the data come from, shown with every fit, so the provenance travels with
     the data.
   - `x`, `y`: column names to use; default the first two columns.
   - `xlabel`, `ylabel`: the chart's axis titles, with units (e.g. `Wind speed (mph)`); default the column names.
     The gallery's small charts have no axes or titles.
   - `note`: anything a reader should know (known features, units, caveats such as serial correlation).
   - `intro`, `outro`: optional text for the animated export (Export → Steps as animated GIF or SVG). `intro` is the
     first step's headline, in place of the label, for a reader who does not know the data; `outro` is the last
     step's detail line, for context such as a date that bears on the fit (the Montreal Protocol, a speed limit).

   Rows with a missing or non-numeric x or y are dropped (and counted in the readouts). Tied x are fine.
3. Run `npm run data:index` to regenerate `data/index.json`. It reports any problem with a file and writes
   nothing until all files are valid. `npm test` fails if the index is out of date.
4. Run `npm run data:thumbnails` to regenerate `data/thumbnails.json`, the small pictures of the example picker.
   `npm test` fails if they are out of date.

## Thumbnails

`data/thumbnails.json` has every example and every signal of the picker as a picture of 96 × 72 px: the pixels that
hold an observation, and the fit at the app's defaults as a polyline (`src/core/thumbnail.js` has the format;
`tools/make-thumbnails.mjs` writes it). It is one file so that the picker asks once, and neither reads every data
file nor fits it when it opens; the fits themselves are quick (half a second for all of them). A thumbnail is what
choosing the data set shows first: a signal at its own n and σ and seed 1, the fit at the defaults. What it does
not show: density (observations that share a pixel are one dot), the region, and the chart's own y axis, which
also covers the region (as far as a fifth of the data's and the fit's range beyond them) and is rounded. It goes
stale when a data file, a default or the fitter changes; the test
compares the observations' pixels exactly and the curve within half a pixel, and `npm run data:thumbnails --
--check` says which are stale. The data sets in `localdata/` get theirs in `localdata/thumbnails.json`, which git
ignores.

The picker (`src/ui/picker.js`) is the grid these are drawn in: a short label over each, the full label of the
cell under the pointer or with the focus in a line of the popup, a section starting a new row. It says under the
grid what a thumbnail is, the fit at the defaults and not at the settings now. A data set without a written
thumbnail has its observations drawn from its data and no curve, and the popup counts those. No test guards
`localdata/thumbnails.json`, so a thumbnail of it is used only where its points are those of the file as it is
now; a local data set whose file changed since, or whose written curve reaches beyond its observations and so
widened the frame, is drawn as its observations alone until `npm run data:thumbnails` is run again. That
comparison catches a changed file and nothing else: after a change of a default or of the fitter a local data
set's curve is the fit at the defaults of the day the file was written, until the command is run again. The file is
asked for only where the server's listing shows it (`npm run serve`); other servers show the local data sets'
observations alone.

## Keeping one local

A data set that should not be published (its license does not allow redistribution) goes in `localdata/` instead:
git ignores it there, and the app lists it when run from this machine. See `localdata/README.md`.

What such a data set is here for, its shape, can be shared as a simulated stand-in: `src/core/standins.js` has
five, among the app's simulated signals (four were files here, one draw each, until 2026-12-10), each a curve, a
noise and a spread of x set by hand, in round numbers read off a summary of the original in bins of x, drawn anew
for a seed with the truth on the chart, and with the same x range on every draw. A stand-in is on its original's
scale (the same range of x, levels and spread of the same size) and holds none of its measurements; one, the
scores by period, has an axis and a scale of its own, its original's terms barring anything derived from it.
Nothing is fitted or optimized, and the
settings are not adjusted to make a stand-in score like its original: that would make it a fit of the data it
must not hold.
