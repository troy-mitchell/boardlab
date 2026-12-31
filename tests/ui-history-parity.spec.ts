import { afterEach, describe, expect, it } from 'vitest'
import { button, cleanup, click, fakeDocument, findAll, h, render, stubFetch, textOf, typeInto, waitFor, type FakeElement } from './helpers/ui-dom.ts'
import type { Action, HistoryResponse } from '../src/shared/types.ts'
import { HistoryPage } from '../src/ui/features/history/HistoryPage.tsx'
import { YOU } from './helpers/ui-boards.ts'
import { inShell } from './helpers/ui-shell.ts'
import { emptyHistoryFilters, filterHistory, historyBoards } from '../src/ui/features/history/historyFilters.ts'
import { buildHistoryEntries } from '../src/ui/features/history/historyModel.ts'

afterEach(cleanup)

const viewer = 'user:alex'
const startedAt = '2026-01-04T12:00:00.000Z'
const empty: HistoryResponse = { actions: [], leases: [], scans: [], hasMore: false }
const action = (fields: Partial<Action>): Action => ({
  id: 1, at: '2026-01-04T12:01:00.000Z', actor: viewer, board: 'Alpha', kind: 'reset',
  detail: null, ok: true, message: null, ...fields,
})

describe('history drill-down', () => {
  it('combines record type, board, viewer, failure and nonadjacent search terms in folded steps', () => {
    const entries = buildHistoryEntries({
      ...empty,
      leases: [
        { id: 'mine', board: 'Alpha', holder: viewer, purpose: 'Bring-up', startedAt, status: 'held', endedAt: null, endReason: null },
        { id: 'other', board: 'Beta', holder: 'user:sam', purpose: 'Bring-up', startedAt, status: 'held', endedAt: null, endReason: null },
      ],
      actions: [
        action({ ok: false, message: 'USB timeout' }),
        action({ id: 2, board: 'Beta', actor: 'user:sam', ok: false, message: 'USB timeout' }),
        action({ id: 3, kind: 'edit', ok: false, message: 'USB timeout during Bring-up' }),
      ],
    }, viewer)

    const leaseActorKey = entries.find(entry => entry.id === 'lease:mine')?.actorKey
    expect(leaseActorKey).toBeTruthy()
    const matches = filterHistory(entries, { query: ' TIMEOUT  Bring-up ', kind: 'lease', actor: leaseActorKey!, board: 'Alpha', failed: true })
    expect(matches.map(entry => entry.id)).toEqual(['lease:mine'])
    expect(matches[0]?.steps).toContainEqual(expect.objectContaining({ action: '复位', error: 'USB timeout', fail: true }))
    expect(filterHistory(entries, { ...emptyHistoryFilters, kind: 'action' }).map(entry => entry.id)).toEqual(['action:3'])
    expect(filterHistory(entries, emptyHistoryFilters)).toEqual(entries)
  })

  it('filters by the same person whatever session or origin the holder came from', () => {
    const entries = buildHistoryEntries({
      ...empty,
      actions: [
        action({ id: 1, actor: 'user:alex', board: 'Alpha' }),
        action({ id: 2, actor: 'user:alex@peer~0123456789ab', board: 'Beta' }),
        action({ id: 3, actor: 'user:sam', board: 'Beta' }),
      ],
    }, viewer)
    expect(entries.some(entry => entry.actorKey === 'user:alex@peer~0123456789ab')).toBe(true)
    const matched = filterHistory(entries, { ...emptyHistoryFilters, actor: 'user:alex@peer~0123456789ab' })
    expect([...new Set(matched.flatMap(historyBoards))].sort()).toEqual(['Alpha', 'Beta'])
    expect(matched.every(entry => entry.actorKey === 'user:alex@~' || entry.actorKey === 'user:alex@peer~0123456789ab')).toBe(true)
    expect(filterHistory(entries, { ...emptyHistoryFilters, actor: 'user:alex' }).length).toBe(matched.length)
  })

  it('finds grouped operations and scans under every associated board', () => {
    const entries = buildHistoryEntries({
      ...empty,
      actions: [action({ kind: 'edit' }), action({ id: 2, kind: 'edit', board: 'Beta' })],
      scans: [{
        id: 'scan', holder: viewer, scope: [1, 2], status: 'done', startedAt, finishedAt: startedAt,
        message: null, steps: [], result: [{ slot: 2, board: 'Beta', chips: [], flags: [] }],
      }],
    }, viewer)

    expect([...new Set(entries.flatMap(historyBoards))].sort()).toEqual(['Alpha', 'Beta'])
    expect(filterHistory(entries, { ...emptyHistoryFilters, board: 'Beta' }).map(entry => entry.kind)).toEqual(['action', 'scan'])
    expect(filterHistory(entries, { ...emptyHistoryFilters, board: 'Alpha' }).map(entry => entry.kind)).toEqual(['action'])
  })
})

