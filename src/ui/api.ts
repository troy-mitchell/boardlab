/** Browser access to boardd's loopback API. The page acts as the local user, so it never handles lease tokens. */
import type { BoardDetail, FastbootStatus, FrontendsResponse, HistoryResponse, LocalModulePreview, LockResult, MarketModule, ModuleConfigState, ModuleInfo, ModuleRequest, ModuleSource, ModuleSyncSettings, ModuleUiFileState, Scan, SendResult, Slot, State, UpdateChannel, UpdatesSummary, UpgradeResult } from '../shared/types.ts'

export class ApiError extends Error { constructor(readonly status: number, message: string) { super(message) } }

export function workbenchRoot(): string {
  if (typeof document === 'undefined') return '/'
  const path = new URL('.', document.baseURI).pathname
  const marker = '/api/modules/'
  const index = path.indexOf(marker)
  if (index >= 0) {
    const root = path.slice(0, index)
    return root ? `${root.replace(/\/$/, '')}/` : '/'
  }
  return path.endsWith('/') ? path : `${path}/`
}

export function appPath(path: string): string {
  if (typeof document === 'undefined') return path
  const url = new URL(path.replace(/^\/+/, ''), new URL(workbenchRoot(), document.baseURI))
  return `${url.pathname}${url.search}${url.hash}`
}

const USER_KEY = 'boards.user'
/** Names boardd accepts in X-Boards-User; the same rule the server applies before it builds `user:<name>`. */
export const NAME_PATTERN = /^[A-Za-z0-9_.@-]{1,40}$/

/** A stored name is sent in an HTTP header, and boardd ignores anything outside NAME_PATTERN, which is ASCII-only and so always fits a header. */
export function validIdentity(name: string | null | undefined): string {
  return name && NAME_PATTERN.test(name) ? name : ''
}

// Every request reads the name, and localStorage throws where the browser blocks storage. A name the browser
// refused to store is kept here instead, so it still applies until the page is closed.
let unstored: string | null = null

function storedName(): string | null {
  try {
    return localStorage.getItem(USER_KEY)
  } catch {
    return null
  }
}

/** The name this browser acts under; empty means boardd's local user. */
export const identity = {
  get: () => validIdentity(unstored ?? storedName()),
  set: (name: string) => {
    const clean = validIdentity(name.trim())
    try {
      if (clean) localStorage.setItem(USER_KEY, clean)
      else localStorage.removeItem(USER_KEY)
      unstored = null
    } catch {
      unstored = clean
    }
  },
}

const FRONTEND_KEY = 'boards.frontend'

/** The workbench frontend this browser chose in 设置 → 工作台外观; absent means boardd's default applies. */
export const frontendChoice = {
  get: (): string | null => {
    try {
      return localStorage.getItem(FRONTEND_KEY)
    } catch {
      return null
    }
  },
  set: (id: string) => {
    try {
      localStorage.setItem(FRONTEND_KEY, id)
    } catch {}
  },
  clear: () => {
    try {
      localStorage.removeItem(FRONTEND_KEY)
    } catch {}
  },
}

/** The X-Boards-User header for the current identity, or no header when the browser has no usable name. */
export function identityHeaders(): Record<string, string> {
  const user = identity.get()
  return user ? { 'X-Boards-User': user } : {}
}

async function call<T>(method: 'GET' | 'POST', path: string, body?: unknown): Promise<T> {
  const response = await fetch(appPath(path), {
    method, headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...identityHeaders() },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) {
    let message = text
    try { message = JSON.parse(text).error ?? text } catch {}
    throw new ApiError(response.status, message)
  }
  return (response.headers.get('content-type') ?? '').includes('json') ? JSON.parse(text) : text as T
}

