/**
 * Grok Build, Cursor's CLI renamed (Cursor's `agent` command is the same
 * program), as an ACP agent (`grok agent stdio`). Signs in with the user's
 * Grok login (`grok login`, kept in ~/.grok), an xAI API key (XAI_API_KEY,
 * which Grok prefers over a browser login), or a workspace's own GROK_HOME.
 */
import os from 'node:os'
import path from 'node:path'
import { makeAcpProvider } from './acp.js'

export const grok = makeAcpProvider({
  id: 'grok',
  label: 'Grok Build',
  args: ({ model }) => ['agent', ...(model ? ['--model', model] : []), 'stdio'],
  apiKeyVar: 'XAI_API_KEY',
  homeVar: 'GROK_HOME',
  defaultHome: path.join(os.homedir(), '.grok'),
  loginCommand: (dir) => `GROK_HOME=${dir} grok login`,
  signIn: 'run `grok login` in a terminal, or connect it with an xAI API key',
  accountKind: () => 'grok.com',
})
