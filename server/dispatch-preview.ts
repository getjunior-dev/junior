import { type DispatchPreview, type Mention, mentionToken } from '../shared/protocol.js'
import { readDispatchTemplate, renderTemplate } from './briefs.js'
import { branchFromTitle } from '../shared/branch.js'
import type { WorkspaceRuntime } from './workspace/runtime.js'
import { projectFor } from './settings-ops.js'
import { currentBrief } from './brief-run.js'
import { checkoutList, mainCheckout } from './session/checkouts.js'

/** What a dispatched session opens with: the kind's template, the item, and the brief as a mention. */
export async function dispatchPreviewOp(rt: WorkspaceRuntime, itemId: string): Promise<DispatchPreview> {
  const scored = rt.inboxCache?.items.find((i) => i.id === itemId)
  const item = scored ?? (await rt.store.items.get(itemId))
  if (!item) throw new Error('no such work item')
  const [project, brief, latest, tpl] = await Promise.all([
    projectFor(rt, item),
    currentBrief(rt, item.id),
    rt.store.briefs.latestForItem(item.id),
    readDispatchTemplate(rt.dispatchDir, item.kind),
  ])
  const mentions: Mention[] = [{ kind: 'item', ref: item.id, label: item.title }]
  if (brief) mentions.push({ kind: 'artifact', ref: brief.artifact.id, label: brief.artifact.title })
  // No description here: the @item: mention below attaches the work item itself,
  // and the agent can read its description via get_work_item rather than duplicating it.
  const body = renderTemplate(tpl, {
    kind: item.kind,
    title: item.title,
    url: item.url || undefined,
    reason: scored?.rankWhy,
    note: latest?.note ?? undefined,
    brief: !!brief,
    source: item.source !== 'manual',
  })
  // The item's screenshots are attached by the server when the draft is sent
  // (they never ride in localStorage), so the text says they are coming.
  const shots = item.images?.length ?? 0
  const note = shots ? `\n\n${shots} screenshot${shots === 1 ? '' : 's'} from this item ${shots === 1 ? 'is' : 'are'} attached to this message.` : ''
  // The mention tokens must appear in the text. The composer attaches only what the text names.
  const text = `${body}${note}\n\n${mentions.map(mentionToken).join(' ')}`
  // What the draft offers, never picks: a branch for a new worktree, and the item's own worktree if it has one.
  const main = mainCheckout(rt, project?.id)
  const existing = checkoutList(rt).find((c) => c.itemId === item.id && c.kind === 'worktree' && c.state === 'active')
  return {
    title: item.title.slice(0, 80),
    cwd: project?.path ?? null,
    text,
    mentions,
    branch: main?.branch ? branchFromTitle(item.title) || null : null,
    checkoutId: existing?.id ?? null,
  }
}