describe('history page filters', () => {
  const at = (time: string) => `2026-01-04T${time}:00.000Z`
  const history: HistoryResponse = {
    hasMore: false,
    leases: [
      { id: 'mine', board: 'Alpha', holder: YOU, purpose: 'bring up', startedAt: at('10:00'), status: 'released', endedAt: at('11:00'), endReason: null },
      { id: 'other', board: 'Beta', holder: 'user:sam', purpose: '', startedAt: at('10:05'), status: 'released', endedAt: at('10:50'), endReason: null },
    ],
    actions: [
      { id: 1, at: at('10:30'), actor: YOU, board: 'Alpha', kind: 'reset', detail: null, ok: false, message: 'USB timeout' },
      { id: 2, at: at('12:00'), actor: YOU, board: 'Gamma', kind: 'add', detail: null, ok: true, message: null },
      { id: 3, at: at('12:01'), actor: YOU, board: 'Delta', kind: 'add', detail: null, ok: true, message: null },
    ],
    scans: [{
      id: 's1', holder: YOU, scope: [2, 4], status: 'done', startedAt: at('13:00'), finishedAt: at('13:01'), message: null, steps: [],
      result: [{ slot: 2, board: 'Beta', chips: [], flags: [] }, { slot: 4, board: 'Delta', chips: [], flags: [] }],
    }],
  }
  const all = ['scan:s1', 'action-group:2-3', 'lease:other', 'lease:mine']

  const rows = () => findAll(fakeDocument.body, element => element.getAttribute('data-entry-id') !== null).map(row => row.getAttribute('data-entry-id'))
  const filterButton = () => findAll(fakeDocument.body, element => element.nodeName === 'BUTTON' && element.getAttribute('class')?.includes('hist-filter-btn') === true)[0]!
  const menuItems = () => findAll(fakeDocument.body, element => element.getAttribute('role') === 'menuitem')
  const label = (item: FakeElement) => textOf(item.childNodes[0]!)
  const choose = async (name: string) => {
    await click(filterButton())
    const item = menuItems().find(element => label(element) === name)
    if (!item) throw new Error(`no menu item ${name} in ${menuItems().map(label).join(' / ')}`)
    await click(item)
  }
  const mountHistory = async () => {
    stubFetch(() => history)
    await render(inShell(h(HistoryPage)))
    await waitFor(() => expect(rows()).toEqual(all))
  }

  it('lists the record types and filters the rows by the one chosen', async () => {
    await mountHistory()
    await click(filterButton())
    expect(menuItems().map(label).slice(0, 4)).toEqual(['全部类型', '使用板子', '其他操作', '扫描'])
    expect(textOf(fakeDocument.body)).toContain('按类型')
    await click(filterButton())

    await choose('使用板子')
    expect(rows()).toEqual(['lease:other', 'lease:mine'])
    expect(textOf(filterButton())).toBe('使用板子')
    await choose('其他操作')
    expect(rows()).toEqual(['action-group:2-3'])
    await choose('扫描')
    expect(rows()).toEqual(['scan:s1'])
    expect(textOf(filterButton())).toBe('扫描')
    await choose('全部类型')
    expect(rows()).toEqual(all)
    expect(textOf(filterButton())).toBe('筛选')
  })

  it('finds grouped actions and scans under each of their boards', async () => {
    await mountHistory()
    await click(filterButton())
    expect(menuItems().map(label)).toEqual(expect.arrayContaining(['Alpha', 'Beta', 'Gamma', 'Delta']))
    await click(filterButton())

    await choose('Delta')
    expect(rows()).toEqual(['scan:s1', 'action-group:2-3'])
    expect(textOf(filterButton())).toBe('Delta')
    await choose('Beta')
    expect(rows()).toEqual(['scan:s1', 'lease:other'])
    await choose('Gamma')
    expect(rows()).toEqual(['action-group:2-3'])
  })

  it('clears every filter with 清除筛选 and counts them on the button', async () => {
    await mountHistory()
    await choose('使用板子')
    await choose('只看失败')
    await choose('Alpha')
    expect(rows()).toEqual(['lease:mine'])
    expect(textOf(filterButton())).toBe('筛选（3）')
    expect(textOf(fakeDocument.body)).toContain('已筛选：使用板子、只看失败、Alpha')

    await choose('清除筛选')
    expect(rows()).toEqual(all)
    expect(textOf(filterButton())).toBe('筛选')
    await click(filterButton())
    expect(menuItems().map(label)).not.toContain('清除筛选')
  })

  it('still finds a phrase from one entry, and needs every term', async () => {
    await mountHistory()
    const search = findAll(fakeDocument.body, element => element.nodeName === 'INPUT' && element.getAttribute('aria-label') === '搜索历史记录')[0]!
    await typeInto(search, '做 bring up')
    expect(rows()).toEqual(['lease:mine'])
    await typeInto(search, 'USB timeout')
    expect(rows()).toEqual(['lease:mine'])
    await typeInto(search, 'up Alpha')
    expect(rows()).toEqual(['lease:mine'])
    await typeInto(search, 'bring Beta')
    expect(rows()).toEqual([])
    expect(button('清除筛选')).toBeTruthy()
  })
})
