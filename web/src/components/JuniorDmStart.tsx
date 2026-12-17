/**
 * Junior's DM before its first message: the new chat's home (the face in its
 * halo, the greeting, the box, the starters). The first send makes the DM
 * (`create_session` with `dm`), and from then on home shows it as a chat
 * (core/junior/dms.ts).
 */
import type { CreateStep } from '../../../shared/protocol.js'
import { draftStore, useDmDraft } from '../drafts.js'
import { usePersona } from '../junior.js'
import type { NewSession } from './ChatComposer.js'
import { NewSessionComposer } from './NewSessionComposer.js'

type Props = {
  onCreate: (draftId: string, s: NewSession, dm: true) => void
  createError: { draftId: string; message: string } | null
  createStep: { draftId: string; step: CreateStep } | null
}

export function JuniorDmStart({ onCreate, createError, createStep }: Props) {
  const persona = usePersona()
  const draft = useDmDraft()
  if (!draft) return null
  return (
    <NewSessionComposer
      key={draft.id}
      placeholder={`Message ${persona.name}…`}
      draft={draft}
      onChange={(patch) => draftStore.update(draft.id, patch)}
      onCreate={(s) => onCreate(draft.id, { ...s, title: persona.name }, true)}
      error={createError?.draftId === draft.id ? createError : null}
      step={createStep?.draftId === draft.id ? createStep.step : null}
    />
  )
}
