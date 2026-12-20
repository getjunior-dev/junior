/**
 * Channels on the client (server/channels.ts, /api/channels): the sidebar's
 * Channels section, the channel page and the channel dialog read one shared
 * list. Loaded when something that shows it mounts, refetched on
 * `channels_changed`.
 */
import { useEffect, useState } from 'react'
import type { Channel, ChannelResponse, ChannelsResponse, ProviderId } from '../../shared/protocol.js'
import { store } from './store.js'

export type ChannelsState = { channels: Channel[] | null; error: string | null }

let state: ChannelsState = { channels: null, error: null }
const subs = new Set<(s: ChannelsState) => void>()
let off: (() => void) | null = null
let timer: ReturnType<typeof setTimeout> | undefined

const emit = (next: ChannelsState) => {
  state = next
  for (const fn of subs) fn(state)
}

async function load(): Promise<void> {
  try {
    const body = (await (await fetch('/api/channels')).json()) as ChannelsResponse
    if (body.ok) emit({ channels: body.channels, error: null })
    else emit({ ...state, error: body.error })
  } catch (err) {
    if (!state.channels) emit({ ...state, error: String(err) })
  }
}

/** Every channel, by title; null until the first load. */
export function useChannels(): ChannelsState {
  const [s, setS] = useState<ChannelsState>(state)
  useEffect(() => {
    subs.add(setS)
    setS(state)
    if (!off) {
      off = store.onChannelsChanged(() => {
        clearTimeout(timer)
        timer = setTimeout(() => void load(), 120)
      })
      void load()
    }
    return () => {
      subs.delete(setS)
      if (!subs.size && off) {
        off()
        off = null
        clearTimeout(timer)
      }
    }
  }, [])
  return s
}

export type ChannelAnswer = { ok: true; channel: Channel } | { ok: false; error: string }

async function post(url: string, body: unknown): Promise<ChannelAnswer> {
  try {
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const b = (await res.json()) as ChannelResponse
    if (!b.ok) return { ok: false, error: b.error }
    // patch now; the `channels_changed` that follows refetches the whole list
    if (state.channels) {
      const rest = state.channels.filter((c) => c.slug !== b.channel.slug)
      emit({ ...state, channels: [...rest, b.channel].sort((x, y) => x.title.localeCompare(y.title)) })
    }
    return { ok: true, channel: b.channel }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}

const at = (slug: string) => `/api/channels/${encodeURIComponent(slug)}`

/** Make a channel. `files` are upload ids from POST /api/uploads. */
export const createChannel = (c: { title: string; instructions: string; project?: string; color?: string; files?: string[]; provider?: ProviderId; model?: string }) => post('/api/channels', c)
/** A channel's colour, once the list is in; undefined when it has none. */
export function useChannelColor(slug: string | undefined | null): string | undefined {
  const { channels } = useChannels()
  return slug ? channels?.find((c) => c.slug === slug)?.color : undefined
}

/** Change a channel's name, instructions, project, colour ('' = none), or its agent and model ('' = Claude / the default). */
export const updateChannel = (slug: string, c: { title?: string; instructions?: string; project?: string; color?: string; provider?: ProviderId; model?: string }) => post(at(slug), c)
/** Add uploaded files to a channel. */
export const addChannelFiles = (slug: string, files: string[]) => post(`${at(slug)}/files`, { files })
/** Take one file off a channel. */
export const removeChannelFile = (slug: string, name: string) => post(`${at(slug)}/files/remove`, { name })

/** Upload one file (POST /api/uploads): its upload id, or why not. */
export async function uploadFile(file: File): Promise<{ ok: true; id: string } | { ok: false; error: string }> {
  try {
    const res = await fetch(`/api/uploads?name=${encodeURIComponent(file.name || 'file')}`, {
      method: 'POST',
      headers: { 'content-type': 'application/octet-stream' },
      body: file,
    })
    const b = (await res.json()) as { ok: true; file: { id: string } } | { ok: false; error: string }
    return b.ok ? { ok: true, id: b.file.id } : { ok: false, error: b.error }
  } catch (err) {
    return { ok: false, error: String(err) }
  }
}

/** The message Junior's DM gets from "Continue in chat": finish setting the channel up. */
export function channelSetupBrief(c: { slug: string; title: string }): string {
  return [
    `I made the #${c.slug} channel ("${c.title}"). Help me finish setting it up.`,
    'Read its instructions and files (list_channels), tell me in one line what you take it to be for,',
    'then ask in one message what is still missing (sharper instructions, a repo, routines to run there), with a suggested answer for each.',
  ].join(' ')
}
