// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { render } from 'solid-js/web'
import type { OutsideChanges } from '../storage'
import type { VaultAdapter } from '../storage-tauri'

// Two vaults of one note each, and a log of the calls whose order matters
const tauri = vi.hoisted(() => ({
  log: [] as string[],
  saved: '/old' as string | undefined,
  picked: null as string | null,
  unreadable: new Set<string>(),
  skipped: undefined as { path: string; reason: string }[] | undefined,
  readOnly: false,
  rememberFails: false,
  requestClose: undefined as (() => void) | undefined,
  watchFails: false,
  watching: new Map<string, (changes: OutsideChanges) => Set<string>>(),
}))

// Closes the window by itself unless the handler prevents it, as Tauri does
vi.mock('@tauri-apps/api/window', () => {
  const destroy = async () => { tauri.log.push('destroy') }
  return {
    getCurrentWindow: () => ({
      destroy,
      onCloseRequested: async (handler: (event: { preventDefault(): void }) => void | Promise<void>) => {
        tauri.requestClose = async () => {
          let prevented = false
          await handler({ preventDefault: () => { prevented = true } })
          if (!prevented) await destroy()
        }
        return () => { tauri.requestClose = undefined }
      },
    }),
  }
})

vi.mock('../storage-tauri', () => ({
  savedVaultPath: async () => tauri.saved,
  pickVaultPath: async () => { tauri.log.push('pick'); return tauri.picked },
  rememberVaultPath: async (path: string) => {
    if (tauri.rememberFails) throw new Error('disk full')
    tauri.log.push(`remember ${path}`)
  },
  createTauriAdapter: (vault: string): VaultAdapter => ({
    watch: async (apply) => {
      if (tauri.watchFails) throw new Error('not supported')
      tauri.watching.set(vault, apply)
      return () => { tauri.watching.delete(vault) }
    },
    loadAll: async () => {
      tauri.log.push(`load ${vault}`)
      if (tauri.unreadable.has(vault)) throw new Error('unreadable')
      return { notes: [{ id: `${vault}-id`, title: `Note in ${vault}`, content: '', folderId: null, updatedAt: 1 }], folders: [], unreadable: tauri.skipped }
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
  await vi.waitFor(() => expect(tauri.requestClose).toBeDefined())
  tauri.log.length = 0
}

beforeEach(() => {
  Object.assign(window, { __TAURI_INTERNALS__: {} })
  Element.prototype.scrollIntoView = () => {}
  vi.spyOn(console, 'error').mockImplementation(() => {})
  Object.assign(tauri, { saved: '/old', picked: '/new', readOnly: false, rememberFails: false, watchFails: false, skipped: undefined })
  tauri.watching.clear()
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

describe('files that cannot be read', () => {
  const notice = () => document.querySelector('.unreadable')

  it('names each with its reason beside an error, until dismissed', async () => {
    tauri.skipped = [{ path: '/Work/Old.md', reason: 'it is not UTF-8 text' }, { path: '/Shared', reason: 'forbidden' }]
    tauri.watchFails = true
    await start()
    expect(notice()!.textContent).toContain("2 items in the vault can't be read")
    expect([...notice()!.querySelectorAll('li')].map((li) => li.textContent)).toEqual(['Work/Old.md: it is not UTF-8 text', 'Shared: forbidden'])
    expect(banner()).toContain('not supported')

    notice()!.querySelector('button')!.click()
    expect(notice()).toBeNull()
    expect(banner()).toContain('not supported')
  })
})

describe('watching the vault', () => {
  const editOutside = () => tauri.watching.get('/old')!({
    addedNotes: [], addedFolders: [], removedNotes: [], removedFolders: [], movedNotes: [],
    changedNotes: [{ id: '/old-id', known: '', stored: 'theirs' }],
  })

  it('watches only the open vault', async () => {
    await start()
    expect([...tauri.watching.keys()]).toEqual(['/old'])
    button('Change vault')!.click()
    await vi.waitFor(() => expect(text()).toContain('Note in /new'))
    await settled()
    expect([...tauri.watching.keys()]).toEqual(['/new'])
  })

  it('keeps watching the open vault when another cannot be loaded', async () => {
    await start()
    tauri.unreadable.add('/new')
    button('Change vault')!.click()
    await vi.waitFor(() => expect(banner()).toContain('Could not change vault'))
    expect([...tauri.watching.keys()]).toEqual(['/old'])
  })

  it('opens a vault that cannot be watched, and says so', async () => {
    tauri.watchFails = true
    await start()
    expect(banner()).toBe('Changes made outside Lichra will not show until it restarts: not supported')
  })

  it.each([
    ['Keep my version', 'mine'],
    ['Use the version on disk', 'theirs'],
  ])('blocks edits and asks when both sides changed: %s', async (choice, kept) => {
    await start()
    type('mine')
    editOutside()
    expect(text()).toContain('Which version of "Note in /old" do you want to keep?')
    expect(blocked()).toBe(true)

    button(choice)!.click()
    expect(text()).not.toContain('Which version')
    expect(blocked()).toBe(false)
    expect(document.querySelector('textarea')!.value).toBe(kept)
    await vi.waitFor(() => expect(tauri.log).toContain(`save /old: ${kept}`))
  })
})

describe('the link question after an outside rename', () => {
  it('says what was renamed, blocks edits, and rewrites the links on Update', async () => {
    await start()
    type('see [[Plan]]')
    const outside = { addedNotes: [], addedFolders: [], removedNotes: [], removedFolders: [], movedNotes: [], changedNotes: [] }
    const apply = tauri.watching.get('/old')!
    apply({ ...outside, addedNotes: [{ id: 'p', title: 'Plan', content: '', folderId: null, updatedAt: 1 }] })
    expect(blocked()).toBe(false)
    apply({ ...outside, movedNotes: [{ id: 'p', from: 'Plan', title: 'Goals', folderId: null }] })

    expect(text()).toContain('"Plan" was renamed to "Goals" outside Lichra. Update 1 link in 1 note?')
    expect(blocked()).toBe(true)
    button('Update')!.click()
    expect(blocked()).toBe(false)
    expect(document.querySelector('textarea')!.value).toBe('see [[Goals]]')
  })
})

describe('closing the window', () => {
  const destroyed = () => vi.waitFor(() => expect(tauri.log).toContain('destroy'))
  const asked = () => vi.waitFor(() => expect(text()).toContain('Close without saving?'))

  it('saves a pending edit first, once, however often close is asked for', async () => {
    await start()
    type('just typed')
    tauri.requestClose!()
    tauri.requestClose!()
    expect(blocked()).toBe(true)

    await destroyed()
    expect(tauri.log).toEqual(['save /old: just typed', 'destroy'])
  })

  it('closes when no vault could be opened', async () => {
    tauri.unreadable.add('/old')
    await start('Could not open the vault: unreadable')
    tauri.requestClose!()

    await destroyed()
  })

  it('stays open with the text when it cannot be saved, and can close later', async () => {
    await start()
    tauri.readOnly = true
    type('unsaved')
    tauri.requestClose!()

    await asked()
    expect(text()).toContain('Could not save "Note in /old": read-only')
    expect(tauri.log).toEqual([])
    button('Keep open')!.click()
    expect(text()).not.toContain('Close without saving?')
    expect(blocked()).toBe(false)
    expect(document.querySelector('textarea')!.value).toBe('unsaved')

    tauri.readOnly = false
    tauri.requestClose!()
    await destroyed()
    expect(tauri.log).toEqual(['save /old: unsaved', 'destroy'])
  })

  it('closes without saving when told to', async () => {
    await start()
    tauri.readOnly = true
    type('unsaved')
    tauri.requestClose!()

    await asked()
    button('Close anyway')!.click()
    await destroyed()
    expect(tauri.log).toEqual(['destroy'])
  })
})
