# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A Disguise Designer (d3) web plugin: a Vue 3 + Vite single-page app that Designer opens in a plugin window. The plugin is named **Section Editor** (`d3plugin.json`, `<title>`, release zip in `.github/workflows/release.yml`); it was "Disguise Toolkit" up to 1.0.0. The repo is now `disguise-plugin-section-editor`, while the npm package and the `disguise-toolkit:` localStorage prefix keep the old name (changing the prefix would drop saved settings). It hosts "tools" behind a shared shell (tool rail, hidden while there is a single tool, + track bar). The only tool is the Section Editor: one table of a track's sections where CUE tags and notes are edited side by side (by hand, filled in bulk, removed), with the layers that play in each section. It replaced the earlier Cue Tagger and Note Editor; `registry.js` maps their saved ids to it and `section-editor/migrate.js` copies their saved settings once.

`public/d3plugin.json` is the plugin manifest (`requiresSession: true`). `vite.config.js` uses `base: './'` so the built `dist/` works when served from Designer's plugin folder.

## Commands

- `npm run dev` - Vite dev server. Without a `?director=` query param, API calls go to `localhost:80` (a local Designer); the built plugin instead falls back to `window.location.host` (Designer serves it). Append `?director=<host:port>` to target another machine.
- `npm run build` - production build into `dist/`.
- `npm run preview` - serve the built `dist/`.

- `npm test` - Vitest unit tests (`*.test.js` next to the module) for the pure modules (`sectionPlan.js`, `cueNumbers.js`). Components and Designer scripts are checked by hand against a running Designer.

There is no linter or formatter configured.

## Architecture

**Talking to Designer.** All Designer access goes through `src/services/disguiseService.js`, which POSTs Python scripts to `/api/session/python/execute` on the director (taken from `?director=`). Conventions every script follows:
- Scripts are wrapped as `def run(): ... return run()` and return a dict with `"status": "success"` or `{"status": "error", "message": ...}`; `runScript()` throws on anything else.
- Designer runs Python 2: embed JS strings with `pyString()` (escapes non-ASCII and every space as ` `, because Designer turns 4 spaces in a script into a tab even inside strings, r34.2), never raw interpolation. `JSON.stringify` is only used for payloads that are also valid Python literals (numbers, ASCII strings).
- Scripts run on Designer's main thread with a ~1 s timeout: every loop is bounded (e.g. `MAX_TAG_WALK`, `MAX_LAYER_WALK`) and bulk writes are chunked (`CHUNK_SIZE` in `sectionEditorService.js`).
- Only read Designer members verified on the target version: a missing attribute (e.g. `layer.isEnabled`) fails the whole script, `try/except` does not catch it.
- Find tracks by scanning `resourceManager.allResources(Track)`, never `resourceManager.load()` (it creates a missing resource). Writes call `markDirty(track)` and `track.saveOnDelete()`.
- The execute endpoint must not be polled. Data is refreshed on demand only: window focus, refresh button, track change (also when Live Update reports another track in the timeline), and right before applying changes.

**Live playhead.** `src/services/liveUpdate.js` is a client for the Live Update websocket (`/api/session/liveupdate`, ported from the Companion module disguise-cue-control). `src/composables/usePlayhead.js` keeps one subscription, throttled to 250 ms: an expression over `guisystem.currentTransportManager` returning `[transport, track path, beat, seconds]`, anchored on `subsystem:MonitoringManager`. It follows the selected transport (with a multi-transport, the one whose timeline is selected) without re-subscribing; other transports are not watched. The socket is closed while the window is hidden. `usePlayhead()` gives `playhead` (live, else the snapshot value) and `inTimeline` (the shown track is the one open in the timeline). Live Update expressions return arrays, never dicts inside lists (they silently never arrive).

**Shared timeline state.** `src/services/timelineService.js` reads one snapshot of a track (sections, cue tags, notes, layer extents with mute / disabled state, track list, and for the track open in the timeline: playhead and selection). Details of a section's layers (names, module, media) are read on demand by the Section Editor and dropped on the next refresh. Designer reports layer mute (`renderEnable`) only for the track open in the timeline, and a group's mute does not show on its children, so the walk passes it down. `src/composables/useTimeline.js` holds that snapshot as a module-level singleton shared by the whole app, serializes concurrent refreshes, and persists the chosen track (`trackPath === ''` means "follow the track open in the Designer timeline"). The timeline ruler selection is read via a non-public `BarWidget` workaround in its own script, so its failure falls back to the layer selection without breaking the snapshot.

