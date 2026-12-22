(() => {
  'use strict'

  function defineMethod(target, method) {
    if (typeof target[method.name] !== 'function') {
      Object.defineProperty(target, method.name, { value: method, configurable: true, writable: true })
    }
  }

  defineMethod(Promise, function withResolvers() {
    let resolve
    let reject
    const promise = new this((resolvePromise, rejectPromise) => {
      if (resolve !== undefined || reject !== undefined) throw new TypeError('Promise executor was already called')
      resolve = resolvePromise
      reject = rejectPromise
    })
    if (typeof resolve !== 'function' || typeof reject !== 'function') throw new TypeError('Invalid promise executor')
    return { promise, resolve, reject }
  })

  const hasOwnProperty = Object.prototype.hasOwnProperty
  defineMethod(Object, function hasOwn(object, key) {
    return hasOwnProperty.call(object, key)
  })

  // Chrome 92 already has native structured serialization through the User Timing API.
  // The workbench uses ordinary clones. Performance marks provide no transfer list.
  defineMethod(globalThis, function structuredClone(value) {
    if (arguments.length === 0) throw new TypeError('structuredClone requires a value')
    const transfer = arguments[1]?.transfer
    if (transfer !== undefined && [...transfer].length > 0) {
      throw new DOMException('Transferring objects is unavailable in this browser', 'DataCloneError')
    }
    if (value === undefined) return undefined
    return new PerformanceMark('dsh-structured-clone', { detail: value }).detail
  })

  function arrayLikeLength(source) {
    return Math.min(Number.MAX_SAFE_INTEGER, Math.max(0, Math.trunc(+source.length) || 0))
  }

  function findFromEnd(source, predicate, receiver, returnIndex) {
    const length = arrayLikeLength(source)
    if (typeof predicate !== 'function') throw new TypeError('Expected a predicate function')
    for (let index = length - 1; index >= 0; index -= 1) {
      const value = source[index]
      if (predicate.call(receiver, value, index, source)) return returnIndex ? index : value
    }
    return returnIndex ? -1 : undefined
  }

  defineMethod(Array.prototype, function findLast(predicate) {
    if (this == null) throw new TypeError('Expected an array-like object')
    return findFromEnd(Object(this), predicate, arguments[1], false)
  })

  defineMethod(Array.prototype, function findLastIndex(predicate) {
    if (this == null) throw new TypeError('Expected an array-like object')
    return findFromEnd(Object(this), predicate, arguments[1], true)
  })

  defineMethod(Array.prototype, function toSorted(compare) {
    if (compare !== undefined && typeof compare !== 'function') throw new TypeError('Expected a comparison function')
    if (this == null) throw new TypeError('Expected an array-like object')
    return Array.from({ length: arrayLikeLength(this) }, (_, index) => this[index]).sort(compare)
  })

  defineMethod(URL, function canParse(url) {
    if (arguments.length === 0) throw new TypeError('URL.canParse requires a URL')
    const input = `${url}`
    const base = arguments[1] === undefined ? undefined : `${arguments[1]}`
    try {
      new URL(input, base)
      return true
    } catch {
      return false
    }
  })

  // Older Blink stores the authority of a non-special URL in its path. The
  // resource registry uses hostname to find the session file provider.
  const sessionFilePrefix = 'dsh-resource://file/session/'
  if (new URL(`${sessionFilePrefix}probe/report.md`).hostname === '') {
    const hostname = Object.getOwnPropertyDescriptor(URL.prototype, 'hostname')
    const readHref = Object.getOwnPropertyDescriptor(URL.prototype, 'href').get
    Object.defineProperty(URL.prototype, 'hostname', {
      ...hostname,
      get() {
        const host = hostname.get.call(this)
        return host === '' && readHref.call(this).startsWith(sessionFilePrefix) ? 'file' : host
      },
    })
  }

  if (!('reason' in AbortSignal.prototype)) {
    const reasons = new WeakMap()
    const nativeAbort = AbortController.prototype.abort
    Object.defineProperty(AbortController.prototype, 'abort', {
      configurable: true,
      writable: true,
      value: function abort() {
        const signal = this.signal
        if (!signal.aborted) {
          const reason = arguments[0]
          reasons.set(signal, reason === undefined ? new DOMException('The operation was aborted', 'AbortError') : reason)
        }
        nativeAbort.call(this)
      },
    })
    Object.defineProperty(AbortSignal.prototype, 'reason', {
      configurable: true,
      enumerable: true,
      get() {
        if (!this.aborted) return undefined
        if (!reasons.has(this)) reasons.set(this, new DOMException('The operation was aborted', 'AbortError'))
        return reasons.get(this)
      },
    })
  }

  defineMethod(AbortSignal.prototype, function throwIfAborted() {
    if (this.aborted) throw this.reason
  })

  defineMethod(AbortSignal, function abort() {
    const controller = new AbortController()
    controller.abort(arguments[0])
    return controller.signal
  })

  defineMethod(AbortSignal, function timeout(milliseconds) {
    const duration = Math.trunc(+milliseconds)
    if (!(duration >= 0 && duration < 2 ** 64)) throw new TypeError('Abort timeout is outside the supported range')
    const controller = new AbortController()
    const expire = () => controller.abort(new DOMException('The operation timed out', 'TimeoutError'))
    const maxDelay = 2 ** 31 - 1
    // Native timers overflow for delays larger than a signed 32-bit integer.
    function schedule(remaining) {
      if (remaining <= maxDelay) {
        setTimeout(expire, Math.max(0, Math.ceil(remaining)))
        return
      }
      const started = performance.now()
      setTimeout(() => schedule(remaining - (performance.now() - started)), maxDelay)
    }
    schedule(duration)
    return controller.signal
  })

  const readAborted = Object.getOwnPropertyDescriptor(AbortSignal.prototype, 'aborted').get
  defineMethod(AbortSignal, function any(signals) {
    const sources = [...new Set([...signals])]
    const states = sources.map(signal => readAborted.call(signal))
    const controller = new AbortController()
    const firstAborted = states.indexOf(true)
    if (firstAborted !== -1) {
      controller.abort(sources[firstAborted].reason)
      return controller.signal
    }

    function onAbort(event) {
      const source = event.currentTarget
      if (readAborted.call(source)) controller.abort(source.reason)
    }
    for (const source of sources) {
      source.addEventListener('abort', onAbort, { signal: controller.signal })
    }
    return controller.signal
  })
})()
