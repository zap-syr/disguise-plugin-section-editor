import { runScript, pyString } from '../../services/disguiseService.js'
import { MAX_LAYER_WALK } from '../../services/timelineService.js'

// 200 notes take ~16 ms in Designer; chunks keep each script well under the ~1 s timeout.
const CHUNK_SIZE = 200

// Python lookup of the target track. Among existing tracks: resourceManager.load() creates a missing one.
const findTrack = (trackPath) => `
    target_path = ${pyString(trackPath)}
    current_track = next((t for t in resourceManager.allResources(Track) if str(t.path) == target_path), None)
    if not current_track:
        return {"status": "error", "message": "Track not found in Designer, refresh the data"}`

// One Python tuple list of (beat, text) for a chunk. Text goes through pyString(), not JSON.stringify.
const pyItems = (ops) => ops.map((op) => `(${JSON.stringify(op.beat)}, ${pyString(op.text.trim())})`).join(', ')

// ops: [{ beat, text }], an empty text removes the note. Beats must be passed exactly as read
// from the snapshot: noteAtBeat() only matches the exact beat.
// Never setNoteAtBeat(b, ""): it leaves an empty Cue on the track that removeNoteAtBeat()
// no longer cleans up (verified r34.2.2).
export async function writeNotes(trackPath, ops) {
  let set = 0
  let removed = 0
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const script = `
def run():${findTrack(trackPath)}
    current_items = [${pyItems(ops.slice(i, i + CHUNK_SIZE))}]
    markDirty(current_track)
    set_count = 0
    removed_count = 0
    for beat, text in current_items:
        if text:
            current_track.setNoteAtBeat(beat, text)
            set_count += 1
        elif current_track.noteAtBeat(beat):
            current_track.removeNoteAtBeat(beat)
            removed_count += 1
    current_track.saveOnDelete()
    return {"status": "success", "set": set_count, "removed": removed_count}
return run()
`
    const result = await runScript(script)
    set += result.set
    removed += result.removed
  }
  return { set, removed }
}

// ops: [{ beat, text }], an empty text removes the CUE tag. Conflicts are checked by the caller
// (fresh read right before writing), so an existing tag is overwritten.
// removeTagAtBeat() leaves no empty tag behind and keeps a note on the same beat (verified r34.2).
export async function writeCues(trackPath, ops) {
  let set = 0
  let removed = 0
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const script = `
def run():${findTrack(trackPath)}
    current_items = [${pyItems(ops.slice(i, i + CHUNK_SIZE))}]
    markDirty(current_track)
    set_count = 0
    removed_count = 0
    for beat, text in current_items:
        if text:
            current_track.setTagAtBeat(beat, Tag(Tag.CUE, text))
            set_count += 1
        elif current_track.tagAtBeat(beat, Tag.CUE):
            current_track.removeTagAtBeat(beat, Tag.CUE)
            removed_count += 1
    current_track.saveOnDelete()
    return {"status": "success", "set": set_count, "removed": removed_count}
return run()
`
    const result = await runScript(script)
    set += result.set
    removed += result.removed
  }
  return { set, removed }
}

// Layers that play in [startBeat, endBeat), top to bottom as on the timeline. A group comes as its
// own item ({ group: true }) followed by its layers one level deeper. Read on demand, when a section
// is expanded. Item: { name, depth, tStart, tEnd, tStartSec, tEndSec, state, group?, type?, media? }
// with state 0 = plays, 1 = muted (itself or a parent group), 2 = disabled.
// media: what the layer shows at the section start (or its own start): the video / image file,
// the Notch block or the Look; null for other modules. Only members verified on r34.2 are read:
// a missing attribute fails the whole script, try/except does not catch it.
export async function readSectionLayers(trackPath, startBeat, endBeat) {
  const script = `
def run():${findTrack(trackPath)}
    a = ${JSON.stringify(startBeat)}
    b = ${JSON.stringify(endBeat)}
    budget = [${MAX_LAYER_WALK}]
    out = []
    def media(l, mt, beat):
        try:
            if mt == "NotchModule":
                d = l.moduleConfig.dfx
                return d.description if d else None
            if mt == "LookModule":
                k = l.moduleConfig.look
                return k.description if k else None
            for name in ("video", "bitmap"):
                f = l.findSequence(name)
                if f and type(f.sequence).__name__ == "ResourceSequence":
                    s = f.sequence
                    if not s.nKeys():
                        continue
                    r = s.key(max(0, s.find(beat))).r
                    if r:
                        return r.description
        except Exception:
            pass
        return None
    def walk(layers, depth, muted):
        for l in layers:
            if budget[0] <= 0:
                return
            budget[0] -= 1
            if not (l.tStart < b and l.tEnd > a):
                continue
            m = muted or not l.renderEnable
            item = {
                "name": l.name, "depth": depth, "tStart": l.tStart, "tEnd": l.tEnd,
                "tStartSec": current_track.beatToTime(l.tStart), "tEndSec": current_track.beatToTime(l.tEnd),
                "state": 2 if not l.enabledIncludingParents else (1 if m else 0),
            }
            # Groups have no moduleType(): check the class first.
            if type(l).__name__ == "GroupLayer":
                item["group"] = True
                out.append(item)
                walk(list(l.layers), depth + 1, m)
            else:
                mt = getattr(l.moduleType(), "__username__", "")
                item["type"] = mt
                item["media"] = media(l, mt, max(a, l.tStart))
                out.append(item)
    walk(list(current_track.layers), 0, False)
    return {"status": "success", "layers": out, "truncated": budget[0] <= 0}
return run()
`
  const { layers, truncated } = await runScript(script)
  return { layers, truncated }
}

// Moves the playhead of the timeline's transport to a beat. Only when that transport plays the
// given track: REST gotonote matches by text (notes repeat) and gototime needs a transport locator.
// The command lands on a later frame: a snapshot read right after still shows the old playhead.
export async function jumpToBeat(trackPath, beat) {
  const script = `
def run():${findTrack(trackPath)}
    tm = guisystem.currentTransportManager
    if not tm or not tm.track or tm.track.uid != current_track.uid:
        return {"status": "error", "message": "The track is not playing in the timeline"}
    tm.addCommand(TransportCommand.makeJumpToBeat(state, tm, ${JSON.stringify(beat)}))
    return {"status": "success"}
return run()
`
  await runScript(script)
}
