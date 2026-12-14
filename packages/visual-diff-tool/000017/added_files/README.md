# Visual Diff Tool

PNG, JPEG, WebP, BMP, GIF, SVG, PDF, TIFF, and Excalidraw files can be compared in a local web UI. The backend converts inputs to images, aligns image B to image A with OpenCV, and returns side-by-side diff data with an overlay, mask, and changed rectangles. STEP CAD models can also be compared in 3D, and changed files in a Git working tree (images, text, and STEP models) can be reviewed against HEAD.

The development specification (Japanese) is in [CLAUDE.md](claude.md); feature-level designs and diagrams are in [docs/](docs/).

The first implementation focuses on the web app and local Backend API. VSCode extension integration is planned but not included yet.

## Current Capabilities

- Upload, drop, or paste two inputs and preview the selected page before comparing. A right-hand inspector shows the diff ratio, a color legend, threshold/category settings, a manual alignment range (drag around an unchanged part of A, and optionally the same part of B; available in both the file and Git diff views), and a clickable list of changed regions that zooms both panes to each change (`]` / `[` to step, `Esc` to clear).
- Compare PNG, JPEG, WebP, BMP, GIF, SVG, PDF, TIFF, Excalidraw JSON, and Obsidian Excalidraw Markdown. Git treats `*.excalidraw.md` and `*_excalidraw.md` as images and decodes Obsidian's `compressed-json` drawing block.
- Select pages independently for multi-page PDF/TIFF inputs.
- Browse changed files in a Git working tree from a sidebar (kind icons, change badges, filter, per-file HTML export checkboxes) and compare changed image and text files, including additions, deletions, untracked files, and staged renames where the HEAD-side path differs. Markdown notes with `excalidraw-plugin: parsed` expose both a text diff and a separate embedded Excalidraw image diff; Git arrow-key navigation cycles through both targets. Dagnetz CAD Viewer blocks (```` ```step ```` / ```` ```cad ````) in a changed note appear as "3D表示 n" sub-items: the browser renders each block the way the plugin prints it (camera, section, annotations with leaders, axes) for HEAD and the working tree (blocks are matched by their `name:`, falling back to order only when one side has no name), and the two images are compared like any other image, so annotation and view changes show up alongside the 3D shape diff. STEP, STL and OBJ models are supported.
- When the Git folder field points at a Markdown note, the "リンク先のファイルも含める" checkbox chooses whether linked images, notes, and models are listed too, or only the note itself (API: `include_links`, default `true`).
- Open the history of any changed file with the clock-arrow button in the Git sidebar: the sidebar switches to the commits that touched the file (oldest first, following renames) plus the uncommitted working-tree change, and each step shows "parent commit → that commit" in the same image, text, 3D, or embedded-view viewer. The ↑ / ↓ keys (matching the vertical list) move between commits; past commits are read-only.
- Show text changes in a VS Code-style side-by-side view with line numbers, strongly colored added/deleted rows, visible empty-side gaps, and inline character highlighting. For Markdown, an "ignore formatting" toggle (on by default) shows whitespace, blank-line, list-marker, numbering, emphasis-marker and horizontal-rule differences as faint "format" rows instead of changes (trailing spaces, heading levels, checkboxes, front matter and code blocks are still compared exactly). Text extensions are configurable from the hamburger menu and saved locally in the browser.
- Add image annotations or per-file text memos from the Git tab, choose whether each changed file is included, then export the selected changes as one static, self-contained HTML report. Images, annotations, CSS, and the small content-zoom script are embedded; the report does not load external scripts, fonts, or any other network resources.
- Align image B to image A with staged OpenCV feature matching and ECC refinement.
- Switch between aligned B, diff overlay, and mask views.
- Adjust the diff threshold after comparison without rerunning alignment.
- Preserve thin drawing-line changes in the diff mask while filtering isolated single-pixel noise.
- Open a separate diff memo tab after comparison. It provides an A/B slider, draggable color-coded memos and leader lines, adjustable arrows, change clouds, rectangles, ellipses, thin markers, and independent yellow sticky notes. Memos enter text editing only on double-click; selected drawings have a visible selection frame and support Delete, undo, and redo. The memo list is resizable/collapsible and navigates to a selected memo. Annotated A, B, or side-by-side images can be copied from the right-click menu.
- Excalidraw conversion is a lightweight built-in renderer. It handles basic shapes and text, and returns warnings for approximated or unsupported features such as embedded images, rotation, arrow heads, text styling, and opacity.
- Draw.io SVG conversion replaces its browser-only `foreignObject` labels with portable SVG text, preserving full label text and explicit line breaks before rasterization.
- Compare two STEP (`.step` / `.stp`) models in the 3D tab: automatic alignment, overlay or synchronized side-by-side view, a real-time tolerance slider, smart dimensions (φ / R / linear / chamfer), 3D annotations, and hatched section views. Heavy CAD processing runs in a child process. Changed STEP files in the Git tab (including STEP files referenced from Markdown code blocks) open in the same viewer; added or deleted models are shown as single-model previews. Six sample pairs can be loaded from the UI.

