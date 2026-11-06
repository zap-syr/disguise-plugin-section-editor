import { createApp } from 'vue'
import './style.css'
import App from './App.vue'

// The see-through window background is only for the plugin window inside Designer: a top-level
// page opened with ?director=. In a browser (the dev server, or Designer's web UI that shows the
// plugin inside its own page) the background stays solid, since a plain white page would show
// through. ?transparent=1 / ?transparent=0 forces it either way for testing.
const params = new URLSearchParams(window.location.search)
const forced = params.get('transparent')
const inDesignerWindow = window.self === window.top && params.has('director')
if (forced === '1' || (forced !== '0' && inDesignerWindow)) {
  document.documentElement.classList.add('transparent-window')
}

createApp(App).mount('#app')
