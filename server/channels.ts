/**
 * Channels on disk (core/junior/channels.ts, .docs/v0.20.md decision 6):
 *
 *   <workspace>/channels/<slug>/channel.md   frontmatter: title, project, created, color, provider, model; body = the instructions
 *   <workspace>/channels/<slug>/files/       attached files
 *   <workspace>/channels/<slug>/notes.md     notes Junior keeps (channel_note)
 *
 * Files are the truth, like jobs and memory: the user may edit channel.md by
 * hand. The frontmatter is read strictly but tolerantly: an unknown key or a
 * bad value is listed in `errors` and the channel still loads with what is
 * usable. Every change broadcasts `channels_changed`. No delete: removing a
 * channel is the user's, by hand. Local only.
 */
import { mkdir, readdir, readFile, rename, rm, stat, writeFile, appendFile } from 'node:fs/promises'
import path from 'node:path'
import {
  appendNote,
  CHANNEL_INSTRUCTIONS_MAX,
  channelContextFor,
  channelSlug,
  channelsForDm,
  isChannelSlug,
  noteLine,
  uniqueSlug,
  type ChannelContext,
} from '../core/junior/channels.js'
import type { StoredSession } from '../core/store/types.js'
import type { Channel, ChannelFile, ProviderId } from '../shared/protocol.js'
import { isProviderId, MAX_FILES_PER_MESSAGE } from '../shared/protocol.js'
import { providerFor } from './providers/registry.js'
import { isConnected } from './workspaces.js'
import { parseFrontmatter, serializeFrontmatter, type FrontmatterValue } from './artifacts.js'
import { fileIdList, readUpload, sanitizeFileName, uploadsDir } from './attachments.js'
import { errText } from './errors.js'
import { log } from './log.js'
import type { WorkspaceRuntime } from './workspace/runtime.js'
import { broadcast } from './ws/send.js'
import { workspaceDir } from './workspaces.js'
import { track } from './telemetry.js'

export const CHANNEL_FILE_KEYS = ['title', 'project', 'created', 'color', 'provider', 'model'] as const
const KEYS = new Set<string>(CHANNEL_FILE_KEYS)

export const channelsRoot = (workspaceId: string): string => path.join(workspaceDir(workspaceId), 'channels')
export const channelDir = (workspaceId: string, slug: string): string => path.join(channelsRoot(workspaceId), slug)
export const channelFile = (workspaceId: string, slug: string): string => path.join(channelDir(workspaceId, slug), 'channel.md')
export const channelNotesFile = (workspaceId: string, slug: string): string => path.join(channelDir(workspaceId, slug), 'notes.md')
export const channelFilesDir = (workspaceId: string, slug: string): string => path.join(channelDir(workspaceId, slug), 'files')

/** What channel.md says. */
export type ChannelSpec = { title: string; project?: string; created: string; color?: string; provider?: ProviderId; model?: string; instructions: string }

/** A channel's colour: `#rrggbb`, lower case. */
const HEX = /^#[0-9a-f]{6}$/i

const str = (v: FrontmatterValue | undefined): string => (typeof v === 'string' ? v.trim() : '')
const titleCase = (slug: string) => slug.replace(/-/g, ' ').replace(/^./, (c) => c.toUpperCase())

