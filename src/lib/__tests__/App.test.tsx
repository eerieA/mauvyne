// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createEffect } from 'solid-js'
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
  openFails: false,
  content: '',
  watching: new Map<string, (changes: OutsideChanges) => Set<string>>(),
}))
// What the editor was asked to show, once for each request
const targets = vi.hoisted(() => [] as unknown[])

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

vi.mock('@tauri-apps/plugin-opener', () => ({
  openUrl: async (url: string) => {
    if (tauri.openFails) throw new Error('no browser')
    tauri.log.push(`open ${url}`)
  },
}))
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
      return { notes: [{ id: `${vault}-id`, title: `Note in ${vault}`, content: tauri.content, folderId: null, updatedAt: 1 }], folders: [], unreadable: tauri.skipped }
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
  default: (props: { note?: { content: string }; target?: unknown; onInput: (text: string) => void }) => {
    createEffect(() => { if (props.target) targets.push(props.target) })
    return <textarea value={props.note?.content ?? ''} onInput={(e) => props.onInput(e.currentTarget.value)} />
  },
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
  Object.assign(tauri, { saved: '/old', picked: '/new', readOnly: false, rememberFails: false, watchFails: false, openFails: false, content: '', skipped: undefined })
  tauri.watching.clear()
  targets.length = 0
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
    dispose = render(() => <Sidebar store={store} onOpenNote={() => {}} onOpenNewNote={() => {}} onOpenTab={() => {}} onOpenAt={() => {}} vaultPath={null} onChangeVault={() => {}} onReveal={() => {}} onClose={() => {}} />, document.body)
    expect(button('+ Note')).toBeDefined()
    expect(button('Change vault')).toBeUndefined()
  })
})

