import { afterEach, describe, expect, it } from 'vitest'
import { act, button, buttons, cleanup, click, dispatch, FakeEvent, fakeDocument, findAll, h, render, stubFetch, textOf, typeInto, waitFor, type FakeElement, type FakeNode } from './helpers/ui-dom.ts'
import type { ComponentType } from 'react'
import type { MarketModule, ModuleInfo, ModuleSource, Slot, State } from '../src/shared/types.ts'
import type { ShellContextValue } from '../src/ui/app/context.ts'
import { builtin, setOverrides } from '../src/ui/frontend/overridable.tsx'
import * as ui from '../src/ui/frontend/sdk.ts'
import { inShell, testState } from './helpers/ui-shell.ts'

afterEach(async () => {
  await cleanup()
  setOverrides({})
})

// --- A boardd with three installed modules, a market and two sources ---

function installed(id: string, extra: Omit<Partial<ModuleInfo>, 'manifest'> & { manifest?: Partial<ModuleInfo['manifest']> } = {}): ModuleInfo {
  const { manifest, ...rest } = extra
  return {
    manifest: { id, name: id, version: '1.0.0', category: 'tools', description: `${id} 的说明`, entry: 'index.js', contracts: [], ...manifest },
    dir: `/modules/${id}`, enabled: true, running: true, pid: 7, status: 'active', sourceId: 'official', installKind: 'registry',
    ...rest,
  }
}

const POWER = installed('power', {
  manifest: {
    category: 'control',
    contracts: ['lab.power@1'],
    ui: {
      title: '电源设置',
      fields: [
        { key: 'host', label: '地址', type: 'string' },
        { key: 'token', label: '令牌', type: 'password' },
        { key: 'debug', label: '调试', type: 'boolean' },
        { key: 'notes', label: '备注', type: 'text' },
        { key: 'port', label: '端口', type: 'number', optional: true, default: 80 },
      ],
      actions: [{ id: 'ping', label: '测试连接' }],
    },
  },
  files: [{ key: 'fw', label: '固件', isCustom: true, filename: 'fw.bin', size: 2048, sha256: null }],
})
const MODULES = [installed('alpha'), POWER, installed('linked', { enabled: false, installKind: 'local-link', sourceId: null })]

const offer = (sourceId: string, latestVersion: string, builtin = true) => ({ sourceId, sourceName: sourceId, builtin, latestVersion, versions: [{ version: latestVersion, downloadUrl: '' }] })
const MARKET: MarketModule[] = [
  { id: 'alpha', name: 'alpha', category: 'tools', contracts: [], latestVersion: '2.0.0', sources: [offer('official', '2.0.0')],
    installed: { version: '1.0.0', sourceId: 'official', sourceName: 'official', installKind: 'registry', enabled: true } },
  { id: 'beta', name: 'beta', category: 'tools', contracts: [], latestVersion: '1.2.0', sources: [offer('official', '1.2.0')], installed: null },
  { id: 'gamma', name: 'gamma', category: 'tools', contracts: [], latestVersion: '3.0.0', sources: [offer('official', '3.0.0'), offer('team', '3.0.0', false)], installed: null },
]
const source = (id: string, builtin: boolean): ModuleSource => ({
  id, name: id, url: `https://${id}.example/registry.json`, hasToken: !builtin, builtin, enabled: true, insecureTls: false,
  lastSyncAt: null, lastError: null, createdAt: '2026-01-01T00:00:00Z',
})
const SOURCES = [source('official', true), source('team', false)]
const SLOT: Slot = { slot: 5, module: 'power', label: '工位 5', config: { resetScript: 'reset.sh' }, device: null, confirmedAt: null, canReset: true, canFastboot: false }

const STATE: State = testState({
  slots: [SLOT],
  updates: {
    ...testState().updates,
    modules: [
      { id: 'alpha', name: 'alpha', currentVersion: '1.0.0', latestVersion: '2.0.0', sourceId: 'official', sourceName: 'official', ignored: false },
      { id: 'power', name: 'power', currentVersion: '1.0.0', latestVersion: '1.1.0', sourceId: 'official', sourceName: 'official', ignored: false },
    ],
  },
})

