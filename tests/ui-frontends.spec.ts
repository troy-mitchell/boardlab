import { afterEach, describe, expect, it } from 'vitest'
import { cleanup, click, fakeDocument, findAll, flush, h, openPageAt, render, stubFetch, textOf, waitFor, type FetchCall } from './helpers/ui-dom.ts'
import type { ModuleInfo } from '../src/shared/types.ts'
import { SettingsPage } from '../src/ui/features/settings/SettingsPage.tsx'
import { inShell } from './helpers/ui-shell.ts'

afterEach(cleanup)

interface ListedFrontend { id: string, name: string, builtin: boolean }
const simpleUi: ListedFrontend = { id: 'simple-ui', name: 'SimpleUI', builtin: true }
const workbench: ListedFrontend = { id: 'example-workbench', name: 'Example workbench', builtin: false }

function mod(id: string, enabled: boolean, frontend: boolean, version = '1.0.0'): ModuleInfo {
  return {
    manifest: {
      id, name: id, version, category: 'frontend', entry: 'index.js', contracts: [],
      ...(frontend ? { ui: { title: id, frontend: { version: 1, entry: 'index.html' } } } : {}),
    },
    dir: `/modules/${id}`, enabled, running: enabled, pid: null, status: enabled ? 'active' : 'disabled',
  }
}

/** boardd's /api/frontends answering `list` with default `defaultId`, or failing when the list is null. */
function frontends(list: ListedFrontend[] | null, defaultId: string | null = null) {
  const server: { list: ListedFrontend[] | null, default: string | null, calls: FetchCall[] } = {
    list,
    default: defaultId,
    calls: stubFetch((url): unknown => {
      if (!url.endsWith('/api/frontends')) return {}
      if (!server.list) return new Response(JSON.stringify({ error: '读取失败' }), { status: 500 })
      return { frontends: server.list, default: server.default }
    }),
  }
  return server
}

const section = () => textOf(fakeDocument.body).includes('工作台外观')
const rows = () => findAll(fakeDocument.body, element => element.getAttribute('data-frontend-id') !== null).map(row => {
  const links = findAll(row, element => element.nodeName === 'A')
  return {
    id: row.getAttribute('data-frontend-id'),
    text: textOf(row),
    href: links[0]?.getAttribute('href') ?? null,
    labels: links.map(textOf),
  }
})
const frontendRequests = (calls: Array<{ url: string }>) => calls.filter(call => call.url.endsWith('/api/frontends')).length
const links = (label: string) => findAll(fakeDocument.body, element => element.nodeName === 'A' && textOf(element) === label)

