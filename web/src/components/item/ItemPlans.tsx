import type { Link } from '../../../../shared/protocol.js'

/**
 * The side panel's plans: Plan artifacts linked to the item (team runs, now
 * retired, left one each). The sessions themselves are listed in the Sessions tab.
 */
export function ItemPlans({ links, onNavigate }: {
  links: Link[]
  onNavigate: (hash: string) => void
}) {
  const plans = links.filter((l) => l.fromKind === 'artifact' && l.role === 'plan')
  if (!plans.length) return null
  return (
    <>
      <div className="secLabel mute">Plans</div>
      {plans.map((l, i) => (
        <button key={l.fromId} type="button" className="line planLine" onClick={() => onNavigate(`/artifact/${l.fromId}`)}>
          <span className="dash">—</span>
          <span>Plan{plans.length > 1 ? ` ${i + 1}` : ''}</span>
        </button>
      ))}
    </>
  )
}