interface Post { url: string, body: unknown }

/** Answers the module API and records every request that changes something; `market: null` never answers the market. */
function boardd(lists: { market?: MarketModule[] | null, sources?: ModuleSource[] } = {}) {
  const posts: Post[] = []
  stubFetch((url, init) => {
    const path = new URL(url, 'http://boardd.test').pathname
    if (init.method === 'POST') posts.push({ url: path, body: JSON.parse(String(init.body ?? '{}')) })
    if (path === '/api/modules/market') return lists.market === null ? new Promise(() => {}) : { modules: lists.market ?? MARKET }
    if (path === '/api/modules/sources' && init.method !== 'POST') return { sources: lists.sources ?? SOURCES }
    if (path === '/api/modules/config') return { id: 'power', config: { host: '10.0.0.2' }, secretsSet: ['token'] }
    if (path === '/api/modules/action') return { message: '连接正常' }
    if (path === '/api/frontends') return { frontends: [{ id: 'simple-ui', name: 'SimpleUI', builtin: true, version: 1 }, { id: 'look', name: '我的外观', builtin: false, version: 2 }] }
    if (path === '/api/modules/sources') return source('team', false)
    return {}
  })
  return posts
}

/** The shell around the page; `confirm` runs at once, as if the person agreed. */
function shell(overrides: Partial<ShellContextValue> = {}): Partial<ShellContextValue> {
  return { state: STATE, modules: MODULES, confirm: options => void options.run(), ...overrides }
}

const page = (overrides: Partial<ShellContextValue> = {}) => inShell(h(ui.ModulesPage), shell(overrides))
const byClass = (name: string, root: FakeNode = fakeDocument.body) => findAll(root, element => (element.getAttribute('class') ?? '').split(' ').includes(name))
const byAttr = (name: string, value?: string) => findAll(fakeDocument.body, element => element.getAttribute(name) !== null && (value === undefined || element.getAttribute(name) === value))
const pageText = () => textOf(fakeDocument.body)
const input = (id: string) => findAll(fakeDocument.body, element => element.getAttribute('id') === id)[0]!
const posted = (posts: Post[], url: string) => posts.filter(post => post.url === url).map(post => post.body)

/** The page as markup, attributes sorted, for comparing two renderings. */
function html(node: FakeNode): string {
  if (node.nodeType === 3) return (node as unknown as { data: string }).data
  const element = node as FakeElement
  const attributes = [...element.attributes.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => ` ${k}="${v}"`).join('')
  return `<${element.nodeName}${attributes}>${element.childNodes.map(html).join('')}</${element.nodeName}>`
}

async function openSheet(id: string) {
  await click(byAttr('data-module-id', id)[0]!)
  await waitFor(() => expect(byClass('sheet').length + byAttr('role', 'dialog').length).toBeGreaterThan(0))
}

/** Every new part of the modules and settings pages, each overridden by BoardLab's own behind it. */
const PARTS = [
  'ModulesHeader', 'ModulesActions', 'ModulesTabs', 'ModuleCard', 'InstalledModulesError', 'InstalledModulesEmpty', 'MarketRow',
  'MarketLoading', 'MarketEmpty', 'SourceRow', 'SourcesEmpty', 'ModuleCategoryTabs', 'ModuleSheetSummary', 'ModuleConfigSection',
  'ModuleConfigActions', 'ModuleActionResult', 'ModuleField', 'ModuleSwitchField', 'ModulePasswordField', 'ModuleTextareaField',
  'ModuleInputField', 'ModuleUpdateSection', 'ModuleDetails', 'ModuleDangerZone', 'ModuleFileRow', 'ManualSlotsDisabled',
  'ManualSlotRow', 'ManualSlotForm', 'SourceOfferOption', 'SettingsHeader', 'FrontendSection', 'FrontendRow', 'BoardlabUpdateSection',
  'ModuleSyncSection',
] as const

