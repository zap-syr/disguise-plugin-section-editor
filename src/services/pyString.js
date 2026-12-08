// Embeds a JS string as a Python unicode literal.
// Non-ASCII is escaped so Python 2 reads it correctly. Every space is escaped too: Designer turns
// each run of 4 spaces in an executed script into a tab, also inside string literals (verified on
// r34.2), which would corrupt note text and track paths.
export function pyString(value) {
  const json = JSON.stringify(String(value ?? ''))
  return 'u' + json
    .replace(/ /g, '\\u0020')
    .replace(/[\u0080-￿]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'))
}
