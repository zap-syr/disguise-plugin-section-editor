import { loadValue, saveValue } from '../../composables/useToolSettings.js'

// Section Editor replaces Note Editor and Cue Tagger. Their saved settings are copied over once,
// so the operator keeps the Fill template and the numbering options.
let done = false

export function migrateSettings() {
  if (done) return
  done = true

  if (loadValue('section-editor', null) === null) {
    const notes = loadValue('note-editor', null)
    if (notes !== null) saveValue('section-editor', notes)
  }

  if (loadValue('section-editor-cues', null) === null) {
    try {
      const old = JSON.parse(loadValue('cue-tagger', 'null'))
      if (old && typeof old === 'object') {
        const cues = {}
        for (const name of ['numberMode', 'startNumber', 'step', 'every', 'level']) {
          if (name in old) cues[name] = old[name]
        }
        if (old.conflict === 'skip') cues.existing = 'keep'
        if (old.conflict === 'overwrite') cues.existing = 'overwrite'
        saveValue('section-editor-cues', JSON.stringify(cues))
      }
    } catch (e) { /* unreadable old settings: defaults are used */ }
  }
}