function passThrough() {
  const seen = new Set<string>()
  const overrides = Object.fromEntries(PARTS.map(name => {
    const Own = builtin((ui as unknown as Record<string, ComponentType<object>>)[name]!)
    return [name, (props: object) => { seen.add(name); return h(Own, props) }]
  }))
  return { overrides, seen }
}

/** The markup of every state of both pages: each tab, the sheet with an action result, each dialog, and settings. */
async function everyState(): Promise<string[]> {
  const shots: string[] = []
  const shot = () => shots.push(html(fakeDocument.body))
  for (const subRoute of ['', 'market', 'sources']) {
    boardd()
    await render(page({ subRoute }))
    await waitFor(() => expect(byAttr('data-market-id').length + byAttr('data-module-id').length + byAttr('data-source-id').length).toBeGreaterThan(0))
    shot()
    await cleanup()
  }
  boardd()
  await render(page())
  await openSheet('power')
  await waitFor(() => expect(input('mod-field-power-host').getAttribute('value') ?? (input('mod-field-power-host') as unknown as { value: string }).value).toBe('10.0.0.2'))
  await click(button('测试连接'))
  await waitFor(() => expect(pageText()).toContain('连接正常'))
  shot()
  await cleanup()

  boardd()
  await render(page())
  await click(button('本地安装'))
  shot()
  await cleanup()

  boardd()
  await render(page({ subRoute: 'market' }))
  await waitFor(() => expect(byAttr('data-market-id')).toHaveLength(3))
  await click(buttons('安装', byAttr('data-market-id', 'gamma')[0])[0]!)
  shot()
  await cleanup()

  boardd()
  await render(page({ subRoute: 'sources' }))
  await waitFor(() => expect(byAttr('data-source-id')).toHaveLength(2))
  await click(buttons('添加来源')[0]!)
  shot()
  await cleanup()

  for (const modules of [[], [{ ...POWER, enabled: false }]]) {
    boardd()
    await render(page({ modules }))
    if (modules.length) await openSheet('power')
    shot()
    await cleanup()
  }

  boardd()
  await render(page({ modulesError: '读取失败' }))
  shot()
  await cleanup()

  boardd({ market: null })
  await render(page({ subRoute: 'market' }))
  shot()
  await cleanup()

  for (const subRoute of ['market', 'sources']) {
    boardd({ market: [], sources: [] })
    await render(page({ subRoute }))
    await waitFor(() => expect(pageText()).toMatch(/模块市场为空|还没有模块来源/))
    shot()
    await cleanup()
  }

  boardd()
  await render(inShell(h(ui.SettingsPage), shell()))
  await waitFor(() => expect(byAttr('data-frontend-id')).toHaveLength(2))
  shot()
  await cleanup()
  return shots.map(markup => markup.replace(/ (id|for|aria-controls|aria-labelledby)="[^"]*:r[0-9a-z]+:[^"]*"/g, ''))
}

describe('the modules and settings pages without and with overrides', () => {
  it('render the same markup when every new part is overridden by BoardLab\'s own', async () => {
    const own = await everyState()
    const { overrides, seen } = passThrough()
    setOverrides(overrides)
    const wrapped = await everyState()
    expect(wrapped).toEqual(own)
    expect([...seen].sort()).toEqual([...PARTS].sort())
  })
})

