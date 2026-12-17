import type { EffortLevel } from './session.js'

/** What an agent may do. Compiled to tool rules at spawn, never a prompt-only promise. */
export type AgentCan = 'read' | 'edit' | 'run' | 'web' | 'browser'
export const AGENT_CANS: AgentCan[] = ['read', 'edit', 'run', 'web', 'browser']

/** Claude Code's own agent colours. */
export const AGENT_COLORS = ['red', 'blue', 'green', 'yellow', 'purple', 'orange', 'pink', 'cyan'] as const
export type AgentColor = (typeof AGENT_COLORS)[number]

/**
 * Where a library file stands against what junior ships: untouched, edited,
 * edited while a newer default shipped, or the user's own.
 */
export type LibraryStatus = 'default' | 'edited' | 'update' | 'yours'

// Skills and agents (server/library.ts): every Claude Code skill and subagent a
// session can see: the workspace's own (a local plugin, `junior:<name>`), the
// user's (~/.claude), each project's (.claude/), and installed plugins' (read-only).

export type LibraryKind = 'skill' | 'agent'
export type LibrarySource = 'workspace' | 'personal' | 'project' | 'plugin'

export type LibraryEntry = {
  kind: LibraryKind
  /** what Claude calls it: `/name` or the subagent type; `junior:name` / `plugin:name` when namespaced */
  name: string
  /** the folder (skill) or file stem (agent) */
  slug: string
  description: string
  source: LibrarySource
  /** where it comes from, said plainly: Personal, a project's name, a plugin's name, the workspace */
  scope: string
  /** SKILL.md, or the agent's .md */
  path: string
  /** false for plugins: the plugin manager rewrites their files */
  editable: boolean
  /** agents: frontmatter extras */
  model?: string
  color?: string
  tools?: string
  /** skills: how many files sit beside SKILL.md */
  files?: number
}

/** A place a new skill or agent can be made: 'workspace', 'personal', or 'project:<folder>'. */
export type LibraryTarget = { id: string; label: string; dir: string }

export type LibraryListResponse =
  | { ok: true; entries: LibraryEntry[]; targets: LibraryTarget[] }
  | { ok: false; error: string }

/** One file of a skill or agent. `files` lists a skill folder's files relative to it. */
export type LibraryFileResponse =
  | { ok: true; path: string; text: string; editable: boolean; binary: boolean; files: string[]; dir: string }
  | { ok: false; error: string }
