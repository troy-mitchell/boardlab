/** Which workbench frontends the settings page offers, and which of them is the one showing this page. */
import type { ModuleInfo } from '../../../shared/types.ts'

export interface Frontend {
  id: string
  name: string
  builtin: boolean
  /** 1: a page of its own, opened by a redirect; 2: overrides parts of this page. */
  version?: 1 | 2
  /** Version 2: the entry module and style sheets, relative to the workbench root. */
  entry?: string
  styles?: string[]
}

export interface FrontendChoice extends Frontend {
  /** This frontend is showing the page now. */
  current: boolean
  /** The row offers 切换: it is not in use, or a later visit would open another frontend. */
  switchable: boolean
  /** This browser saved this frontend in 设置 → 工作台外观. */
  saved: boolean
  /** Shown under the name: the id when two frontends share a name, else where the frontend comes from. */
  detail: string
}

/**
 * This page is SimpleUI, the frontend boardd bundles and `GET /api/frontends` lists as the only builtin entry, either
 * on its own or with the version 2 frontend `active` overriding parts of it. `saved` is the choice this browser
 * keeps and `defaultId` the default of boardd; the next visit without `?frontend` opens `saved` while it is listed,
 * else the default. Returns the rows to offer, or null when there is nothing to choose: the list has not loaded,
 * could not be read, or holds no frontend besides this one.
 */
export function frontendChoices(
  list: Frontend[] | null,
  active: string | null = null,
  saved: string | null = null,
  defaultId: string | null = null,
): FrontendChoice[] | null {
  if (!list || !list.some(frontend => !frontend.builtin)) return null
  const inUse = active && list.some(frontend => frontend.id === active) ? active : null
  const builtin = list.find(frontend => frontend.builtin)
  const next = saved !== null && list.some(frontend => frontend.id === saved)
    ? saved
    : defaultId !== null && list.some(frontend => frontend.id === defaultId)
      ? defaultId
      : builtin?.id ?? null
  const names = new Map<string, number>()
  for (const frontend of list) names.set(frontend.name, (names.get(frontend.name) ?? 0) + 1)
  return list.map(frontend => {
    const current = inUse ? frontend.id === inUse : frontend.builtin
    const repeated = (names.get(frontend.name) ?? 0) > 1
    return {
      ...frontend,
      current,
      switchable: !current || frontend.id !== next,
      saved: saved !== null && frontend.id === saved,
      detail: repeated ? (frontend.id || 'simple-ui') : frontend.builtin ? 'BoardLab 自带' : '由模块提供',
    }
  })
}

/** Changes whenever an installed module could add or remove a frontend, so the list is read again only then. */
export function frontendsKey(modules: ModuleInfo[]): string {
  return modules
    .filter(mod => mod.manifest.ui?.frontend)
    .map(mod => `${mod.manifest.id}:${mod.enabled ? 1 : 0}:${mod.manifest.version}`)
    .join(',')
}