describe('overrides of parts of the modules page', () => {
  it('a module card gets the module, its update and its badge, and toggles and opens the module', async () => {
    const posts = boardd()
    const cards: ui.ModuleCardProps[] = []
    setOverrides({
      ModuleCard: (props: ui.ModuleCardProps) => {
        cards.push(props)
        return h('article', { className: 'my-card', 'data-module-id': props.module.manifest.id, onClick: props.onOpen },
          props.module.manifest.name,
          props.update ? ` → v${props.update.latestVersion}` : '',
          props.localBadge ? ` [${props.localBadge.label}]` : '',
          h('button', { type: 'button', onClick: (event: { stopPropagation: () => void }) => { event.stopPropagation(); props.onToggle(!props.module.enabled) } }, `切换 ${props.module.manifest.id}`))
      },
    })
    await render(page())
    await waitFor(() => expect(byClass('my-card').map(textOf)).toEqual(['alpha → v2.0.0切换 alpha', 'power切换 power', 'linked [本地链接]切换 linked']))
    // The rest of the page is BoardLab's own.
    expect(textOf(findAll(fakeDocument.body, element => element.nodeName === 'H1')[0]!)).toBe('模块')
    expect(pageText()).toContain('2 个已启用')
    expect(buttons('全部更新（2）')).toHaveLength(1)

    await click(button('切换 alpha'))
    expect(posted(posts, '/api/modules/toggle')).toEqual([{ id: 'alpha', enabled: false }])
    await openSheet('power')
    expect(pageText()).toContain('电源设置')
    expect(cards.every(card => card.busy === false)).toBe(true)
  })

  it('a source row gets ready labels and only the actions the source allows, and they act', async () => {
    const posts = boardd()
    setOverrides({
      SourceRow: (props: ui.SourceRowProps) => h('div', { className: 'my-source', 'data-source-id': props.source.id },
        `${props.name}|${props.address}|${props.syncLabel}|${props.onEdit ? '可编辑' : '内置'}`,
        h('button', { type: 'button', onClick: props.onSync }, `同步 ${props.source.id}`),
        props.onRemove ? h('button', { type: 'button', onClick: props.onRemove }, `删除 ${props.source.id}`) : null),
    })
    await render(page({ subRoute: 'sources' }))
    await waitFor(() => expect(byClass('my-source')).toHaveLength(2))
    expect(byClass('my-source').map(row => textOf(row.childNodes[0]!))).toEqual([
      'official|https://official.example/registry.json|还没同步|内置',
      'team|https://team.example/registry.json|还没同步|可编辑',
    ])
    expect(buttons('添加来源')).toHaveLength(1)

    await click(button('同步 official'))
    await click(button('删除 team'))
    expect(posted(posts, '/api/modules/sources/sync')).toEqual([{ id: 'official' }])
    expect(posted(posts, '/api/modules/sources/remove')).toEqual([{ id: 'team' }])
  })

  it('a market row gets its offer and action, and installing sends the request', async () => {
    const posts = boardd()
    setOverrides({
      MarketRow: (props: ui.MarketRowProps) => h('button', { type: 'button', className: 'my-market', onClick: props.onInstall },
        `${props.item.id}:${props.action}@${props.offer.latestVersion}`),
    })
    await render(page({ subRoute: 'market' }))
    await waitFor(() => expect(byClass('my-market').map(textOf)).toEqual(['alpha:update@2.0.0', 'beta:install@1.2.0', 'gamma:install@3.0.0']))
    await click(button('beta:install@1.2.0'))
    expect(posted(posts, '/api/modules/install')).toEqual([{ id: 'beta', sourceId: 'official', version: '1.2.0' }])
    await click(button('gamma:install@3.0.0'))
    expect(pageText()).toContain('选择来源：gamma')
  })

  it('a settings section of the sheet gets the form, never a stored secret, and saving sends the form', async () => {
    const posts = boardd()
    const seen: ui.ModuleConfigSectionProps[] = []
    setOverrides({
      ModuleConfigSection: (props: ui.ModuleConfigSectionProps) => {
        seen.push(props)
        const { config } = props
        return h('section', { className: 'my-config' },
          h('h3', null, props.title),
          config.loading ? '读取中' : config.primaryFields.map(field => h(ui.ModuleField, {
            key: field.key, field, id: `my-${field.key}`, value: config.values[field.key], disabled: false,
            secretSet: Boolean(config.secretsSet[field.key]), onChange: value => config.setValue(field.key, value),
          })),
          h('button', { type: 'button', onClick: () => void config.save() }, '我的保存'),
          h('button', { type: 'button', onClick: () => void config.runAction(config.actions[0]!) }, '我的动作'),
          config.actionResult ? h(ui.ModuleActionResult, { result: config.actionResult }) : null)
      },
    })
    await render(page())
    await openSheet('power')
    await waitFor(() => expect(byClass('my-config')).toHaveLength(1))
    await waitFor(() => expect(seen.at(-1)!.config.loading).toBe(false))
    const last = seen.at(-1)!
    expect(last.title).toBe('电源设置')
    expect(last.config.secretsSet).toEqual({ token: true })
    expect(last.config.values.token).toBe('')
    expect(input('my-token').getAttribute('placeholder')).toBe('已保存，留空保持不变')
    // The rest of the sheet is BoardLab's own.
    expect(pageText()).toContain('手动槽位')
    expect(pageText()).toContain('固件与文件')
    expect(buttons('卸载')).toHaveLength(1)

    await typeInto(input('my-host'), '10.0.0.9')
    await click(button('我的保存'))
    expect(posted(posts, '/api/modules/config')).toEqual([{ id: 'power', config: { host: '10.0.0.9', port: 80 } }])
    await click(button('我的动作'))
    await waitFor(() => expect(textOf(byClass('mod-action-result')[0]!)).toBe('测试连接结果连接正常'))
  })

  it('a field type, a manual slot row and the danger zone get their props and act', async () => {
    const posts = boardd()
    setOverrides({
      ModulePasswordField: (props: ui.ModuleFieldProps) => h('input', {
        id: props.id, className: 'my-secret', placeholder: props.secretSet ? '有' : '无',
        onChange: (event: { target: { value: string } }) => props.onChange(event.target.value),
      }),
      ManualSlotRow: (props: ui.ManualSlotRowProps) => h('button', { type: 'button', className: 'my-slot', onClick: props.onEdit }, `槽 ${props.slot.slot}${props.board ? '有板' : '空'}`),
      ModuleDangerZone: (props: ui.ModuleDangerZoneProps) => h('button', { type: 'button', onClick: props.onUninstall }, '我的卸载'),
    })
    await render(page())
    await openSheet('power')
    await waitFor(() => expect(byClass('my-secret')).toHaveLength(1))
    expect(byClass('my-secret')[0]!.getAttribute('placeholder')).toBe('有')
    await click(button('槽 5空'))
    expect(button('保存槽位 5')).toBeDefined()
    await click(button('我的卸载'))
    expect(posted(posts, '/api/modules/uninstall')).toEqual([{ id: 'power' }])
  })
})

