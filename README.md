# Section Editor for Disguise Designer

A Disguise Designer plugin for the sections of a timeline track: cue tags and notes side by side, and the layers that play in each section. Edit in a draft, check it, then write it to the project.

Tested on Disguise Designer r34.2.

![Section Editor](screenshots/main.png)

## Features

- **One table of sections** with cue tags and notes side by side. Click a cue or a note to edit it
- **Fill cues** (numbering: `X`, `X.Y`, `X.Y.Z`, step, every Nth row) and **Fill notes** (templates with `{n}`, `{s}`, `{cue}`, `{text}`, `{media}`, or paste a list) for the selected rows
- **Find and replace** in notes, and **remove** cues, notes or both
- **Draft with undo**: every change is shown first, written on Apply, and values changed in Designer meanwhile are flagged as conflicts
- **Layers** that play in each section, with type, name, media and timing. Use a layer's media name as the note
- **Live playhead** and quick filters (no note, no cue, changed)
- **All tracks** mode: every track of the project in one table, grouped by track, with cue numbering per track or through all of them
- **Adapts to a small plugin window**

![All tracks mode](screenshots/all-tracks.png)

![Fill cues](screenshots/fill-cues.png)

![Fill notes](screenshots/fill-notes.png)

## Download

Download the latest release - [Section Editor](https://github.com/zap-syr/disguise-plugin-section-editor/releases/latest/download/Section.Editor.zip)

## Installation

1. Unzip `Section.Editor.zip` into a folder named `Section Editor` inside the `plugins` folder of your Designer project: `<project>/plugins/Section Editor/` (so `index.html` is directly inside it). To make it available in every project on the machine, use `common/plugins/` instead.
2. Open the project in Designer and click the **Plugins** button. Section Editor is in the list. Internal plugins are read when the button is clicked, so a plugin added while Designer is running appears without a restart.

For more, see the official Disguise documentation - [Installing Plugins](https://help.disguise.one/designer/plugins/designer-plugin-overview#installing-plugins)

## Usage

1. Pick a track in the track bar, or **All tracks**. The default is the track open in the Designer timeline.
2. Select rows with the checkboxes (drag over them, or Shift+click), or use **From timeline** / **From playhead**.
3. Press **Fill cues** or **Fill notes** in the bar that appears, or click a cell to type. Check each section's layers with the button on the right.
4. Press **Apply**. Undo in Designer with Ctrl+Z.

Changes are only written to the project on Apply. Cues and notes changed in Designer in the meantime are shown as conflicts and are not overwritten.

![Changes in the draft before Apply](screenshots/draft.png)

![Layers of a section](screenshots/layers.png)

## Issues

Found a bug or have a feature request? [Open an issue](https://github.com/zap-syr/disguise-plugin-section-editor/issues/new)

## License

This project is licensed under the terms of the MIT License.
