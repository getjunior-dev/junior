/**
 * Channels (.docs/v0.20.md decision 6, core/junior/channels.ts): a standing
 * context Junior works in, with its own instructions, files, optional project
 * and the tasks filed in it. Files are the truth:
 * `<workspace>/channels/<slug>/{channel.md, files/, notes.md}`.
 */
import type { ProviderId } from './workspace.js'

export type ChannelFile = {
  /** the file's name in `files/` */
  name: string
  /** absolute path on this machine */
  path: string
  bytes: number
  /** mtime, epoch ms */
  addedAt: number
}

export type Channel = {
  slug: string
  title: string
  /** the project its tasks run in; absent = the workspace default */
  project?: string
  /** when it was made, ISO date */
  created: string
  /** its colour, `#rrggbb`: the # and Junior's face in its chat; absent = none */
  color?: string
  /**
   * The agent its chat and every task and thread in it run on; absent =
   * Claude. Routine runs stay on Claude (they need Junior's tools and the
   * tool-call fence).
   */
  provider?: ProviderId
  /** that agent's model; absent = the agent's own default */
  model?: string
  /** the markdown body of channel.md */
  instructions: string
  files: ChannelFile[]
  /** notes.md as written, '' when there is none */
  notes: string
  /** absolute path of channel.md */
  path: string
  /** what is wrong with channel.md, when something is; the channel still loads */
  errors?: string[]
}

export type ChannelsResponse = { ok: true; channels: Channel[] } | { ok: false; error: string }
export type ChannelResponse = { ok: true; channel: Channel } | { ok: false; error: string }

/** POST /api/channels: make one. `files` are upload ids (POST /api/uploads). */
export type NewChannelRequest = { title: string; instructions?: string; project?: string; files?: string[]; provider?: ProviderId; model?: string }
/** POST /api/channels/<slug>: change one. Absent = unchanged; project '' = none; provider '' = Claude; model '' = the agent's default. */
export type ChannelEditRequest = { title?: string; instructions?: string; project?: string; provider?: ProviderId | ''; model?: string }
