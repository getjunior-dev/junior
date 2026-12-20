/**
 * Any agent that speaks the Agent Client Protocol (ACP, agentclientprotocol.com)
 * over stdio: one subprocess per session, JSON-RPC 2.0 as newline-delimited
 * JSON. Gemini CLI (`gemini --acp`) and Grok Build (`grok agent stdio`) are
 * two definitions of this one adapter (gemini.ts, grok.ts); another ACP agent
 * is one more definition.
 *
 * Chat sessions only, as with Codex: ACP has no hook Junior could fence a
 * tool call with before the agent's own permission check, so routines, scans
 * and team workers stay on Claude (`hooks: false` keeps `requireVeto`
 * refusing them), and it can't host Junior's in-process MCP server. MCP
 * servers given as stdio or http configs are passed to the agent.
 *
 * Every permission the agent asks for goes through `SessionSpec.approve`, so
 * Junior's one policy decides it: a command is asked as `Bash`, an edit as the
 * `Edit`/`Write` it maps to (acp-events.ts).
 */
import os from 'node:os'
import path from 'node:path'
import type { ModelOption, PermissionMode } from '../../shared/protocol.js'
import { acpModels, createAcpMapper, toolCallsOfAcp, type AcpMapper, type AcpToolCall } from './acp-events.js'
import { EventQueue } from './event-queue.js'
import { requireAgentBinary } from './install.js'
import { RpcFailure, StdioRpc, type Params } from './stdio-rpc.js'
import type { AccountStatus, AgentSession, McpServers, PermissionResult, Provider, ProviderAuth, ProviderId, SpawnEnv, UserTurn } from './types.js'

/** What makes one ACP agent different from another. */
export type AcpAgentDef = {
  id: ProviderId
  label: string
  /** the arguments that start it in ACP mode over stdio, with a model when one was picked */
  args(opts: { model?: string }): string[]
  /** the env var its API key is read from */
  apiKeyVar: string
  /** the env var that moves its home (login, settings, sessions) */
  homeVar: string
  /** its home when `homeVar` is unset */
  defaultHome: string
  /** the ACP auth method that reads `apiKeyVar`, when the agent needs one picked */
  apiKeyMethod?: string
  /** the one-time interactive login into `dir` */
  loginCommand(dir: string): string
  /** what to tell the user when it isn't signed in */
  signIn: string
  /** "google", "x.ai": how the account reads in the Providers list */
  accountKind(env: SpawnEnv): string
}

const PROTOCOL_VERSION = 1
const CLIENT_INFO = { name: 'junior', title: 'Junior', version: '1' }

const isAuthError = (err: unknown) =>
  err instanceof RpcFailure ? err.code === -32000 || /auth/i.test(err.message) : err instanceof Error && /auth/i.test(err.message)

/**
 * The MCP servers ACP can be handed: stdio and http/sse configs, in ACP's
 * shape. In-process (`sdk`) servers live in Junior's process and are left out.
 */
export function acpMcpServers(servers: McpServers | undefined): unknown[] {
  const out: unknown[] = []
  for (const [name, raw] of Object.entries(servers ?? {})) {
    const c = raw as Record<string, unknown>
    const type = typeof c.type === 'string' ? c.type : 'stdio'
    if (type === 'stdio' && typeof c.command === 'string') {
      const env = Object.entries((c.env as Record<string, string> | undefined) ?? {}).map(([n, value]) => ({ name: n, value }))
      out.push({ name, command: c.command, args: Array.isArray(c.args) ? c.args.map(String) : [], env })
    } else if ((type === 'http' || type === 'sse') && typeof c.url === 'string') {
      const headers = Object.entries((c.headers as Record<string, string> | undefined) ?? {}).map(([n, value]) => ({ name: n, value }))
      out.push({ type, name, url: c.url, headers })
    }
  }
  return out
}

/** Our turn as ACP prompt blocks: text as text, images inline. */
const promptOf = (turn: UserTurn, preface?: string) => [
  ...(preface ? [{ type: 'text', text: preface }] : []),
  ...turn.content.map((b) => (b.type === 'text' ? { type: 'text', text: b.text } : { type: 'image', mimeType: b.source.media_type, data: b.source.data })),
]

/** Junior's standing instructions, sent ahead of a new session's first message: ACP has no system prompt to append to. */
const preface = (systemAppend: string | undefined) =>
  systemAppend?.trim() ? `<junior-instructions>\n${systemAppend.trim()}\n</junior-instructions>` : undefined

type PermissionOption = { optionId: string; kind?: string; name?: string }

/** The option a decision picks: allow once / always, or reject. */
function pickOption(options: PermissionOption[], r: PermissionResult): string | undefined {
  const by = (...kinds: string[]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean)?.optionId
  if (r.behavior !== 'allow') return by('reject_once', 'reject_always') ?? options.find((o) => /reject|deny|no/i.test(o.optionId))?.optionId
  if (r.updatedPermissions?.length) return by('allow_always', 'allow_once')
  return by('allow_once', 'allow_always') ?? options[0]?.optionId
}

