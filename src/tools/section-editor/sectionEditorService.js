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

// Python media(l, mt, beat), defined inside run(): what a layer shows at a beat - the video / image
// file, the Notch block or the Look; None for other modules. mt is the module's __username__.
// Only members verified on r34.2 are read: a missing attribute fails the whole script, try/except
// does not catch it.
const PY_MEDIA = `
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
        return None`

// Sections per script of readSectionsLayers / readSectionsMedia: each layer is checked against
// every section of the chunk.
const SECTION_CHUNK = 100

// Layers that play in each [startBeat, endBeat) of ranges, top to bottom as on the timeline, read
// in one bounded walk per chunk of sections (expanding all sections must not cost a script each).
// A group comes as its own item ({ group: true }) followed by its layers one level deeper; a group
// outside a section is skipped with its layers. Item: { name, depth, tStart, tEnd, tStartSec,
// tEndSec, state, group?, type?, media? } with state 0 = plays, 1 = muted (itself or a parent
// group), 2 = disabled. media: what the layer shows at the section start (or its own start), see
// PY_MEDIA. Returns { layers: [items] in the order of ranges, truncated }.
export async function readSectionsLayers(trackPath, ranges) {
  const layers = []
  let truncated = false
  for (let i = 0; i < ranges.length; i += SECTION_CHUNK) {
    const chunk = ranges.slice(i, i + SECTION_CHUNK)
    const script = `
def run():${findTrack(trackPath)}
    ranges = ${JSON.stringify(chunk)}
    outs = [[] for r in ranges]
    budget = [${MAX_LAYER_WALK}]${PY_MEDIA}
    def walk(layers, depth, muted, idx):
        for l in layers:
            if budget[0] <= 0:
                return
            budget[0] -= 1
            hit = [i for i in idx if l.tStart < ranges[i][1] and l.tEnd > ranges[i][0]]
            if not hit:
                continue
            m = muted or not l.renderEnable
            base = {
                "name": l.name, "depth": depth, "tStart": l.tStart, "tEnd": l.tEnd,
                "tStartSec": current_track.beatToTime(l.tStart), "tEndSec": current_track.beatToTime(l.tEnd),
                "state": 2 if not l.enabledIncludingParents else (1 if m else 0),
            }
            # Groups have no moduleType(): check the class first.
            if type(l).__name__ == "GroupLayer":
                base["group"] = True
                for i in hit:
                    outs[i].append(dict(base))
                walk(list(l.layers), depth + 1, m, hit)
            else:
                mt = getattr(l.moduleType(), "__username__", "")
                base["type"] = mt
                for i in hit:
                    item = dict(base)
                    item["media"] = media(l, mt, max(ranges[i][0], l.tStart))
                    outs[i].append(item)
    walk(list(current_track.layers), 0, False, list(range(len(ranges))))
    return {"status": "success", "layers": outs, "truncated": budget[0] <= 0}
return run()
`
    const result = await runScript(script)
    layers.push(...result.layers)
    truncated ||= result.truncated
  }
  return { layers, truncated }
}

// Media of the top playing layer of each section: walking the layers top to bottom, the first one
// that overlaps the section, is not muted or disabled and shows media. ranges: [[startBeat, endBeat]].
// Returns { media: [string | null] in the order of ranges, truncated }. One bounded walk per chunk;
// a section is done once it has media, the walk ends when all are.
export async function readSectionsMedia(trackPath, ranges) {
  const media = []
  let truncated = false
  for (let i = 0; i < ranges.length; i += SECTION_CHUNK) {
    const chunk = ranges.slice(i, i + SECTION_CHUNK)
    const script = `
def run():${findTrack(trackPath)}
    ranges = ${JSON.stringify(chunk)}
    found = [None] * len(ranges)
    left = [len(ranges)]
    budget = [${MAX_LAYER_WALK}]${PY_MEDIA}
    def walk(layers, muted):
        for l in layers:
            if budget[0] <= 0 or left[0] <= 0:
                return
            budget[0] -= 1
            if not l.enabledIncludingParents:
                continue
            m = muted or not l.renderEnable
            # Groups have no moduleType(): check the class first. Inside a muted group nothing plays.
            if type(l).__name__ == "GroupLayer":
                if not m:
                    walk(list(l.layers), m)
                continue
            if m:
                continue
            mt = getattr(l.moduleType(), "__username__", "")
            for i in range(len(ranges)):
                a, b = ranges[i]
                if found[i] is None and l.tStart < b and l.tEnd > a:
                    x = media(l, mt, max(a, l.tStart))
                    if x:
                        found[i] = x
                        left[0] -= 1
    walk(list(current_track.layers), False)
    return {"status": "success", "media": found, "truncated": budget[0] <= 0}
return run()
`
    const result = await runScript(script)
    media.push(...result.media)
    truncated ||= result.truncated
  }
  return { media, truncated }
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
