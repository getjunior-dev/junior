/**
 * Gemini CLI as an ACP agent (`gemini --acp`). Signs in with the user's Google
 * login (`~/.gemini`), a Gemini API key (GEMINI_API_KEY, picked as ACP's
 * `gemini-api-key` method), or a workspace's own home (GEMINI_CLI_HOME).
 */
import os from 'node:os'
import path from 'node:path'
import { makeAcpProvider } from './acp.js'

export const gemini = makeAcpProvider({
  id: 'gemini',
  label: 'Gemini',
  args: ({ model }) => ['--acp', ...(model ? ['--model', model] : [])],
  apiKeyVar: 'GEMINI_API_KEY',
  homeVar: 'GEMINI_CLI_HOME',
  defaultHome: path.join(os.homedir(), '.gemini'),
  apiKeyMethod: 'gemini-api-key',
  loginCommand: (dir) => `GEMINI_CLI_HOME=${dir} gemini`,
  signIn: 'run `gemini` once in a terminal and log in with Google, or connect it with an API key',
  accountKind: () => 'google',
})
