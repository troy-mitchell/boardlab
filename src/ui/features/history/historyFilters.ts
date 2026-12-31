/** Filters for the history page: record type, board (all boards of a grouped action or scan), person, failures, search terms. */
import type { HistoryEntry } from './historyModel.ts'

export interface HistoryFilters {
  query: string
  kind: HistoryEntry['kind'] | ''
  board: string
  actor: string
  failed: boolean
}

export const emptyHistoryFilters: HistoryFilters = { query: '', kind: '', board: '', actor: '', failed: false }

/** Same actor whatever session or origin the holder came from (`user:alex@host~opaque` → `user:alex`). */
function actorKey(key: string): string {
  return key.replace(/@[^@]*~[^@]*$/, '')
}

export function historyBoards(entry: HistoryEntry): string[] {
  return entry.relatedBoards ?? (entry.board ? [entry.board] : [])
}

export function filterHistory(entries: HistoryEntry[], filters: HistoryFilters): HistoryEntry[] {
  const terms = filters.query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  return entries.filter(entry =>
    (!filters.kind || entry.kind === filters.kind)
    && (!filters.board || historyBoards(entry).includes(filters.board))
    && (!filters.actor || actorKey(entry.actorKey) === actorKey(filters.actor))
    && (!filters.failed || entry.hasFailure)
    && terms.every(term => entry.searchText.includes(term)),
  )
}
