import type { AgentColor } from '../../shared/protocol.js'

/** Claude Code's subagent colours (an agent file's `color:`), drawn from the palette's accents where one exists. */
export const AGENT_HEX: Record<AgentColor, string> = {
  red: 'var(--red)',
  blue: 'var(--blue)',
  green: 'var(--green)',
  yellow: 'var(--yellow)',
  purple: '#b48cff',
  orange: 'var(--orange)',
  pink: '#ff7ac8',
  cyan: '#4de1ff',
}
