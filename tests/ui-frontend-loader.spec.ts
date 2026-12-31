import { afterEach, describe, expect, it, vi } from 'vitest'
import { cleanup, fakeDocument, fakeLocation, findAll, h, openPageAt, render } from './helpers/ui-dom.ts'
import type { FrontendListing, FrontendsResponse } from '../src/shared/types.ts'
import { StatusDot } from '../src/ui/components/Primitives.tsx'
import { rememberNotice } from '../src/ui/frontend/active.ts'
import { defineFrontend } from '../src/ui/frontend/define.ts'
import { loadFrontend, type LoaderOptions, type StyleSheet } from '../src/ui/frontend/loadFrontend.ts'
import { setOverrides } from '../src/ui/frontend/overridable.tsx'

afterEach(async () => {
  await cleanup()
  setOverrides({})
  vi.restoreAllMocks()
})

const SIMPLE_UI: FrontendListing = { id: 'simple-ui', name: 'SimpleUI', builtin: true, version: 1 }
const LOOK: FrontendListing = {
  id: 'my-look', name: '我的外观', builtin: false, version: 2,
  entry: 'api/modules/my-look/ui/frontend.js?v=1.0.0', styles: ['api/modules/my-look/ui/frontend.css?v=1.0.0'],
}
const PAGE_V1: FrontendListing = { id: 'old-page', name: 'Old page', builtin: false, version: 1 }

const working = defineFrontend({ components: { StatusDot: () => h('b', null, '覆盖') } })

/** A boardd and a browser for the loader: the list it answers, the modules it imports and the sheets it adds. */
function browser(options: { list?: FrontendListing[], default?: string | null, listFails?: boolean, entry?: () => Promise<unknown>, style?: () => Promise<void> } = {}) {
  const seen = { lists: 0, imports: [] as string[], styles: [] as string[], removed: [] as string[] }
  const loader: LoaderOptions = {
    list: async (): Promise<FrontendsResponse> => {
      seen.lists++
      if (options.listFails) throw new TypeError('Failed to fetch')
      return { frontends: options.list ?? [SIMPLE_UI, LOOK, PAGE_V1], default: options.default ?? null }
    },
    importEntry: url => {
      seen.imports.push(url)
      return options.entry ? options.entry() : Promise.resolve({ default: working })
    },
    addStyle: (url): StyleSheet => {
      seen.styles.push(url)
      return { loaded: options.style ? options.style() : Promise.resolve(), remove: () => seen.removed.push(url) }
    },
  }
  return { seen, loader }
}

/** Whether StatusDot renders the override of `working` now. */
async function overridden(): Promise<boolean> {
  await render(h(StatusDot, { tone: 'free', label: '空闲' }))
  const result = findAll(fakeDocument.body, element => element.nodeName === 'B').length === 1
  await cleanup()
  return result
}