const autoAcceptsEdits = (mode: PermissionMode | null | undefined) => mode === 'acceptEdits' || mode === 'auto' || mode === 'bypassPermissions'

type Started = { client: StdioRpc; init: Params }

/** Spawn the agent and say hello. */
async function start(def: AcpAgentDef, cwd: string, env: SpawnEnv, model?: string): Promise<Started> {
  const client = new StdioRpc(def.label, requireAgentBinary(def.id, def.label), def.args({ model }), cwd, env)
  try {
    const init = await client.request<Params>('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false },
      clientInfo: CLIENT_INFO,
    })
    return { client, init }
  } catch (err) {
    client.close()
    throw err
  }
}

/**
 * A request that may need the agent signed in first: on an auth error, pick
 * the API-key method when the key is in the env, and try once more.
 */
async function withAuth<T>(def: AcpAgentDef, s: Started, env: SpawnEnv, ask: () => Promise<T>): Promise<T> {
  try {
    return await ask()
  } catch (err) {
    if (!isAuthError(err)) throw err
    const key = (env ?? process.env)[def.apiKeyVar]
    if (!def.apiKeyMethod || !key) throw new Error(`${def.label} isn't signed in: ${def.signIn}`)
    await s.client.request('authenticate', { methodId: def.apiKeyMethod })
    try {
      return await ask()
    } catch (again) {
      if (isAuthError(again)) throw new Error(`${def.label} isn't signed in: ${def.signIn}`)
      throw again
    }
  }
}

/** A short-lived agent for one question (models, auth): a session is opened and dropped. */
async function probe<T>(def: AcpAgentDef, cwd: string, env: SpawnEnv, ask: (s: Started, session: Params) => T): Promise<T> {
  const s = await start(def, cwd, env)
  try {
    const session = await withAuth(def, s, env, () => s.client.request<Params>('session/new', { cwd, mcpServers: [] }))
    return ask(s, session)
  } finally {
    s.client.close()
  }
}

