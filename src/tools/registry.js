import { defineAsyncComponent } from 'vue'

// Every tool of the toolkit. Adding a tool = a folder in src/tools/ + one entry here.
// icon: SVG path data for a 24x24 viewBox, drawn with a stroke.
export const tools = [
  {
    id: 'section-editor',
    title: 'Section Editor',
    description: 'Cues and notes of sections',
    icon: 'M4 6h16 M4 12h16 M4 18h16 M9 3v18',
    component: defineAsyncComponent(() => import('./section-editor/SectionEditorTool.vue')),
  },
  {
    id: 'cue-tagger',
    title: 'Cue Tagger',
    description: 'Cue tags on section starts',
    icon: 'M5 4h10l4 4v12H5z M9 10h6 M9 14h6 M9 18h3',
    component: defineAsyncComponent(() => import('./cue-tagger/CueTaggerTool.vue')),
  },
]

// Ids of tools that were merged into another one, so a saved choice still opens the right tool.
const RENAMED = { 'note-editor': 'section-editor' }

export function findTool(id) {
  const target = RENAMED[id] ?? id
  return tools.find((t) => t.id === target) || tools[0]
}
