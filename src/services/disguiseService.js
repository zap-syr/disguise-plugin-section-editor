// Single entry point for all HTTP calls to Designer.

// Designer opens the plugin with ?director=<host:port>. Without it, the built plugin is served by
// Designer itself, so use the page's own host (works from another computer); the Vite dev server
// falls back to a local Designer.
export const directorEndpoint =
  new URLSearchParams(window.location.search).get('director') ||
  (import.meta.env.DEV ? 'localhost:80' : window.location.host)

export async function executePython(script) {
  let response
  try {
    response = await fetch(`http://${directorEndpoint}/api/session/python/execute`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ script }),
    })
  } catch (e) {
    throw new Error(`Cannot reach Designer (${directorEndpoint})`)
  }

  if (response.status === 502) throw new Error('No project is running in Designer')

  let data = null
  try {
    data = await response.json()
  } catch (e) {
    throw new Error(`Designer HTTP ${response.status}`)
  }
  if (!response.ok) {
    // Python exceptions and timeouts: HTTP 500, status.message holds the traceback
    throw new Error(data?.status?.message || `Designer HTTP ${response.status}`)
  }
  if (data.status?.code) console.warn('Designer status', data.status)

  let result = data.returnValue
  if (typeof result === 'string') {
    try { result = JSON.parse(result) } catch (e) { /* plain string result */ }
  }
  return result
}

// Kept in its own pure module (unit-testable); re-exported so existing imports keep working.
export { pyString } from './pyString.js'

// Scripts return {status: "error", message} for expected failures.
export async function runScript(script) {
  const result = await executePython(script)
  if (!result || result.status !== 'success') {
    throw new Error(result?.message || 'Designer script returned no result')
  }
  return result
}
