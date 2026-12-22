import { describe, it, expect } from 'vitest'
import { folderChain, folderIdsWithin } from '../folderPaths'
import type { Folder } from '../storage'

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId }
}

function lookupIn(folders: Folder[]) {
  const map = new Map(folders.map((f) => [f.id, f]))
  return (id: string) => map.get(id)
}

const names = (chain: Folder[]) => chain.map((f) => f.name)

describe('folderChain', () => {
  it('returns an empty chain for the root', () => {
    expect(folderChain(null, lookupIn([]))).toEqual([])
  })

  it('lists ancestors root first', () => {
    const folders = [folder('a', 'one'), folder('b', 'two', 'a'), folder('c', 'three', 'b')]
    expect(names(folderChain('c', lookupIn(folders)))).toEqual(['one', 'two', 'three'])
  })

  it('keeps the walked part when a parent is missing', () => {
    const folders = [folder('b', 'two', 'missing'), folder('c', 'three', 'b')]
    expect(names(folderChain('c', lookupIn(folders)))).toEqual(['two', 'three'])
  })

  it('returns an empty chain when the folder itself is missing', () => {
    expect(folderChain('missing', lookupIn([]))).toEqual([])
  })

  it('stops on a parentId cycle instead of looping', () => {
    const folders = [folder('a', 'one', 'b'), folder('b', 'two', 'a')]
    expect(names(folderChain('a', lookupIn(folders)))).toEqual(['two', 'one'])
  })

  it('stops on a folder that is its own parent', () => {
    expect(names(folderChain('a', lookupIn([folder('a', 'one', 'a')])))).toEqual(['one'])
  })
})

describe('folderIdsWithin', () => {
  const f = (id: string, parentId: string | null) => ({ id, name: id, parentId })

  it('finds the folder and everything below it, whatever the order', () => {
    const folders = [f('c', 'b'), f('b', 'a'), f('a', null), f('x', null), f('d', 'a')]
    expect([...folderIdsWithin('a', folders)].sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('ends on a parent cycle', () => {
    expect([...folderIdsWithin('a', [f('a', 'b'), f('b', 'a')])].sort()).toEqual(['a', 'b'])
  })
})
