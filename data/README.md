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
     or signals share one. A simulated example's need not say that it is one: its label does, and its source.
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

`data/thumbnails.json` has every example and every signal of the menu as a picture of 96 × 72 px: the pixels that
hold an observation, and the fit at the app's defaults as a polyline (`src/core/thumbnail.js` has the format;
`tools/make-thumbnails.mjs` writes it). It is one file so that the picker asks once, and neither reads every data
file nor fits it when it opens; the fits themselves are quick (half a second for all of them). A thumbnail is what
choosing the data set shows first: a signal at its own n and σ and seed 1, the fit at the defaults. What it does
not show: density (observations that share a pixel are one dot), the region, and the chart's own y axis, which
also covers the region and is rounded. It goes stale when a data file, a default or the fitter changes; the test
compares the observations' pixels exactly and the curve within half a pixel, and `npm run data:thumbnails --
--check` says which are stale. The data sets in `localdata/` get theirs in `localdata/thumbnails.json`, which git
ignores.

## Keeping one local

A data set that should not be published (its license does not allow redistribution) goes in `localdata/` instead:
git ignores it there, and the app lists it when run from this machine. See `localdata/README.md`.

What such a data set is here for, its shape, can be shared as a simulated stand-in: `tools/make-stand-ins.mjs`
writes four (`*-simulated.csv`), each a curve, a noise and a spread of x set by hand, in round numbers read off a
summary of the original in bins of x, with the truth in a column beside the draw. A stand-in is on its original's
scale (the same range of x, levels and spread of the same size) and holds none of its measurements; one, the
scores by period, has an axis and a scale of its own, its original's terms barring anything derived from it.
Nothing is fitted or optimized, and the script's
settings are not adjusted to make a stand-in score like its original: that would make it a fit of the data it
must not hold.
