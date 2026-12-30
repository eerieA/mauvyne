import { strFromU8, unzipSync } from 'fflate'
import { expect, it } from 'vitest'
import { zipNotes } from '../exportNotes'
import type { Folder, Note } from '../storage'

const folder = (id: string, name: string, parentId: string | null = null): Folder => ({ id, name, parentId })
const note = (title: string, folderId: string | null, content: string): Note => ({ id: `${folderId}/${title}/${content}`, title, content, folderId, updatedAt: 1_700_000_000_000 })

const unzipped = (notes: Note[], folders: Folder[] = []) =>
  Object.fromEntries(Object.entries(unzipSync(zipNotes(notes, folders))).map(([path, bytes]) => [path, strFromU8(bytes)]))

it('has every note at its path, with its exact text, and empty folders', () => {
  const folders = [folder('w', 'Work'), folder('d', 'Deep', 'w'), folder('e', 'Empty')]
  const notes = [note('Top', null, ''), note('Plan', 'd', 'a\n\n  b\r\nc'), note('Räksmörgås 日本 🎉', 'w', '日本 🎉')]
  expect(unzipped(notes, folders)).toEqual({
    'Work/': '', 'Work/Deep/': '', 'Empty/': '',
    'Top.md': '', 'Work/Deep/Plan.md': 'a\n\n  b\r\nc', 'Work/Räksmörgås 日本 🎉.md': '日本 🎉',
  })
})

it('keeps both notes when two have the same path on some system', () => {
  expect(unzipped([note('Plan', null, 'one'), note('plan', null, 'two'), note('Plan 2', null, 'three')]))
    .toEqual({ 'Plan.md': 'one', 'plan 2.md': 'two', 'Plan 2 2.md': 'three' })
})

it('keeps a note whose folder is missing', () => {
  expect(unzipped([note('Lost', 'gone', 'text')])).toEqual({ 'Lost.md': 'text' })
})

it('accepts a date older than a zip can hold', () => {
  expect(unzipped([{ ...note('Old', null, 'text'), updatedAt: 1 }])).toEqual({ 'Old.md': 'text' })
})
