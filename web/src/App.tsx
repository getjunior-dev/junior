import { useState, useMemo, useEffect, useLayoutEffect, useRef, useCallback, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useLogUnread } from './juniorLog.js'
import type { TerminalSummary, WorkflowAgent, WorkflowRun } from '../../shared/protocol.js'
import { CommandPalette } from './components/CommandPalette.js'
import { focusedItemId } from './selection.js'
import { useSessionChanges } from './useSessionChanges.js'
import { ChangePage } from './components/ChangePage.js'
import { useChanges, changesStore } from './changesStore.js'
import { checkoutOf, branchSlug } from './checkouts.js'
import { GoneCheckoutBar } from './components/GoneCheckoutBar.js'
import { Composer } from './components/Composer.js'
import { BrowserPane } from './components/BrowserPane.js'
import { useBrowserOpen, useWindowNarrower } from './browser.js'
import { PanelCollapseContext, NewTerminalMenu } from './components/ContextPanel.js'
import { needsYouText, useInboxTabs, useInboxViews, resolveView } from './inboxTabs.js'
import { HelpOverlay } from './components/HelpOverlay.js'
import { FrictionCapture } from './components/FrictionCapture.js'
import { InboxPage } from './components/InboxPage.js'
import { JuniorPage } from './components/JuniorPage.js'
import { usePersona, useRailMood } from './junior.js'
import { ItemPage } from './components/ItemPage.js'
import { NewSessionComposer } from './components/NewSessionComposer.js'
import { type RailSection, Rail } from './components/Rail.js'
import { SettingsPage } from './components/SettingsPage.js'
import { UsagePage } from './components/UsagePage.js'
import { type SystemTab, SystemModal } from './components/SystemModal.js'
import { type BandOwner, type OpenTab, TabBand } from './components/TabBand.js'
import { useDrafts, draftStore, draftTitle } from './drafts.js'
import { threadRename } from './threadRename.js'
import { TerminalPage } from './components/TerminalPage.js'
import { SystemIcons, TOP_BAND_SLOT, TopBar } from './components/TopBar.js'
import { UpdateBar } from './components/UpdateBar.js'
import { desktopTabs, isDesktop } from './desktop.js'
import { Transcript } from './components/Transcript.js'
import { AgentHeader, AgentBrief, AgentOutcome, AgentDock, AgentComposer } from './components/Agents.js'
import { spawnerOf } from './agents.js'
import { ShellDock } from './components/Shells.js'
import { WorkflowDock } from './components/ultracode/WorkflowDock.js'
import { WorkflowSide } from './components/ultracode/WorkflowSide.js'
import { WorkflowAgentView } from './components/ultracode/WorkflowAgentView.js'
import { JobsPage } from './components/JobsPage.js'
import { JobFormPage } from './components/JobFormPage.js'
import { JobPage } from './components/JobPage.js'
import { ArtifactsPage } from './components/ArtifactsPage.js'
import { usePendingActions } from './actions.js'
import { ArtifactPage } from './components/ArtifactPage.js'
import { DefaultProjectGate } from './components/DefaultProjectGate.js'
import { useOnboardingSkipped } from './onboarding.js'
import { type WorkspaceModalMode, WorkspaceModal } from './components/WorkspaceModal.js'
import { useConn, useSessions, useTerminals, useCheckouts, useHashRoute, useEvents, usePaging, useWorkspaces, useBuild, useUpdatePending, useWorkspaceId, useOnboarded } from './hooks.js'
import { useInbox, inboxStore } from './inboxStore.js'
import { useArtifacts, artifactStore } from './artifactStore.js'
import { noteSettingsTab, noteReturnHash, closeSettings, openSettings } from './settings.js'
import { store } from './store.js'
import { usePanelWidth } from './panelWidth.js'
import { useIsMobile } from './useMobile.js'
import { useOpenTabs, useLastRoutes, projectColor } from './tabs.js'
import { AppPanel } from './app/AppPanel.js'
import { ChatHeader } from './app/ChatHeader.js'
import { JUNIOR_TAB, MOBILE_SHEETS, PLACE_ICON, PLACE_LABEL, SHEET_LABEL, draftRoute, isDocKey, placeOfKey, routeOfKey, sectionOf, tabKeyOf } from './app/tabs.js'
import { useDispatchers } from './app/useDispatchers.js'
import { useDocumentTabs } from './app/useDocumentTabs.js'
import { useGlobalHotkeys } from './app/useGlobalHotkeys.js'
import { useNewSessionFlow } from './app/useNewSessionFlow.js'
import { useSessionActions } from './app/useSessionActions.js'
import { useSessionAgents } from './app/useSessionAgents.js'
import { useWorkflowRail } from './app/useWorkflows.js'
import { isWorking } from './sessionModes.js'
import { useTerminalActions } from './app/useTerminalActions.js'
import { JuniorDmStart } from './components/JuniorDmStart.js'
import { ChatSide } from './components/ChatSide.js'
import { chatSide, useChatSide } from './chatSide.js'
import { composerDrafts } from './composerDrafts.js'
import { UpdatePrompt } from './components/UpdatePrompt.js'
import { FIRST_RUN_STEPS, FirstRun } from './components/FirstRun.js'
import { useAccount } from './account.js'
import { pendingSteps, useToured } from './firstRun.js'
import { findChannelChat, findDm } from '../../core/junior/dms.js'
import { juniorThreads } from '../../core/junior/threads.js'
import { TeamRail, TeamSidebar, type SidebarPlace } from './components/TeamSidebar.js'
import { ThreadSheet } from './components/ThreadSheet.js'
import { ThreadOpenContext } from './components/ThreadCards.js'
import { JuniorNeedsDock } from './components/JuniorNeedsDock.js'
import { JuniorAgentPage } from './components/JuniorAgentPage.js'
import { JuniorSide } from './components/JuniorSide.js'
import { PullRequestsPage } from './components/PullRequestsPage.js'
import { toggleSidebar, useLayout, useSidebarCollapsed } from './layout.js'
import { needsYouCount } from '../../core/work/needs-you.js'
import { ChannelDialog } from './components/ChannelDialog.js'
import { ChannelChatSide, ChannelIntro, ChannelPage } from './components/ChannelPage.js'
import { FaceColour } from './components/JuniorFace.js'
import { channelSetupBrief, useChannelColor } from './channels.js'
import type { Channel } from '../../shared/protocol.js'
import { pingActive } from './telemetry.js'

/** A work item that is a pull request: its tab lights PRs in the sidebar, not the Inbox. */
const PR_REASONS = new Set(['your-pr', 'review-requested'])
/** The band's menu reads a thread's own state; the sidebar adds what the day's needs point at. */
const NO_NEEDS: ReadonlySet<string> = new Set()

