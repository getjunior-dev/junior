/**
 * One agent subprocess as a JSON-RPC 2.0 peer: newline-delimited JSON over
 * stdio. ACP agents (Gemini CLI, Grok Build) speak it. Requests from the agent
 * are always answered, since an unanswered one hangs its turn, so a handler
 * that throws replies with an error instead.
 */
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import type { SpawnEnv } from './types.js'

export type Params = Record<string, unknown>
type RpcError = { code?: number; message?: string; data?: unknown }

/** A JSON-RPC error as an Error, keeping the agent's code and data. */
export class RpcFailure extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message)
  }
}

export class StdioRpc {
  private proc: ChildProcessWithoutNullStreams
  private nextId = 1
  private pending = new Map<number, { resolve: (r: unknown) => void; reject: (e: Error) => void }>()
  private buf = ''
  private stderr = ''
  private exited = false
  onNotification: (method: string, params: Params) => void = () => {}
  onRequest: (method: string, params: Params) => Promise<unknown> = async (method) => {
    throw new Error(`unhandled request ${method}`)
  }
  onExit: (err: Error | null) => void = () => {}

  constructor(
    readonly label: string,
    command: string,
    args: string[],
    cwd: string,
    env: SpawnEnv,
  ) {
    this.proc = spawn(command, args, { cwd, env: env ?? process.env, stdio: ['pipe', 'pipe', 'pipe'] })
    this.proc.stdout.setEncoding('utf8')
    this.proc.stdout.on('data', (chunk: string) => this.read(chunk))
    this.proc.stderr.setEncoding('utf8')
    // Kept only to explain an early exit.
    this.proc.stderr.on('data', (chunk: string) => (this.stderr = (this.stderr + chunk).slice(-4000)))
    this.proc.stdin.on('error', () => {})
    this.proc.on('error', (err) => this.exit(err))
    this.proc.on('exit', (code, signal) =>
      this.exit(code === 0 || signal === 'SIGTERM' ? null : new Error(`${label} exited (${signal ?? code})${this.lastLog()}`)),
    )
  }

  private lastLog(): string {
    const line = this.stderr.trim().split('\n').at(-1)
    return line ? `: ${line}` : ''
  }

  private exit(err: Error | null) {
    if (this.exited) return
    this.exited = true
    const reason = err ?? new Error(`${this.label} closed`)
    for (const p of this.pending.values()) p.reject(reason)
    this.pending.clear()
    this.onExit(err)
  }

  private send(msg: Params) {
    if (!this.exited) this.proc.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', ...msg })}\n`)
  }

  private read(chunk: string) {
    this.buf += chunk
    let nl: number
    while ((nl = this.buf.indexOf('\n')) >= 0) {
      const line = this.buf.slice(0, nl).trim()
      this.buf = this.buf.slice(nl + 1)
      if (!line) continue
      let msg: { id?: number | string; method?: string; params?: Params; result?: unknown; error?: RpcError }
      try {
        msg = JSON.parse(line)
      } catch {
        continue
      }
      if (msg.method && msg.id != null) void this.answer(msg.id, msg.method, msg.params ?? {})
      else if (msg.method) this.onNotification(msg.method, msg.params ?? {})
      else if (typeof msg.id === 'number') {
        const p = this.pending.get(msg.id)
        if (!p) continue
        this.pending.delete(msg.id)
        if (msg.error) {
          const data = typeof msg.error.data === 'string' ? `: ${msg.error.data}` : ''
          p.reject(new RpcFailure(`${msg.error.message ?? `${this.label} error ${msg.error.code}`}${data}`, msg.error.code, msg.error.data))
        } else p.resolve(msg.result)
      }
    }
  }

  private async answer(id: number | string, method: string, params: Params) {
    try {
      this.send({ id, result: (await this.onRequest(method, params)) ?? null })
    } catch (err) {
      this.send({ id, error: { code: -32601, message: err instanceof Error ? err.message : String(err) } })
    }
  }

  request<T = Params>(method: string, params: unknown): Promise<T> {
    if (this.exited) return Promise.reject(new Error(`${this.label} is not running`))
    const id = this.nextId++
    return new Promise<T>((resolve, reject) => {
      this.pending.set(id, { resolve: resolve as (r: unknown) => void, reject })
      this.send({ id, method, params })
    })
  }

  notify(method: string, params: unknown) {
    this.send({ method, params })
  }

  get alive(): boolean {
    return !this.exited
  }

  close() {
    if (!this.exited) this.proc.kill('SIGTERM')
  }
}
