/**
 * A tiny observable snapshot store — the `getSnapshot` / `subscribe` / `set`
 * triple React's `useSyncExternalStore` consumes through the harness slot kit
 * (the host builds each slot's `useFoo(selector)` hook from one of these).
 *
 * Vendored (from dsh-commandcode-provider, MIT) and small enough to stay that
 * way: pulling the harness's seeded store package in would add another
 * `require()` target to the client bundle for ~30 lines.
 *
 * @module dsh-coralbricks-provider/client/snapshot-store
 */

/** Observable snapshot consumed by slot hooks. */
export interface SnapshotStore<T> {
  getSnapshot(): T
  subscribe(listener: () => void): () => void
  set(value: T): void
}

/** Notify every subscriber without letting one faulty UI consumer suppress the rest. */
function notifyListeners(listeners: ReadonlySet<() => void>): void {
  for (const listener of listeners) {
    try {
      listener()
    } catch (error: unknown) {
      console.error('[dsh-coralbricks-provider] snapshot subscriber failed:', error)
    }
  }
}

/** Create one observable snapshot store. */
export function createSnapshotStore<T>(initial: T): SnapshotStore<T> {
  let snapshot = initial
  const listeners = new Set<() => void>()
  return {
    getSnapshot: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    set(value: T) {
      if (Object.is(value, snapshot)) return
      snapshot = value
      notifyListeners(listeners)
    },
  }
}