/** A place's tab: its own name and mark. */
function placeTab(key: string): OpenTab | null {
  const place = placeOfKey(key)
  return place ? { key, kind: 'place', title: PLACE_LABEL[place], icon: PLACE_ICON[place], color: 'var(--stone)', running: false } : null
}

export function App() {
  const conn = useConn()
  const sessions = useSessions()
  const terminals = useTerminals()
  const checkouts = useCheckouts()
  const drafts = useDrafts()
  const inbox = useInbox()
  const inboxTabs = useInboxTabs()
  const inboxViews = useInboxViews(inboxTabs)
  const artifacts = useArtifacts()
  const changes = useChanges()
  const [route, navigate] = useHashRoute()
  // The redesign (.docs/redesign-b2-plan.md): a team sidebar in place of the rail, and Junior's
  // chat as home. A phone keeps the classic shell until it gets its own pass.
  const layout = useLayout()
  const sidebarCollapsed = useSidebarCollapsed()
  const mobileNow = useIsMobile()
  const team = layout === 'team' && !mobileNow
  /** Home in the team layout: Junior's one chat, where `#/junior` (no tab) lands. */
  const juniorHome = team && route.page === 'junior' && !route.tab
  /** Junior's DM in front: home in the team layout, `#/dm` in either. */
  const juniorDmShown = juniorHome || route.page === 'dm'
  /** A chat with Junior (team layout): threads open beside it. */
  const dmView = team && juniorDmShown
  // A thread open beside Junior's chat: only at home; anywhere else it opens full size.
  const [sheetThread, setSheetThread] = useState<string | null>(null)
  useEffect(() => {
    if (!dmView) setSheetThread(null)
  }, [dmView])
  // A day Junior was opened (TELEMETRY.md): the daemon counts one a day, so
  // an hourly ping covers a page left open past midnight.
  useEffect(() => {
    pingActive()
    const t = setInterval(pingActive, 60 * 60_000)
    return () => clearInterval(t)
  }, [])
  // With Junior's DM in front, the session is the DM, once it has one.
  const dmShown = juniorDmShown ? findDm(sessions) : undefined
  // A channel's page is its chat once it has one (core/junior/dms.ts).
  const channelChat = route.page === 'channel' ? findChannelChat(sessions, route.id) : undefined
  const channelColor = useChannelColor(channelChat?.channel)
  const currentId = route.page === 'session' ? route.id : (dmShown?.id ?? channelChat?.id ?? null)
  const currentTerminalId = route.page === 'terminal' ? route.id : null
  const currentDraftId = route.page === 'draft' ? route.id : null
  const events = useEvents(currentId)
  const paging = usePaging(currentId)
  const [paletteOpen, setPaletteOpen] = useState(false)
  // Fetched once per session for the transcript's turn markers.
  const sessionChanges = useSessionChanges(currentId)
  const [helpOpen, setHelpOpen] = useState(false)
  const [frictionOpen, setFrictionOpen] = useState(false)
  // The channel form: new (editing null) or edit one.
  const [channelForm, setChannelForm] = useState<{ open: boolean; editing: Channel | null }>({ open: false, editing: null })
  const [system, setSystem] = useState<{ open: boolean; tab: SystemTab }>({ open: false, tab: 'status' })
  const [composeSignal, setComposeSignal] = useState(0)
  const workspaces = useWorkspaces()
  const build = useBuild()
  const updatePending = useUpdatePending()
  const workspaceId = useWorkspaceId()
  const onboarded = useOnboarded()
  const [wsModal, setWsModal] = useState<WorkspaceModalMode | null>(null)
  const activeWorkspace = workspaces.find((w) => w.id === workspaceId) ?? null
  // Junior's first message owns a zero-project workspace; the default-project gate waits until it's skipped.
  const [onboardingSkipped] = useOnboardingSkipped(workspaceId)
  const {
    tabs,
    preview,
    titles,
    open: openTab,
    close: closeTab,
    closeAll: closeAllTabs,
    replace: replaceTab,
    setPreview,
    remember,
    move: moveTab,
    dropDead: dropDeadTabs,
  } = useOpenTabs(workspaceId)

  /** Every document the band is holding. */
  const docKeys = useMemo(() => tabs.filter((k) => isDocKey(k)), [tabs])
  const { lastRoutes, record: recordRoute } = useLastRoutes(workspaceId)
  const panelSize = usePanelWidth()
  // On a phone the panel is a sheet over the page, opened from the bottom bar
  // for the sections whose list *is* the panel (see onRailGo); it closes on
  // any navigation, which is how picking a row in it lands you on the row.
  const mobile = useIsMobile()
  // First run (firstRun.ts): your Junior account, then the tour on a new Mac, before the workspace's Claude check. Not on a phone.
  const account = useAccount()
  const toured = useToured()
  const firstRunOpen = !mobile && (account === null || pendingSteps(FIRST_RUN_STEPS, { account, onboarded, toured }).length > 0)
  // Queued actions waiting on you: they set Junior's face on the rail.
  const pendingActions = usePendingActions()
  // Junior's name and face, everywhere it shows: the rail and the phone's title.
  const persona = usePersona()
  const juniorMood = useRailMood(pendingActions)
  const [sheet, setSheet] = useState<RailSection | null>(null)
  useEffect(() => setSheet(null), [route, mobile])

  // First run: the workspace modal asks only for the Claude login and checks
  // it. Name, colour and description keep their defaults (Settings → Workspace);
  // projects come from Junior's first message on the Junior page.
  useEffect(() => {
    if (!onboarded && activeWorkspace && !firstRunOpen) {
      setWsModal({ kind: 'onboarding', workspace: activeWorkspace })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [onboarded, activeWorkspace?.id, firstRunOpen])

  // Junior's log has something new: a dot on the rail until you open the Log tab.
  const logUnread = useLogUnread()
  const current = sessions.find((s) => s.id === currentId) ?? null
  // The browser pane beside this session (.docs/browser.md), never on a phone. Outside
  // Junior.app it opens to say the browser lives there.
  const browserOpen = useBrowserOpen(currentId) && !mobile
  // The chat's right sidebar (chatSide.ts): Artifacts or Background agents here; Browser is the pane above.
  const sideTabRaw = useChatSide(currentId)
  const sideTab = !mobile && sideTabRaw && sideTabRaw !== 'browser' ? sideTabRaw : null
  // A narrow window can't hold the chats list, a chat and the browser at once: while
  // the pane shows, the list steps aside for display only (the saved setting stays),
  // and comes back when the pane closes, the window widens, or you ask for it.
  const narrowWindow = useWindowNarrower(1180)
  const paneShown = browserOpen && (route.page === 'session' || juniorDmShown) && !!current
  const [keepPanel, setKeepPanel] = useState(false)
  useEffect(() => {
    if (!paneShown || !narrowWindow) setKeepPanel(false)
  }, [paneShown, narrowWindow])
  const panelStepsAside = paneShown && narrowWindow && !keepPanel && !panelSize.collapsed
  const panelCollapsed = panelSize.collapsed || panelStepsAside
  const currentCheckout = checkoutOf(checkouts, current?.checkoutId)
  const chatHeaderRef = useRef<HTMLDivElement>(null)
  const { agents, shells, workflows, openAgent, showAgent } = useSessionAgents({ events, current, currentId })
  // Ultracode runs: the run panel sits beside the chat.
  const wf = useWorkflowRail({ currentId, workflows, mobile })
  const { closeSide: closeWfSide, closeAgent: closeWfAgent, openAgent: openWfAgentRaw, openRun: openWfRun } = wf
  // A workflow agent's view and a subagent's take the same place: one at a time.
  useEffect(() => {
    if (openAgent) closeWfAgent()
  }, [openAgent?.toolUseId, closeWfAgent]) // eslint-disable-line react-hooks/exhaustive-deps
  const openWfAgent = useCallback(
    (toolUseId: string, agent: WorkflowAgent) => {
      showAgent(null)
      // On a phone the panel covers the page: get it out of the way of the agent's view.
      if (mobile) closeWfSide()
      openWfAgentRaw(toolUseId, agent)
    },
    [showAgent, mobile, closeWfSide, openWfAgentRaw],
  )
  const onOpenWorkflow = useCallback(
    (toolUseId: string, agent?: WorkflowAgent) => (agent ? openWfAgent(toolUseId, agent) : openWfRun(toolUseId)),
    [openWfAgent, openWfRun],
  )
  // Back from a workflow agent to main, with its run's panel open.
  const backToRun = useCallback(
    (toolUseId: string) => {
      closeWfAgent()
      openWfRun(toolUseId)
    },
    [closeWfAgent, openWfRun],
  )
  const stopWorkflow = useCallback(
    (run: WorkflowRun) => {
      if (currentId && run.taskId) store.send({ type: 'agent_stop', sessionId: currentId, agentId: run.taskId })
    },
    [currentId],
  )
  const currentTerminal = terminals.find((t) => t.id === currentTerminalId) ?? null
  const currentDraft = drafts.find((d) => d.id === currentDraftId) ?? null
  // Drafts are per workspace; bind before anything reads them.
  useEffect(() => draftStore.bind(workspaceId), [workspaceId])
  // Once the daemon has said hello (the workspace id arrives with its
  // sessions and shells) and drafts are bound, clean dead keys out of the band.
  useEffect(() => {
    if (!workspaceId) return
    const draftIds = new Set(draftStore.all().map((d) => d.id))
    const termIds = new Set(store.getTerminals().map((t) => t.id))
    dropDeadTabs((k) => (k.startsWith('draft:') ? !draftIds.has(k.slice(6)) : k.startsWith('term:') ? !termIds.has(k.slice(5)) : false))
  }, [workspaceId, dropDeadTabs])
  // Name the workspace in the tab title, with one tab per workspace, the
  // favicon alone cannot tell them apart.
  useEffect(() => {
    document.title = activeWorkspace ? `Junior • ${activeWorkspace.name}` : 'Junior'
  }, [activeWorkspace?.name])
  // The bare home route: Junior's page is the product's home. Goals are hidden,
  // so an old link to them (or to an old goal page) lands there too.
  useEffect(() => {
    if (route.page === 'home' || route.page === 'goals') navigate('/junior', { replace: true })
  }, [route.page, navigate])

  // Settings is a page: remember its tab for the gear, and every other page
  // as where Close and Esc go back to (Junior's page on a cold load).
  useEffect(() => {
    if (route.page === 'settings') noteSettingsTab(route.tab)
    else if (route.page !== 'home') noteReturnHash(location.hash.slice(1) || '/junior')
  }, [route])

  const { docTab, pin, pinCurrent } = useDocumentTabs({ conn, route, team, docKeys, inbox, artifacts, sessions, titles, openTab, remember, setPreview })

  // Rail memory: remember where you were in each section, so leaving and
  // coming back lands on what you were reading rather than the section root.
  useEffect(() => {
    const section = sectionOf(route)
    // `home` redirects to Junior's page above; `settings` sits outside the rail's sections.
    if (!section || route.page === 'home') return
    recordRoute(section, location.hash.slice(1) || '/inbox')
  }, [route, recordRoute])

  // The open inbox feeds the rail badge and the Queue panel from the start.
  useEffect(() => {
    if (conn === 'connected') void inboxStore.refresh()
  }, [conn])
  // …and the Changes badge: one git pass per project, kept current by the store.
  useEffect(() => {
    if (conn === 'connected') void changesStore.refresh()
  }, [conn])
  // The Artifacts panel lists from the index; load it when that world is in front.
  useEffect(() => {
    const wanted = route.page === 'artifacts' || route.page === 'artifact' || docKeys.some((k) => k.startsWith('artifact:'))
    if (conn === 'connected' && wanted) void artifactStore.refresh()
  }, [conn, route.page, docKeys])

  const { pendingDraft, createError, setCreateError, createStep } = useNewSessionFlow({ navigate, replaceTab, openTab, currentTerminalId, currentDraftId })

  // Replay the log whenever the selection changes (and after a reconnect);
  // a visited session gets a tab.
  useEffect(() => {
    if (!currentId) return
    // The newest page only: a long session opens at once, older pages load as you scroll up.
    store.subscribeSession(currentId, { paged: true })
    // Junior's DM is the pinned first tab, not a tab of its own.
    if (sessions.find((s) => s.id === currentId)?.kind === 'dm') return
    openTab(currentId)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentId, conn, openTab])

  const { respond, sendMessage, setPlanning, setUltracode, setModel, setFastMode, interrupt, stopAgent, stopShell, backgroundAgent, messageAgent, renameSession, setPinned, deleteSession, newSession, newSessionIn, discardDraft, syncInbox, openItem } = useSessionActions({ currentId, currentDraftId, navigate, closeTab })

  const { newTerminal, newTerminalIn, renameTerminal, closeTerminal, terminalCwd } = useTerminalActions({ closeTab, currentTerminalId, terminals, navigate, current, currentTerminal, currentDraft })

  // Back to a section lands on what you were last doing there; clicking the
  // section you are already in pops to its root (Inbox, Artifacts, Jobs).
  // Sessions and Terminals have no index page, their list *is* the panel, so
  // they keep their own "take me to the live one" fallback chain instead.
  const goTo = useCallback(
    (section: RailSection) => {
      const back = sectionOf(route) === section ? undefined : lastRoutes[section]
      if (section === 'sessions') {
        // A remembered session that has since been deleted is no memory at all.
        const alive = back?.startsWith('/new/')
          ? drafts.some((d) => d.id === back.slice('/new/'.length))
          : !!back && sessions.some((s) => s.id === back)
        // The remembered one, else the session in front, else the last session
        // tab, else a fresh draft.
        const last = (alive ? back : undefined) ?? currentId ?? [...tabs].reverse().find((k) => sessions.some((s) => s.id === k))
        if (last) navigate(last)
        else newSession()
      } else if (section === 'terminals') {
        const id = back?.startsWith('/terminal/') ? back.slice('/terminal/'.length) : undefined
        if (id && terminals.some((t) => t.id === id)) navigate(`/terminal/${id}`)
        else {
          const last = currentTerminalId ?? terminals[terminals.length - 1]?.id
          navigate(last ? `/terminal/${last}` : '/terminals')
        }
      } else navigate(back ?? (section === 'inbox' ? '/inbox' : `/${section}`))
    },
    [navigate, route, lastRoutes, currentId, currentTerminalId, terminals, tabs, sessions, drafts, newSession],
  )

  // The rail only navigates: hiding the panel is its own button beside the
  // search field (and ⌘B), and only Show panel or ⌘B brings it back. One
  // setting for every section, so a rail click never changes it.
  const onRailGo = useCallback(
    (section: RailSection) => {
      if (mobile) {
        // The inbox's tabs, Sessions, Terminals and Changes live in the panel, 
        // so on a phone their tab opens it as a sheet; the
        // rest go to their page, and a second tap pops to its root.
        if (MOBILE_SHEETS.includes(section)) setSheet((s) => (s === section ? null : section))
        else {
          setSheet(null)
          goTo(section)
        }
      } else {
        if (panelStepsAside) setKeepPanel(true)
        goTo(section)
      }
    },
    [mobile, panelStepsAside, goTo],
  )

  const collapsePanel = useCallback(() => panelSize.setCollapsed(true), [panelSize])

  const activeTabKey = tabKeyOf(route, team) ?? JUNIOR_TAB
  /** Where Junior's tab goes: its DM (home in the team layout). */
  const juniorRoute = routeOfKey(JUNIOR_TAB, team)

  // The band is Junior's: its DM leads, its threads are the tabs, + starts a thread.
  const ownerTabKey = JUNIOR_TAB
  /** Where the band's first tab goes: Junior's DM. */
  const ownerRoute = juniorRoute

  // A place's tab goes back to where you were in it: an inbox view, a settings tab.
  const placeHashes = useRef(new Map<string, string>())
  useEffect(() => {
    if (placeOfKey(activeTabKey)) placeHashes.current.set(activeTabKey, location.hash.slice(1))
  }, [activeTabKey, route])
  const routeOfTab = useCallback((key: string) => placeHashes.current.get(key) ?? routeOfKey(key, team), [team])

  // Empty the band. Drafts go with their tabs: that is the only place they
  // live, and with nothing left open, Junior's page is where you land.
  const closeAllOpenTabs = useCallback(() => {
    const keys = team ? shownNow.current.filter((k) => k !== ownerTabKey) : [...tabs, ...(preview ? [preview] : [])]
    for (const key of keys) {
      if (key.startsWith('draft:')) draftStore.remove(key.slice(6))
    }
    if (team) for (const key of keys) closeTab(key)
    else closeAllTabs()
    navigate(team ? ownerRoute : juniorRoute)
  }, [team, tabs, preview, closeAllTabs, closeTab, navigate, juniorRoute, ownerRoute, ownerTabKey])
  /** The band's keys as drawn, for the callbacks above that are made before the band is. */
  const shownNow = useRef<string[]>([])

  // `n`: a new thread with the band's agent in the team layout, a new chat in the classic one.
  const newFromKeyRef = useRef(newSession)
  const newFromKey = useCallback(() => newFromKeyRef.current(), [])
  useGlobalHotkeys({ route, navigate, newSession: newFromKey, newTerminal, terminalCwd, goTo, currentId, panelSize, setHelpOpen, setPaletteOpen, setFrictionOpen, setComposeSignal })

  const { create, addJob, refineJob, dispatch, dispatchById, continueInMain } = useDispatchers({ navigate, pendingDraft, setCreateError, inbox, checkouts })

  // derived shell state

  const railActive: RailSection | null = sectionOf(route)
  // What the team sidebar marks: always the tab in front. Junior's chat, an agent, a thread, or
  // a place; a thing with no row of its own lights the place it belongs to.
  const isPr = (id: string) => PR_REASONS.has(inbox.items.find((i) => i.id === id)?.reason ?? '')
  const sidebarPlace: SidebarPlace =
    activeTabKey === JUNIOR_TAB
      ? 'junior'
      : route.page === 'session'
          ? { thread: route.id }
          : route.page === 'item'
            ? (isPr(route.id) ? 'prs' : 'inbox')
            : route.page === 'inbox'
              ? 'inbox'
              : route.page === 'prs'
                ? 'prs'
                : route.page === 'artifacts' || route.page === 'artifact'
                  ? 'artifacts'
                  : route.page === 'jobs' || route.page === 'job' || route.page === 'job-form'
                    ? 'jobs'
                    : route.page === 'settings'
                      ? 'settings'
                      : route.page === 'usage'
                        ? 'usage'
                      : route.page === 'channel'
                        ? { channel: route.id }
                      : null
  // ⌘\ hides and shows the team sidebar.
  useEffect(() => {
    if (!team) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key === '\\') {
        e.preventDefault()
        toggleSidebar()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [team])
  /** A thread from the chat, the sidebar or a card: beside Junior's chat in the team layout, else full size. */
  const openThread = useCallback(
    (id: string) => {
      if (!team) return navigate(id)
      if (!dmView) navigate('/junior')
      setSheetThread(id)
    },
    [team, dmView, navigate],
  )
  useEffect(() => {
    if (!sheetThread) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !e.defaultPrevented && !(e.target instanceof HTMLElement && e.target.closest('[role="dialog"], [role="menu"]'))) setSheetThread(null)
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [sheetThread])
  // Which list the panel shows: the route's section, or on a phone the open sheet (none when shut).
  const panelSection: RailSection | null = mobile ? sheet : railActive

  // Tabs in a worktree carry its branch, so two sessions on different branches never look the same.
  const worktreeTag = useCallback(
    (checkoutId: string | undefined): Pick<OpenTab, 'branch' | 'branchGone'> => {
      const co = checkoutOf(checkouts, checkoutId)
      if (co?.kind !== 'worktree') return {}
      return { branch: co.branch ? branchSlug(co.branch) : 'detached', ...(co.state === 'removed' ? { branchGone: true } : {}) }
    },
    [checkouts],
  )

  const openTabs = useMemo<OpenTab[]>(
    () =>
      tabs.flatMap((key): OpenTab[] => {
        if (key.startsWith('draft:')) {
          const d = drafts.find((x) => x.id === key.slice(6))
          return d ? [{ key, kind: 'draft', title: draftTitle(d), color: 'var(--stone)', running: false }] : []
        }
        // Junior's DM leads the band; it is never one more tab in it.
        if (team && key.startsWith('dm:')) return []
        if (key.startsWith('term:')) {
          const t: TerminalSummary | undefined = terminals.find((x) => x.id === key.slice(5))
          return t
            ? [{ key, kind: 'terminal', title: t.title, color: projectColor(t.projectId ?? t.cwd), running: t.status === 'running', ...worktreeTag(t.checkoutId) }]
            : []
        }
        const place = placeOfKey(key)
        if (place) return [placeTab(key)!]
        if (isDocKey(key)) {
          const t = docTab(key)
          return t ? [t] : []
        }
        const s = sessions.find((x) => x.id === key)
        return s
          ? [
              {
                key,
                kind: 'session',
                title: s.title,
                color: projectColor(s.projectId ?? s.cwd),
                running: isWorking(s),
                ...(needsYouText(s) ? { waiting: needsYouText(s)! } : {}),
                ...worktreeTag(s.checkoutId),
              },
            ]
          : []
      }),
    [tabs, sessions, terminals, drafts, docTab, worktreeTag, team],
  )

  const previewTab = useMemo<OpenTab | null>(() => {
    const t = preview ? placeTab(preview) : null
    return t ? { ...t, preview: true } : null
  }, [preview])

  // The DM that leads the band: Junior's. Named and lit like any DM tab, never closed.
  const juniorTab = useMemo<OpenTab>(
    () => docTab(ownerTabKey) ?? { key: ownerTabKey, kind: 'dm', title: persona.name, color: 'var(--stone)', running: false },
    [docTab, ownerTabKey, persona.name],
  )
  /** Every tab as drawn, the DM first: ⌘1–9 counts along it. */
  const shownTabs = useMemo(() => [juniorTab, ...openTabs, ...(previewTab ? [previewTab] : [])], [juniorTab, openTabs, previewTab])
  shownNow.current = shownTabs.map((t) => t.key)

  // Junior's threads, for the band's menu; and + starts one, an untouched one reused.
  const bandOwner = useMemo<BandOwner | undefined>(() => {
    if (!team) return undefined
    const { live, earlier } = juniorThreads(sessions, NO_NEEDS, Date.now())
    return { name: juniorTab.title, live, earlier, onOpenThread: (id) => navigate(id) }
  }, [team, sessions, juniorTab.title, navigate])
  const newThread = useCallback(() => {
    const d = draftStore.all().find((x) => !x.home && !x.dm && !x.text.trim() && !x.intent && !x.itemId && x.thread) ?? draftStore.create({ thread: true })
    navigate(draftRoute(d.id))
  }, [navigate])
  newFromKeyRef.current = team ? newThread : newSession

  // Closing the tab you are on lands you on its neighbour in the band as
  // drawn, else Junior's. Hidden keys (a dead shell) are never a landing.
  // A terminal tab closing does not kill the shell. That is the panel's menu.
  const closeOpenTab = useCallback(
    (key: string) => {
      if (key === JUNIOR_TAB || key === ownerTabKey) return
      if (key === activeTabKey) {
        const shown = shownTabs.map((t) => t.key)
        const i = shown.indexOf(key)
        const next = i === -1 ? undefined : shown[i + 1] ?? shown[i - 1]
        navigate(next ? routeOfTab(next) : ownerRoute)
      }
      // Closing a draft tab discards the draft. There is nowhere else it lives.
      if (key.startsWith('draft:')) draftStore.remove(key.slice(6))
      closeTab(key)
    },
    [shownTabs, activeTabKey, navigate, closeTab, routeOfTab, ownerRoute, ownerTabKey],
  )

  // Starting work in the place in the preview tab keeps it: typing, editing, toggling.
  const contentRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = contentRef.current
    if (!el || !preview || preview !== activeTabKey) return
    const keep = () => openTab(preview)
    const types = ['input', 'change', 'submit'] as const
    for (const t of types) el.addEventListener(t, keep, true)
    return () => {
      for (const t of types) el.removeEventListener(t, keep, true)
    }
  }, [preview, activeTabKey, openTab])

  // Junior.app's menu: ⌘W closes the page tab in front, ⌘1–9 picks one (9 is the last).
  useEffect(
    () =>
      desktopTabs?.onCommand((c) => {
        if (c === 'close-page-tab') closeOpenTab(activeTabKey)
        else if (c.startsWith('page-tab-')) {
          const n = Number(c.slice('page-tab-'.length))
          const t = n === 9 ? shownTabs.at(-1) : shownTabs[n - 1]
          if (t) navigate(routeOfTab(t.key))
        }
      }),
    [closeOpenTab, activeTabKey, shownTabs, navigate, routeOfTab],
  )

  // The phone's top bar: what is in front, and where "back" goes. Back is
  // *up*, to the page's list, rather than browser history, so it means the
  // same thing in a home-screen app, which has no browser back at all.
  const mobileTitle = sheet
    ? SHEET_LABEL[sheet]
    : route.page === 'junior'
      ? persona.name
      : route.page === 'inbox'
      ? 'Inbox'
      : route.page === 'settings'
        ? 'Settings'
      : route.page === 'usage'
        ? 'Usage'
      : shownTabs.find((t) => t.key === activeTabKey)?.title ?? null
  const mobileUp = useMemo((): (() => void) | null => {
    // An open sheet sits over the page: back closes it.
    if (sheet) return () => setSheet(null)
    switch (route.page) {
      case 'inbox':
        return () => setSheet('inbox')
      case 'item':
        return () => navigate('/inbox')
      case 'artifact':
        return () => navigate('/artifacts')
      case 'job':
        return () => navigate('/jobs')
      case 'job-form':
        return () => navigate(route.id ? `/jobs/${encodeURIComponent(route.id)}` : '/jobs')
      case 'session':
      case 'draft':
        return () => setSheet('sessions')
      case 'terminal':
        return () => setSheet('terminals')
      case 'change':
        return () => setSheet('changes')
      case 'settings':
        return closeSettings
      default:
        return null
    }
  }, [sheet, route, navigate])

  // Brief runs and goal sessions are sessions too, but they belong to their item
  // or goal: the Sessions panel and the palette list only chats.
  // Junior's DM is the pinned first tab, not a row in the chat list.
  const chatSessions = useMemo(() => sessions.filter((s) => s.kind !== 'brief' && s.kind !== 'goal' && s.kind !== 'dm'), [sessions])
  const dmsWaiting = sessions.filter((s) => s.kind === 'dm' && s.waiting).length
  // The page tabs. In the team layout they ride in the top bar, one row with the workspaces (TopBar's
  // slot), in the browser and in Junior.app; the classic layout keeps them at the top of the page.
  const bandInBar = team
  const [bandSlot, setBandSlot] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    setBandSlot(bandInBar ? document.getElementById(TOP_BAND_SLOT) : null)
  })
  // With the tabs in the top bar, phone, status and help move to the sidebar's foot.
  const sideSystem = bandInBar ? (
    <SystemIcons workspace={activeWorkspace ?? undefined} conn={conn} onOpenSystem={(tab) => setSystem({ open: true, tab })} onOpenSettings={() => openSettings()} onHelp={() => setHelpOpen(true)} noSettings />
  ) : undefined
  const tabBand = (
    <TabBand
            activeKey={activeTabKey}
            junior={juniorTab}
            owner={bandOwner}
            tabs={openTabs}
            preview={previewTab}
            onPin={pin}
            onRename={(key) => {
              navigate(routeOfTab(key))
              threadRename.start(key)
            }}
            onShowPanel={!team && panelCollapsed && !isDesktop ? () => (panelStepsAside ? setKeepPanel(true) : panelSize.setCollapsed(false)) : undefined}
            onSelect={(key) => navigate(routeOfTab(key))}
            onClose={closeOpenTab}
            onCloseAll={closeAllOpenTabs}
            onReorder={moveTab}
            onNew={team ? newThread : newSession}
            onNewTerminal={newTerminal}
            terminalCwd={terminalCwd}
          />
  )
  const needsYou = needsYouCount(sessions, pendingActions)
  // Junior.app's other tabs show this workspace's count: tell the host when it moves.
  useEffect(() => desktopTabs?.reportCount(needsYou), [needsYou])
  const runningCount = chatSessions.filter(isWorking).length

  // The Actions page is a list and a detail side by side: it needs the room, so no panel beside it.
  // Junior's page is one centred column: no panel beside it either.
  const panel =
    team || !panelSection || panelSection === 'actions' || panelSection === 'goals' || panelSection === 'junior' || panelSection === 'dm' ? null : (
      <AppPanel
        panelSection={panelSection}
        terminals={terminals}
        currentTerminalId={currentTerminalId}
        terminalCwd={terminalCwd}
        navigate={navigate}
        newTerminal={newTerminal}
        newTerminalIn={newTerminalIn}
        renameTerminal={renameTerminal}
        closeTerminal={closeTerminal}
        setPaletteOpen={setPaletteOpen}
        setComposeSignal={setComposeSignal}
        artifacts={artifacts}
        changes={changes}
        inbox={inbox}
        inboxTabs={inboxTabs}
        inboxViews={inboxViews}
        route={route}
        pin={pin}
        chatSessions={chatSessions}
        current={current}
        currentId={currentId}
        drafts={drafts}
        currentDraftId={currentDraftId}
        discardDraft={discardDraft}
        newSession={newSession}
        renameSession={renameSession}
        setPinned={setPinned}
        deleteSession={deleteSession}
      />
    )

  return (
    // --panel-w lives on .app so the desktop title bar's left zone tracks the panel's width.
    <div className="app" style={{ '--panel-w': `${panelSize.width}px` } as CSSProperties}>
      <TopBar
        mobile={mobile}
        title={mobileTitle}
        onBack={mobileUp ?? undefined}
        workspaces={workspaces}
        workspaceId={workspaceId}
        conn={conn}
        onSwitchWorkspace={(id) => store.switchWorkspace(id)}
        onNewWorkspace={() => setWsModal({ kind: 'create' })}
        onWorkspaceSettings={() => openSettings('workspace')}
        onOpenSystem={(tab) => setSystem({ open: true, tab })}
        onOpenSettings={() => (route.page === 'settings' ? closeSettings() : openSettings())}
        settingsOpen={route.page === 'settings'}
        onHelp={() => setHelpOpen(true)}
        build={build}
        desktop={isDesktop ? { panelCollapsed, onTogglePanel: panelStepsAside ? () => setKeepPanel(true) : panelSize.toggleCollapsed } : undefined}
        team={team ? { sidebarOpen: !sidebarCollapsed, onToggleSidebar: toggleSidebar } : undefined}
      />
      <UpdateBar pending={updatePending} mobile={mobile} onReload={store.reloadForUpdate} onHide={store.hideUpdate} />

      <div
        className={`shell${team ? ' team' : ''}${panelSize.dragging ? ' resizing' : ''}${panelCollapsed ? ' collapsed' : ''}${mobile ? ' mobile' : ''}${sheet ? ' sheetOpen' : ''}`}
      >
        {team ? (
          sidebarCollapsed ? (
            <TeamRail
              needs={needsYou}
              active={sidebarPlace}
              inboxCount={inbox.items.length}
              prCount={inbox.items.filter((i) => i.reason === 'your-pr' || i.reason === 'review-requested').length}
              onJunior={() => navigate('/junior')}
              onPlace={(place) => navigate(`/${place}`)}
              onUsage={() => navigate('/usage')}
              onSettings={() => openSettings()}
              system={sideSystem}
            />
          ) : (
            <TeamSidebar
              sessions={sessions}
              pendingSends={pendingActions}
              active={sidebarPlace}
              inboxCount={inbox.items.length}
              prCount={inbox.items.filter((i) => i.reason === 'your-pr' || i.reason === 'review-requested').length}
              onJunior={() => navigate('/junior')}
              onThread={(id) => navigate(id)}
              onThreadSide={openThread}
              onPlace={(place) => navigate(`/${place}`)}
              onChannel={(slug) => navigate(`/channel/${slug}`)}
              onNewChannel={() => setChannelForm({ open: true, editing: null })}
              onSearch={() => setPaletteOpen(true)}
              onUsage={() => navigate('/usage')}
              onSettings={() => openSettings()}
              system={sideSystem}
            />
          )
        ) : (
        <Rail
          active={mobile ? sheet ?? railActive : railActive}
          collapsed={mobile ? !sheet : undefined}
          inboxCount={inbox.items.length}
          dmCount={dmsWaiting}
          runningCount={runningCount}
          terminalCount={terminals.filter((t) => t.status === 'running').length}
          changedCount={changes.projects.reduce((n, p) => n + p.checkouts.reduce((m, c) => m + c.files.length, 0), 0)}
          juniorName={persona.name}
          juniorMood={juniorMood}
          juniorUnread={logUnread}
          onGo={onRailGo}
        />
        )}

        <>
        {/* Junior.app's title bar carries the panel toggle, so the panel and tab band drop theirs. */}
        <PanelCollapseContext.Provider value={mobile || isDesktop ? null : collapsePanel}>{panel}</PanelCollapseContext.Provider>
        {!panelCollapsed && !mobile && panel && (
          <div
            className="panelResize"
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize the panel (double-click to reset)"
            title="Drag to resize · double-click to reset"
            {...panelSize.handleProps}
          />
        )}

        <div id="main">
          {!mobile && !bandInBar && tabBand}
          {bandInBar && bandSlot && createPortal(tabBand, bandSlot)}
          <ThreadOpenContext.Provider value={team ? openThread : null}>
          <div className="content" ref={contentRef}>
            {route.page === 'settings' ? (
              <SettingsPage workspace={activeWorkspace} tab={route.tab} onOpenSystem={(tab) => setSystem({ open: true, tab })} />
            ) : route.page === 'prs' ? (
              <PullRequestsPage onNavigate={navigate} />
            ) : route.page === 'usage' ? (
              <UsagePage />
            ) : route.page === 'junior-about' ? (
              <JuniorAgentPage onNavigate={navigate} />
            ) : route.page === 'junior' && !juniorHome ? (
              <JuniorPage key={route.tab ?? 'home'} initialTab={route.tab} onNavigate={navigate} onDispatch={dispatchById} onCreate={create} createError={createError} createStep={createStep} />
            ) : route.page === 'inbox' ? (
              <InboxPage
                view={resolveView(route.view, inboxTabs)}
                tabs={inboxTabs}
                views={inboxViews}
                onDispatch={dispatch}
                onRefineJob={refineJob}
                onOpenItem={openItem}
                onPinItem={(id, title) => pin(`item:${id}`, title)}
                composeSignal={composeSignal}
                onNavigate={navigate}
              />
            ) : route.page === 'item' ? (
              <ItemPage key={route.id} id={route.id} onDispatch={dispatch} onNavigate={navigate} onDirty={pinCurrent} />
            ) : route.page === 'terminal' ? (
              currentTerminal ? (
                <TerminalPage
                  key={currentTerminal.id}
                  terminal={currentTerminal}
                  onRename={(title) => renameTerminal(currentTerminal.id, title)}
                  onClose={() => closeTerminal(currentTerminal.id)}
                  onNewHere={() => newTerminal(currentTerminal.cwd)}
                />
              ) : (
                <div id="empty">Terminal not found — it may have been closed.</div>
              )
            ) : route.page === 'terminals' ? (
              <div className="termHome">
                <div className="glow green" aria-hidden="true" />
                <h2 className="display">Terminals.</h2>
                <p>
                  A real shell, run by the daemon in a project folder. It lands as a tab beside your
                  sessions, and anything you start in it keeps running while you look elsewhere.
                </p>
                <div className="choices">
                  <NewTerminalMenu defaultCwd={terminalCwd} onNew={newTerminal} className="btn primary" />
                </div>
              </div>
            ) : route.page === 'artifacts' ? (
              <ArtifactsPage onOpen={(id) => navigate(`/artifact/${id}`)} onPin={(id, title) => pin(`artifact:${id}`, title)} />
            ) : route.page === 'artifact' ? (
              <ArtifactPage key={route.id} id={route.id} onNavigate={navigate} onDirty={pinCurrent} />
            ) : route.page === 'changes' ? (
              <div className="termHome">
                <div className="glow green" aria-hidden="true" />
                <h2 className="display">Changes.</h2>
                <p>
                  Every uncommitted file in your projects, against HEAD — whoever changed it. Pick one on the
                  left to read its diff, and switch to Edit to fix it in place.
                </p>
              </div>
            ) : route.page === 'change' ? (
              <ChangePage
                key={`${route.checkoutId}/${route.path}`}
                checkoutId={route.checkoutId}
                path={route.path}
                onDirty={pinCurrent}
              />
            ) : route.page === 'jobs' ? (
              <JobsPage onNavigate={navigate} onAddJob={addJob} onPin={(id, title) => pin(`job:${id}`, title)} />
            ) : route.page === 'job' ? (
              <JobPage key={route.id} id={route.id} onNavigate={navigate} />
            ) : route.page === 'job-form' ? (
              <JobFormPage key={route.id ?? 'new'} id={route.id} onNavigate={navigate} />
            ) : route.page === 'channel' && !channelChat ? (
              <ChannelPage key={route.id} slug={route.id} />
            ) : route.page === 'draft' ? (
              currentDraft ? (
                <NewSessionComposer
                  key={currentDraft.id}
                  draft={currentDraft}
                  onChange={(patch) => draftStore.update(currentDraft.id, patch)}
                  onCreate={(s) => create(currentDraft.id, s)}
                  error={createError?.draftId === currentDraft.id ? createError : null}
                  step={createStep?.draftId === currentDraft.id ? createStep.step : null}
                />
              ) : (
                <div id="empty">This draft was discarded.</div>
              )
            ) : route.page === 'home' || route.page === 'goals' ? null : juniorDmShown && !current ? (
              <JuniorDmStart onCreate={create} createError={createError} createStep={createStep} />
            ) : current ? (
              // A channel's chat: Junior's face in it wears the channel's colour.
              <FaceColour.Provider value={channelColor}>
              <div className={`sessRow${wf.sideRun ? ' withSide' : ''}${browserOpen ? ' withBrowser' : ''}`}>
              <div className={`sessCol${current.kind === 'dm' ? ' dm' : ''}`}>
              <>
                <ChatHeader
                  current={current}
                  onAbout={team && current.kind === 'dm' && !current.channel ? () => chatSide.toggle(current.id, 'agent') : undefined}
                  chatHeaderRef={chatHeaderRef}
                  currentCheckout={currentCheckout}
                  newTerminalIn={newTerminalIn}
                  agents={agents}
                  openAgent={openAgent}
                  showAgent={showAgent}
                  mobile={mobile}
                  browserOpen={browserOpen}
                  onNavigate={navigate}
                  onRename={renameSession}
                  onDelete={deleteSession}
                  // A bar of its own under the header (a background agent's) needs the header to stay a bar.
                  floating={!openAgent && !wf.agentView}
                />
                {wf.agentView ? (
                  <WorkflowAgentView
                    key={`${current.id}:${wf.agentView.run.toolUseId}:${wf.agentView.index}`}
                    sessionId={current.id}
                    run={wf.agentView.run}
                    index={wf.agentView.index}
                    agentId={wf.agentView.agentId}
                    events={events}
                    onRespond={respond}
                    onBack={closeWfAgent}
                    onOpenRun={backToRun}
                    onNavigate={navigate}
                  />
                ) : (
                <>
                {openAgent && (
                  <AgentHeader run={openAgent} agents={agents} onOpen={showAgent} onStop={stopAgent} onBackground={backgroundAgent} />
                )}
                <Transcript
                  key={openAgent ? `${current.id}:${openAgent.toolUseId}` : current.id}
                  sessionId={current.id}
                  events={events}
                  turns={sessionChanges?.turns}
                  chat={current.kind === 'dm'}
                  brief={!openAgent && current.startedBy && sessions.find((x) => x.id === current.startedBy)?.kind === 'dm' ? { from: persona.name, to: persona.name } : undefined}
                  onRespond={respond}
                  onNavigate={navigate}
                  agents={agents}
                  shells={shells}
                  scope={openAgent?.toolUseId ?? null}
                  onOpenAgent={showAgent}
                  lead={openAgent ? <AgentBrief run={openAgent} from={spawnerOf(agents, openAgent)} /> : channelChat?.channel ? <ChannelIntro slug={channelChat.channel} empty={events.length === 0} onStart={(text) => sendMessage(text)} onEdit={(c) => setChannelForm({ open: true, editing: c })} /> : undefined}
                  tail={openAgent && <AgentOutcome run={openAgent} to={spawnerOf(agents, openAgent)} />}
                  speaker={!openAgent && (current.provider ?? 'claude') === 'claude' ? { status: current.status } : undefined}
                  workflows={workflows}
                  onOpenWorkflow={onOpenWorkflow}
                  paging={paging}
                  onLoadEarlier={store.loadEarlier}
                  onRetryEarlier={store.retryEarlier}
                />
                {!openAgent && <AgentDock agents={agents} onOpen={showAgent} onStop={stopAgent} />}
                {!openAgent && <ShellDock sessionId={current.id} shells={shells} onStop={stopShell} />}
                {!openAgent && <WorkflowDock workflows={workflows} onDetails={openWfRun} onStop={stopWorkflow} />}
                {openAgent ? (
                  <AgentComposer key={`agent-composer-${openAgent.toolUseId}`} run={openAgent} onSend={(text) => messageAgent(openAgent, text)} />
                ) : currentCheckout?.state === 'removed' ? (
                  <GoneCheckoutBar checkout={currentCheckout} onContinueInMain={() => continueInMain(current)} />
                ) : (
                <>
                {juniorHome && <JuniorNeedsDock onOpenSession={openThread} />}
                <Composer
                  key={`composer-${current.id}`}
                  dm={current.kind === 'dm'}
                  {...(current.kind === 'dm' && current.channel ? { placeholder: `Message ${persona.name} in #${current.channel}…` } : {})}
                  sessionId={current.id}
                  status={current.status}
                  cwd={current.cwd}
                  projectId={current.projectId}
                  branch={currentCheckout?.branch ?? undefined}
                  model={current.model}
                  effort={current.effort}
                  fastMode={current.fastMode}
                  fastModeState={current.fastModeState}
                  fastModeDisabledReason={current.fastModeDisabledReason}
                  planning={current.planning}
                  ultracode={current.ultracode}
                  provider={current.provider ?? 'claude'}
                  onSend={sendMessage}
                  onPlanningChange={setPlanning}
                  onUltracodeChange={setUltracode}
                  ultracodeEver={!!current.ultracode || workflows.length > 0 || events.some((e) => e.kind === 'notice' && e.text.startsWith('Ultracode'))}
                  onInterrupt={interrupt}
                  onModelChange={setModel}
                  onFastModeChange={setFastMode}
                />
                </>
                )}
                </>
                )}
              </>
              </div>
              {dmView && sheetThread && (
                <ThreadSheet sessionId={sheetThread} onClose={() => setSheetThread(null)} onFull={() => navigate(sheetThread)} onNavigate={navigate} />
              )}
              {browserOpen && !sheetThread && <BrowserPane key={current.id} tabKey={current.id} onTerminal={currentCheckout ? () => newTerminalIn(currentCheckout.id) : undefined} />}
              {sideTab === 'agent' && channelChat?.channel ? (
                <ChannelChatSide slug={channelChat.channel} onEdit={(c) => setChannelForm({ open: true, editing: c })} onNavigate={navigate} onAsk={(text) => sendMessage(text)} onClose={() => chatSide.set(channelChat.id, null)} />
              ) : sideTab === 'agent' && current.kind === 'dm' && !current.channel ? (
                <JuniorSide onNavigate={navigate} onAsk={(text) => sendMessage(text)} onClose={() => chatSide.set(current.id, null)} />
              ) : sideTab && <ChatSide session={current} tab={sideTab} agents={agents} openAgent={openAgent} showAgent={showAgent} onNavigate={navigate} onPin={pin} newTerminalIn={newTerminalIn} />}
              {wf.sideRun && (
                <WorkflowSide
                  sessionId={current.id}
                  run={wf.sideRun}
                  runs={workflows}
                  tab={wf.tab}
                  onTab={wf.setTab}
                  onPick={openWfRun}
                  onClose={closeWfSide}
                  onOpenAgent={(run, agent) => openWfAgent(run.toolUseId, agent)}
                />
              )}
              </div>
              </FaceColour.Provider>
            ) : (
              <div id="empty">Session not found — it may have been deleted.</div>
            )}
          </div>
          </ThreadOpenContext.Provider>
        </div>
        </>
      </div>

      <UpdatePrompt />
      {!mobile && <FirstRun navigate={navigate} />}

      <ChannelDialog
        open={channelForm.open}
        editing={channelForm.editing}
        onClose={() => setChannelForm((f) => ({ ...f, open: false }))}
        onCreated={(c) => navigate(`/channel/${c.slug}`)}
        onContinue={(c) => {
          // The rest (sharper instructions, a repo, routines) is talked through in the channel's own chat, not
          // Junior's DM: its first message is the setup ask, and you land on the channel's page.
          const d = draftStore.create({ channel: c.slug })
          create(d.id, { title: `#${c.slug}`, cwd: '', channel: c.slug, firstMessage: channelSetupBrief(c) }, true)
        }}
      />

      <CommandPalette
        open={paletteOpen}
        sessions={chatSessions}
        terminals={terminals}
        focusedItemId={paletteOpen ? focusedItemId(route, sessions) : null}
        onJuniorPage={route.page === 'junior'}
        onClose={() => setPaletteOpen(false)}
        onNavigate={navigate}
        onNewSession={newSession}
        onNewTerminal={() => newTerminal(terminalCwd)}
        onOpenItem={(item) => openItem(item.id)}
        onNewSessionIn={newSessionIn}
        onSyncInbox={syncInbox}
        onAddJob={addJob}
        onOpenSettings={(tab) => openSettings(tab)}
        onHelp={() => setHelpOpen(true)}
        onNoteFriction={() => setFrictionOpen(true)}
      />
      <HelpOverlay open={helpOpen} onClose={() => setHelpOpen(false)} />
      <FrictionCapture open={frictionOpen} onOpenChange={setFrictionOpen} route={route} sessions={sessions} />
      <SystemModal
        open={system.open}
        initialTab={system.tab}
        conn={conn}
        onClose={() => setSystem((s) => ({ ...s, open: false }))}
        fromSide={bandInBar}
      />
      <WorkspaceModal mode={wsModal} onClose={() => setWsModal(null)} />
      <DefaultProjectGate workspaceId={workspaceId} suspended={wsModal !== null || !onboarded} onboardingSkipped={onboardingSkipped} />
    </div>
  )
}