/** A modules page laid out anew from the hook and BoardLab's parts: the installed grid and the sources on one page. */
function OnePageModules() {
  const page = ui.useModulesPage()
  return h('div', { className: 'one-page' },
    h('h2', null, `模块 ${page.enabledCount ?? '?'} / ${page.modules.length}，待更新 ${page.pendingUpdates.length}`),
    h('button', { type: 'button', onClick: page.updateAll }, '全部更新'),
    h(ui.InstalledGrid, {
      modules: page.modules, market: page.market, updateById: page.updateById, onSelect: page.openModule,
      onOpenMarket: () => page.setTab('market'), onOpenLocal: page.openLocalInstall, onReload: page.reload,
    }),
    h(ui.SourcesList, { sources: page.sources, onAdd: page.addSource, onEdit: page.editSource, onReload: page.reload }),
    page.sheet ? h(ui.ModuleSheet, { ...page.sheet, onClose: page.closeModule, onReload: page.reload }) : null,
    page.editingSource ? h(ui.SourceFormDialog, { source: page.editingSource === 'new' ? null : page.editingSource, onClose: page.closeSourceForm, onSaved: page.sourceSaved }) : null,
  )
}

describe('a modules page written with useModulesPage and the parts', () => {
  it('shows what the hook gives and its operations act', async () => {
    const posts = boardd()
    setOverrides({ ModulesPage: OnePageModules })
    await render(page())
    await waitFor(() => expect(byAttr('data-source-id')).toHaveLength(2))
    expect(textOf(findAll(fakeDocument.body, element => element.nodeName === 'H2')[0]!)).toBe('模块 2 / 3，待更新 2')
    expect(byAttr('data-module-id').map(card => card.getAttribute('data-module-id'))).toEqual(['alpha', 'power', 'linked'])

    await click(button('全部更新'))
    expect(posted(posts, '/api/modules/install')).toEqual([
      { id: 'alpha', sourceId: 'official', version: '2.0.0' },
      { id: 'power', sourceId: 'official', version: '1.1.0' },
    ])

    await openSheet('alpha')
    expect(buttons('更新到 v2.0.0')).toHaveLength(1)

    await click(buttons('team 更多操作')[0]!)
    await click(findAll(fakeDocument.body, element => textOf(element) === '编辑' && element.getAttribute('role') === 'menuitem')[0]!)
    await typeInto(input('source-name'), 'team2')
    const [form] = findAll(fakeDocument.body, element => element.nodeName === 'FORM' && findAll(element, child => child.getAttribute('id') === 'source-name').length > 0)
    await act(async () => dispatch(form!, new FakeEvent('submit')))
    await waitFor(() => expect(posted(posts, '/api/modules/sources')).toEqual([{ id: 'team', name: 'team2', url: 'https://team.example/registry.json', insecureTls: false }]))
  })
})

