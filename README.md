# Disguise Toolkit Plugin

A set of small timeline utilities for Disguise Designer in one plugin window. Pick a tool, choose the track it works on, and check the preview before anything is written to the project.

<!-- Screenshot: the Section Editor with a section's layers open -->
<!-- ![Section Editor](https://github.com/zap-syr/disguise-toolkit-plugin/blob/main/.github/aux-images/section-editor.png) -->

## Download

Download the latest release - [Disguise Toolkit](https://github.com/zap-syr/disguise-toolkit-plugin/releases/latest/download/Disguise.Toolkit.zip)

To install the plugin, follow the official Disguise documentation steps - [Installing Plugins](https://help.disguise.one/designer/plugins/designer-plugin-overview#installing-plugins)

## Tools

### Section Editor

One table of a track's sections with the cue tag and the note of each one side by side, and the layers that play in it.

- **Edit in place** - click a cue or a note to type it, Tab moves to the next row. Notes that are not on a section start are listed too
- **Select rows** - drag over the checkboxes, Shift+click, or take the range selected on the timeline or everything from the playhead to the end
- **Fill cues** - number the selected rows: continue from the last cue before them or start from your own number, in `X`, `X.Y` or `X.Y.Z` format, with a step, every Nth row, and existing cues kept or overwritten
- **Fill notes** - write the selected notes from a template with a counter, the section number, the cue or the current text
- **Remove** - cues only, notes only, or both from the selected rows
- **Find and replace** in notes
- **Layers** - see which layers play in a section: type, name, media, where they play inside it, muted and disabled ones, and groups. Use a layer's media name as the section's note in one click

Every change goes to a draft first: see what is new, changed or removed, revert single rows, and press Apply to write it. Cues and notes changed in Designer meanwhile are shown as conflicts and not overwritten. Changes can be undone with Ctrl+Z in Designer.

## Issues

Found a bug or have a feature request? [Open an issue](https://github.com/zap-syr/disguise-toolkit-plugin/issues/new)

## License

This project is licensed under the terms of the MIT License.