describe('searching', () => {
  const results = () => [...document.querySelectorAll<HTMLElement>('.search-result')]

  function search(query: string) {
    const box = document.querySelector<HTMLInputElement>('.sidebar-search input')!
    box.value = query
    box.dispatchEvent(new InputEvent('input', { bubbles: true }))
  }

  it('shows markup in a note as text, with the match highlighted', async () => {
    tauri.content = 'see <img src=x onerror=alert(1)> here'
    await start()
    search('onerror')

    expect(results()).toHaveLength(1)
    expect(results()[0].textContent).toContain('see <img src=x onerror=alert(1)> here')
    expect(results()[0].querySelector('img')).toBeNull()
    expect([...results()[0].querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['onerror'])
  })

  it('highlights the match in the title and in the text', async () => {
    tauri.content = 'a note'
    await start()
    search('NOTE')
    expect([...results()[0].querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['Note', 'note'])
  })

  it("keeps a result's row when the text of its note is edited", async () => {
    tauri.content = 'one word'
    await start()
    search('word')
    const [row] = results()

    type('another word entirely')
    expect(results()).toEqual([row])
    expect(results()[0]).toBe(row)
    expect(row.textContent).toContain('another word entirely')

    type('nothing')
    expect(results()).toEqual([])
    await vi.waitFor(() => expect(tauri.log).toEqual(['save /old: nothing']))  // so it can't land in the next test
  })

  it('shows two places in a note, and the total only when there are more', async () => {
    const far = ' filler'.repeat(40)
    tauri.content = `one word${far} two word${far} three word`
    await start()
    search('word')
    expect(results()).toHaveLength(1)
    expect(results()[0].querySelectorAll('.search-snippet')).toHaveLength(2)
    expect(results()[0].querySelector('.search-total')?.textContent).toBe('All 3 matches')

    type(`one word${far} two word`)
    expect(results()[0].querySelectorAll('.search-snippet')).toHaveLength(2)
    expect(results()[0].querySelector('.search-total')).toBeNull()
    await vi.waitFor(() => expect(tauri.log).toHaveLength(1))
  })

  it('goes to the match of the clicked snippet, every time, and to the first one from elsewhere on the result', async () => {
    tauri.content = `one word${' filler'.repeat(40)} two word`
    const first = { noteId: '/old-id', range: { start: 4, end: 8 } }
    const at = tauri.content.lastIndexOf('word')
    const second = { noteId: '/old-id', range: { start: at, end: at + 4 } }
    await start()
    search('word')
    const snippets = results()[0].querySelectorAll<HTMLElement>('.search-snippet')

    snippets[1].querySelector('mark')!.click()
    snippets[1].click()
    snippets[0].click()
    results()[0].querySelector<HTMLElement>('.search-result-heading')!.click()
    expect(targets).toEqual([second, second, first, first])
  })

  it('goes to the first match with the find panel from the total, without a new tab', async () => {
    const far = ' filler'.repeat(40)
    tauri.content = `one word${far} two word${far} three word`
    await start()
    search('word')
    results()[0].querySelector<HTMLElement>('.search-total')!.click()
    expect(targets).toEqual([{ noteId: '/old-id', range: { start: 4, end: 8 }, find: true }])
    expect(document.querySelector('.tab')).toBeNull()
  })

  it('only opens a note that matches in its title alone', async () => {
    await start()
    tauri.watching.get('/old')!({
      changedNotes: [], addedFolders: [], removedNotes: [], removedFolders: [], movedNotes: [],
      addedNotes: [{ id: 'p', title: 'Plan', content: 'text', folderId: null, updatedAt: 1 }],
    })
    search('plan')
    results()[0].click()
    expect(document.querySelector('textarea')!.value).toBe('text')
    expect(targets).toEqual([])
  })

  it('shows 100 results and says how many more there are', async () => {
    await start()
    const addedNotes = Array.from({ length: 102 }, (_, i) => ({ id: `n${i}`, title: `Many ${i}`, content: '', folderId: null, updatedAt: 1 }))
    tauri.watching.get('/old')!({ changedNotes: [], addedNotes, addedFolders: [], removedNotes: [], removedFolders: [], movedNotes: [] })

    search('many')
    expect(results()).toHaveLength(100)
    expect(document.querySelector('.search-more')?.textContent).toBe('2 more notes match')
    search('many 10')
    expect(results()).toHaveLength(3)
    expect(document.querySelector('.search-more')).toBeNull()
  })

  describe('in one folder', () => {
    const noChanges: OutsideChanges = { changedNotes: [], addedNotes: [], addedFolders: [], removedNotes: [], removedFolders: [], movedNotes: [] }
    const titles = () => results().map((r) => r.querySelector('.note-title')!.textContent)
    const scope = () => document.querySelector('.search-scope-name')?.textContent
    const row = (name: string) => [...document.querySelectorAll<HTMLElement>('.folder-label')].find((l) => l.textContent!.includes(name))!
    const everywhere = ['In Home', 'In root', 'In Sub', 'In Work']
    const inWork = ['In Sub', 'In Work']

    // Work, with Sub inside it, and Home, each with a note, and one more note in the root
    async function startWithFolders() {
      await start()
      const note = (title: string, folderId: string | null) => ({ id: title, title, content: 'word here', folderId, updatedAt: 1 })
      tauri.watching.get('/old')!({
        ...noChanges,
        addedFolders: [{ id: 'work', name: 'Work', parentId: null }, { id: 'sub', name: 'Sub', parentId: 'work' }, { id: 'home', name: 'Home', parentId: null }],
        addedNotes: [note('In root', null), note('In Work', 'work'), note('In Sub', 'sub'), note('In Home', 'home')],
      })
    }

    async function searchInWork() {
      await startWithFolders()
      row('Work').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      button('Search in folder')!.click()
      search('word')
      expect(titles()).toEqual(inWork)
    }

    it('expands a folder by its arrow and selects it by its row, each without the other', async () => {
      await startWithFolders()
      const arrow = row('Work').querySelector<HTMLElement>('.folder-caret')!
      const selected = () => row('Work').classList.contains('selected')
      expect([arrow.textContent, selected()]).toEqual(['▸', false])

      arrow.click()
      expect([arrow.textContent, selected()]).toEqual(['▾', false])
      row('Work').click()
      expect([arrow.textContent, selected()]).toEqual(['▾', true])
    })

    it('searches all notes while a folder is only selected', async () => {
      await startWithFolders()
      row('Work').click()
      search('word')
      expect(scope()).toBeUndefined()
      expect(titles()).toEqual(everywhere)
    })

    it('shows the folder and focuses the search box before anything is typed', async () => {
      await startWithFolders()
      row('Work').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
      button('Search in folder')!.click()
      expect(scope()).toBe('in Work')
      expect(document.activeElement).toBe(document.querySelector('.sidebar-search input'))
      expect(button('Search in folder')).toBeUndefined()
    })

    it('goes back to all notes by the button on the label', async () => {
      await searchInWork()
      button('×')!.click()
      expect(scope()).toBeUndefined()
      expect(titles()).toEqual(everywhere)
    })

    it('goes back to all notes when the folder is deleted', async () => {
      await searchInWork()
      tauri.watching.get('/old')!({ ...noChanges, removedNotes: [{ id: 'In Work', known: 'word here' }, { id: 'In Sub', known: 'word here' }], removedFolders: ['sub', 'work'] })
      expect(scope()).toBeUndefined()
      expect(titles()).toEqual(['In Home', 'In root'])
    })

    it('goes back to all notes when a result is revealed in the tree', async () => {
      await searchInWork()
      results()[0].dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))
      expect(scope()).toBeUndefined()
      search('word')
      expect(titles()).toEqual(everywhere)
    })

    it('stays in the folder when the text is cleared and another folder is selected', async () => {
      await searchInWork()
      search('')
      expect(scope()).toBe('in Work')
      row('Home').click()
      search('word')
      expect(scope()).toBe('in Work')
      expect(titles()).toEqual(inWork)
    })

    it('stays in the folder when another is created', async () => {
      await searchInWork()
      button('+ Folder')!.click()
      const box = document.querySelector<HTMLInputElement>('.new-folder-input input')!
      box.value = 'New'
      box.dispatchEvent(new InputEvent('input', { bubbles: true }))
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(scope()).toBe('in Work')
      expect(titles()).toEqual(inWork)
      search('')
      expect(row('New').classList.contains('selected')).toBe(true)
    })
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

describe('clicking a link in the preview', () => {
  // Whether the page was kept from following the link itself
  async function click(href: string, event = new MouseEvent('click', { bubbles: true, cancelable: true })) {
    const link = await vi.waitFor(() => {
      const found = [...document.querySelectorAll('.preview a')].find((a) => a.getAttribute('href') === href)
      expect(found).toBeDefined()
      return found!
    })
    link.dispatchEvent(event)
    return event.defaultPrevented
  }

  it('opens a web link outside Mauvyne, also on a middle click', async () => {
    tauri.content = '[site](https://example.com/a) and me@example.com'
    await start()
    expect(await click('https://example.com/a')).toBe(true)
    await vi.waitFor(() => expect(tauri.log).toEqual(['open https://example.com/a']))

    expect(await click('mailto:me@example.com', new MouseEvent('auxclick', { button: 1, bubbles: true, cancelable: true }))).toBe(true)
    await vi.waitFor(() => expect(tauri.log).toEqual(['open https://example.com/a', 'open mailto:me@example.com']))
  })

  it('leaves a right click to the context menu', async () => {
    tauri.content = '<https://example.com/a>'
    await start()
    expect(await click('https://example.com/a', new MouseEvent('auxclick', { button: 2, bubbles: true, cancelable: true }))).toBe(false)
    expect(tauri.log).toEqual([])
  })

  it('does nothing for any other address', async () => {
    tauri.content = '[note](Other.md) [heading](#top)'
    await start()
    // The renderer drops these two, but a diagram can hold links it never sees
    const preview = await vi.waitFor(() => {
      expect(document.querySelector('.preview a')).not.toBeNull()
      return document.querySelector('.preview')!
    })
    preview.insertAdjacentHTML('beforeend', '<a href="javascript:alert(1)">x</a><a href="file:///C:/x.exe">x</a>')

    for (const href of ['Other.md', '#top', 'javascript:alert(1)', 'file:///C:/x.exe']) expect(await click(href)).toBe(true)
    await new Promise((r) => setTimeout(r, 20))
    expect(tauri.log).toEqual([])
  })

  it('opens a link in a diagram', async () => {
    tauri.content = 'text'
    await start()
    const preview = await vi.waitFor(() => {
      expect(document.querySelector('.preview p')).not.toBeNull()
      return document.querySelector('.preview')!
    })
    preview.insertAdjacentHTML('beforeend', '<svg><a xlink:href="https://example.com/d"><g><rect /></g></a></svg>')
    const event = new MouseEvent('click', { bubbles: true, cancelable: true })
    preview.querySelector('rect')!.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    await vi.waitFor(() => expect(tauri.log).toEqual(['open https://example.com/d']))
  })

  it('says so when the link cannot be opened', async () => {
    Object.assign(tauri, { content: '<https://example.com/a>', openFails: true })
    await start()
    await click('https://example.com/a')
    await vi.waitFor(() => expect(banner()).toContain('no browser'))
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
    expect(banner()).toBe('Changes made outside Mauvyne will not show until it restarts: not supported')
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

    expect(text()).toContain('"Plan" was renamed to "Goals" outside Mauvyne. Update 1 link in 1 note?')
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

// The styles that act on this, and hide the row menu buttons without a touch screen, are checked by hand
describe('the narrow layout and row menus', () => {
  const showing = () => document.querySelector('.workspace')!.className.replace('workspace show-', '')
  const labelled = (label: string) => document.querySelector<HTMLElement>(`[aria-label="${label}"]`)
  const row = (title: string) => [...document.querySelectorAll<HTMLElement>('.note-item')].find((r) => r.textContent!.includes(title))
  const shown = () => document.querySelector('.breadcrumb-title')!.textContent
  const openSidebar = () => labelled('Show notes and folders')!.click()

  function fill(selector: string, value: string) {
    const box = document.querySelector<HTMLInputElement>(selector)!
    box.value = value
    box.dispatchEvent(new InputEvent('input', { bubbles: true }))
    return box
  }

  function choose(item: string, action: string) {
    labelled(`Menu for ${item}`)!.click()
    button(action)!.click()
  }

  function rename(item: string, name: string) {
    choose(item, 'Rename')
    fill('.note-rename-input', name).dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  }

  // "Note in /old" is open. Also a note "Plan" in the root, and a folder "Work" with a note "Task".
  async function startWithNotes() {
    await start()
    tauri.watching.get('/old')!({
      changedNotes: [], removedNotes: [], removedFolders: [], movedNotes: [],
      addedFolders: [{ id: 'work', name: 'Work', parentId: null }],
      addedNotes: [
        { id: 'p', title: 'Plan', content: 'some word', folderId: null, updatedAt: 1 },
        { id: 't', title: 'Task', content: 'text', folderId: 'work', updatedAt: 1 },
      ],
    })
    openSidebar()
    expect(showing()).toBe('sidebar')
  }

  it('starts with the open note, and goes to the sidebar and back', async () => {
    await start()
    expect(showing()).toBe('edit')
    openSidebar()
    expect(showing()).toBe('sidebar')
    button('‹ Back to note')!.click()
    expect(showing()).toBe('edit')
  })

  it.each<[string, () => void, string]>([
    ['a note in the tree', () => row('Plan')!.click(), 'Plan'],
    ['the note that is already open', () => row('Note in /old')!.click(), 'Note in /old'],
    ['a new note', () => button('+ Note')!.click(), 'Untitled'],
    ['a note in a tab', () => choose('Plan', 'Open in tab'), 'Plan'],
    ['a search result by its title', () => { fill('.sidebar-search input', 'plan'); row('Plan')!.click() }, 'Plan'],
    ['a search result by its text', () => { fill('.sidebar-search input', 'word'); row('Plan')!.click() }, 'Plan'],
  ])('closes the sidebar on opening %s', async (_, open, title) => {
    await startWithNotes()
    open()
    expect([showing(), shown()]).toEqual(['edit', title])
  })

  it('creates notes and folders over plain HTTP, where browsers have no crypto.randomUUID', async () => {
    await startWithNotes()
    vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) })
    try {
      button('+ Folder')!.click()
      fill('.new-folder-input input', 'New').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
      expect(labelled('Menu for New')).not.toBeNull()
      button('+ Note')!.click()
      expect([showing(), shown()]).toEqual(['edit', 'Untitled'])
    } finally {
      vi.unstubAllGlobals()
    }
  })

  it('stays in the preview when a note is opened, but not for a new note or a match', async () => {
    await startWithNotes()
    button('Preview')!.click()
    row('Plan')!.click()
    expect(showing()).toBe('preview')
    button('+ Note')!.click()
    expect(showing()).toBe('edit')

    button('Preview')!.click()
    fill('.sidebar-search input', 'word')
    row('Plan')!.click()
    expect(showing()).toBe('edit')
  })

  it('shows the sidebar when no note is open', async () => {
    await startWithNotes()
    choose('Plan', 'Open in tab')
    document.querySelector<HTMLElement>('.tab-close')!.click()
    expect(showing()).toBe('sidebar')
    expect(button('‹ Back to note')).toBeUndefined()
  })

  it('renames and deletes a note from its menu button, without opening it', async () => {
    await startWithNotes()
    choose('Plan', 'Rename')
    document.querySelector<HTMLElement>('.note-rename-input')!.click()  // to place the cursor
    expect([showing(), shown()]).toEqual(['sidebar', 'Note in /old'])
    document.querySelector('.note-rename-input')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))

    rename('Plan', 'Plot')
    expect(row('Plot')).toBeDefined()
    choose('Plot', 'Delete "Plot"')
    button('Confirm delete?')!.click()
    expect(row('Plot')).toBeUndefined()
    expect([showing(), shown()]).toEqual(['sidebar', 'Note in /old'])
  })

  it('closes a menu by a click beside it, without opening its note', async () => {
    await startWithNotes()
    labelled('Menu for Plan')!.click()
    document.querySelector<HTMLElement>('.context-menu-backdrop')!.click()
    expect(document.querySelector('.context-menu')).toBeNull()
    expect([showing(), shown()]).toEqual(['sidebar', 'Note in /old'])
  })

  it('renames, searches in and deletes a folder from its menu button', async () => {
    await startWithNotes()
    rename('Work', 'Jobs')
    choose('Jobs', 'Search in folder')
    expect(document.querySelector('.search-scope-name')?.textContent).toBe('in Jobs')
    choose('Jobs', 'Delete "Jobs"')
    await vi.waitFor(() => expect(button('Confirm delete?')).toBeDefined())
    button('Confirm delete?')!.click()
    expect(text()).not.toContain('Jobs')
    expect(showing()).toBe('sidebar')
  })

  it.each<[string, () => void]>([
    ['its menu button', () => labelled('Menu for Task')!.click()],
    ['a right-click', () => row('Task')!.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))],
  ])('shows a search result in the folder tree from %s', async (_, openMenu) => {
    await startWithNotes()
    fill('.sidebar-search input', 'task')
    openMenu()
    button('Show in folder tree')!.click()
    expect(document.querySelector('.search-result')).toBeNull()
    expect(row('Task')!.classList.contains('active')).toBe(true)
    expect(showing()).toBe('sidebar')
  })
})

describe('hiding the page', () => {
  it('saves text typed just before', async () => {
    await start()
    type('just typed')
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
    document.dispatchEvent(new Event('visibilitychange'))
    visibility.mockRestore()
    await vi.waitFor(() => expect(tauri.log).toEqual(['save /old: just typed']), { timeout: 100 })  // typing alone saves after 300 ms
  })
})
