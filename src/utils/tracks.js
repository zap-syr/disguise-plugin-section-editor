// Track order of the track picker and the All tracks table: by name, numbers in names by value
// ("Act 2" before "Act 10").
export function byTrackName(a, b) {
  return a.name.localeCompare(b.name, undefined, { numeric: true })
}
