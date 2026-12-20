/**
 * Junior's DM: the user's one long-running chat with Junior. A DM is an
 * ordinary session with `kind: 'dm'`; there is one. Rows from when there were
 * chat agents may still carry an `agent` (that agent's DM): those are not
 * Junior's, and read as plain chats.
 *
 * A channel has a chat of its own the same way (like Claude Duet's channels):
 * `kind: 'dm'` with the channel's slug, one per channel. It coordinates like
 * the DM, with the channel's instructions, files and notes loaded.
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

type DmRow = { kind?: string | null; agent?: string | null; channel?: string | null }

/** Is this row Junior's DM? An old agent DM (it names an agent) is not, nor a channel's chat. */
export const isJuniorDm = (r: DmRow): boolean => r.kind === 'dm' && !r.agent && !r.channel

/** Is this row a channel's chat? */
export const isChannelChat = (r: DmRow): boolean => r.kind === 'dm' && !r.agent && !!r.channel

/** Junior's DM or a channel's chat: a chat that coordinates, whose threads report back to it. */
export const isCoordinator = (r: DmRow): boolean => isJuniorDm(r) || isChannelChat(r)

/** Junior's DM, if it has one yet. */
export function findDm<T extends DmRow>(rows: Iterable<T>): T | undefined {
  for (const r of rows) if (isJuniorDm(r)) return r
  return undefined
}

/** A channel's chat, if it has one yet. */
export function findChannelChat<T extends DmRow>(rows: Iterable<T>, slug: string): T | undefined {
  for (const r of rows) if (isChannelChat(r) && r.channel === slug) return r
  return undefined
}
