// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import type { StorageAdapter } from '../storage'

// Two vaults of one note each, and a log of the calls whose order matters
const tauri = vi.hoisted(() => ({
  log: [] as string[],
  saved: '/old' as string | undefined,
  picked: null as string | null,
  unreadable: new Set<string>(),
  readOnly: false,
  rememberFails: false,
}))

vi.mock('../storage-tauri', () => ({
  savedVaultPath: async () => tauri.saved,
  pickVaultPath: async () => { tauri.log.push('pick'); return tauri.picked },
  rememberVaultPath: async (path: string) => {
    if (tauri.rememberFails) throw new Error('disk full')
    tauri.log.push(`remember ${path}`)
  },
  createTauriAdapter: (vault: string): StorageAdapter => ({
    loadAll: async () => {
      tauri.log.push(`load ${vault}`)
      if (tauri.unreadable.has(vault)) throw new Error('unreadable')
      return { notes: [{ id: `${vault}-id`, title: `Note in ${vault}`, content: '', folderId: null, updatedAt: 1 }], folders: [] }
    },
    saveNote: async (n) => {
      await new Promise((r) => setTimeout(r, 0))
      if (tauri.readOnly) throw new Error('read-only')
      tauri.log.push(`save ${vault}: ${n.content}`)
    },
    deleteNote: async () => {},
    saveFolder: async () => {},
    deleteFolder: async () => {},
    countHiddenFiles: async () => 0,
  }),
}))
vi.mock('../mermaid', () => ({ renderMermaidBlocks: async () => {} }))
// A plain text box in place of CodeMirror, which needs layout that jsdom doesn't have
vi.mock('../../editor/Editor', () => ({
  default: (props: { note?: { content: string }; onInput: (text: string) => void }) => (
    <textarea value={props.note?.content ?? ''} onInput={(e) => props.onInput(e.currentTarget.value)} />
  ),
}))

import App from '../../App'

let dispose: () => void

const text = () => document.body.textContent ?? ''
const banner = () => document.querySelector('.storage-error span')?.textContent
const button = (label: string) => [...document.querySelectorAll('button')].find((b) => b.textContent === label)
// The property, because jsdom doesn't reflect it to the attribute as browsers do
const blocked = () => document.querySelector<HTMLElement>('.workspace')?.inert
const settled = () => vi.waitFor(() => expect(blocked()).toBe(false))

function type(content: string) {
  const box = document.querySelector('textarea')!
  box.value = content
  box.dispatchEvent(new InputEvent('input', { bubbles: true }))
}

async function start(expected = 'Note in /old') {
  dispose = render(() => <App />, document.body)
  await vi.waitFor(() => expect(text()).toContain(expected))
  tauri.log.length = 0
}

beforeEach(() => {
  Object.assign(window, { __TAURI_INTERNALS__: {} })
  Element.prototype.scrollIntoView = () => {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(tauri, { saved: '/old', picked: '/new', readOnly: false, rememberFails: false })
  tauri.unreadable.clear()
})

afterEach(() => {
  dispose()
  document.body.innerHTML = ''
  Reflect.deleteProperty(window, '__TAURI_INTERNALS__')
})

describe('changing the vault', () => {
  it('saves a pending edit before loading the new vault, then remembers it', async () => {
    await start()
    type('just typed')
    button('Change vault')!.click()

    await vi.waitFor(() => expect(text()).toContain('Note in /new'))
    await settled()
    expect(text()).not.toContain('Note in /old')
    expect(tauri.log).toEqual(['pick', 'save /old: just typed', 'load /new', 'remember /new'])
  })

  it('closes open tabs', async () => {
    await start()
    document.querySelector('.sidebar .note-item')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }))
    ;[...document.querySelectorAll<HTMLElement>('.context-menu *')].find((el) => el.textContent === 'Open in tab')!.click()
    expect(document.querySelector('.tab-strip')).not.toBeNull()

    button('Change vault')!.click()
    await vi.waitFor(() => expect(text()).toContain('Note in /new'))
    expect(document.querySelector('.tab-strip')).toBeNull()
  })

  it('blocks edits until it is done', async () => {
    await start()
    button('Change vault')!.click()
    expect(blocked()).toBe(true)
    await settled()
  })

  it.each([['cancelled', null], ['given the open vault', '/old']])('does nothing when %s', async (_, picked) => {
    await start()
    tauri.picked = picked
    button('Change vault')!.click()

    await settled()
    expect(tauri.log).toEqual(['pick'])
    expect(text()).toContain('Note in /old')
  })

  it('stays in the old vault when an edit there cannot be saved', async () => {
    await start()
    tauri.readOnly = true
    type('unsaved')
    button('Change vault')!.click()

    await vi.waitFor(() => expect(banner()).toBe('Could not change vault: Could not save "Note in /old": read-only'))
    await settled()
    expect(document.querySelector('textarea')!.value).toBe('unsaved')
    expect(tauri.log).toEqual(['pick'])
  })

  it('stays in the old vault when the new one cannot be loaded', async () => {
    await start()
    tauri.unreadable.add('/new')
    button('Change vault')!.click()

    await vi.waitFor(() => expect(banner()).toBe('Could not change vault: unreadable'))
    await settled()
    expect(text()).toContain('Note in /old')
    expect(tauri.log).toEqual(['pick', 'load /new'])
  })

  it('opens the new vault but says so when the choice cannot be remembered', async () => {
    await start()
    tauri.rememberFails = true
    button('Change vault')!.click()

    await vi.waitFor(() => expect(banner()).toBe('Could not remember this vault for the next launch: disk full'))
    expect(text()).toContain('Note in /new')
  })

  it('offers another vault when the saved one cannot be opened at launch', async () => {
    tauri.unreadable.add('/old')
    await start('Could not open the vault: unreadable')
    button('Choose a vault folder')!.click()

    await vi.waitFor(() => expect(text()).toContain('Note in /new'))
  })

  it('is not offered in the browser', async () => {
    const { default: Sidebar } = await import('../../sidebar/Sidebar')
    const { createNotesStore } = await import('../notes')
    const { createTauriAdapter } = await import('../storage-tauri')
    const store = createNotesStore(createTauriAdapter('/old'))
    dispose = render(() => <Sidebar store={store} onOpenTab={() => {}} vaultPath={null} onChangeVault={() => {}} />, document.body)
    expect(button('+ Note')).toBeDefined()
    expect(button('Change vault')).toBeUndefined()
  })
})
