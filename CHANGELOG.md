# Changelog

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [1.1.0] - 2026-12-08

### Added
- **Section Editor** - one table of a track's sections with cue tags and notes side by side:
  - Click a cue or a note to edit it; Tab moves to the next row. Notes off section starts are listed too.
  - Select rows by dragging over the checkboxes, Shift+click, the range selected on the timeline, or from the playhead to the end. Deselect with the button or Esc (Esc works when the plugin is open in a browser).
  - Fill cues: numbering of the selected rows as in the Cue Tagger (continue or from a number, `X` / `X.Y` / `X.Y.Z`, step, every Nth row, keep or overwrite existing cues).
  - Fill notes from a template with `{n}`, `{s}`, `{cue}`, `{text}` and `{media}` (the media of the top playing layer of the section), or paste a list (one line per selected row, e.g. a column copied from a spreadsheet); find and replace in notes.
  - Remove cues, notes or both from the selected rows.
  - All changes go to a draft with per-row revert and are written on Apply. Values changed in Designer meanwhile are shown as conflicts and not overwritten. `Undo` takes back the last change of the draft (a bulk action is one step).
  - Quick filters `No note`, `No cue` and `Changed`, with counts, combined with the text filter.
  - Live playhead: the row under the playhead is marked and follows playback; `Playhead` scrolls to it, opening the playhead's track first when another one is shown.
  - Layers of a section: a counter on every section, and on click the layers that play in it with type, name, media, where they play inside the section, groups, and muted / disabled state. Use as note puts a layer's media name into the section's note. The Layers header expands or collapses the layers of all sections.
- **All tracks** in the Section Editor: the first choice of the track picker lists the sections of every track of the project in one table, one group per track:
  - A header row per track with its checkbox, name, counts, `IN TIMELINE` for the track open in the timeline, the number of changes not applied yet, and `Open track` to show that track alone. Groups collapse one by one (click anywhere on the header row) or all at once from the table header; collapsed tracks are remembered.
  - Editing works as on one track (inline edits, Fill cues, Fill notes, Remove, Replace, filters, drag-select, Undo). A bulk action over several tracks is one undo step; on a single track, a change that also touched other tracks is undone in All tracks.
  - Fill cues numbers a selection on several tracks per track or through all tracks, with the result per track. Cue duplicates are checked per track.
  - Apply re-reads every track, then writes track by track and reports what was written on each. The footer lists the changes per track, and the track bar shows the totals of all tracks.
  - Filters and search hide the tracks with no matching row. Playhead, From timeline and From playhead work in the group of the track open in the timeline.
- Duration column in the Section Editor: the length of each section, up to the next section (the last one up to the end of the track). Hidden in a narrow window.
- The track bar shows when the track data was last read from Designer (`Updated 12:04:31`) and the plugin version.
- The layout adapts to the narrow plugin window: compact columns and buttons, Fill cues as a full-width sheet.
- See-through window background inside Designer, like Designer's own widgets. In a browser the background stays solid.

### Changed
- Toolbar buttons stand out from the background: raised buttons, the row selection actions in blue, `Remove` in red, the `Playhead` icon in the green of the playhead marker.
- The tool rail is hidden while there is a single tool.
- The plugin is renamed from Disguise Toolkit to **Section Editor**, and the release file is now `Section.Editor.zip`. If Section Editor goes into a new plugin folder, remove the old Disguise Toolkit folder so Designer does not list both.

### Fixed
- Notes, cues and track paths with four spaces in a row are written and found correctly (Designer turned the spaces into a tab).
- Opened without `?director=`, the built plugin talks to the Designer that serves it instead of `localhost`.

### Removed
- **Cue Tagger** - its numbering is now Fill cues in the Section Editor. The saved tool choice and numbering settings move over.

## [1.0.0] - 2026-10-30

### Added
- **Toolkit shell** - a tool rail on the left to switch between tools and a track bar on top that shows which track the tools work on. The track can follow the one open in the Designer timeline or be picked from the project's tracks. The rail can be collapsed to icons, and the last tool and track are remembered.
- **Cue Tagger** - writes CUE tags on section starts of a track:
  - Range: from the section at the playhead to the end, the time range selected on the timeline ruler (or the extents of the selected layers), a span of sections, or the whole track.
  - Tag every section or only every Nth one.
  - Numbering continues from the last cue tag before the range or starts from a number you set, in `X`, `X.Y` or `X.Y.Z` format, with a chosen level and step.
  - Existing tags are skipped or overwritten. When continuing, a kept numeric tag becomes the base for the next numbers.
  - Preview of every section in the range before anything is written, with warnings for duplicate numbers and numbers longer than 11 characters. Single sections can be excluded or given a cue typed by hand.
  - Tags are written in chunks, so large tracks stay within Designer's script timeout.
- Track data is re-read when the plugin window gets focus and right before tags are written.
- The layout adapts to small plugin windows.
