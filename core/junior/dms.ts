/**
 * Junior's DM: the user's one long-running chat with Junior. A DM is an
 * ordinary session with `kind: 'dm'`; there is one. Rows from when there were
 * chat agents may still carry an `agent` (that agent's DM): those are not
 * Junior's, and read as plain chats.
 *
 * Pure and browser-safe: the server finds the DM to reuse, the web finds the
 * one to show.
 */

/**
 * Where a DM compacts. A DM never ends and re-reads its whole history on
 * every turn, so history is cost; left alone, Claude Code waits until ~967K
 * on a 1M window.
 */
export const DM_COMPACT_WINDOW = 200_000

/** Is this row Junior's DM? An old agent DM (it names an agent) is not. */
export const isJuniorDm = (r: { kind?: string | null; agent?: string | null }): boolean => r.kind === 'dm' && !r.agent

/** Junior's DM, if it has one yet. */
export function findDm<T extends { kind?: string | null; agent?: string | null }>(rows: Iterable<T>): T | undefined {
  for (const r of rows) if (isJuniorDm(r)) return r
  return undefined
}
