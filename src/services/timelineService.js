import { runScript, pyString } from './disguiseService.js'
import { byTrackName } from '../utils/tracks.js'

// Bounds for loops in Designer scripts: a script runs on the main thread and must never be unbounded.
const MAX_TAG_WALK = 20000
// Layers and groups visited per track, nested ones included.
export const MAX_LAYER_WALK = 5000
// All tracks: items (sections, tags, notes, layers) one script reads before it leaves the next
// tracks to another script. Measured on r34.2: ~1.2 us per item, so ~12 ms per chunk; a track is
// always read whole, so a chunk can go over by one track (at most ~55 ms for a track at every limit).
const CHUNK_WORK = 10000

// trackPath of the All tracks mode. Every track path starts with "objects/", so it cannot clash;
// '' means the track open in the timeline.
export const ALL_TRACKS = '*'

// Snapshot of one track: sections, cue tags, notes, and (for the track open in the timeline) playhead
// and selection. Also lists all project tracks for the track picker.
// trackPath '' means the track open in the timeline. Shared by all tools.
// selection: the time range selected on the timeline ruler, or else the extents of the selected
// layers: { source: 'timeline' | 'layers', startBeat, endBeat, count? } or null.
// trackPath ALL_TRACKS reads every track instead: the shared fields (tracks, guiTrackPath, fps,
// playhead and selection of the timeline track) and trackSnapshots, one per track in name order,
// each shaped like a one-track snapshot ({ track, sections, cues, notes, layerSpans, layersTruncated }).
export async function getTimelineSnapshot(trackPath = '') {
  const snapshot = trackPath === ALL_TRACKS ? await readAllTracks() : await readSnapshot(trackPath)
  const layers = snapshot.layerSelection
  delete snapshot.layerSelection
  snapshot.selection = null
  const guiShown = trackPath === ALL_TRACKS
    ? snapshot.trackSnapshots.some((t) => t.track.isGui)
    : snapshot.track?.isGui
  if (guiShown) {
    const range = await readTimelineRange()
    if (range) snapshot.selection = { source: 'timeline', ...range }
    else if (layers) snapshot.selection = { source: 'layers', ...layers }
  }
  return snapshot
}

// Set once the timeline range read fails inside Designer (e.g. a version without the workaround);
// from then on only the layer selection is used.
let timelineRangeUnavailable = false

// The ruler's selection lives on the BarWidget, which is not public API: reading the widget
// object is blocked ("Access to object of type 'BarWidget' is not allowed"), but the class
// property getter is not. Kept in its own script so a failure here never breaks the snapshot.
// Verified on r34.2.2. Without a selection both values are 0.
async function readTimelineRange() {
  if (timelineRangeUnavailable) return null
  const script = `
def run():
    import gui.track.trackwidget as tw
    B = tw.BarWidget
    bars = resourceManager.allResources(B)
    if not bars:
        return {"status": "success", "range": None}
    w = bars[0]
    s = B.selectionStart.fget(w)
    e = B.selectionEnd.fget(w)
    t = guisystem.track
    return {"status": "success", "range": [s, e, t.beatToTime(s), t.beatToTime(e)]}
return run()
`
  try {
    const { range } = await runScript(script)
    if (!range || !(range[1] > range[0])) return null
    return { startBeat: range[0], endBeat: range[1], startSeconds: range[2], endSeconds: range[3] }
  } catch (e) {
    // Python errors mean the workaround does not work here; network errors are left to the next refresh.
    if (String(e.message).startsWith('Failed to run plugin')) {
      timelineRangeUnavailable = true
      console.warn('Timeline range is not readable, using the layer selection', e)
    }
    return null
  }
}