/** channel.md → its spec, plus every reason it isn't quite right. Pure. */
export function parseChannelFile(slug: string, text: string): { spec: ChannelSpec; errors: string[] } {
  const fm = parseFrontmatter(text)
  const errors: string[] = []
  if (!fm.present) errors.push('no frontmatter: the file should start with a --- block')
  else if (!fm.ok) errors.push('frontmatter has a line that is not "key: value"')
  for (const k of Object.keys(fm.data)) if (!KEYS.has(k)) errors.push(`unknown key "${k}": allowed are ${CHANNEL_FILE_KEYS.join(', ')}`)
  if (Array.isArray(fm.data.title) || Array.isArray(fm.data.project)) errors.push('title and project are single values, not lists')
  const title = str(fm.data.title) || titleCase(slug)
  if (!str(fm.data.title)) errors.push('title is missing')
  const project = str(fm.data.project)
  const created = str(fm.data.created)
  if (created && !Number.isFinite(Date.parse(created))) errors.push(`created "${created}" is not a date`)
  const color = str(fm.data.color)
  if (color && !HEX.test(color)) errors.push(`color "${color}" is not a #rrggbb colour`)
  const provider = str(fm.data.provider)
  if (provider && !isProviderId(provider)) errors.push(`provider "${provider}" is not one Junior knows: claude, codex, gemini or grok`)
  const model = str(fm.data.model)
  return {
    spec: {
      title,
      ...(project ? { project } : {}),
      created,
      ...(color && HEX.test(color) ? { color: color.toLowerCase() } : {}),
      ...(isProviderId(provider) && provider !== 'claude' ? { provider } : {}),
      ...(model ? { model } : {}),
      instructions: fm.body.trim(),
    },
    errors,
  }
}

/** A spec → channel.md. */
export function serializeChannelFile(spec: ChannelSpec): string {
  const data: Record<string, FrontmatterValue> = { title: spec.title }
  if (spec.project) data.project = spec.project
  if (spec.created) data.created = spec.created
  if (spec.color) data.color = spec.color
  if (spec.provider && spec.provider !== 'claude') data.provider = spec.provider
  if (spec.model) data.model = spec.model
  return serializeFrontmatter(data, `\n${spec.instructions.trim()}\n`)
}

const changed = (rt: WorkspaceRuntime) => broadcast(rt, { type: 'channels_changed' })

const queues = new Map<string, Promise<unknown>>()
/** One change at a time per workspace, so two creates can't pick the same slug. */
function serial<T>(workspaceId: string, fn: () => Promise<T>): Promise<T> {
  const prev = queues.get(workspaceId) ?? Promise.resolve()
  const next = prev.then(fn, fn)
  queues.set(
    workspaceId,
    next.catch(() => {}),
  )
  return next
}

async function writeAtomic(file: string, text: string): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true })
  const tmp = `${file}.${process.pid}.tmp`
  await writeFile(tmp, text)
  await rename(tmp, file)
}

async function listFiles(dir: string): Promise<ChannelFile[]> {
  let names: string[]
  try {
    names = await readdir(dir)
  } catch {
    return []
  }
  const out: ChannelFile[] = []
  for (const name of names) {
    if (name.startsWith('.')) continue
    const p = path.join(dir, name)
    const s = await stat(p).catch(() => null)
    if (s?.isFile()) out.push({ name, path: p, bytes: s.size, addedAt: Math.round(s.mtimeMs) })
  }
  return out.sort((a, b) => a.name.localeCompare(b.name))
}

/** One channel as the app shows it, or null when there is no such folder or channel.md. */
export async function readChannel(rt: WorkspaceRuntime, slug: string): Promise<Channel | null> {
  if (!isChannelSlug(slug)) return null
  const file = channelFile(rt.meta.id, slug)
  let text: string
  try {
    text = await readFile(file, 'utf8')
  } catch {
    return null
  }
  const { spec, errors } = parseChannelFile(slug, text)
  const [files, notes] = await Promise.all([listFiles(channelFilesDir(rt.meta.id, slug)), readFile(channelNotesFile(rt.meta.id, slug), 'utf8').catch(() => '')])
  return {
    slug,
    title: spec.title,
    ...(spec.project ? { project: spec.project } : {}),
    created: spec.created,
    ...(spec.color ? { color: spec.color } : {}),
    ...(spec.provider ? { provider: spec.provider } : {}),
    ...(spec.model ? { model: spec.model } : {}),
    instructions: spec.instructions,
    files,
    notes,
    path: file,
    ...(errors.length ? { errors } : {}),
  }
}

