/**
 * The agent a session runs on, as a mark drawn in lucide's grammar (24px box,
 * 2px round strokes, currentColor) so it sits beside the rest of the icon set.
 * Not the vendors' logos: a starburst for Claude, a prompt in a hexagon for
 * Codex, a four-point spark for Gemini, a slashed ring for Grok Build.
 */
import type { ProviderId } from '../../../shared/protocol.js'

export const PROVIDER_LABEL: Record<ProviderId, string> = {
  claude: 'Claude',
  codex: 'Codex',
  gemini: 'Gemini',
  grok: 'Grok Build',
}

/** Whose models each agent runs, for the channel form's groups. */
export const PROVIDER_VENDOR: Record<ProviderId, string> = {
  claude: 'Anthropic',
  codex: 'OpenAI · ChatGPT',
  gemini: 'Google',
  grok: 'xAI · Cursor',
}

const RAYS = [0, 45, 90, 135, 180, 225, 270, 315]

export function ProviderIcon({ provider, size = 16 }: { provider: ProviderId; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {provider === 'claude' ? (
        RAYS.map((deg, i) => <line key={deg} x1="12" y1={i % 2 ? 8.5 : 7.5} x2="12" y2={i % 2 ? 4 : 2.5} transform={`rotate(${deg} 12 12)`} />)
      ) : provider === 'gemini' ? (
        <path d="M12 2.5c.6 5 4.5 8.9 9.5 9.5-5 .6-8.9 4.5-9.5 9.5-.6-5-4.5-8.9-9.5-9.5 5-.6 8.9-4.5 9.5-9.5z" />
      ) : provider === 'grok' ? (
        <>
          <circle cx="12" cy="12" r="8" />
          <path d="M5 19 19 5" />
        </>
      ) : (
        <>
          <path d="M12 2.5 20.5 7.25v9.5L12 21.5 3.5 16.75v-9.5z" />
          <path d="m8.5 10 2.5 2-2.5 2" />
          <path d="M13 14.5h3" />
        </>
      )}
    </svg>
  )
}
