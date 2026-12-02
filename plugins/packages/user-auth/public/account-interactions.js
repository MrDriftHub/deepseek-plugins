/** Route the stock browser event stream through the authenticated account broker. */
(() => {
  'use strict'

  let openSockets = 0
  globalThis.DSH_ACCOUNT_EVENTS_V1 = Object.freeze({ get connected() { return openSockets > 0 } })

  class AccountEventSocket extends EventTarget {
    #socket
    #open = false

    constructor(socket) {
      super()
      this.#socket = socket
      socket.addEventListener('open', () => {
        this.#open = true
        if (++openSockets === 1) window.dispatchEvent(new Event('dsh:account-transport-changed'))
        this.dispatchEvent(new Event('open'))
      }, { once: true })
      socket.addEventListener('error', () => this.dispatchEvent(new Event('error')))
      socket.addEventListener('close', () => {
        if (this.#open && --openSockets === 0) {
          window.dispatchEvent(new Event('dsh:account-transport-changed'))
          window.dispatchEvent(new Event('dsh:identity-changed'))
        }
        this.dispatchEvent(new Event('close'))
      }, { once: true })
      socket.addEventListener('message', ({ data, origin }) => {
        this.dispatchEvent(new MessageEvent('message', { data, origin }))
      })
    }

    get readyState() { return this.#socket.readyState }

    send(data) {
      let message
      try { message = JSON.parse(data) }
      catch { return this.#socket.send(data) }

      if (message?.type === 'open' && message.endpoint === '$events') {
        return this.#socket.send(JSON.stringify({ ...message, endpoint: 'accountInteractions/watch' }))
      }
      this.#socket.send(data)
    }

    close(code, reason) { this.#socket.close(code, reason) }
  }

  const transport = globalThis.__DSH_TRANSPORT__ ?? {}
  const createWebSocket = transport.createWebSocket ?? (url => new WebSocket(url))
  const mux = new URL('/api/remote.mux', location.origin)
  mux.protocol = mux.protocol === 'https:' ? 'wss:' : 'ws:'

  globalThis.__DSH_TRANSPORT__ = {
    ...transport,
    createWebSocket(url) {
      const socket = createWebSocket(url)
      const target = new URL(url)
      return target.origin === mux.origin && target.pathname === mux.pathname ? new AccountEventSocket(socket) : socket
    },
  }
})()