// Python read_track(t), defined inside run() after gui_track: sections, cue tags, notes and layer
// extents of one track. Returns (data, work): data is the per-track part of a snapshot, work the
// number of items visited, so a script reading several tracks can stop in time.
const PY_READ_TRACK = `
    def read_track(t):
        current_sections = []
        for i in range(t.nSections()):
            b = t.sectionToBeat(i)
            current_sections.append({"beat": b, "seconds": t.beatToTime(b)})
        work = len(current_sections)

        current_cues = []
        b = -1.0
        for _ in range(${MAX_TAG_WALK}):
            nb = t.findBeatOfNextTag(b)
            if nb > 1e300 or nb <= b:
                break
            b = nb
            work += 1
            current_tag = t.tagAtBeat(b, Tag.CUE)
            if current_tag:
                current_cues.append({"beat": b, "text": current_tag.text})

        # Notes can sit on any beat, not only on section starts.
        current_notes = []
        b = -1.0
        for _ in range(${MAX_TAG_WALK}):
            nb = t.findBeatOfNextNote(b)
            if nb > 1e300 or nb <= b:
                break
            b = nb
            work += 1
            current_notes.append({"beat": b, "seconds": t.beatToTime(b), "text": t.noteAtBeat(b)})

        # Extents of every layer (groups are walked, not listed), for the layer counts of sections:
        # [tStart, tEnd, state], state 0 = plays, 1 = muted (itself or a parent group), 2 = disabled.
        # A group's mute does not show in renderEnable of its children, so it is passed down here.
        layer_spans = []
        layer_budget = [${MAX_LAYER_WALK}]
        def walk_layers(layers, muted):
            for l in layers:
                if layer_budget[0] <= 0:
                    return
                layer_budget[0] -= 1
                m = muted or not l.renderEnable
                if type(l).__name__ == "GroupLayer":
                    walk_layers(list(l.layers), m)
                else:
                    layer_spans.append([l.tStart, l.tEnd, 2 if not l.enabledIncludingParents else (1 if m else 0)])
        walk_layers(list(t.layers), False)

        data = {
            "track": {
                "name": t.description,
                "path": str(t.path),
                "lengthBeats": t.lengthInBeats,
                "lengthSeconds": t.lengthInSec,
                "isGui": bool(gui_track) and gui_track.uid == t.uid,
            },
            "sections": current_sections,
            "cues": current_cues,
            "notes": current_notes,
            "layerSpans": layer_spans,
            "layersTruncated": layer_budget[0] <= 0,
        }
        return data, work + ${MAX_LAYER_WALK} - layer_budget[0]`

// Python read_gui(), defined inside run() after gui_track: the refresh rate, and the playhead and
// layer selection of the track open in the timeline (None without one).
const PY_READ_GUI = `
    def read_gui():
        current_fps = 30.0
        try:
            current_fps = float(state.globalRefreshRate.asDouble)
        except Exception:
            pass
        out = {"fps": current_fps, "playheadBeat": None, "playheadSeconds": None, "layerSelection": None}
        if not gui_track:
            return out
        playhead_beat = guisystem.player.tCurrent
        out["playheadBeat"] = playhead_beat
        out["playheadSeconds"] = gui_track.beatToTime(playhead_beat)
        try:
            current_layers = [l for l in guisystem.selectedLayers]
        except Exception:
            current_layers = []
        if current_layers:
            out["layerSelection"] = {
                "count": len(current_layers),
                "startBeat": min(l.tStart for l in current_layers),
                "endBeat": max(l.tEnd for l in current_layers),
            }
        return out`

async function readSnapshot(trackPath) {
  const script = `
def run():
    gui_track = guisystem.track
    target_path = ${pyString(trackPath)}
    current_track = None if target_path else gui_track
    current_tracks = []
    for t in resourceManager.allResources(Track):
        p = str(t.path)
        if p.startswith("objects/"):
            current_tracks.append({"name": t.description, "path": p})
            # Looked up among existing tracks: resourceManager.load() creates a missing one.
            if target_path and p == target_path:
                current_track = t
    result = {
        "status": "success",
        "tracks": current_tracks,
        "guiTrackPath": str(gui_track.path) if gui_track else "",
        "track": None,
    }
    if not current_track:
        return result
${PY_READ_TRACK}
${PY_READ_GUI}

    data, work = read_track(current_track)
    result.update(data)
    gui = read_gui()
    # Playhead and layer selection only exist for the track open in the timeline.
    if not data["track"]["isGui"]:
        gui.update({"playheadBeat": None, "playheadSeconds": None, "layerSelection": None})
    result.update(gui)
    return result
return run()
`
  const { status, ...snapshot } = await runScript(script)
  return snapshot
}