/** Every channel, by title. A folder without a channel.md, or with a bad name, is not a channel. */
export async function listChannels(rt: WorkspaceRuntime): Promise<Channel[]> {
  let names: string[]
  try {
    names = await readdir(channelsRoot(rt.meta.id))
  } catch {
    return []
  }
  const out: Channel[] = []
  for (const n of names) {
    const ch = await readChannel(rt, n).catch(() => null)
    if (ch) out.push(ch)
  }
  return out.sort((a, b) => a.title.localeCompare(b.title))
}

async function checkProject(rt: WorkspaceRuntime, project: unknown): Promise<string | undefined> {
  if (project === undefined || project === null || project === '') return undefined
  if (typeof project !== 'string') throw new Error('project must be a project id')
  const projects = await rt.store.projects.list()
  const p = projects.find((x) => x.id === project) ?? projects.find((x) => x.name.toLowerCase() === project.trim().toLowerCase())
  if (!p) throw new Error(`no project "${project}"`)
  return p.id
}

function checkTitle(v: unknown): string {
  if (typeof v !== 'string' || !v.trim()) throw new Error('a channel needs a name')
  const t = v.replace(/\s+/g, ' ').trim()
  if (t.length > 80) throw new Error('the name is too long (80 characters at most)')
  return t
}

function checkInstructions(v: unknown): string {
  if (v === undefined || v === null) return ''
  if (typeof v !== 'string') throw new Error('instructions must be text')
  if (v.length > CHANNEL_INSTRUCTIONS_MAX) throw new Error(`the instructions are too long (${CHANNEL_INSTRUCTIONS_MAX.toLocaleString('en-US')} characters at most)`)
  return v.trim()
}

/** A colour from the form or a tool: `#rrggbb`, or '' / absent for none. */
function checkColor(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string' || !HEX.test(v.trim())) throw new Error('the colour must be #rrggbb')
  return v.trim().toLowerCase()
}

/**
 * The agent a channel runs on, from the form or a tool: '' / absent / claude =
 * Claude (kept out of the file). Another agent must be connected here.
 */
function checkProvider(rt: WorkspaceRuntime, v: unknown): ProviderId | undefined {
  if (v === undefined || v === null || v === '' || v === 'claude') return undefined
  if (!isProviderId(v)) throw new Error(`unknown agent "${String(v)}"`)
  if (!isConnected(rt.meta, v)) throw new Error(`${providerFor(v).label} isn't connected in this workspace — connect it in Settings → Providers`)
  return v
}

function checkModel(v: unknown): string | undefined {
  if (v === undefined || v === null || v === '') return undefined
  if (typeof v !== 'string' || !/^[\w.:@/[\]-]{1,120}$/.test(v.trim())) throw new Error('the model must be a model id')
  return v.trim()
}

/** The agent and model a channel's sessions run on: Claude and its default when the channel names none. */
export function channelAgent(ch: Pick<Channel, 'provider' | 'model'> | null | undefined): { provider: ProviderId; model: string | null } {
  return { provider: ch?.provider ?? 'claude', model: ch?.model ?? null }
}

/** Make a channel. `files` are upload ids, moved into the channel's files/. */
export async function createChannelOp(rt: WorkspaceRuntime, raw: unknown, now = Date.now()): Promise<Channel> {
  const r = (raw ?? {}) as Record<string, unknown>
  const title = checkTitle(r.title)
  const instructions = checkInstructions(r.instructions)
  const project = await checkProject(rt, r.project)
  const color = checkColor(r.color)
  const provider = checkProvider(rt, r.provider)
  const model = checkModel(r.model)
  const uploads = r.files === undefined || r.files === null ? [] : fileIdList(r.files, MAX_FILES_PER_MESSAGE)
  const slug = await serial(rt.meta.id, async () => {
    const taken = new Set((await readdir(channelsRoot(rt.meta.id)).catch(() => [] as string[])))
    const slug = uniqueSlug(channelSlug(title), taken)
    await mkdir(channelFilesDir(rt.meta.id, slug), { recursive: true })
    await writeAtomic(channelFile(rt.meta.id, slug), serializeChannelFile({ title, ...(project ? { project } : {}), created: new Date(now).toISOString().slice(0, 10), ...(color ? { color } : {}), ...(provider ? { provider } : {}), ...(model ? { model } : {}), instructions }))
    return slug
  })
  if (uploads.length) await claimUploads(rt, slug, uploads)
  log('info', 'channels', `created #${slug}`, { workspace: rt.meta.id })
  track('channel_created')
  changed(rt)
  return (await readChannel(rt, slug)) as Channel
}

