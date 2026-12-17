import path from 'node:path'
import type { DispatchPreviewResponse, LibraryFileResponse, LibraryListResponse } from '../../shared/protocol.js'
import { createLibraryEntry, libraryTargets, listLibrary, locate as locateLibrary, readLibraryFile, removeLibraryItem, writeLibraryFile } from '../library.js'
import { JUNIOR_DIR } from '../state.js'
import { libraryRootsFor, reloadLibraryEverywhere } from '../session/changes.js'
import { readJsonBody } from './http-util.js'
import { openInEditor } from '../artifacts-ops.js'
import { errText } from '../errors.js'
import { dispatchPreviewOp } from '../dispatch-preview.js'
import type { ScopedCtx } from './ctx.js'

export async function libraryRoutes({ req, url, json, rt }: ScopedCtx): Promise<boolean> {
  // Skills and agents (server/library.ts): list, read, write, create, delete, then reload everywhere.
  if (url.pathname.startsWith('/api/library')) {
    const route = `${req.method} ${url.pathname}`
    try {
      const roots = await libraryRootsFor(rt)
      if (route === 'GET /api/library') {
        const kind = url.searchParams.get('kind')
        if (kind !== 'skill' && kind !== 'agent') throw new Error('need ?kind=skill or ?kind=agent')
        const body: LibraryListResponse = { ok: true, entries: await listLibrary(kind, roots), targets: libraryTargets(roots) }
        json(200, body)
      } else if (route === 'GET /api/library/file') {
        const body: LibraryFileResponse = { ok: true, ...(await readLibraryFile(url.searchParams.get('path'), roots)) }
        json(200, body)
      } else if (route === 'PUT /api/library/file') {
        const b = ((await readJsonBody(req, 1_000_000)) ?? {}) as { path?: unknown; text?: unknown }
        const loc = await writeLibraryFile(b.path, b.text, roots)
        reloadLibraryEverywhere(rt)
        const body: LibraryFileResponse = { ok: true, ...(await readLibraryFile(loc.file, roots)) }
        json(200, body)
      } else if (route === 'POST /api/library') {
        const made = await createLibraryEntry(await readJsonBody(req), roots)
        reloadLibraryEverywhere(rt)
        json(200, { ok: true, path: made.path })
      } else if (route === 'DELETE /api/library') {
        await removeLibraryItem(url.searchParams.get('path'), roots, path.join(JUNIOR_DIR, 'trash'), {
          fileOnly: url.searchParams.get('file') === '1',
        })
        reloadLibraryEverywhere(rt)
        json(200, { ok: true })
      } else if (route === 'POST /api/library/open') {
        const b = ((await readJsonBody(req)) ?? {}) as { path?: unknown }
        const loc = locateLibrary(b.path, roots)
        await openInEditor(loc.kind === 'skill' ? loc.item : path.dirname(loc.item))
        json(200, { ok: true })
      } else json(404, { ok: false, error: 'not found' })
    } catch (err) {
      json(400, { ok: false, error: errText(err) })
    }
    return true
  }
  if (url.pathname === '/api/dispatch/preview' && req.method === 'GET') {
    let body: DispatchPreviewResponse
    try {
      body = { ok: true, preview: await dispatchPreviewOp(rt, url.searchParams.get('itemId') ?? '') }
    } catch (err) {
      body = { ok: false, error: errText(err) }
    }
    json(body.ok ? 200 : 400, body)
    return true
  }
  return false
}
