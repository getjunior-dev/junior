/**
 * Junior vouches for a call the policy would put in front of you
 * (core/actions/policy.ts), when what it throws away is Junior's own: a
 * scratch folder under the temp dir, build junk, uncommitted work in a
 * worktree Junior made. A good junior engineer doesn't ask before clearing
 * their own scratch space; they do ask before touching yours.
 *
 * Learned from the prompts people actually got (Nov–Dec 2026, 61 shell
 * prompts, every one allowed): most were `rm -rf /tmp/…` and `git checkout --`
 * / `git reset --hard` in a task's own worktree.
 *
 * Never vouched: deleting a branch or a tag, anything on GitHub, dropping a
 * table, a command only the shell knows, a discard in a folder Junior didn't
 * make (your checkout may hold work of yours), and any path it can't read
 * from the text. Those still wait for you.
 *
 * Pure and browser-safe.
 */
import { splitCommand, unknownCommand, unwrap, type CommandPart } from './bash.js'
import { destructiveCommand } from './commands.js'

export type VouchScope = {
  /** the folder the shell starts in */
  cwd: string
  /** folders whose contents are scratch: the temp dirs */
  scratch: readonly string[]
  /** folders whose worktrees Junior made: `<workspace>/worktrees` */
  owned: readonly string[]
  /** the home folder, for `~` */
  home?: string
}

export type Vouch = { ok: true; why: string } | { ok: false }

