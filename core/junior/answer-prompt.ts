/**
 * Junior answers a thread that waits on you: a permission prompt, a plan to
 * approve, a question. Junior sits between you and the threads it started, so
 * "allow it" or "approve the plan" said to Junior is said to the thread.
 *
 * Who decides:
 *   on your word   you told Junior in its chat: it may allow, deny, approve or
 *                  send back a plan, and answer a question
 *   on its own     a thread's report woke Junior and you said nothing: it may
 *                  only answer a question, and only from what you already
 *                  decided (its memory, a pin, this chat). A permission and a
 *                  plan stay yours: a report can't grant either.
 *
 * Commands Junior can vouch for never reach you at all (core/actions/vouch.ts).
 *
 * Pure and browser-safe.
 */
import type { PermissionBehavior, QuestionAnswers } from '../../shared/protocol.js'

export type PromptAnswer = 'allow' | 'deny' | 'answer'

export type WaitingPrompt = { toolName: string; input: Record<string, unknown> }

export type AnswerVerdict = { ok: true; behavior: PermissionBehavior; answers?: QuestionAnswers } | { ok: false; why: string }

type Question = { question: string; options: string[]; multiSelect: boolean }

/** The questions an AskUserQuestion carries, with their option labels. */
export function questionsOf(input: Record<string, unknown>): Question[] {
  const qs = Array.isArray(input.questions) ? (input.questions as Record<string, unknown>[]) : []
  return qs
    .filter((q) => q && typeof q.question === 'string')
    .map((q) => ({
      question: q.question as string,
      options: Array.isArray(q.options) ? (q.options as { label?: unknown }[]).map((o) => (typeof o?.label === 'string' ? o.label : '')).filter(Boolean) : [],
      multiSelect: q.multiSelect === true,
    }))
}

/** What kind of wait it is, as Junior names it to you. */
export function promptKind(p: WaitingPrompt): 'question' | 'plan' | 'permission' {
  if (p.toolName === 'AskUserQuestion') return 'question'
  if (p.toolName === 'ExitPlanMode') return 'plan'
  return 'permission'
}

/**
 * Whether Junior may give this answer, and as what. `onItsOwn`: Junior is
 * answering a thread's report, not something you said.
 */
export function judgeAnswer(p: WaitingPrompt, answer: PromptAnswer, answers: QuestionAnswers | undefined, onItsOwn: boolean): AnswerVerdict {
  const kind = promptKind(p)
  if (kind === 'question') {
    if (answer === 'allow') return { ok: false, why: 'This is a question: answer it (answer, with answers) or skip it (deny).' }
    if (answer === 'deny') {
      return onItsOwn ? { ok: false, why: "Only the user skips a thread's question. Ask them, with the answer you recommend." } : { ok: true, behavior: 'deny' }
    }
    const qs = questionsOf(p.input)
    const picked = checkAnswers(qs, answers ?? {})
    if (typeof picked === 'string') return { ok: false, why: picked }
    return { ok: true, behavior: 'allow', answers: picked }
  }
  if (answer === 'answer') return { ok: false, why: `This is a ${kind === 'plan' ? 'plan' : 'permission prompt'}, not a question: use allow or deny.` }
  if (onItsOwn) {
    return {
      ok: false,
      why:
        kind === 'plan'
          ? 'A plan is the user\'s to approve, like a PR. Tell them in one line what it does and what you recommend.'
          : "A permission is the user's to grant: a thread's report can't. Tell them in one line what it asks and what you recommend.",
    }
  }
  return { ok: true, behavior: answer }
}

/**
 * Every question answered, with one of its own labels (or the user's own
 * words, as "Other" takes); keyed by the question's exact text. A
 * multi-select answer joins its labels with ", ", as the card does.
 */
function checkAnswers(qs: Question[], given: QuestionAnswers): QuestionAnswers | string {
  if (!qs.length) return 'The question has nothing to answer.'
  const out: QuestionAnswers = {}
  for (const q of qs) {
    const a = given[q.question]?.trim()
    if (!a) return `No answer for "${q.question}". Answer every question, keyed by its exact text.`
    out[q.question] = a
  }
  const extra = Object.keys(given).filter((k) => !qs.some((q) => q.question === k))
  if (extra.length) return `No question reads "${extra[0]}". Key each answer by the question's exact text.`
  return out
}

/** What a thread is waiting on, as Junior reads it before answering: the command, the plan, the questions and their options. */
export function waitingDetail(p: WaitingPrompt & { description?: string }): Record<string, unknown> {
  const kind = promptKind(p)
  if (kind === 'question') return { kind, questions: questionsOf(p.input).map((q) => ({ question: q.question, options: q.options, ...(q.multiSelect ? { multiSelect: true } : {}) })) }
  if (kind === 'plan') {
    const plan = typeof p.input.plan === 'string' ? p.input.plan : ''
    return { kind, plan: plan.length > 6000 ? `${plan.slice(0, 6000)}…` : plan }
  }
  const command = typeof p.input.command === 'string' ? p.input.command : null
  return {
    kind,
    tool: p.toolName,
    ...(p.description ? { why: p.description } : {}),
    ...(command !== null ? { command: command.length > 2000 ? `${command.slice(0, 2000)}…` : command } : { input: p.input }),
  }
}
