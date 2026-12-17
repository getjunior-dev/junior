/**
 * A task's own controls (a "task" is a thread in code, .docs/v0.20.md):
 *
 * - Pin: one flag on the session, kept by the server per workspace
 *   (`set_pinned`), so every window and the phone see the same Pinned list. A
 *   pin never lapses; only you take it off.
 * - Mark done / Reopen: Done is the one task state you set (`set_done`); a new
 *   message reopens it on its own.
 * - Open on the side / Open in a tab: the row's menu, where the sidebar gives them.
 */
import { Check, PanelRight, Pin, PinOff, RotateCcw, SquareArrowOutUpRight } from 'lucide-react'
import type { ReactElement } from 'react'
import { useSessions } from '../hooks.js'
import { store } from '../store.js'
import { CtxMenu, CtxMenuContent, CtxMenuItem, CtxMenuSeparator, CtxMenuTrigger } from '../ui/Menu.js'

export function setThreadPinned(sessionId: string, pinned: boolean): void {
  store.send({ type: 'set_pinned', sessionId, pinned })
}

/** Mark a task done, or reopen it. */
export function setThreadDone(sessionId: string, done: boolean): void {
  store.send({ type: 'set_done', sessionId, done })
}

const words = (pinned: boolean) => (pinned ? 'Unpin from the sidebar' : 'Pin to the sidebar')

/** The pin icon: pins the thread; filled while pinned, and a click unpins it. */
export function PinThreadButton({ id, pinned, size = 15, className }: { id: string; pinned: boolean; size?: number; className?: string }) {
  return (
    <button
      type="button"
      className={`iconBtn pinThread${pinned ? ' on' : ''}${className ? ` ${className}` : ''}`}
      title={words(pinned)}
      aria-label={words(pinned)}
      aria-pressed={pinned}
      onClick={(e) => {
        e.stopPropagation()
        setThreadPinned(id, !pinned)
      }}
    >
      <Pin size={size} aria-hidden="true" />
    </button>
  )
}

/**
 * Mark done, or Reopen once it is done. `labelled` shows the words beside the
 * icon (a desktop header); without it the icon carries a tooltip (a phone, the sheet).
 */
export function MarkDoneButton({ id, done, size = 15, className, labelled = false }: { id: string; done: boolean; size?: number; className?: string; labelled?: boolean }) {
  const label = done ? 'Reopen' : 'Mark done'
  const tip = done ? 'Reopen this task' : 'Mark this task done'
  return (
    <button
      type="button"
      className={`iconBtn markDone${done ? ' on' : ''}${labelled ? ' labelled' : ''}${className ? ` ${className}` : ''}`}
      title={tip}
      aria-label={tip}
      onClick={(e) => {
        e.stopPropagation()
        setThreadDone(id, !done)
      }}
    >
      {done ? <RotateCcw size={size} aria-hidden="true" /> : <Check size={size} aria-hidden="true" />}
      {labelled && <span>{label}</span>}
    </button>
  )
}

/**
 * A task's row, with its menu on right-click (a long press on a phone): open
 * it on the side or in a tab (when the place offers them), mark it done or
 * reopen it, pin or unpin it.
 */
export function ThreadPinMenu({
  id,
  pinned,
  onSide,
  onTab,
  children,
}: {
  id: string
  pinned: boolean
  /** open beside Junior's chat */
  onSide?: () => void
  /** open full size, as a tab */
  onTab?: () => void
  children: ReactElement
}) {
  const sessions = useSessions()
  const done = !!sessions.find((s) => s.id === id)?.doneAt
  return (
    <CtxMenu>
      <CtxMenuTrigger asChild>{children}</CtxMenuTrigger>
      <CtxMenuContent>
        {onSide && (
          <CtxMenuItem onSelect={onSide}>
            <PanelRight size={14} aria-hidden="true" />
            Open on the side
          </CtxMenuItem>
        )}
        {onTab && (
          <CtxMenuItem onSelect={onTab}>
            <SquareArrowOutUpRight size={14} aria-hidden="true" />
            Open in a tab
          </CtxMenuItem>
        )}
        {(onSide || onTab) && <CtxMenuSeparator />}
        <CtxMenuItem onSelect={() => setThreadDone(id, !done)}>
          {done ? <RotateCcw size={14} aria-hidden="true" /> : <Check size={14} aria-hidden="true" />}
          {done ? 'Reopen' : 'Mark done'}
        </CtxMenuItem>
        <CtxMenuItem onSelect={() => setThreadPinned(id, !pinned)}>
          {pinned ? <PinOff size={14} aria-hidden="true" /> : <Pin size={14} aria-hidden="true" />}
          {words(pinned)}
        </CtxMenuItem>
      </CtxMenuContent>
    </CtxMenu>
  )
}
