import { addChannelFilesOp, createChannelOp, listChannels, readChannel, removeChannelFileOp, updateChannelOp } from '../channels.js'
import { errText } from '../errors.js'
import { readJsonBody } from './http-util.js'
import type { ScopedCtx } from './ctx.js'

/**
 * Channels (server/channels.ts), the user's side. Every answer is { ok, … }.
 *   GET  /api/channels                        every channel
 *   POST /api/channels                        make one {title, instructions?, project?, color?, files?: upload ids}
 *   GET  /api/channels/<slug>                 one
 *   POST /api/channels/<slug>                 change one {title?, instructions?, project?, color?}
 *   POST /api/channels/<slug>/files           add files {files: upload ids}
 *   POST /api/channels/<slug>/files/remove    take one off {name}
 * No delete: a channel goes by hand, from the workspace's channels/ folder.
 */
export async function channelRoutes({ req, url, json, rt }: ScopedCtx): Promise<boolean> {
  if (!url.pathname.startsWith('/api/channels')) return false
  if (url.pathname === '/api/channels' && req.method === 'GET') {
    try {
      json(200, { ok: true, channels: await listChannels(rt) })
    } catch (err) {
      json(500, { ok: false, error: errText(err) })
    }
    return true
  }
  if (url.pathname === '/api/channels' && req.method === 'POST') {
    try {
      json(200, { ok: true, channel: await createChannelOp(rt, await readJsonBody(req)) })
    } catch (err) {
      json(400, { ok: false, error: errText(err) })
    }
    return true
  }
  const m = /^\/api\/channels\/([^/]+)(\/files(?:\/remove)?)?$/.exec(url.pathname)
  if (!m) return false
  const slug = decodeURIComponent(m[1])
  const sub = m[2]
  if (!sub && req.method === 'GET') {
    const ch = await readChannel(rt, slug).catch(() => null)
    json(ch ? 200 : 404, ch ? { ok: true, channel: ch } : { ok: false, error: `no channel #${slug}` })
    return true
  }
  if (req.method !== 'POST') return false
  try {
    const body = ((await readJsonBody(req)) ?? {}) as Record<string, unknown>
    const channel =
      sub === '/files' ? await addChannelFilesOp(rt, slug, body.files) : sub === '/files/remove' ? await removeChannelFileOp(rt, slug, body.name) : await updateChannelOp(rt, slug, body)
    json(200, { ok: true, channel })
  } catch (err) {
    json(400, { ok: false, error: errText(err) })
  }
  return true
}
