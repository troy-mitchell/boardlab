import { afterEach, describe, expect, it } from 'vitest'
import { button, buttons, cleanup, type FetchCall, click, fakeDocument, fakeLocation, FakeEventSource, findAll, flush, h, openPageAt, render, stubFetch, textOf, waitFor } from './helpers/ui-dom.ts'
import { useState } from 'react'
import type { ModuleInfo } from '../src/shared/types.ts'
import { App } from '../src/ui/app/App.tsx'
import type { ShellProps } from '../src/ui/app/Shell.tsx'
import { builtin, setOverrides } from '../src/ui/frontend/overridable.tsx'
import { HistoryPage, StatusDot, TopBar, useShell, type ShellContextValue, type StatusDotProps } from '../src/ui/frontend/sdk.ts'
import { moduleInfo, testBoard } from './helpers/ui-boards.ts'
import { testState } from './helpers/ui-shell.ts'

afterEach(async () => {
  await cleanup()
  setOverrides({})
})

const LOOK = { id: 'my-look', name: '我的外观', leaveTo: '/lab/' }

/** A boardd with two boards and the modules in `server.modules`. */
function boardd(modules: ModuleInfo[] = []) {
  const server: { modules: ModuleInfo[], calls: FetchCall[] } = { modules, calls: stubFetch((url): unknown => {
    if (url.endsWith('/api/modules')) return { modules: server.modules }
    if (url.endsWith('/api/modules/requests')) return { requests: [] }
    if (url.includes('/api/history')) return { actions: [], leases: [], scans: [] }
    return testState({ boards: [testBoard({ name: 'k3-a' }), testBoard({ name: 'k3-b' })] })
  }) }
  return server
}

const byClass = (name: string) => findAll(fakeDocument.body, element => (element.getAttribute('class') ?? '').split(' ').includes(name))
const toasts = () => byClass('toast').map(textOf)

/** A shell with the sections along the top, which counts its own clicks in a hook. */
function TopNavShell(props: ShellProps) {
  const [clicks, setClicks] = useState(0)
  return h('div', { className: 'top-shell', 'data-clicks': clicks },
    h(TopBar, {
      connected: props.connected, you: props.user, themePref: props.themePref, resolvedTheme: props.resolvedTheme,
      onThemePref: props.onThemePref, onOpenIdentity: props.onOpenIdentity, onToggleMobileNav: () => {},
    }),
    h('nav', { className: 'top-nav' }, props.nav.map(item => h('button', {
      key: item.id, type: 'button', className: item.active ? 'top-item active' : 'top-item',
      onClick: () => { setClicks(count => count + 1); props.onNavigate(item.id) },
    }, item.label))),
    h('main', null, props.loaded ? props.children : '加载中'),
  )
}

/** The built-in history page under a heading that reads the shell context. */
function MyHistoryPage() {
  const shell: ShellContextValue = useShell()
  const Own = builtin(HistoryPage)
  return h('div', null, h('h2', { className: 'my-history' }, `我的历史：${shell.state.boards.length} 块板子`), h(Own))
}

function SquareDot(props: StatusDotProps) {
  return h('span', { className: 'square-dot' }, h(builtin(StatusDot), props))
}

describe('the page with a frontend', () => {
  it('renders an override of the shell, a page and a shared component inside the real page', async () => {
    openPageAt('/')
    boardd()
    setOverrides({ Shell: TopNavShell, HistoryPage: MyHistoryPage, StatusDot: SquareDot })
    await render(h(App, { frontend: { ...LOOK, leaveTo: '/' } }))

    await waitFor(() => expect(buttons('板子')).toHaveLength(1))
    expect(findAll(fakeDocument.body, element => element.nodeName === 'ASIDE')).toHaveLength(0)
    expect(byClass('top-item').map(textOf)).toEqual(['板子', '模块', '历史', '设置'])
    expect(byClass('active').filter(element => element.getAttribute('class')!.includes('top-item')).map(textOf)).toEqual(['板子'])
    // TopBar's own connection dot goes through the StatusDot override.
    expect(byClass('square-dot').length).toBeGreaterThan(0)

    await click(button('历史'))
    await waitFor(() => expect(byClass('my-history').map(textOf)).toEqual(['我的历史：2 块板子']))
    expect(textOf(fakeDocument.body)).toContain('查看谁在什么时候使用过板子')
    expect(byClass('top-shell')[0]!.getAttribute('data-clicks')).toBe('1')
    expect(location.hash).toBe('#history')
  })

  it('shows the frame the page has when the shell override throws', async () => {
    openPageAt('/')
    boardd()
    const original = console.error
    console.error = () => {}
    try {
      setOverrides({ Shell: () => { throw new Error('broken shell') } })
      await render(h(App))
      await waitFor(() => expect(findAll(fakeDocument.body, element => element.nodeName === 'ASIDE')).toHaveLength(1))
    } finally {
      console.error = original
    }
  })

  it('shows the notice the loader gives as a toast', async () => {
    openPageAt('/')
    boardd()
    await render(h(App, { notice: '外观「gone」没有安装、没有启用或缺少文件，已打开 BoardLab 自带的页面。' }))
    await waitFor(() => expect(toasts()).toEqual(['外观「gone」没有安装、没有启用或缺少文件，已打开 BoardLab 自带的页面。']))
  })

  it('stays while its module is enabled and goes back to the built-in page when it is disabled or removed', async () => {
    for (const gone of [[moduleInfo('my-look', { enabled: false })], []]) {
      openPageAt('/lab/?frontend=my-look')
      const server = boardd([moduleInfo('my-look')])
      await render(h(App, { frontend: LOOK }))
      await waitFor(() => expect(buttons('板子')).toHaveLength(1))
      await flush()
      expect(fakeLocation.replaced).toEqual([])

      server.modules = gone
      location.hash = '#history'
      FakeEventSource.opened[0]!.emit('changed', { board: null })
      await waitFor(() => expect(fakeLocation.replaced).toEqual(['/lab/#history']))
      expect(sessionStorage.getItem('boards.frontendNotice')).toBe('外观「我的外观」已停用或卸载，已换回 BoardLab 自带的页面。')
      await cleanup()
    }
  })

  it('marks the frontend in use in 设置 → 工作台外观', async () => {
    openPageAt('/?frontend=my-look')
    stubFetch(url => {
      if (url.endsWith('/api/modules')) return { modules: [moduleInfo('my-look')] }
      if (url.endsWith('/api/frontends')) {
        return { frontends: [{ id: 'simple-ui', name: 'SimpleUI', builtin: true, version: 1 }, { id: 'my-look', name: '我的外观', builtin: false, version: 2 }], default: null }
      }
      if (url.endsWith('/api/modules/requests')) return { requests: [] }
      return testState()
    })
    location.hash = '#settings'
    await render(h(App, { frontend: { ...LOOK, leaveTo: '/' } }))
    await waitFor(() => expect(findAll(fakeDocument.body, element => element.getAttribute('data-frontend-id') !== null)).toHaveLength(2))
    const rows = findAll(fakeDocument.body, element => element.getAttribute('data-frontend-id') !== null)
      .map(row => [row.getAttribute('data-frontend-id'), textOf(row)])
    expect(rows).toEqual([['simple-ui', 'SimpleUIBoardLab 自带切换'], ['my-look', '我的外观由模块提供正在使用切换']])
  })
})
