// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { strFromU8, unzipSync } from 'fflate'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import { createIndexedDBAdapter } from '../storage-indexeddb'

vi.mock('../mermaid', () => ({ renderMermaidBlocks: async () => {} }))
// A plain text box in place of CodeMirror, which needs layout that jsdom doesn't have
vi.mock('../../editor/Editor', () => ({
  default: (props: { note?: { content: string }; onInput: (text: string) => void }) =>
    <textarea value={props.note?.content ?? ''} onInput={(e) => props.onInput(e.currentTarget.value)} />,
}))

import App from '../../App'

let dispose = () => {}
const text = () => document.body.textContent ?? ''
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)
const blocked = () => document.querySelector<HTMLElement>('.workspace')?.inert

function type(content: string) {
  const box = document.querySelector('textarea')!
  box.value = content
  box.dispatchEvent(new InputEvent('input', { bubbles: true }))
}

// Opens the database as a newer version of Mauvyne would. Resolves to the text of the note.
function openNewer(onBlocked = () => {}): Promise<string> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('mauvyne', 3)
    request.onblocked = onBlocked
    request.onerror = () => reject(request.error)
    request.onsuccess = () => {
      const db = request.result
      db.transaction('notes').objectStore('notes').get('n').onsuccess = (e) => {
        db.close()
        resolve((e.target as IDBRequest).result.content)
      }
    }
  })
}

async function start() {
  dispose = render(() => <App />, document.body)
  await vi.waitFor(() => expect(text()).toContain('Plan'))
}

beforeEach(async () => {
  globalThis.indexedDB = new IDBFactory()
  Element.prototype.scrollIntoView = () => {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const adapter = await createIndexedDBAdapter()
  await adapter.saveNote({ id: 'n', title: 'Plan', content: 'text', folderId: null, updatedAt: 1 })
  await adapter.close()
})

afterEach(() => {
  dispose()
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('a newer version in another tab', () => {
  it('gets the database once this tab has saved, and this tab asks for a reload', async () => {
    await start()
    type('just typed')
    expect(await openNewer()).toBe('just typed')
    await vi.waitFor(() => expect(button('Reload')).toBeDefined())
    expect(blocked()).toBe(true)
  })

  it('waits while this tab cannot save, until trying again works', async () => {
    await start()
    const failing = vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(() => { throw new Error('disk full') })
    type('just typed')
    const newer = openNewer()
    await vi.waitFor(() => expect(text()).toContain("Mauvyne can't update yet"))
    expect(text()).toContain('disk full')

    expect(document.querySelector('textarea')!.value).toBe('just typed')

    failing.mockRestore()
    button('Try again')!.click()
    expect(await newer).toBe('just typed')
  })

  it('is told to close other tabs, and opens once they have', async () => {
    const other = await createIndexedDBAdapter()  // an older tab that doesn't give way
    const request = indexedDB.open
    vi.spyOn(indexedDB, 'open').mockImplementation(function (this: IDBFactory, name: string) {
      return request.call(indexedDB, name, 3)
    } as never)
    dispose = render(() => <App />, document.body)
    await vi.waitFor(() => expect(text()).toContain('Close its other tabs'))
    await other.close()
    await vi.waitFor(() => expect(text()).toContain('Plan'))
  })
})

describe('a note changed in two tabs', () => {
  it('asks in words that fit a browser', async () => {
    await start()
    const other = await createIndexedDBAdapter()
    await other.loadAll()
    type('from here')
    await other.saveNote({ id: 'n', title: 'Plan', content: 'from there', folderId: null, updatedAt: 2 })
    await vi.waitFor(() => expect(text()).toContain('It was changed in another tab'))
    button('Use the version from the other tab')!.click()
    await vi.waitFor(() => expect(document.querySelector('textarea')!.value).toBe('from there'))
  })
})

describe('notes that are only in this browser', () => {
  const define = (name: string, value: unknown) => Object.defineProperty(navigator, name, { value, configurable: true })
  const emptyStorage = () => { globalThis.indexedDB = new IDBFactory() }
  const status = () => document.querySelector('.browser-notes span')?.textContent
  const tip = () => document.querySelector('.home-screen-tip')

  async function startAnywhere() {
    dispose = render(() => <App />, document.body)
    await vi.waitFor(() => expect(status()).toBeDefined())
  }

  afterEach(() => {
    for (const name of ['storage', 'standalone', 'maxTouchPoints']) Reflect.deleteProperty(navigator, name)
  })

  it('exports them with text typed a moment ago', async () => {
    let exported: Blob | undefined
    let name = ''
    URL.createObjectURL = (blob) => { exported = blob as Blob; return 'blob:x' }
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) { name = this.download })
    await start()
    type('just typed')
    vi.useFakeTimers({ toFake: ['Date'], now: new Date(2027, 0, 5, 9, 7) })
    button('Export all notes')!.click()
    vi.useRealTimers()
    expect(name).toBe('mauvyne-notes-2027-01-05-0907.zip')
    const bytes = await new Promise<ArrayBuffer>((resolve) => {
      const reader = new FileReader()
      reader.onload = () => resolve(reader.result as ArrayBuffer)
      reader.readAsArrayBuffer(exported!)
    })
    const files = unzipSync(new Uint8Array(bytes))
    expect(Object.entries(files).map(([path, bytes]) => [path, strFromU8(bytes)])).toEqual([['Plan.md', 'just typed']])
  })

  it.each<[string, unknown, boolean]>([
    ['grants persistent storage', { persisted: async () => false, persist: async () => true }, false],
    ['granted it earlier', { persisted: async () => true, persist: async () => false }, false],
    ['refuses it', { persisted: async () => false, persist: async () => false }, true],
    ['fails to answer', { persisted: async () => { throw new Error('no') }, persist: async () => true }, true],
    ["can't be asked, as over plain HTTP", undefined, true],
  ])('says whether they may be deleted when the browser %s', async (_, storage, warns) => {
    define('storage', storage)
    await start()
    await new Promise((r) => setTimeout(r, 20))
    expect(status()!.startsWith('Notes are only on this device')).toBe(true)
    expect(status()!.includes('may delete')).toBe(warns)
  })

  it('asks for persistent storage only once there is a note', async () => {
    emptyStorage()
    const persist = vi.fn(async () => true)
    define('storage', { persisted: async () => false, persist })
    await startAnywhere()
    expect(button('Export all notes')!.disabled).toBe(true)
    expect(persist).not.toHaveBeenCalled()
    button('+ Note')!.click()
    button('+ Note')!.click()
    await vi.waitFor(() => expect(persist).toHaveBeenCalledTimes(1))
  })

  it.each<[string, boolean | undefined, boolean]>([
    ['a Safari tab on an iPad', false, true],
    ['the home screen app', true, false],
    ['another browser', undefined, false],
  ])('suggests the home screen before the first note: %s', async (_, standalone, suggests) => {
    emptyStorage()
    define('maxTouchPoints', 5)
    if (standalone !== undefined) define('standalone', standalone)
    await startAnywhere()
    expect(tip() !== null).toBe(suggests)
    button('+ Note')!.click()
    expect(tip()).toBeNull()
  })
})
