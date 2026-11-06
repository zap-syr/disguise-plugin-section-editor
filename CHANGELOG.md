# Changelog

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added
- **Section Editor** - one table of a track's sections with cue tags and notes side by side:
  - Click a cue or a note to edit it; Tab moves to the next row. Notes off section starts are listed too.
  - Select rows by dragging over the checkboxes, Shift+click, the range selected on the timeline, or from the playhead to the end. Deselect with the button or Esc (Esc works when the plugin is open in a browser).
  - Fill cues: numbering of the selected rows as in the Cue Tagger (continue or from a number, `X` / `X.Y` / `X.Y.Z`, step, every Nth row, keep or overwrite existing cues).
  - Fill notes from a template with `{n}`, `{s}`, `{cue}` and `{text}`, and find and replace in notes.
  - Remove cues, notes or both from the selected rows.
  - All changes go to a draft with per-row revert and are written on Apply. Values changed in Designer meanwhile are shown as conflicts and not overwritten.
  - Layers of a section: a counter on every section, and on click the layers that play in it with type, name, media, where they play inside the section, groups, and muted / disabled state. Use as note puts a layer's media name into the section's note.
- The layout adapts to the narrow plugin window: compact columns and buttons, Fill cues as a full-width sheet.
- See-through window background inside Designer, like Designer's own widgets. In a browser the background stays solid.

### Changed
- The plugin is renamed from Disguise Toolkit to **Section Editor**, and the release file is now `Section.Editor.zip`. If Section Editor goes into a new plugin folder, remove the old Disguise Toolkit folder so Designer does not list both.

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
