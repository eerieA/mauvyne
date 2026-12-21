import { describe, it, expect } from 'vitest'
import { createSerialQueue } from '../serialQueue'

function deferred() {
  let resolve!: () => void
  const promise = new Promise<void>((r) => { resolve = r })
  return { promise, resolve }
}

describe('createSerialQueue', () => {
  it('starts each operation only after the previous one finishes', async () => {
    const run = createSerialQueue()
    const log: string[] = []
    const gate = deferred()

    const first = run(async () => { log.push('first start'); await gate.promise; log.push('first end') })
    const second = run(async () => { log.push('second start') })

    await Promise.resolve()
    expect(log).toEqual(['first start'])

    gate.resolve()
    await Promise.all([first, second])
    expect(log).toEqual(['first start', 'first end', 'second start'])
  })

  it('passes a failure to its caller and still runs later operations', async () => {
    const run = createSerialQueue()

    const failing = run(async () => { throw new Error('disk full') })
    const next = run(async () => 'ran')

    await expect(failing).rejects.toThrow('disk full')
    await expect(next).resolves.toBe('ran')
  })
})