describe('workbench frontends in settings', () => {
  it('hides the section when this page is the only frontend or the list cannot be read', async () => {
    for (const list of [[simpleUi], [], null]) {
      const server = frontends(list)
      await render(inShell(h(SettingsPage)))
      await waitFor(() => expect(frontendRequests(server.calls)).toBe(1))
      await flush()
      expect(section()).toBe(false)
      await cleanup()
    }
  })

  it('marks this page as the one in use and links the others to the root below the base path', async () => {
    openPageAt('/lab/')
    frontends([simpleUi, workbench])
    await render(inShell(h(SettingsPage)))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([
      { id: 'simple-ui', text: 'SimpleUIBoardLab 自带正在使用', href: null, labels: [] },
      { id: 'example-workbench', text: 'Example workbench由模块提供切换', href: '/lab/', labels: ['切换'] },
    ])
  })

  it('marks the version 2 frontend overriding this page as the one in use, and links back to the bundled one', async () => {
    frontends([simpleUi, workbench])
    await render(inShell(h(SettingsPage), { frontend: 'example-workbench' }))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([
      { id: 'simple-ui', text: 'SimpleUIBoardLab 自带切换', href: '/', labels: ['切换'] },
      { id: 'example-workbench', text: 'Example workbench由模块提供正在使用切换', href: '/', labels: ['切换'] },
    ])
  })

  it('offers a module frontend even when the bundled one is not listed', async () => {
    frontends([workbench])
    await render(inShell(h(SettingsPage)))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([{ id: 'example-workbench', text: 'Example workbench由模块提供切换', href: '/', labels: ['切换'] }])
  })

  it('saves the chosen frontend and opens the root without ?frontend, keeping the hash', async () => {
    openPageAt('/?frontend=example-workbench')
    location.hash = '#settings'
    frontends([simpleUi, workbench], 'example-workbench')
    await render(inShell(h(SettingsPage), { frontend: 'example-workbench' }))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([
      { id: 'simple-ui', text: 'SimpleUIBoardLab 自带切换', href: '/#settings', labels: ['切换'] },
      { id: 'example-workbench', text: 'Example workbench由模块提供正在使用', href: null, labels: [] },
    ])
    const simple = findAll(fakeDocument.body, element => element.getAttribute('data-frontend-id') === 'simple-ui')[0]!
    await click(findAll(simple, element => element.nodeName === 'A')[0]!)
    expect(localStorage.getItem('boards.frontend')).toBe('simple-ui')
    expect(textOf(fakeDocument.body)).not.toContain('恢复默认')
  })

  it('offers a switch button on the bundled page when it fell back from the saved frontend', async () => {
    localStorage.setItem('boards.frontend', 'example-workbench')
    frontends([simpleUi, workbench])
    await render(inShell(h(SettingsPage)))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([
      { id: 'simple-ui', text: 'SimpleUIBoardLab 自带正在使用切换', href: '/', labels: ['切换'] },
      { id: 'example-workbench', text: 'Example workbench由模块提供切换', href: '/', labels: ['切换'] },
    ])
    const simple = findAll(fakeDocument.body, element => element.getAttribute('data-frontend-id') === 'simple-ui')[0]!
    await click(findAll(simple, element => element.nodeName === 'A')[0]!)
    expect(localStorage.getItem('boards.frontend')).toBe('simple-ui')
  })

  it('clears the saved choice with 恢复默认', async () => {
    localStorage.setItem('boards.frontend', 'simple-ui')
    frontends([simpleUi, workbench], 'example-workbench')
    await render(inShell(h(SettingsPage)))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([
      { id: 'simple-ui', text: 'SimpleUIBoardLab 自带正在使用', href: null, labels: [] },
      { id: 'example-workbench', text: 'Example workbench由模块提供切换', href: '/', labels: ['切换'] },
    ])
    const [reset] = links('恢复默认')
    expect(reset?.getAttribute('href')).toBe('/')
    await click(reset!)
    expect(localStorage.getItem('boards.frontend')).toBeNull()
  })

  it('shows the module id under the name when two frontends share a title', async () => {
    frontends([simpleUi, { ...workbench, name: 'SimpleUI' }])
    await render(inShell(h(SettingsPage)))
    await waitFor(() => expect(section()).toBe(true))
    expect(rows()).toEqual([
      { id: 'simple-ui', text: 'SimpleUIsimple-ui正在使用', href: null, labels: [] },
      { id: 'example-workbench', text: 'SimpleUIexample-workbench切换', href: '/', labels: ['切换'] },
    ])
  })

  it('reads the list again only when a frontend module changes', async () => {
    const server = frontends([simpleUi])
    const page = (modules: ModuleInfo[]) => inShell(h(SettingsPage), { modules })
    const { rerender } = await render(page([mod('example-workbench', true, true), mod('serial', true, false)]))
    await waitFor(() => expect(frontendRequests(server.calls)).toBe(1))

    await rerender(page([mod('example-workbench', true, true), mod('serial', false, false)]))
    await flush()
    expect(frontendRequests(server.calls)).toBe(1)

    server.list = [simpleUi, workbench]
    for (const [count, modules] of [
      [2, [mod('example-workbench', false, true), mod('serial', true, false)]],
      [3, [mod('example-workbench', true, true)]],
      [4, [mod('example-workbench', true, true, '1.1.0')]],
      [5, [mod('serial', true, false)]],
    ] as const) {
      await rerender(page([...modules]))
      await waitFor(() => expect(frontendRequests(server.calls)).toBe(count))
    }
    await waitFor(() => expect(section()).toBe(true))
  })
})