/** Folders that only ever hold what a build or a run made. */
const JUNK = new Set(['__pycache__', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.turbo', '.parcel-cache', '.next', 'coverage'])

const NO: Vouch = { ok: false }

/** `/a/b/../c/./d` → `/a/c/d`; null for a path that isn't absolute once joined. */
export function resolvePath(p: string, from: string | null, home?: string): string | null {
  let s = p
  if (s === '~' || s.startsWith('~/')) {
    if (!home) return null
    s = home + s.slice(1)
  }
  if (!s.startsWith('/')) {
    if (!from) return null
    s = `${from}/${s}`
  }
  const out: string[] = []
  for (const seg of s.split('/')) {
    if (!seg || seg === '.') continue
    if (seg === '..') out.pop()
    else out.push(seg)
  }
  return `/${out.join('/')}`
}

/** Strictly inside one of the roots: the root itself never counts. */
const inside = (p: string, roots: readonly string[]): boolean => roots.some((r) => p.startsWith(r.endsWith('/') ? r : `${r}/`) && p.length > r.length + 1)

/** `$E`, `${E}`: what an earlier `E=/tmp/x` in the same command set it to; null when unknown. */
function expand(word: string, vars: ReadonlyMap<string, string>): string | null {
  if (!word.includes('$')) return word
  let ok = true
  const out = word.replace(/\$\{?([A-Za-z_][A-Za-z0-9_]*)\}?/g, (_, name: string) => {
    const v = vars.get(name)
    if (v === undefined) ok = false
    return v ?? ''
  })
  return ok && !out.includes('$') && !/[`*?[]/.test(out) ? out : null
}

/** The command with every heredoc body and quoted string emptied: a `(` in there opens nothing. */
const unquoted = (s: string): string =>
  s.replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\n|$)/g, '<<X').replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, "''")

/** A part that only sets variables: `E=/tmp/x`, `W=…`. */
function assignments(part: CommandPart): [string, string][] | null {
  if (!part.length || unwrap(part).length) return null
  const out: [string, string][] = []
  for (const w of part) {
    const m = /^([A-Za-z_][A-Za-z0-9_]*)=(.*)$/s.exec(w)
    if (!m) return null
    out.push([m[1], m[2]])
  }
  return out
}

/** The paths a `rm`/`rmdir` names: every word that isn't a flag. */
const rmTargets = (part: CommandPart): string[] => {
  const out: string[] = []
  let flags = true
  for (const w of part.slice(1)) {
    if (flags && w === '--') flags = false
    else if (flags && w.startsWith('-')) continue
    else out.push(w)
  }
  return out
}

/** `find a b -name x -delete` → ['a', 'b']: the folders it starts from. */
const findRoots = (part: CommandPart): string[] => {
  const out: string[] = []
  for (const w of part.slice(1)) {
    if (w.startsWith('-') || w === '(' || w === '!') break
    out.push(w)
  }
  return out
}

/** Where `git -C dir …` runs, given where the shell is; the shell's folder without `-C`. */
function gitDir(part: CommandPart, dir: string | null, vars: ReadonlyMap<string, string>, home?: string): string | null {
  const at = part.indexOf('-C')
  if (at < 0) return dir
  const raw = part[at + 1]
  const w = raw === undefined ? null : expand(raw, vars)
  return w === null ? null : resolvePath(w, dir, home)
}

/** A git subcommand that only throws away local, uncommitted work (never a branch, a tag or the remote). */
function gitDiscard(part: CommandPart): boolean {
  const words = part.filter((w, i) => !(part[i - 1] === '-C' || w === '-C' || part[i - 1] === '-c' || w === '-c'))
  const sub = words[1]
  if (sub === 'reset' || sub === 'checkout' || sub === 'restore' || sub === 'clean') return true
  return sub === 'stash' && (words[2] === 'drop' || words[2] === 'clear')
}

/**
 * Whether Junior may let this command run without asking you: every part
 * that destroys work destroys only Junior's own, and nothing in it is left to
 * the shell. `ok: false` for a command the policy wouldn't ask about at all.
 */
export function vouchCommand(command: string, scope: VouchScope): Vouch {
  const parts = splitCommand(command)
  // A subshell's `cd` ends with it: with one in the line, a `cd` leaves the folder unknown.
  const subshell = /(^|[^$<>])\(/.test(unquoted(command).replace(/\$\(/g, ''))
  const vars = new Map<string, string>()
  let dir: string | null = scope.cwd
  const whys = new Set<string>()
  for (const raw of parts) {
    const set = assignments(raw)
    if (set) {
      for (const [k, v] of set) {
        const e = expand(v, vars)
        if (e === null) vars.delete(k)
        else vars.set(k, e)
      }
      continue
    }
    const part = unwrap(raw)
    if (!part.length) continue
    if (unknownCommand(raw)) return NO
    const [cmd] = part
    if (cmd === 'cd' || cmd === 'pushd') {
      const w = part[1] === undefined ? null : expand(part[1], vars)
      dir = subshell || w === null || w === '-' ? null : resolvePath(w, dir, scope.home)
      continue
    }
    const why = destructiveCommand(part.join(' '))
    if (!why) continue
    if (cmd === 'rm' || cmd === 'rmdir' || cmd === 'find') {
      const targets = cmd === 'find' ? findRoots(part) : rmTargets(part)
      if (!targets.length) return NO
      for (const t of targets) {
        const w = expand(t, vars)
        // A glob names what the shell finds, not what the text says.
        const p = w === null || /[*?[{]/.test(w) ? null : resolvePath(w, dir, scope.home)
        if (!p) return NO
        if (inside(p, scope.scratch)) whys.add('a scratch folder under the temp dir')
        else if (cmd !== 'find' && JUNK.has(p.slice(p.lastIndexOf('/') + 1)) && p.split('/').length > 3) whys.add('build cache')
        else return NO
      }
      continue
    }
    if (cmd === 'git' && gitDiscard(part)) {
      const where = gitDir(part, dir, vars, scope.home)
      if (!where) return NO
      if (inside(where, scope.owned)) whys.add('uncommitted work in a worktree Junior made')
      else if (inside(where, scope.scratch)) whys.add('a scratch checkout under the temp dir')
      else return NO
      continue
    }
    // A branch, a tag, the remote, GitHub, a table: yours.
    return NO
  }
  if (!whys.size) return NO
  return { ok: true, why: `it only throws away ${[...whys].join(' and ')}` }
}
