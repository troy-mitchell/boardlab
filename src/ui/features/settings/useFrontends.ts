/** The workbench frontends 设置 → 工作台外观 offers, read again whenever a module could add or remove one. */
import { useEffect, useState } from 'react'
import { api, frontendChoice, workbenchRoot } from '../../api.ts'
import { useShell } from '../../app/context.ts'
import { frontendChoices, frontendsKey, type Frontend, type FrontendChoice } from './frontends.ts'

export interface FrontendOption extends FrontendChoice {
  /** The address that opens the workbench with this frontend: the root, without `?frontend`, keeping the hash. */
  href: string
}

/** Saves `id` as the frontend this browser opens; the row's link then opens the root without `?frontend`. */
export function chooseFrontend(id: string): void {
  frontendChoice.set(id)
}

/** Forgets this browser's choice, so boardd's default applies again. */
export function forgetFrontend(): void {
  frontendChoice.clear()
}

/** The frontends to offer, the one in use marked `current`; null while there is nothing to choose. */
export function useFrontends(): FrontendOption[] | null {
  const { modules, frontend: active } = useShell()
  const key = frontendsKey(modules)
  const [catalog, setCatalog] = useState<{ frontends: Frontend[], default: string | null } | null>(null)

  useEffect(() => {
    let running = true
    // A failed read leaves the last list in place; with none, there is nothing to offer and the section stays hidden.
    void api.frontends().then(
      result => { if (running) setCatalog({ frontends: result.frontends, default: result.default ?? null }) },
      () => {},
    )
    return () => { running = false }
  }, [key])

  const choices = frontendChoices(catalog?.frontends ?? null, active ?? null, frontendChoice.get(), catalog?.default ?? null)
  if (!choices) return null
  const href = `${workbenchRoot()}${location.hash}`
  return choices.map(choice => ({ ...choice, href }))
}
