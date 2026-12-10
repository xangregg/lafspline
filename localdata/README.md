# Local data sets

CSV files here appear in the app's data list under **Local data (not published)** when the app runs from this
machine. Git ignores everything in this directory except this README, so the files are never committed or deployed.

Use the same format as `data/` (see `data/README.md`): optional `# label:`, `# source:`, `# x:`, `# y:` and
`# note:` lines, then the table. A file without a label or source is listed by its name. File names are lower-case
letters, digits and hyphens, ending in `.csv`.

- With `npm run serve` (Python's server, which lists directories), nothing needs indexing: reload the page after
  adding or removing a file.
- With other servers (WebStorm's built-in one), the app reads `index.json` here instead: run `npm run data:index`
  after adding or removing a file. It writes the index (ignored by git too) and warns about files the app can't
  read.

A link to a local data set (`#source=local:…`) works only where the same file is in `localdata/`.

In the app's picker a local data set's thumbnail is its observations. `npm run data:thumbnails` adds the fit at
the defaults (`thumbnails.json` here, ignored by git too); the app uses it with `npm run serve` and only while
the file's observations are still those the thumbnail was made from.

`targets/` here holds the targets of these data sets (what a good fit shows on each; see `targets/README.md` at
the top of the project), ignored by git with the data. `npm run targets:draft` starts one for each data set that
has none, and the app's target editor saves here.

The scores do not count these data sets: `npm run targets:score`, `targets:search` and `targets:explore` leave
them out, so that their numbers can be made again from the repository alone. `-- --with-local` scores them too,
for a check on this machine.
