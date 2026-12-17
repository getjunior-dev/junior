/**
 * The sessions Needs you points at (core/junior/needs.ts: held, or with sends
 * or a plan waiting on you), as the team sidebar last read them. Shared so an
 * Inbox item's "Task: <state>" (ThreadCards ItemTaskLink) says what the
 * sidebar says. Empty where no sidebar has read Junior's day yet (the classic
 * layout, a phone): a task then reads its own state.
 */
import { useSyncExternalStore } from 'react'

const EMPTY: ReadonlySet<string> = new Set()
let current: ReadonlySet<string> = EMPTY
const subs = new Set<() => void>()

export function setNeeding(next: ReadonlySet<string>): void {
  if (next.size === current.size && [...next].every((id) => current.has(id))) return
  current = next
  for (const fn of subs) fn()
}

export function useNeeding(): ReadonlySet<string> {
  return useSyncExternalStore(
    (fn) => {
      subs.add(fn)
      return () => subs.delete(fn)
    },
    () => current,
  )
}
