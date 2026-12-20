/** A provider's events, pushed as its subprocess talks and read as an async iterable. */
import type { ProviderEvent } from './types.js'

/** Events out, pushed as the subprocess talks; fails the reader when it dies. */
export class EventQueue implements AsyncIterable<ProviderEvent> {
  private items: ProviderEvent[] = []
  private waiters: Array<{ resolve: (r: IteratorResult<ProviderEvent>) => void; reject: (e: Error) => void }> = []
  private ended = false
  private error: Error | null = null

  push(ev: ProviderEvent) {
    const w = this.waiters.shift()
    if (w) w.resolve({ value: ev, done: false })
    else this.items.push(ev)
  }

  end(err: Error | null = null) {
    if (this.ended) return
    this.ended = true
    this.error = err
    for (const w of this.waiters.splice(0)) (err ? w.reject(err) : w.resolve({ value: undefined, done: true }))
  }

  [Symbol.asyncIterator](): AsyncIterator<ProviderEvent> {
    return {
      next: () => {
        if (this.items.length) return Promise.resolve({ value: this.items.shift()!, done: false })
        if (this.ended) return this.error ? Promise.reject(this.error) : Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve, reject) => this.waiters.push({ resolve, reject }))
      },
    }
  }
}
