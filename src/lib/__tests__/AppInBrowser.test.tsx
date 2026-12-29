// @vitest-environment jsdom
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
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