// One script of the All tracks read: the tracks of paths (null = every track of the project) in
// that order, until CHUNK_WORK items are read; the paths left go to rest. Tracks gone meanwhile
// are skipped. Every chunk also returns the shared fields; the first one is used.
async function readTracksChunk(paths) {
  const wanted = paths ? `[${paths.map(pyString).join(', ')}]` : '[x["path"] for x in current_tracks]'
  const script = `
def run():
    gui_track = guisystem.track
    current_tracks = []
    by_path = {}
    for t in resourceManager.allResources(Track):
        p = str(t.path)
        if p.startswith("objects/"):
            current_tracks.append({"name": t.description, "path": p})
            by_path[p] = t
${PY_READ_TRACK}
${PY_READ_GUI}

    snapshots = []
    rest = []
    work = 0
    for p in ${wanted}:
        t = by_path.get(p)
        if not t:
            continue
        if work >= ${CHUNK_WORK}:
            rest.append(p)
            continue
        data, w = read_track(t)
        snapshots.append(data)
        work += w
    result = {
        "status": "success",
        "tracks": current_tracks,
        "guiTrackPath": str(gui_track.path) if gui_track else "",
        "trackSnapshots": snapshots,
        "rest": rest,
    }
    result.update(read_gui())
    return result
return run()
`
  const { status, ...chunk } = await runScript(script)
  return chunk
}

async function readAllTracks() {
  const { rest: firstRest, ...snapshot } = await readTracksChunk(null)
  let rest = firstRest
  // Every chunk reads at least one track, so this ends; the bound is only a guard.
  for (let i = 0; rest.length && i <= snapshot.tracks.length; i++) {
    const next = await readTracksChunk(rest)
    snapshot.trackSnapshots.push(...next.trackSnapshots)
    rest = next.rest
  }
  snapshot.trackSnapshots.sort((a, b) => byTrackName(a.track, b.track))
  // The chunks run at different moments: the timeline track is the one of the first chunk, as are
  // the playhead and the layer selection.
  for (const t of snapshot.trackSnapshots) t.track.isGui = t.track.path === snapshot.guiTrackPath
  return snapshot
}

// All tracks mode, after the operator opened another track in the timeline: reads only that track
// and the shared fields, and returns a copy of snapshot with them; the other tracks are kept. The
// new timeline track is read again since Designer reports layer mute only for the track open in the
// timeline. Tracks added to the project meanwhile come with the next full read.
export async function updateTimelineTrack(snapshot) {
  const one = await getTimelineSnapshot('')
  const { tracks, guiTrackPath, fps, playheadBeat, playheadSeconds, selection, track } = one
  const exists = new Set(tracks.map((t) => t.path))
  const trackSnapshots = snapshot.trackSnapshots
    .filter((t) => exists.has(t.track.path) && t.track.path !== track?.path)
    .map((t) => ({ ...t, track: { ...t.track, isGui: false } }))
  if (track && exists.has(track.path)) {
    const { sections, cues, notes, layerSpans, layersTruncated } = one
    trackSnapshots.push({ track, sections, cues, notes, layerSpans, layersTruncated })
  }
  trackSnapshots.sort((a, b) => byTrackName(a.track, b.track))
  return { ...snapshot, tracks, guiTrackPath, fps, playheadBeat, playheadSeconds, selection, trackSnapshots }
}