/**
 * Change a channel's title, instructions, project, colour, agent or model.
 * Absent = unchanged; project '' or color '' = none; provider '' = Claude;
 * model '' = the agent's default. A new agent without a model drops the old
 * agent's model. Tasks already started keep the agent they started on.
 */
export async function updateChannelOp(rt: WorkspaceRuntime, slug: unknown, raw: unknown): Promise<Channel> {
  if (!isChannelSlug(slug)) throw new Error('unknown channel')
  const r = (raw ?? {}) as Record<string, unknown>
  const project = r.project === undefined ? undefined : await checkProject(rt, r.project)
  const color = r.color === undefined ? undefined : checkColor(r.color)
  const provider = r.provider === undefined ? undefined : checkProvider(rt, r.provider)
  const model = r.model === undefined ? undefined : checkModel(r.model)
  await serial(rt.meta.id, async () => {
    const file = channelFile(rt.meta.id, slug)
    const text = await readFile(file, 'utf8').catch(() => null)
    if (text === null) throw new Error(`no channel #${slug}`)
    const { spec } = parseChannelFile(slug, text)
    const nextProvider = r.provider === undefined ? spec.provider : provider
    const nextModel = r.model !== undefined ? model : nextProvider === spec.provider ? spec.model : undefined
    const next: ChannelSpec = {
      title: r.title === undefined ? spec.title : checkTitle(r.title),
      ...(r.project === undefined ? (spec.project ? { project: spec.project } : {}) : project ? { project } : {}),
      created: spec.created,
      ...(r.color === undefined ? (spec.color ? { color: spec.color } : {}) : color ? { color } : {}),
      ...(nextProvider ? { provider: nextProvider } : {}),
      ...(nextModel ? { model: nextModel } : {}),
      instructions: r.instructions === undefined ? spec.instructions : checkInstructions(r.instructions),
    }
    await writeAtomic(file, serializeChannelFile(next))
  })
  changed(rt)
  return (await readChannel(rt, slug)) as Channel
}

/** Junior's note for a channel: one dated line appended to notes.md. */
export async function channelNoteOp(rt: WorkspaceRuntime, slug: unknown, text: unknown, now = Date.now()): Promise<string> {
  if (!isChannelSlug(slug)) throw new Error('unknown channel')
  if (typeof text !== 'string') throw new Error('a note needs text')
  const ch = await readChannel(rt, slug)
  if (!ch) throw new Error(`no channel #${slug}`)
  const line = noteLine(text, now)
  await serial(rt.meta.id, async () => {
    const file = channelNotesFile(rt.meta.id, slug)
    const existing = await readFile(file, 'utf8').catch(() => '')
    if (existing) await appendFile(file, `${existing.endsWith('\n') ? '' : '\n'}${line}\n`)
    else await writeAtomic(file, appendNote('', ch.title, line))
  })
  changed(rt)
  return line
}

/** A name not yet in `dir`: `name`, else `name (2).ext`… */
async function freeFileName(dir: string, name: string): Promise<string> {
  const taken = new Set(await readdir(dir).catch(() => [] as string[]))
  if (!taken.has(name)) return name
  const ext = path.extname(name)
  const stem = name.slice(0, name.length - ext.length)
  for (let n = 2; ; n++) {
    const c = `${stem} (${n})${ext}`
    if (!taken.has(c)) return c
  }
}