describe('choosing the frontend', () => {
  it('opens the built-in page without a query or default, and for an empty query without asking boardd', async () => {
    const plain = browser()
    expect(await loadFrontend(plain.loader)).toEqual({ active: null, notice: null })
    expect(plain.seen.lists).toBe(1)

    openPageAt('/?frontend=')
    const empty = browser({ default: 'my-look' })
    expect(await loadFrontend(empty.loader)).toEqual({ active: null, notice: null })
    expect(empty.seen.lists).toBe(0)

    for (const id of ['simple-ui', 'old-page']) {
      openPageAt(`/?frontend=${id}`)
      const own = browser({ default: 'my-look' })
      expect(await loadFrontend(own.loader)).toEqual({ active: null, notice: null })
      expect(own.seen.imports).toEqual([])
    }
    expect(await overridden()).toBe(false)
  })

  it('loads the frontend asked for, or the default, with its style sheets, below the base path', async () => {
    openPageAt('/lab/?frontend=my-look')
    const asked = browser()
    expect(await loadFrontend(asked.loader)).toEqual({ active: { id: 'my-look', name: '我的外观', leaveTo: '/lab/' }, notice: null })
    expect(asked.seen.imports).toEqual(['http://boardd.test/lab/api/modules/my-look/ui/frontend.js?v=1.0.0'])
    expect(asked.seen.styles).toEqual(['http://boardd.test/lab/api/modules/my-look/ui/frontend.css?v=1.0.0'])
    expect(asked.seen.removed).toEqual([])
    expect(await overridden()).toBe(true)

    setOverrides({})
    openPageAt('/')
    const byDefault = browser({ default: 'my-look' })
    expect((await loadFrontend(byDefault.loader)).active).toEqual({ id: 'my-look', name: '我的外观', leaveTo: '/' })
    expect(await overridden()).toBe(true)
  })

  it('leaves for the root with ?frontend= when the root would open another frontend', async () => {
    openPageAt('/?frontend=my-look')
    const { loader } = browser({ default: 'other-look' })
    expect((await loadFrontend(loader)).active?.leaveTo).toBe('/?frontend=')
  })

  it('warns about names the page does not have and uses the others', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    openPageAt('/?frontend=my-look')
    const { loader } = browser({ entry: async () => ({ default: { components: { ...working.components, NoSuchPart: () => null } } }) })
    expect((await loadFrontend(loader)).active?.id).toBe('my-look')
    expect(warn.mock.calls.map(call => String(call[0]))).toEqual([expect.stringContaining('NoSuchPart')])
    expect(await overridden()).toBe(true)
  })

  it('shows the notice the page kept before it reloaded, once', async () => {
    rememberNotice('外观「我的外观」已停用或卸载，已换回 BoardLab 自带的页面。')
    openPageAt('/?frontend=gone')
    const first = await loadFrontend(browser().loader)
    expect(first).toEqual({ active: null, notice: '外观「我的外观」已停用或卸载，已换回 BoardLab 自带的页面。' })
    expect((await loadFrontend(browser().loader)).notice).toContain('外观「gone」没有安装')
  })
})

describe('saving the frontend in this browser', () => {
  it('opens the frontend saved in this browser on a visit without ?frontend, and lets the query win', async () => {
    localStorage.setItem('boards.frontend', 'my-look')
    openPageAt('/')
    const saved = browser({ default: 'old-page' })
    expect((await loadFrontend(saved.loader)).active?.id).toBe('my-look')
    expect(saved.seen.imports).toEqual(['http://boardd.test/api/modules/my-look/ui/frontend.js?v=1.0.0'])
    expect(await overridden()).toBe(true)

    setOverrides({})
    openPageAt('/?frontend=')
    const empty = browser()
    expect(await loadFrontend(empty.loader)).toEqual({ active: null, notice: null })
    expect(empty.seen.lists).toBe(0)
    expect(await overridden()).toBe(false)

    openPageAt('/?frontend=simple-ui')
    const own = browser()
    expect(await loadFrontend(own.loader)).toEqual({ active: null, notice: null })
    expect(own.seen.imports).toEqual([])
  })

  it('forgets a saved frontend that is no longer offered and opens the default again', async () => {
    localStorage.setItem('boards.frontend', 'gone')
    openPageAt('/')
    const withDefault = browser({ default: 'my-look' })
    expect((await loadFrontend(withDefault.loader)).active?.id).toBe('my-look')
    expect(localStorage.getItem('boards.frontend')).toBeNull()

    localStorage.setItem('boards.frontend', 'gone')
    openPageAt('/')
    const noDefault = browser()
    expect(await loadFrontend(noDefault.loader)).toEqual({ active: null, notice: null })
    expect(localStorage.getItem('boards.frontend')).toBeNull()
  })

  it('redirects a saved version 1 frontend to its page after reading the list, keeping the hash and base path', async () => {
    localStorage.setItem('boards.frontend', 'old-page')
    openPageAt('/lab/')
    fakeLocation.hash = '#settings'
    const { seen, loader } = browser()
    expect(await loadFrontend(loader)).toEqual({ active: null, notice: null })
    expect(seen.lists).toBe(1)
    expect(seen.imports).toEqual([])
    expect(fakeLocation.replaced).toEqual(['/lab/?frontend=old-page#settings'])
    expect(localStorage.getItem('boards.frontend')).toBe('old-page')
  })

  it('keeps ?frontend= as a way out and lets a query open another frontend instead of the saved one', async () => {
    localStorage.setItem('boards.frontend', 'old-page')
    openPageAt('/?frontend=')
    const out = browser()
    expect(await loadFrontend(out.loader)).toEqual({ active: null, notice: null })
    expect(out.seen.lists).toBe(0)
    expect(fakeLocation.replaced).toEqual([])

    openPageAt('/?frontend=my-look')
    const other = browser()
    expect((await loadFrontend(other.loader)).active?.id).toBe('my-look')
    expect(fakeLocation.replaced).toEqual([])
  })
})

