// Client for Designer's Live Update websocket (/api/session/liveupdate): Designer pushes the values
// of subscribed expressions, so changing state (the playhead) is watched without polling.
// Ported from the Companion module disguise-cue-control. Protocol notes (verified r34.2.2):
// - ids are given by Designer in the `subscriptions` message (the full list after every change) and
//   are reference counted per object + property; only `unsubscribe` by id is honoured;
// - a property that fails to evaluate still subscribes, its value is { errorType, message };
// - an object that does not resolve answers { error } and creates no subscription;
// - return arrays, not dicts inside lists (those silently never arrive), and str() for uids / paths.

import { directorEndpoint } from './disguiseService.js'

const RECONNECT_MIN_MS = 1000
const RECONNECT_MAX_MS = 10000

export class LiveUpdateClient {
  constructor(url = `ws://${directorEndpoint}/api/session/liveupdate`, { onStatus } = {}) {
    this.url = url
    this.onStatus = onStatus ?? (() => {})
    this.ws = null
    this.open = false
    this.subscriptions = new Map() // our key -> { object, property, updateFrequencyMs, onValue, onError, id }
    this.wanted = false
    this.retryMs = RECONNECT_MIN_MS
    this.retryTimer = 0
  }

  // Opens the socket and keeps it open (reconnecting with a growing pause) until stop().
  start() {
    this.wanted = true
    this.connect()
  }

  // Closes the socket. Subscriptions are kept and sent again on the next start().
  stop() {
    this.wanted = false
    clearTimeout(this.retryTimer)
    const ws = this.ws
    this.ws = null
    this.open = false
    if (ws) {
      ws.onopen = ws.onmessage = ws.onerror = ws.onclose = null
      ws.close()
    }
    this.onStatus(false, 'stopped')
  }

  connect() {
    if (this.ws || !this.wanted) return
    let ws
    try {
      ws = new WebSocket(this.url)
    } catch (e) {
      this.scheduleReconnect(e.message)
      return
    }
    this.ws = ws
    ws.onopen = () => {
      if (this.ws !== ws) return
      this.open = true
      this.retryMs = RECONNECT_MIN_MS
      for (const sub of this.subscriptions.values()) {
        sub.id = undefined
        this.sendSubscribe(sub)
      }
      this.onStatus(true, '')
    }
    ws.onmessage = (event) => {
      if (this.ws === ws) this.handleMessage(String(event.data))
    }
    ws.onclose = (event) => {
      if (this.ws !== ws) return
      const wasOpen = this.open
      this.ws = null
      this.open = false
      this.scheduleReconnect(wasOpen ? `closed (${event.code})` : 'unable to connect')
    }
  }

  scheduleReconnect(reason) {
    this.onStatus(false, reason)
    if (!this.wanted) return
    clearTimeout(this.retryTimer)
    this.retryTimer = setTimeout(() => this.connect(), this.retryMs)
    this.retryMs = Math.min(this.retryMs * 2, RECONNECT_MAX_MS)
  }

  // Adds (or replaces) a subscription under our own key; it survives reconnects.
  subscribe(key, object, property, onValue, { updateFrequencyMs, onError } = {}) {
    const existing = this.subscriptions.get(key)
    if (existing && existing.object === object && existing.property === property && existing.updateFrequencyMs === updateFrequencyMs) {
      existing.onValue = onValue
      existing.onError = onError
      return
    }
    if (existing) this.unsubscribe(key)
    const sub = { object, property, updateFrequencyMs, onValue, onError, id: undefined }
    this.subscriptions.set(key, sub)
    if (this.open) this.sendSubscribe(sub)
  }

  unsubscribe(key) {
    const sub = this.subscriptions.get(key)
    if (!sub) return
    this.subscriptions.delete(key)
    if (this.open && sub.id !== undefined) this.send({ unsubscribe: { id: sub.id } })
  }

  sendSubscribe(sub) {
    this.send({
      subscribe: {
        object: sub.object,
        properties: [sub.property],
        ...(sub.updateFrequencyMs ? { configuration: { updateFrequencyMs: sub.updateFrequencyMs } } : {}),
      },
    })
  }

  send(message) {
    if (!this.ws || !this.open) return
    try {
      this.ws.send(JSON.stringify(message))
    } catch (e) {
      console.warn('Live Update send failed', e)
    }
  }

  handleMessage(data) {
    let message
    try {
      message = JSON.parse(data)
    } catch {
      return
    }
    if (message.error) {
      console.warn('Live Update:', message.error)
      // An object that does not resolve creates no subscription: tell its owner.
      for (const sub of this.subscriptions.values()) {
        if (sub.id === undefined && message.error.includes(sub.object)) sub.onError?.(message.error)
      }
    }
    for (const entry of message.subscriptions ?? []) {
      for (const sub of this.subscriptions.values()) {
        if (sub.object === entry.objectPath && sub.property === entry.propertyPath) sub.id = entry.id
      }
    }
    for (const change of message.valuesChanged ?? []) {
      for (const sub of this.subscriptions.values()) {
        if (sub.id !== change.id) continue
        const value = change.value
        if (value && typeof value === 'object' && !Array.isArray(value) && value.errorType) {
          sub.onError?.(value.message ?? value.errorType)
        } else {
          sub.onValue(value)
        }
      }
    }
  }
}