export function makeAcpProvider(def: AcpAgentDef): Provider {
  const home = (env: SpawnEnv) => env?.[def.homeVar] || process.env[def.homeVar] || def.defaultHome

  return {
    id: def.id,
    label: def.label,
    capabilities: {
      resume: true,
      interrupt: true,
      setModel: true,
      toolApproval: true,
      inProcessMcp: false,
      hooks: false,
      streamDeltas: true,
      fileCheckpoints: false,
    },
    auth: {
      apiKeyVar: def.apiKeyVar,
      env: (auth: ProviderAuth): Record<string, string> | undefined => {
        if (auth.backend === 'api-key') return auth.apiKey ? { [def.apiKeyVar]: auth.apiKey } : undefined
        if (auth.backend === 'config-dir') return { [def.homeVar]: auth.dir }
        return undefined
      },
      loginCommand: (dir) => def.loginCommand(dir),
    },
    discovery: {
      // The agent's own MCP servers live in its own config and connect inside it.
      configuredMcp: async () => ({ project: {}, local: {} }),
      transcriptDir: (env) => path.join(home(env), 'sessions'),
    },
    agentTools() {
      throw new Error(`${def.label} can't run team agents`)
    },

    openSession(input, spec): AgentSession {
      const events = new EventQueue()
      let mode = spec.permissionMode
      let model = spec.model
      let sessionId = ''
      let mapper: AcpMapper | null = null
      let client: StdioRpc | null = null
      /** while a resumed session replays its history: the page already has it */
      let replaying = false
      let turnRunning = false

      const onRequest = async (method: string, params: Params): Promise<unknown> => {
        if (method !== 'session/request_permission') throw new Error(`Junior doesn't handle ${method}`)
        const options = (Array.isArray(params.options) ? params.options : []) as PermissionOption[]
        const raw = (params.toolCall ?? {}) as AcpToolCall
        const call = mapper && raw.toolCallId ? mapper.note(raw) : raw
        const calls = toolCallsOfAcp(call)
        if (mode === 'bypassPermissions' || (call.kind === 'edit' && autoAcceptsEdits(mode))) {
          return { outcome: { outcome: 'selected', optionId: pickOption(options, { behavior: 'allow', updatedInput: {} }) } }
        }
        let decision: PermissionResult = { behavior: 'allow', updatedInput: {} }
        let always = true
        for (const c of calls.length ? calls : [{ id: call.toolCallId, name: 'Tool', input: {} }]) {
          const r = await spec.approve(c.name, c.input as Record<string, unknown>, {
            ...(call.title ? { description: call.title } : {}),
            toolUseID: c.id,
            suggestions: [{ type: 'addRules', rules: [{ toolName: c.name }], behavior: 'allow', destination: 'session' }],
          })
          if (r.behavior !== 'allow') {
            decision = r
            break
          }
          always &&= !!r.updatedPermissions?.length
        }
        if (decision.behavior === 'allow' && always) decision = { behavior: 'allow', updatedInput: {}, updatedPermissions: [{ type: 'addRules', rules: [], behavior: 'allow', destination: 'session' }] }
        const optionId = pickOption(options, decision)
        return optionId ? { outcome: { outcome: 'selected', optionId } } : { outcome: { outcome: 'cancelled' } }
      }

      void (async () => {
        const s = await start(def, spec.cwd, spec.env, model)
        client = s.client
        s.client.onRequest = onRequest
        s.client.onNotification = (method, params) => {
          if (method !== 'session/update' || !mapper || replaying) return
          for (const ev of mapper.update(params.update)) events.push(ev)
        }
        s.client.onExit = (err) => events.end(err)

        const caps = (s.init.agentCapabilities ?? {}) as { loadSession?: boolean; sessionCapabilities?: { resume?: unknown } }
        const mcpServers = acpMcpServers(spec.mcpServers)
        let res: Params | null = null
        let fresh = true
        if (spec.resume) {
          try {
            if (caps.sessionCapabilities?.resume) {
              res = await s.client.request<Params>('session/resume', { sessionId: spec.resume, cwd: spec.cwd, mcpServers })
            } else if (caps.loadSession) {
              replaying = true
              mapper = createAcpMapper(spec.resume)
              res = await s.client.request<Params>('session/load', { sessionId: spec.resume, cwd: spec.cwd, mcpServers })
            }
            if (res) {
              sessionId = spec.resume
              fresh = false
            }
          } catch {
            res = null // gone or not resumable: a new session, with Junior's instructions again
          } finally {
            replaying = false
          }
        }
        if (!res) {
          res = await withAuth(def, s, spec.env, () => s.client.request<Params>('session/new', { cwd: spec.cwd, mcpServers }))
          sessionId = String(res.sessionId)
        }
        mapper = createAcpMapper(sessionId)
        const modelState = (res.models ?? (s.init._meta as Params | undefined)?.modelState) as { currentModelId?: string } | undefined
        if (model && modelState?.currentModelId && modelState.currentModelId !== model) {
          await s.client.request('session/set_model', { sessionId, modelId: model }).catch(() => {})
        }
        events.push(mapper.started(model ?? modelState?.currentModelId))

        let first = fresh
        // One turn at a time: the next queued message waits for this one to end.
        for await (const turn of input) {
          const began = Date.now()
          turnRunning = true
          try {
            const out = await s.client.request<Params>('session/prompt', { sessionId, prompt: promptOf(turn, first ? preface(spec.systemAppend) : undefined) })
            for (const ev of mapper.finished(out, Date.now() - began)) events.push(ev)
          } catch (err) {
            if (!s.client.alive) throw err
            for (const ev of mapper.finished(null, Date.now() - began, err instanceof Error ? err.message : String(err))) events.push(ev)
          } finally {
            turnRunning = false
          }
          first = false
        }
        s.client.close()
        events.end()
      })().catch((err: unknown) => {
        client?.close()
        events.end(err instanceof Error ? err : new Error(String(err)))
      })

      return {
        [Symbol.asyncIterator]: () => events[Symbol.asyncIterator](),
        setModel: async (m) => {
          model = m
          if (client && sessionId && m) await client.request('session/set_model', { sessionId, modelId: m }).catch(() => {})
        },
        // Effort is the model's own setting in ACP agents; nothing to send per turn.
        setEffort: async () => {},
        setFastMode: async () => {},
        setPermissionMode: async (m) => {
          mode = m
        },
        commands: async () => [],
        interrupt: async () => {
          if (client && sessionId && turnRunning) client.notify('session/cancel', { sessionId })
        },
        stopTask: async () => {},
        backgroundTask: async () => {},
      }
    },

    run() {
      throw new Error(`${def.label} can't run headless prompts: it has no tool-call veto`)
    },

    async mcpStatus() {
      return []
    },

    async models({ cwd, env }): Promise<ModelOption[]> {
      // Grok Build lists its models at initialize; Gemini only once a session is open.
      const s = await start(def, cwd, env)
      try {
        const fromInit = acpModels((s.init._meta as Params | undefined)?.modelState)
        if (fromInit.length) return fromInit
        const session = await withAuth(def, s, env, () => s.client.request<Params>('session/new', { cwd, mcpServers: [] }))
        return acpModels(session.models)
      } finally {
        s.client.close()
      }
    },

    async commands() {
      return []
    },

    async checkAuth(env) {
      try {
        await probe(def, os.homedir(), env, () => true)
        return { ok: true }
      } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) }
      }
    },

    async account(env): Promise<AccountStatus> {
      const auth = await this.checkAuth(env)
      if (!auth.ok) return { ok: false, error: auth.error, limits: [] }
      const key = (env ?? process.env)[def.apiKeyVar]
      return { ok: true, account: { kind: key ? 'apiKey' : def.accountKind(env) }, limits: [] }
    },
  }
}
