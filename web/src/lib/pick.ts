import type { SessionMeta } from '../../../shared/api.ts'

// The session preselected at page open; ties on `last` go to the session listed first.
export const newest = (sessions: readonly SessionMeta[], skip: ReadonlySet<string> = new Set()): string | null => {
  let best: SessionMeta | null = null
  for (const s of sessions) if (!skip.has(s.id) && (best === null || s.last > best.last)) best = s
  return best?.id ?? null
}

// `drop`: ids a stream reported unknown, gone even if the last /sessions still listed them.
export const prune = (pick: readonly string[], sessions: readonly SessionMeta[], drop: readonly string[] = []): string[] => {
  const gone = new Set(drop)
  const known = new Set(sessions.map((s) => s.id))
  return [...new Set(pick)].filter((id) => known.has(id) && !gone.has(id))
}

// Mirrors SESSION_RE in scripts/discovery.ts, which pulls in node:fs and so stays out of the web bundle.
const SESSION_RE = /^[0-9a-f-]{36}$/

// The wanted pick read back from storage; null (anything malformed) restores like nothing stored.
export const storedPick = (v: unknown): string[] | null =>
  Array.isArray(v) && v.every((id) => typeof id === 'string' && SESSION_RE.test(id)) ? [...new Set<string>(v)] : null

// What the tab shows for the wanted pick. `fallback`: the newest session frozen when nothing is stored or a
// non-empty wanted pick first pruned to nothing, so the view does not jump as `last` moves; null computes it now.
export const effective = (wanted: readonly string[] | null, sessions: readonly SessionMeta[], gone: readonly string[], fallback: string | null): string[] => {
  if (wanted?.length === 0) return []
  const shown = wanted === null ? [] : prune(wanted, sessions, gone)
  if (shown.length) return shown
  const id = fallback ?? newest(sessions, new Set(gone))
  return id === null ? [] : [id]
}

// `gone` maps an id reported unknown to when it was reported. A list requested after that and listing the id
// means it came back (a restore from the trash); a list requested earlier may predate the report.
export const revive = (gone: ReadonlyMap<string, number>, sessions: readonly SessionMeta[], listedAt: number): ReadonlyMap<string, number> => {
  const back = sessions.filter((s) => (gone.get(s.id) ?? listedAt) < listedAt)
  if (!back.length) return gone
  const left = new Map(gone)
  for (const s of back) left.delete(s.id)
  return left
}

export const samePick = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i])

export const toggle = (pick: readonly string[], id: string): string[] => (pick.includes(id) ? pick.filter((x) => x !== id) : [...pick, id])

// Ids `sessions` does not hold are skipped: this tab has not listed them, so no filter hid them.
export const filteredOut = (pick: readonly string[], sessions: readonly SessionMeta[], listed: readonly SessionMeta[]): string[] => {
  const known = new Set(sessions.map((s) => s.id))
  const shown = new Set(listed.map((s) => s.id))
  return pick.filter((id) => known.has(id) && !shown.has(id))
}

// Starts from `wanted` so stored ids this tab does not list survive; null (nothing stored) starts from `shown`.
export const unpicked = (wanted: readonly string[] | null, shown: readonly string[], ids: readonly string[]): string[] =>
  (wanted ?? shown).filter((id) => !ids.includes(id))