// --- Settings ---

const settings = (overrides: Partial<ShellContextValue> = {}) => inShell(h(ui.SettingsPage), shell(overrides))
const headings = () => findAll(fakeDocument.body, element => element.nodeName === 'H2').map(textOf)

describe('overrides of parts of the settings page', () => {
  it('a section gets its model and acts, and the other sections stay', async () => {
    const posts = boardd()
    setOverrides({
      BoardlabUpdateSection: ({ update }: ui.BoardlabUpdateSectionProps) => h('section', { className: 'my-update' },
        h('h2', null, `版本 ${update.versionItems[0]!.value}`),
        h('button', { type: 'button', onClick: update.check }, '我的检查'),
        h('button', { type: 'button', onClick: () => update.setChannel('preview') }, '我的预览')),
      FrontendRow: ({ frontend }: ui.FrontendRowProps) => h('a', { className: 'my-frontend', href: frontend.href }, `${frontend.name}${frontend.current ? '（在用）' : ''}`),
    })
    await render(settings())
    await waitFor(() => expect(byClass('my-frontend')).toHaveLength(2))
    expect(byClass('my-frontend').map(link => [textOf(link), link.getAttribute('href')])).toEqual([['SimpleUI（在用）', '/'], ['我的外观', '/']])
    expect(headings()).toEqual(['工作台外观', '版本 v0.1.0', '模块源定时同步'])

    await click(button('我的检查'))
    await click(button('我的预览'))
    expect(posted(posts, '/api/updates/check')).toEqual([{ syncSources: true }])
    expect(posted(posts, '/api/updates/channel')).toEqual([{ channel: 'preview' }])
  })
})

/** A settings page that puts the sync schedule first, leaves out the frontends and adds a section of its own. */
function MySettingsPage() {
  const sync = ui.useModuleSync()
  const update = ui.useBoardlabUpdate()
  return h('div', { className: 'my-settings' },
    h(ui.SettingsHeader),
    h(ui.ModuleSyncSection, { sync }),
    h('section', null, h('h2', null, `实验室信息：${update.info.channel}`)),
    h(ui.BoardlabUpdateSection, { update }),
  )
}

describe('a settings page written with the hooks and the sections', () => {
  it('orders the sections anew, leaves one out and adds its own, and the sections still act', async () => {
    const posts = boardd()
    setOverrides({ SettingsPage: MySettingsPage })
    await render(settings())
    await waitFor(() => expect(headings()).toEqual(['模块源定时同步', '实验室信息：stable', 'BoardLab 版本与更新']))
    expect(byAttr('data-frontend-id')).toHaveLength(0)

    await click(byAttr('aria-label', '启用模块源定时同步')[0]!)
    expect(button('保存').getAttribute('disabled')).toBeNull()
    const [form] = findAll(fakeDocument.body, element => element.nodeName === 'FORM' && findAll(element, child => child.getAttribute('id') === 'settings-sync-minutes').length > 0)
    await act(async () => dispatch(form!, new FakeEvent('submit')))
    expect(posted(posts, '/api/settings/module-sync')).toEqual([{ enabled: true, intervalMinutes: 60 }])
  })
})
