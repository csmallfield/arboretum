<!--
  site/README.md — how the documentation site is built, how its
  screenshots are regenerated, and how it is published.
-->

# The Arboretum documentation site

Everything the site is made from lives here:

| Path | What it is |
| --- | --- |
| `pages/` | One Markdown file per page. Front matter: `title`, `summary`. |
| `nav.json` | The sidebar: sections and page ids, in reading order. Prev/next follow it. |
| `assets/` | `site.css`, `site.js` (theme toggle, drawer, lightbox, search). |
| `img/<page>/` | Screenshots, each with a `.json` sidecar holding its legend. Generated — never edit by hand. |
| `shots/` | One script per tutorial page that performs the page in the real editor and takes its screenshots. Shared helpers in `shots/lib/`. |
| `gen/` | Generators run at build time (the diagnostics catalog). |

Two pages are generated, not written: `reference/spec` is `docs/bdf-0.4-spec.md` unchanged, and the tables in `reference/diagnostics` come from the library's diagnostic catalog plus the fixtures in `examples/negative/`.

## Build

```sh
npm run site:build      # → site-dist/, including the editor at site-dist/app/
npm run site:serve      # → http://localhost:4173/arboretum/
```

The build fails on a link to a page or anchor that does not exist, an image that does not exist, or an image without alt text. It also builds the editor with `ARBORETUM_BASE=/arboretum/app/`; a normal `npm run build` is unaffected.

Useful environment variables:

- `SITE_BASE` — the path the site is served under (default `/arboretum/`).
- `SITE_SKIP_APP=1` — skip the editor build while working on pages.
- `SITE_LOOSE=1` — report link and image problems as warnings (drafts only).

## Regenerate screenshots

```sh
npm run site:shots              # every script in shots/
npm run site:shots quickstart   # one script
```

Each script opens a fresh browser on a Vite dev server, does the tutorial's steps through the UI, and calls `shot()` to write `img/<page>/<name>.png` and its legend. The run fails if a step fails, if the browser logs an error, or if the script does not end with zero error diagnostics and a Playtest run that reaches an end. A failure screenshot goes to `/tmp/site-shots-<name>-failure.png`.

It needs Chrome: set `CHROME_PATH` if it is not at `/usr/bin/google-chrome`. Set `SITE_EDITOR_URL` to reuse a dev server you already run. PNGs are re-compressed losslessly with ImageMagick when `convert` is on the path.

After changing the editor's UI, rerun all scripts, look at the changed images, and commit them with their sidecars.

## Publish

The site is a static folder. Publish it to the `gh-pages` branch by hand, from a clean checkout:

```sh
npm ci
npm run site:shots     # optional: only if the UI changed
npm run site:build
cd site-dist
git init -b gh-pages
git add -A
git commit -m "Publish docs"
git push -f git@github.com:csmallfield/arboretum.git gh-pages
cd .. && rm -rf site-dist/.git
```

Then, once, set **Settings ▸ Pages ▸ Source** to the `gh-pages` branch. The site appears at `https://csmallfield.github.io/arboretum/` and the editor at `https://csmallfield.github.io/arboretum/app/`.