**Tools.** A tool is a folder in `src/tools/<id>/` plus one entry in `src/tools/registry.js` (id, title, description, SVG icon path, async component). `App.vue` renders the active tool inside `<KeepAlive>`. Tools follow the Section Editor split:
- `*Tool.vue` - UI; reads `useTimeline()`, persists settings with `useToolSettings(toolId, DEFAULT_SETTINGS)` (localStorage, keys prefixed `disguise-toolkit:`, all access guarded by try/catch).
- a pure planning module (`sectionPlan.js`) that turns snapshot + a per-track draft of edits into the rows to show and the operations to write, no I/O.
- a service module (`sectionEditorService.js`) holding the Designer scripts.

Section Editor layout: `SectionEditorTool.vue` holds the table, inline editing, Apply and the wiring; state lives in composables (`useSectionDraft.js` draft, rows and undo history - wrap every draft change in `change(label, fn)` so it can be undone, `useRowSelection.js` selection with drag-select, `useSectionLayers.js` layer counts and details); `SelectionBar.vue`, `PopPanel.vue` (popover shell, full-width sheet in a narrow window), `CueFillForm.vue`, `NoteFillForm.vue` and `SectionLayers.vue` are the pieces around it.

Section Editor specifics: every edit goes to a draft keyed by `String(beat)` (`{ note?, cue? }`, each with the Designer text at the start of the edit to detect conflicts) and is written only on Apply, after a fresh read. Writes use the exact beats read from Designer (`noteAtBeat` / `tagAtBeat` match exactly). Per-track state lives in reactive maps; create a track's slot with `map[k] = {}` and read it back through the map, since `map[k] ??= {}` returns the plain object and later async changes to it do not update the view.

All tracks mode: `trackPath === ALL_TRACKS` (`'*'`, exported by `timelineService.js` / `useTimeline.js`; real paths start with `objects/`). The snapshot then has no `track` but `trackSnapshots`, one per track in name order, each shaped like a one-track snapshot, plus the shared fields (tracks, guiTrackPath, fps, playhead and selection of the timeline track). The tracks are read by bounded scripts that stop after `CHUNK_WORK` items and leave the rest to the next one (the per-track walk `PY_READ_TRACK` is shared with the one-track script). `trackViews()` / `buildTrackGroups()` in `sectionPlan.js` turn either snapshot into groups; every row carries `track` (its path) and `id` (`rowId(path, key)`, unique across tracks): selection, layer panels, editing and `data-key` use `row.id`, while drafts, layers and media stay keyed by track path, then `row.key`. Undo steps record the drafts of every track they touched; `findUndo()` offers the latest step that touched a shown track and blocks it when it also touched a hidden one, so in one-track view a bulk edit over several tracks is undone in All tracks.

Generic helpers live in `src/utils/` (timecode formatting, section lookup with `BEAT_EPS`) and reusable inputs/toasts in `src/components/ui/`.

**Layout.** The plugin window can be very small: `.tool-host` is a CSS container (`container-type: inline-size`), and tools adapt with `@container` queries rather than viewport media queries.

**No Esc in Designer.** Keyboard Esc does not reach the plugin inside Designer, so every close / clear action needs an on-screen button; Esc handlers are still added for use in a browser.

## Conventions

- All UI text in English, ASCII only (no em dashes, ellipses or arrow characters).
- Styling is plain scoped CSS with hardcoded hex colors in a dark theme (no CSS variables, no Tailwind). The one exception is `--window-alpha` in `src/style.css`: inside the Designer plugin window (`main.js` sets `html.transparent-window` for a top-level page opened with `?director=`; `?transparent=1|0` forces it) the `body` background is `rgba(26, 26, 26, var(--window-alpha))` so Designer's blurred background shows through, while a browser gets solid #1a1a1a; and the shell and tool panels stay transparent on top of it (no #1a1a1a fills, translucent row tints); the `disguise:disguise-css` skill has the palette and component recipes, and `disguise:disguise-api` covers the Designer APIs.