/** Move pending uploads into the channel's files/. Unknown ids throw before any moves. */
async function claimUploads(rt: WorkspaceRuntime, slug: string, ids: readonly string[]): Promise<string[]> {
  const refs = []
  for (const id of ids) {
    const ref = await readUpload(rt.attachmentsDir, id)
    if (!ref) throw new Error('an attached file is no longer available: attach it again')
    refs.push(ref)
  }
  const dir = channelFilesDir(rt.meta.id, slug)
  await mkdir(dir, { recursive: true })
  const names: string[] = []
  for (const ref of refs) {
    const name = await freeFileName(dir, ref.name)
    await rename(path.join(uploadsDir(rt.attachmentsDir), ref.id, ref.name), path.join(dir, name))
    await rm(path.join(uploadsDir(rt.attachmentsDir), ref.id), { recursive: true, force: true }).catch(() => {})
    names.push(name)
  }
  return names
}

/** Add uploaded files to a channel. */
export async function addChannelFilesOp(rt: WorkspaceRuntime, slug: unknown, files: unknown): Promise<Channel> {
  if (!isChannelSlug(slug) || !(await readChannel(rt, slug))) throw new Error('unknown channel')
  const ids = fileIdList(files, MAX_FILES_PER_MESSAGE)
  if (!ids.length) throw new Error('no files to add')
  await claimUploads(rt, slug, ids)
  changed(rt)
  return (await readChannel(rt, slug)) as Channel
}

/** Take one file off a channel, by its name in files/. */
export async function removeChannelFileOp(rt: WorkspaceRuntime, slug: unknown, name: unknown): Promise<Channel> {
  if (!isChannelSlug(slug) || !(await readChannel(rt, slug))) throw new Error('unknown channel')
  if (typeof name !== 'string' || !name || sanitizeFileName(name) !== name) throw new Error('unknown file')
  const file = path.join(channelFilesDir(rt.meta.id, slug), name)
  const s = await stat(file).catch(() => null)
  if (!s?.isFile()) throw new Error('unknown file')
  await rm(file, { force: true })
  changed(rt)
  return (await readChannel(rt, slug)) as Channel
}

/** A channel as a task's prompt needs it. */
async function contextOf(rt: WorkspaceRuntime, ch: Channel): Promise<ChannelContext> {
  const project = ch.project ? (await rt.store.projects.list()).find((p) => p.id === ch.project) : undefined
  return {
    slug: ch.slug,
    title: ch.title,
    instructions: ch.instructions,
    notes: ch.notes,
    files: ch.files.map((f) => ({ name: f.name, path: f.path })),
    ...(project ? { project: { name: project.name, path: project.path } } : {}),
  }
}

/** The channel block for a session's prompt: its own channel's only. Never throws. */
export async function channelPromptFor(rt: WorkspaceRuntime, row: Pick<StoredSession, 'id' | 'channel'>): Promise<string> {
  if (!row.channel) return ''
  try {
    const ch = await readChannel(rt, row.channel)
    if (!ch) return ''
    return channelContextFor(row, [await contextOf(rt, ch)], (slug) => channelNotesFile(rt.meta.id, slug))
  } catch (err) {
    log('warn', 'channels', `could not read #${row.channel}: ${errText(err)}`, { session: row.id, workspace: rt.meta.id })
    return ''
  }
}

/** The routing block for Junior's DM. Never throws. */
export async function channelsPromptForDm(rt: WorkspaceRuntime): Promise<string> {
  try {
    return channelsForDm(await listChannels(rt))
  } catch (err) {
    log('warn', 'channels', `could not list channels: ${errText(err)}`, { workspace: rt.meta.id })
    return channelsForDm([])
  }
}

/**
 * The file a channel task reads at spawn whose edit reloads the chat on its
 * next message: channel.md only. notes.md is left out, so Junior's own
 * channel_note doesn't restart the chat it was written from.
 */
export function channelStampFiles(workspaceId: string, slug: string | undefined): string[] {
  return slug && isChannelSlug(slug) ? [channelFile(workspaceId, slug)] : []
}
