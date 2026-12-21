/**
 * Junior.app's update prompt, a small card in the top-right corner: a new
 * release is downloaded and waiting. Update
 * now restarts the app onto it; Not now (or Escape) puts it off for a day, and
 * Junior → Restart to Update brings it back sooner. The main process decides
 * when it shows (desktop/src/updater.ts); every page in every window shows the
 * same one, and putting it away in one puts it away in all.
 *
 * Outside Junior.app, or in an older one, this draws nothing.
 */
import * as Dialog from '@radix-ui/react-dialog'
import { useEffect, useState } from 'react'
import { ChevronDown, ChevronUp } from 'lucide-react'
import { desktopUpdate, useDesktopUpdate, useDesktopUpdateReady } from '../desktop.js'
import { usePersona } from '../junior.js'
import { JuniorFace } from './JuniorFace.js'

export function UpdatePrompt() {
  const update = useDesktopUpdate()
  const persona = usePersona()
  const [restarting, setRestarting] = useState(false)

  // A new prompt (another version, or the same one back) starts clean.
  useEffect(() => setRestarting(false), [update])

  if (!update || !desktopUpdate) return null
  const bridge = desktopUpdate

  return (
    <Dialog.Root open modal={false} onOpenChange={(o) => !o && !restarting && bridge.later()}>
      <Dialog.Portal>
        <Dialog.Content
          className="uiDialog updToast"
          aria-describedby="upd-sub"
          // A small card in the corner: it never takes the focus from what you're typing,
          // and a click elsewhere leaves it be. Escape or Not now puts it away.
          onOpenAutoFocus={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
        >
          <div className="utHead">
            <JuniorFace shape={persona.shape} colour={persona.colour} size={28} mood={restarting ? 'working' : 'hello'} decorative />
            <div className="utText">
              <Dialog.Title asChild>
                <h3 className="utTitle">Junior v{update.version} is ready</h3>
              </Dialog.Title>
              <p id="upd-sub" className="utSub">
                Restarts in a few seconds. Sessions and routines keep running.
              </p>
            </div>
          </div>
          {update.notes.length > 0 && (
            <ul className="utNotes">
              {update.notes.slice(0, 3).map((n, i) => (
                <li key={i}>{n}</li>
              ))}
            </ul>
          )}
          <div className="row">
            <span className="utVer">
              v{update.current} → v{update.version}
            </span>
            <Dialog.Close asChild>
              <button type="button" className="cancel" disabled={restarting}>
                Not now
              </button>
            </Dialog.Close>
            <button
              type="button"
              className="go"
              disabled={restarting}
              onClick={() => {
                setRestarting(true)
                bridge.install()
              }}
            >
              {restarting ? 'Restarting…' : 'Update now'}
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const CARD_COLLAPSED = 'junior.updateCard.collapsed'

/**
 * The sidebar's update card: once the prompt is put off, the release stays
 * here until it's installed. Collapsed, it is one small line; the choice is kept.
 */
export function UpdateCard() {
  const ready = useDesktopUpdateReady()
  const prompt = useDesktopUpdate()
  const [collapsed, setCollapsed] = useState(() => localStorage.getItem(CARD_COLLAPSED) === '1')
  const [restarting, setRestarting] = useState(false)

  useEffect(() => setRestarting(false), [ready])

  // While the corner prompt is up, it says it; the card waits for Not now.
  if (!ready || prompt || !desktopUpdate) return null
  const bridge = desktopUpdate
  const toggle = (c: boolean) => {
    setCollapsed(c)
    localStorage.setItem(CARD_COLLAPSED, c ? '1' : '0')
  }

  if (collapsed) {
    return (
      <button type="button" className="updCard min" title={`Junior v${ready.version} is ready`} onClick={() => toggle(false)}>
        <span className="ucDot" aria-hidden />
        <span className="ucMin">Update ready</span>
        <span className="ucVer">v{ready.version}</span>
        <ChevronUp size={14} aria-hidden />
      </button>
    )
  }

  return (
    <div className="updCard" role="status">
      <div className="ucHead">
        <span className="ucDot" aria-hidden />
        <span className="ucTitle">Junior v{ready.version} is ready</span>
        <button type="button" className="ucFold" aria-label="Collapse" title="Collapse" onClick={() => toggle(true)}>
          <ChevronDown size={14} aria-hidden />
        </button>
      </div>
      <p className="ucSub">Restarts in a few seconds. Sessions and routines keep running.</p>
      <div className="ucRow">
        <button
          type="button"
          className="ucGo"
          disabled={restarting}
          onClick={() => {
            setRestarting(true)
            bridge.install()
          }}
        >
          {restarting ? 'Restarting…' : 'Update now'}
        </button>
        {bridge.show && (
          <button type="button" className="ucMore" onClick={() => bridge.show?.()}>
            What’s new
          </button>
        )}
      </div>
    </div>
  )
}
