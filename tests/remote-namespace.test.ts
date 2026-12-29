import test from 'node:test'
import assert from 'node:assert/strict'
import { injectRemoteNamespace } from '../src/client/remote-namespace.ts'

test('injectRemoteNamespace registers old and new associated keys and attaches once', () => {
  const fibers: Array<{ deps: string[]; run: (ctx: unknown) => void }> = []
  const ctx = {
    inject: (deps: string[], run: (ctx: unknown) => void) => {
      fibers.push({ deps: [...deps], run })
    },
  }
  let attaches = 0
  injectRemoteNamespace(ctx as never, 'settings', () => { attaches += 1 })
  assert.deepEqual(fibers.map(fiber => fiber.deps), [['remote:settings'], ['remote.settings']])

  const disposers: Array<() => void> = []
  const namespaceCtx = {
    effect: (callback: () => () => void) => {
      disposers.push(callback())
    },
  }
  // DSH 0.4 normalizes both spellings to one service, so both fibers may
  // activate at the same time; only one attach may run.
  fibers[0]!.run(namespaceCtx)
  fibers[1]!.run(namespaceCtx)
  assert.equal(attaches, 1)
  // Disposal resets the guard so a re-mounted namespace attaches again.
  for (const dispose of disposers) dispose()
  fibers[0]!.run(namespaceCtx)
  assert.equal(attaches, 2)
})