## Run

Install Python 3.14 first (both the Mac and the company Windows PC use 3.14.9; see `.python-version`). uv is not required.

### macOS

```bash
./start_mac.sh
```

### Windows

```bat
start_windows.bat
```

Both scripts always run the server with the virtual environment's Python (never the system Python). They (re)create `.venv` with Python 3.14 when it is missing, broken, or made with another Python version, run `pip install -r requirements-lock.txt` (pinned versions generated from `requirements.txt`), and start the FastAPI server.
On Windows, `start_windows.bat` runs `setup_windows.bat /nopause` for this before every start; `setup_windows.bat` finds Python 3.14 with `py -3.14` first, then `python`. You can also run `setup_windows.bat` once by itself. If an existing `.venv` cannot be removed because of file locks or ownership, it falls back to `.venv_windows`. If a proxy is required, configure pip (`pip.ini` or `HTTPS_PROXY`) first.
Automatic backend reload is disabled for normal use to reduce idle CPU. Developers can set `VISUAL_DIFF_RELOAD=1` when they need file-watcher reloads.
After startup, open:

```text
http://127.0.0.1:8078/
```

## API

Request/response examples for external apps are available in the app at `/api-guide` (and FastAPI's `/docs`). Detailed behavior is documented in [CLAUDE.md](claude.md).

- File diff: `GET /api/health`, `POST /api/attachments`, `POST /api/analyze`, `POST /api/convert`, `POST /api/diff`, `POST /api/rediff`, `GET /api/diff/{result_id}`
- Git diff: `POST /api/git/images`, `POST /api/git/files`, `POST /api/git/markdown` / `GET /api/git/markdown?path=...`, `GET /api/git/path?path=...`, `POST /api/git/item`, `POST /api/git/history`, `POST /api/git/text-diff`, `POST /api/git/save-text`, `POST /api/git/revert-line`, `POST /api/git/commit`, `POST /api/git/discard`, `POST /api/git/open-file`, `POST /api/git/diff`, `POST /api/git/cad-view/jobs`, `POST /api/git/cad-view/model`, `POST /api/git/cad-view/diff`
- 3D diff: `GET /api/3d/status`, `GET /api/3d/samples`, `POST /api/3d/samples/load`, `POST /api/3d/jobs`, `GET /api/3d/jobs/{job_id}`, `GET /api/3d/jobs/{job_id}/mesh/{side}`, `DELETE /api/3d/jobs/{job_id}`, `POST /api/git/3d/jobs`
- Settings and reports: `GET /api/settings/obsidian`, `PUT /api/settings/obsidian`, `POST /api/reports/save`
- Ecosystem (for the opencode harness and the other apps): `GET /api/ecosystem` (app manifest: version, deep links, operations), `POST /api/ecosystem/diff` (compare two local files by path; returns numbers and 3x3 positions only, no images; does not open the browser unless `open_browser` is true)

`/api/diff` normally returns a bounded in-memory `result_id` in addition to the encoded result images. The UI uses that ID with `/api/rediff` when only the diff threshold changes, so threshold tuning reuses the aligned images instead of converting and aligning the files again. Extremely large pairs that cannot fit in the cache return `null` for this optional field.

The Obsidian folder and report folder are stored in `backend/.visual-diff-settings.json`. This file is intentionally tracked by Git with empty defaults (a company-side integrity check rejects git-ignored settings files); do not commit your local values.

## Project Layout

- `backend/app/main.py`: FastAPI app, router registration, and static serving of `frontend/dist`
- `backend/app/routes/`: endpoints (`images`, `git`, `three_d`, `settings`)
- `backend/app/`: image pipeline (`diff_pipeline`, `alignment`, `diffing`, `image_io`, caches), Git and Obsidian support (`git_repo`, `markdown_links`, `text_diff`), 3D (`mesh_jobs`, `step_mesh`, `mesh_diff`)
- `frontend/src/`: `app/` (main screen), `memo/` (diff memo tab), `report/` (HTML report preview and generation), `git/`, `components/`, `lib/`, `three-diff/`
- `tests/` (backend, unittest) and `frontend/test/` (frontend, `node --test`)

## Performance Notes

- Upload rasterization is cached by file content, extension, DPI, and selected page. This avoids repeating the same conversion across previews and comparisons while keeping multi-page documents from being fully rasterized for every selected page.
- Diff result images are cached behind `result_id` for quick threshold recalculation.
- Both caches have item and memory limits, so large documents may be evicted and recalculated when needed.
- Uploaded files are limited to 100 MB each. PDF/TIFF inputs are limited to 60 pages, 90 megapixels per rasterized page, and 180 megapixels when a full-document rasterization path is used.
- Git text files are limited to 5 MB and 30,000 lines per side. Very long changed lines are highlighted as a whole to keep diff generation responsive.
- Git text responses omit unused full-file copies in the web UI, and HTML export reuses the currently loaded comparison instead of calculating it twice.
- Feature matching stops early when a detector produces a high-confidence transform; harder cases still fall through to the remaining detectors.
- Feature detection is downscaled for very large images and the estimated transform is mapped back to full-resolution coordinates before warping.
- Rasterizing images A/B and PNG-encoding the response images run in parallel threads; image-processing endpoints run in FastAPI's thread pool so long comparisons do not block other requests.
- The pixel diff (YIQ distance, noise filtering, overlay compositing) runs as vectorized OpenCV operations, about 2.4x faster at 12 MP with byte-identical results, so threshold tuning responds faster. PDF pages are size-checked before rendering.
- Selecting a file rasterizes it once: `/api/analyze`, `/api/convert`, and `/api/diff` share the raster cache.
- Anchor-region detection and in-line text highlighting have bounded cost, so grid charts and very long repetitive lines no longer stall requests.
- The diff memo tab keeps the compared images, memos, drawings, sticky notes, and layout geometry in IndexedDB, with a localStorage fallback for older browsers. Stored geometry uses layout dimensions so app-level display scaling does not shift exported annotations. These are UI annotations only and are not part of the image-diff calculation or Backend API data model.

## Frontend Distribution

`frontend/dist` is intentionally committed so Windows offline users do not need Node.js or `npm install`.
When changing the frontend, use Node.js 20.19+ or 22.12+ and rebuild it before committing. The build uses esbuild's classic JSX transform (there is no `vite.config`), so every `.jsx` file must `import React`. The repository includes `frontend/.nvmrc` for the validated Node.js 22.22.2 environment:

```bash
cd frontend
npm install
npm run build
```

The FastAPI backend serves the built frontend from `frontend/dist`, so deployment only needs Python dependencies plus the committed repository contents.

## Verification

```bash
.venv/bin/python -m unittest discover -s tests
```

```bash
cd frontend && npm test
```

To generate a contact sheet that checks all sample alignments:

```bash
.venv/bin/python scripts/verify_samples.py
```