export const api = {
  frontends: () => call<FrontendsResponse>('GET', '/api/frontends'),
  state: () => call<State>('GET', '/api/state'),
  board: (name: string) => call<BoardDetail>('GET', `/api/board?name=${encodeURIComponent(name)}`),
  history: (limit?: number) => call<HistoryResponse>('GET', limit ? `/api/history?limit=${limit}` : '/api/history'),
  log: (board: string, die?: string, lines = 200) => call<{ lines: string[] }>('GET', `/api/log?board=${encodeURIComponent(board)}${die ? `&die=${encodeURIComponent(die)}` : ''}&lines=${lines}`),
  evidence: (id: string) => call<Array<{ slot: number | null, kind: string, label: string, body: string, at: string }>>('GET', `/api/scan/evidence?id=${encodeURIComponent(id)}`),
  lock: (board: string, purpose: string) => call<LockResult>('POST', '/api/lock', { board, purpose }),
  queue: (board: string, purpose: string) => call<LockResult>('POST', '/api/lock', { board, purpose, queue: 'join' }),
  unqueue: (board: string) => call('POST', '/api/unqueue', { board }),
  unlock: (board: string) => call('POST', '/api/unlock', { board }),
  steal: (board: string, reason: string) => call<LockResult>('POST', '/api/steal', { board, reason }),
  reset: (board: string) => call('POST', '/api/reset', { board }),
  fastboot: (board: string) => call('POST', '/api/fastboot', { board }),
  fastbootStatus: (board: string, die?: string) => call<FastbootStatus>('GET', `/api/fastboot/status?board=${encodeURIComponent(board)}${die ? `&die=${encodeURIComponent(die)}` : ''}`),
  fastbootCommand: (board: string, action: 'erase' | 'reboot' | 'getvar', input: { die?: string, arg?: string } = {}) => call<{ output: string }>('POST', '/api/fastboot/command', { board, action, ...input }),
  flashUpload: async (board: string, partition: string, file: File, options: { die?: string, reboot?: boolean } = {}): Promise<{ output: string }> => {
    const q = new URLSearchParams({ board, partition, filename: file.name, ...(options.die ? { die: options.die } : {}), ...(options.reboot ? { reboot: '1' } : {}) })
    const response = await fetch(appPath(`/api/flash/upload?${q.toString()}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', ...identityHeaders() },
      body: file,
    })
    const text = await response.text()
    if (!response.ok) {
      let message = text
      try { message = JSON.parse(text).error ?? text } catch {}
      throw new ApiError(response.status, message)
    }
    return JSON.parse(text) as { output: string }
  },
  bootUpload: async (board: string, file: File, options: { die?: string } = {}): Promise<{ output: string }> => {
    const q = new URLSearchParams({ board, filename: file.name, ...(options.die ? { die: options.die } : {}) })
    const response = await fetch(appPath(`/api/boot/upload?${q.toString()}`), {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream', ...identityHeaders() },
      body: file,
    })
    const text = await response.text()
    if (!response.ok) {
      let message = text
      try { message = JSON.parse(text).error ?? text } catch {}
      throw new ApiError(response.status, message)
    }
    return JSON.parse(text) as { output: string }
  },
  // Fire and forget: the console stream already shows the output, so the request does not wait for any.
  send: (board: string, die: string | undefined, text: string) => call<SendResult>('POST', '/api/send', { board, die, text, newline: true, timeoutMs: 0 }),
  scan: (slots: number[]) => call<Scan>('POST', '/api/scan', { slots, confirmed: true }),
  cancelScan: (id: string) => call('POST', '/api/scan/cancel', { id }),
  proposals: (ids: string[], decision: 'apply' | 'reject', names?: Record<string, string>) => call('POST', '/api/proposals', { ids, decision, names }),
  saveSlot: (input: { slot: number, module: string, label?: string | null, config: Record<string, string> }) => call<Slot>('POST', '/api/slots', input),
  removeSlot: (slot: number) => call('POST', '/api/slots/remove', { slot }),
  moduleSyncSettings: () => call<ModuleSyncSettings>('GET', '/api/settings/module-sync'),
  configureModuleSync: (input: { enabled: boolean, intervalMinutes?: number }) => call<ModuleSyncSettings>('POST', '/api/settings/module-sync', input),
  updates: () => call<UpdatesSummary>('GET', '/api/updates'),
  checkUpdates: (syncSources = true) => call<UpdatesSummary>('POST', '/api/updates/check', { syncSources }),
  setUpdateChannel: (channel: UpdateChannel) => call<UpdatesSummary>('POST', '/api/updates/channel', { channel }),
  ignoreUpdates: (input: { scope: 'module' | 'all-modules' | 'boardlab' | 'clear', id?: string, version?: string }) => call<UpdatesSummary>('POST', '/api/updates/ignore', input),
  upgradeBoardlab: (channel?: UpdateChannel) => call<UpgradeResult>('POST', '/api/updates/upgrade', channel ? { channel } : {}),
  previewDebugAction: (action: string, body?: Record<string, unknown>) => call<unknown>('POST', `/api/preview/debug/${action}`, body ?? {}),
  modules: () => call<{ modules: ModuleInfo[] }>('GET', '/api/modules'),
  moduleRequests: () => call<{ requests: ModuleRequest[] }>('GET', '/api/modules/requests'),
  answerModuleRequest: (id: string, answer: string) => call<ModuleRequest>('POST', '/api/modules/requests/answer', { id, answer }),
  cancelModuleRequest: (id: string) => call<ModuleRequest>('POST', '/api/modules/requests/cancel', { id }),
  module: (id: string) => call<ModuleInfo>('GET', `/api/module?id=${encodeURIComponent(id)}`),
  toggleModule: (id: string, enabled?: boolean) => call<ModuleInfo>('POST', '/api/modules/toggle', { id, enabled }),
  moduleConfig: (id: string) => call<ModuleConfigState>('GET', `/api/modules/config?id=${encodeURIComponent(id)}`),
  saveModuleConfig: (id: string, config: Record<string, unknown>) => call<ModuleConfigState>('POST', '/api/modules/config', { id, config }),
  runModuleAction: (id: string, action: string, params?: Record<string, unknown>) => call<unknown>('POST', '/api/modules/action', { id, action, params }),
  moduleSources: () => call<{ sources: ModuleSource[] }>('GET', '/api/modules/sources'),
  saveModuleSource: (input: { id?: string, name: string, url: string, token?: string | null, enabled?: boolean, insecureTls?: boolean }) => call<ModuleSource>('POST', '/api/modules/sources', input),
  removeModuleSource: (id: string) => call<{ ok: true }>('POST', '/api/modules/sources/remove', { id }),
  syncModuleSources: (id?: string) => call<unknown>('POST', '/api/modules/sources/sync', id ? { id } : {}),
  moduleMarket: (refresh = false) => call<{ modules: MarketModule[] }>('GET', `/api/modules/market${refresh ? '?refresh=1' : ''}`),
  inspectLocalModule: (path: string) => call<LocalModulePreview>('POST', '/api/modules/local/inspect', { path }),
  installModule: (input: { id?: string, sourceId?: string, version?: string, localPath?: string, mode?: 'link' | 'copy' }) => call<ModuleInfo>('POST', '/api/modules/install', input),
  uninstallModule: (id: string) => call<{ ok: true }>('POST', '/api/modules/uninstall', { id }),
  reloadModule: (id: string) => call<ModuleInfo>('POST', '/api/modules/reload', { id }),
  uploadModuleFile: (id: string, key: string, filename: string, contentBase64: string) => call<ModuleUiFileState>('POST', '/api/modules/file/upload', { id, key, filename, contentBase64 }),
  restoreModuleFile: (id: string, key: string) => call<ModuleUiFileState>('POST', '/api/modules/file/restore', { id, key }),
}
