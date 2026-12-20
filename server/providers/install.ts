/**
 * Where each agent's own program lives, and how Junior installs one.
 *
 * Claude ships inside Junior (the Agent SDK bundles Claude Code). Every other
 * agent is a separate program the user installs from Settings → Providers:
 * npm packages go into Junior's own folder (`<JUNIOR_HOME>/agents`, never a
 * global install), an agent with its own installer runs that installer.
 * Junior.app starts under launchd with a short PATH, so a program is looked
 * for in Junior's folder first, then where its installer puts it, then on PATH.
 */
import { spawn, spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import type { AgentInstall, ProviderId } from '../../shared/protocol.js'
import { JUNIOR_DIR } from '../state.js'

/** Junior's own folder for agents it installs: an npm prefix. */
export const agentsDir = (): string => path.join(JUNIOR_DIR, 'agents')

type InstallSpec = {
  /** the program's name */
  bin: string
  /**
   * Other names the same program goes by, each checked by its `--version`
   * before it is used: Cursor's CLI (`agent`, `cursor-agent`) is Grok Build now.
   */
  aliases?: { names: string[]; paths: string[]; versionMatch: RegExp }
  /** places its own installer puts it, beside Junior's folder and PATH */
  knownPaths: string[]
  /** how Junior installs it: an npm package into agentsDir, or its own install script */
  via: { npm: string } | { script: string }
  /** where to read more, shown beside the Install button */
  docs: string
}

const home = os.homedir()

const SPECS: Partial<Record<ProviderId, InstallSpec>> = {
  codex: {
    bin: 'codex',
    knownPaths: ['/opt/homebrew/bin/codex', '/usr/local/bin/codex'],
    via: { npm: '@openai/codex' },
    docs: 'https://developers.openai.com/codex/cli',
  },
  gemini: {
    bin: 'gemini',
    knownPaths: ['/opt/homebrew/bin/gemini', '/usr/local/bin/gemini'],
    via: { npm: '@google/gemini-cli' },
    docs: 'https://geminicli.com',
  },
  // Grok Build is Cursor's CLI renamed: Cursor's installer puts the same
  // program in ~/.local/bin as `agent`, so either install is found.
  grok: {
    bin: 'grok',
    knownPaths: [path.join(home, '.grok', 'bin', 'grok')],
    aliases: {
      names: ['cursor-agent', 'agent'],
      paths: [path.join(home, '.local', 'bin', 'cursor-agent'), path.join(home, '.local', 'bin', 'agent'), path.join(home, '.grok', 'bin', 'agent')],
      versionMatch: /^grok \d/m,
    },
    via: { script: 'curl -fsSL https://x.ai/cli/install.sh | bash' },
    docs: 'https://x.ai/cli',
  },
}

/** Is `bin` on PATH? Its full path, or null. */
function onPath(bin: string): string | null {
  const r = spawnSync('/usr/bin/which', [bin], { encoding: 'utf8' })
  const p = r.status === 0 ? r.stdout.trim() : ''
  return p || null
}

const verified = new Map<string, boolean>()
/** Is the program at `p` really the one `match` names? Asked once per path. */
function isVersion(p: string, match: RegExp): boolean {
  let ok = verified.get(p)
  if (ok === undefined) {
    const r = spawnSync(p, ['--version'], { encoding: 'utf8', timeout: 5000 })
    ok = r.status === 0 && match.test(r.stdout)
    verified.set(p, ok)
  }
  return ok
}

/**
 * The program to spawn for `id`: Junior's own copy, else where its installer
 * puts it, else PATH. null = not installed. Claude is always there (bundled).
 */
export function agentBinary(id: ProviderId): string | null {
  const spec = SPECS[id]
  if (!spec) return null
  const own = path.join(agentsDir(), 'node_modules', '.bin', spec.bin)
  for (const p of [own, ...spec.knownPaths]) if (existsSync(p)) return p
  const found = onPath(spec.bin)
  if (found || !spec.aliases) return found
  const { names, paths, versionMatch } = spec.aliases
  for (const p of [...paths.filter((x) => existsSync(x)), ...names.map(onPath).filter((x): x is string => !!x)]) if (isVersion(p, versionMatch)) return p
  return null
}

/** The program for `id`, or an error saying how to install it. */
export function requireAgentBinary(id: ProviderId, label: string): string {
  const bin = agentBinary(id)
  if (!bin) throw new Error(`${label} isn't installed on this Mac: install it in Settings → Providers`)
  return bin
}

/** What Settings → Providers shows for `id`: installed or not, where, and how it would be installed. */
export function installStatus(id: ProviderId): AgentInstall {
  if (id === 'claude') return { installed: true, bundled: true }
  const spec = SPECS[id]
  if (!spec) return { installed: false }
  const bin = agentBinary(id)
  const command = 'npm' in spec.via ? `npm install --prefix ${agentsDir()} ${spec.via.npm}` : spec.via.script
  return { installed: !!bin, ...(bin ? { path: bin } : {}), command, docs: spec.docs }
}

const running = new Map<ProviderId, Promise<AgentInstall>>()

/**
 * Install `id`'s program. One install per agent at a time; a second call
 * joins the first. Resolves to the new status, or rejects with the tail of
 * the installer's output.
 */
export function installAgent(id: ProviderId): Promise<AgentInstall> {
  const spec = SPECS[id]
  if (!spec) return Promise.reject(new Error(`${id} has nothing to install`))
  const inFlight = running.get(id)
  if (inFlight) return inFlight
  const run = (async () => {
    await mkdir(agentsDir(), { recursive: true })
    const [cmd, args] =
      'npm' in spec.via
        ? ['npm', ['install', '--no-fund', '--no-audit', '--prefix', agentsDir(), `${spec.via.npm}@latest`]]
        : ['/bin/bash', ['-lc', spec.via.script]]
    await new Promise<void>((resolve, reject) => {
      const p = spawn(cmd as string, args as string[], { cwd: agentsDir(), env: process.env, stdio: ['ignore', 'pipe', 'pipe'] })
      let out = ''
      const keep = (d: Buffer) => (out = (out + d.toString()).slice(-4000))
      p.stdout.on('data', keep)
      p.stderr.on('data', keep)
      p.on('error', reject)
      p.on('exit', (code) => (code === 0 ? resolve() : reject(new Error(`install failed (${code}): ${out.trim().split('\n').slice(-3).join(' ')}`))))
    })
    const status = installStatus(id)
    if (!status.installed) throw new Error(`the installer finished but ${spec.bin} wasn't found`)
    return status
  })().finally(() => running.delete(id))
  running.set(id, run)
  return run
}