describe('when the frontend cannot be loaded', () => {
  const failures: Array<[string, Parameters<typeof browser>[0], RegExp]> = [
    ['an entry that is not found', { entry: () => Promise.reject(new TypeError('Failed to fetch dynamically imported module: frontend.js')) }, /Failed to fetch dynamically imported module/],
    ['an entry with a syntax error', { entry: () => Promise.reject(new SyntaxError('Unexpected token \'<\'')) }, /Unexpected token/],
    ['an entry without a default export', { entry: async () => ({ components: {} }) }, /入口没有导出外观/],
    ['a default export without components', { entry: async () => ({ default: { StatusDot: () => null } }) }, /入口没有导出外观/],
    ['a style sheet that fails', { style: () => Promise.reject(new Error('样式表 frontend.css 无法加载')) }, /样式表 frontend\.css 无法加载/],
    ['an entry that never loads', { entry: () => new Promise(() => {}) }, /1 秒内没有加载完/],
  ]

  for (const [what, options, reason] of failures) {
    it(`opens the built-in page and says why for ${what}`, async () => {
      openPageAt('/?frontend=my-look')
      const { seen, loader } = browser(options)
      const result = await loadFrontend({ ...loader, timeoutMs: 1000 })
      expect(result.active).toBeNull()
      expect(result.notice).toMatch(/^外观「我的外观」加载失败，已打开 BoardLab 自带的页面：/)
      expect(result.notice).toMatch(reason)
      expect(seen.removed).toEqual(seen.styles)
      expect(await overridden()).toBe(false)
    })
  }

  it('does not set the overrides of an entry that loads after the time is up', async () => {
    openPageAt('/?frontend=my-look')
    let finish: (value: unknown) => void = () => {}
    const { loader } = browser({ entry: () => new Promise(resolve => { finish = resolve }) })
    expect((await loadFrontend({ ...loader, timeoutMs: 20 })).active).toBeNull()
    finish({ default: working })
    await new Promise(resolve => setImmediate(resolve))
    expect(await overridden()).toBe(false)
  })

  it('says so for a frontend boardd does not offer, asked for or the default', async () => {
    openPageAt('/?frontend=gone')
    expect((await loadFrontend(browser().loader)).notice).toBe('外观「gone」没有安装、没有启用或缺少文件，已打开 BoardLab 自带的页面。')
    openPageAt('/')
    expect((await loadFrontend(browser({ default: 'gone' }).loader)).notice).toBe('外观「gone」没有安装、没有启用或缺少文件，已打开 BoardLab 自带的页面。')
  })

  it('says why when the list cannot be read for a frontend asked for, and nothing otherwise', async () => {
    openPageAt('/?frontend=my-look')
    expect((await loadFrontend(browser({ listFails: true }).loader)).notice).toBe('无法读取外观列表，已打开 BoardLab 自带的页面：Failed to fetch')
    openPageAt('/')
    expect(await loadFrontend(browser({ listFails: true }).loader)).toEqual({ active: null, notice: null })
  })
})

