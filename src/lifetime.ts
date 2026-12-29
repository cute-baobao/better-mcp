// AbortSignal.any() can retain cleanup records for the lifetime of a shared
// source on Node 22. Track only in-flight work and detach on every exit.
export class Lifetime {
  readonly #shutdown = new AbortController()
  readonly #active = new Set<(reason: unknown) => void>()
  readonly signal = this.#shutdown.signal

  begin(...sources: AbortSignal[]) {
    const controller = new AbortController()
    function forward(this: AbortSignal) { abort(this.reason) }
    const dispose = () => {
      if (!this.#active.delete(abort)) return
      for (const source of sources) source.removeEventListener('abort', forward)
    }
    function abort(reason: unknown) {
      dispose()
      controller.abort(reason)
    }
    if (this.signal.aborted) {
      controller.abort(this.signal.reason)
    } else {
      this.#active.add(abort)
      for (const source of sources) {
        if (source.aborted) {
          abort(source.reason)
          break
        }
        source.addEventListener('abort', forward)
      }
    }
    return { signal: controller.signal, abort, dispose }
  }

  close() {
    this.#shutdown.abort()
    for (const abort of this.#active) abort(this.signal.reason)
  }
}

export type Invocation = ReturnType<Lifetime['begin']>
