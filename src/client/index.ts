/**
 * Sideby Note browser half.
 *
 * The plugin entry: injects the stylesheet, binds the locale namespace and
 * seats the session capture, slash actions and frame overlay alongside
 * the host-owned header entry. The notes panel itself is `panel-chunk.ts`,
 * which runs when the panel is first shown.
 */
import React from 'react'
import { createPortal } from '@miorin/dsh-client-micro-ui/portal'
import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { MainPanelId } from '@deepseek-ai/dsh-client-ui-layout/client'
import type {} from '@deepseek-ai/dsh-client-ui-plugin-manager/client'
import type {} from '@deepseek-ai/dsh-client-ui-renderer/client'
import type {} from '@deepseek-ai/dsh-client-ui-session/client'
import type {} from '@deepseek-ai/dsh-client-ui-sidebar/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { PropsLocale, PropsRenderFactories, PropsRuntime, SessionIdOf } from '@deepseek-ai/dsh-client-ui-slots'
import type { FileDragService } from '@deepseek-ai/dsh-client-ui-file-drag/client'
import type {} from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { ISessions } from '@deepseek-ai/dsh-api-session-controller/client'
import type { WorkspaceId, WorkspaceSnapshot } from '@deepseek-ai/dsh-api-workspace-controller/client'
import type { IConversation } from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { UiWorkspace } from '@deepseek-ai/dsh-client-ui-workspace/client'
import type { ShortcutBinding, ShortcutCatalogEntry, ShortcutCommandId, Shortcuts } from '@deepseek-ai/dsh-client-shortcuts/client'

import CSS from './styles/entry.css?inline'
import { createLazyPart, LazyPanel, type LazyPanelProps, type PanelFile } from '@miorin/dsh-client-micro-ui/lazy-panel'
import { mountPluginStyle } from '@miorin/dsh-client-micro-ui/style'
import { FileDragActionsContext, registerFileDragActions } from './ui/attachmentDrag'
import { AttachmentMenuContext, isAttachmentMenuClick, registerAttachmentMenus } from './ui/attachmentMenu'
import { NS, PANEL_ID, PANEL_NS, SESSION_STORAGE_KEY, STORAGE_MODE_KEY, WORKSPACE_STORAGE_KEY } from './constants'
import { DICT, fill, makeSay, type Dictionaries, type LocaleLike, type StartupKey } from './i18n'
import { probeHostFileClipboard, resetHostFileClipboard } from './domain/clipboard'
import { hasVisibleSessionEditor } from './domain/editor'
import { bindWorkspace, recentContextWorkspace, sessionReadyFor, syncWorkspaceCatalog, workspaceById, workspaceForAnySession, workspaceForSession, type NoteWorkspace } from './scope'
import { bootStorage, retryStorage } from './storage/boot'
import { clearAllCopyProgress } from './storage/copyProgress'
import { checkWorkspace } from './storage/host-client'
import { disposeDraftUploads } from './storage/draftUploads'
import {
  STORE_ERROR_LISTENERS,
  STORE_NOTICE_LISTENERS,
  STORE_READY_LISTENERS,
  TODO_LISTENERS,
  notifyTodoChange,
} from './storage/events'
import { createEntryPreference, createPopoverPlacementPreference } from './storage/prefs'
import { requestHostRefresh, storageMode } from './storage/state'
import { migrateWorkspaceNotes, readVisibleNotes } from './storage/workspace'
import { BundleSettings, PACKAGE_NAME } from './ui/BundleSettings'
import { createToastSeat } from './ui/toastSeat'
import { createHeaderEntry, HeaderEntryButton, NoteIcon } from './ui/headerEntry'
import type { InsertTarget, NoteJump } from './ui/MemoPopover'
import { PopoverFrame } from './ui/PopoverFrame'
import { Button } from './ui/primitives'
import { registerNoteCommands } from './ui/noteCommands'
import { REPLY_ACTIONS_SLOT, SummaryAction, useSummarizable } from './ui/SummaryAction'
import { createSummaryRequest } from './ui/summaryRequest'
import { SUMMARY_TOOL_NAME, SummaryToolRow, type SummaryToolSlotProps } from './ui/SummaryToolRow'
import { ARCHIVE_VIEWER_SERVICE, getArchiveOpener, requestArchive } from '@miorin/dsh-session-list/archive'
import { isListedSession } from '@miorin/dsh-session-list/catalog'

/** `panel-chunk.ts`, which the build writes to `client.panel.js`. */
declare const __DSH_LOAD_PANEL__: PanelFile<typeof import('./panel-chunk')>
type Panel = ReturnType<typeof import('./panel-chunk')['createPanel']>

const h = React.createElement
const toggleCommandId = `${NS}.toggle` as ShortcutCommandId
const desktopToggle: ShortcutBinding = { code: 'KeyE', modifiers: ['primary'] }
const webToggle: ShortcutBinding = { code: 'KeyE', modifiers: ['primary', 'alt'] }

// Shared controls come from the seeded platform module, so the panel uses the
// product's Tooltip and Toast instead of a second copy. The bundle declares it
// external: a host that cannot resolve it fails the build, never ships a duplicate.

/** Workspace hooks are optional on profiles without the workspace UI. */
const useNoWorkspace = () => null
/** Hosts without a session list cannot tell a new session from an old one. */
const useNoSessions = () => undefined

function isWorkspaceSnapshot(value: unknown): value is {
  items: unknown[]
  phase?: WorkspaceSnapshot['phase']
  state?: WorkspaceSnapshot['state']
} {
  return Boolean(value && typeof value === 'object' && 'items' in value && Array.isArray(value.items))
}

function parseWorkspaceCatalog(snapshot: unknown, hasWorkspaceHook: boolean): NoteWorkspace[] | null {
  if (!hasWorkspaceHook) return []
  if (!isWorkspaceSnapshot(snapshot) || snapshot.state === 'error' || (snapshot.phase !== undefined && snapshot.phase !== 'ready')) return null
  return snapshot.items.flatMap((candidate: unknown): NoteWorkspace[] => {
    if (!candidate || typeof candidate !== 'object' || !('workspaceId' in candidate)
      || typeof candidate.workspaceId !== 'string' || !candidate.workspaceId) return []
    return [{
      workspaceId: candidate.workspaceId as WorkspaceId,
      title: 'title' in candidate && typeof candidate.title === 'string' ? candidate.title : '',
      sessionIds: 'sessionIds' in candidate && Array.isArray(candidate.sessionIds)
        ? candidate.sessionIds.filter((id: unknown): id is string => typeof id === 'string')
        : [],
    }]
  })
}

export const inject = ['slots'] satisfies (keyof Context)[]

type PluginContext = Pick<Context, (typeof inject)[number] | 'effect' | 'get' | 'inject' | 'serial'>

/** Compact floating memo list, anchored to the entry that opened it. */
export function apply(ctx: PluginContext): void {
  const locale: LocaleLike | undefined = ctx.get('locale')
  const attachmentMenus = registerAttachmentMenus(ctx)
  const fileDragActions = registerFileDragActions(ctx)
  let workspaceCatalog: NoteWorkspace[] | null = null
  let workspaceState: WorkspaceSnapshot | null = null
  const readWorkspaces = () => ctx.get('workspaces')?.list?.getSnapshot() ?? workspaceState
  const sessionIssue = (id: string, allowBlank = false) => {
    const workspaces = readWorkspaces()
    const sessions = readSessionList()
    if (workspaces?.phase === 'pending' || sessions?.phase === 'pending') return 'session.loading' as const
    if (workspaces?.state === 'error') return 'toast.sessionUnavailable' as const
    if (sessions && !Object.hasOwn(sessions.byId, id)) return 'session.missing' as const
    if (!sessions && id !== mountedSessionId) return 'toast.sessionUnavailable' as const
    if (!allowBlank && (!sessionReadyFor(id) || sessions?.byId[id as SessionIdOf]?.blank)) return 'session.blank' as const
    if (workspaces?.archivedSessionIds?.includes(id as SessionIdOf)) return 'session.archived' as const
  }

  // Styles are document-level, because the parts they cover mount in several
  // of the host's slots. The panel adds its own sheet when it loads.
  const addStyles = (key: string, css: string) => mountPluginStyle('dsh-sideby-note', css, {
    key,
    attributes: { 'data-dsh-plugin': 'dsh-sideby-note' },
  })
  ctx.effect(() => addStyles('dsh-sideby-note:entry', CSS), 'dsh-sideby-note: styles')

  const registerTexts = (namespace: typeof NS | typeof PANEL_NS, dictionaries: Dictionaries<string>) => {
    const dispose = locale?.register?.(namespace, dictionaries)
    return typeof dispose === 'function' ? dispose : () => {}
  }
  ctx.effect(() => registerTexts(NS, DICT), 'dsh-sideby-note: dictionaries')

  const localeId = () => {
    try {
      // Prefer the live service so a client-plugin reload cannot pin an old one.
      const service: LocaleLike | undefined = ctx.get('locale') || locale
      const current = service && typeof service.getSnapshot === 'function'
        ? service.getSnapshot()
        : service && typeof service.getLocale === 'function'
          ? service.getLocale()
          : null
      // LocaleSnapshot carries `active`; older shapes carried `id` or the bare
      // string. Read all of them so a service change can never pin English.
      const id = typeof current === 'string'
        ? current
        : current && (current.active || current.id || current.locale)
      return typeof id === 'string' && id ? id : 'en'
    } catch {
      return 'en'
    }
  }

  const say = makeSay(ctx, localeId, NS, DICT)
  const tr = (key: StartupKey, vars?: Record<string, string | number | undefined>) => fill(say(key), vars)

  const panelPart = createLazyPart(__DSH_LOAD_PANEL__, ({ createPanel }) => {
    const panel = createPanel(ctx, localeId)
    const removeTexts = registerTexts(PANEL_NS, panel.dictionaries)
    const removeStyles = addStyles('dsh-sideby-note:panel', panel.styles)
    return [panel, () => { removeStyles(); removeTexts() }]
  })
  ctx.effect(() => () => { panelPart.dispose() }, 'dsh-sideby-note: panel')
  // The panel's namespace is empty until then, so it answers with DSH's shared vocabulary.
  const sayWhileLoading: LazyPanelProps<Panel>['t'] = makeSay(ctx, localeId, PANEL_NS)
  const showPanel = (children: (panel: Panel) => React.ReactNode) =>
    h(LazyPanel<Panel>, { part: panelPart, t: sayWhileLoading, Button, children })
  const hideHeaderPref = createEntryPreference()
  const popoverPlacementPref = createPopoverPlacementPreference()
  let panelSequence = 0
  let activePopover: {
    id: number
    containerRef: React.RefObject<HTMLDivElement>
    anchorRef: { current: HTMLButtonElement | null }
    returnFocus?: HTMLElement | null
    placement: 'right' | 'center'
    sessionId: string
    focusComposerOnMount: boolean
    noteToReveal?: NoteJump
    navigation?: { sessionId: string; workspace?: NoteWorkspace; note: NoteJump }
  } | null = null
  const panelListeners = new Set<() => void>()
  const readPanel = () => activePopover
  const subscribePanel = (listener: () => void) => {
    panelListeners.add(listener)
    return () => { panelListeners.delete(listener) }
  }
  const updatePanel = (panel: typeof activePopover) => {
    activePopover = panel
    for (const listener of panelListeners) listener()
  }
  const readActivePanelId = (): string | null => {
    try {
      const layout = ctx.get('layout') as { panelInfo?: { getSnapshot?: () => { activePanelId?: string | null } } } | undefined
      const id = layout?.panelInfo?.getSnapshot?.()?.activePanelId
      return typeof id === 'string' ? id : null
    } catch {
      return null
    }
  }
  let activeSessionId = ''
  const getSessionInput = (sessionId: string) => {
    const sessions: ISessions | undefined = ctx.get('sessions')
    const scope = sessions?.scope(sessionId as Parameters<ISessions['scope']>[0])
    const conversation: IConversation | undefined = scope?.get('conversation')
    if (!scope || !conversation?.input) return undefined
    const input = conversation.input.for(scope)
    return {
      state: input.state,
      removeAttachment: (id: Parameters<typeof input.removeAttachment>[0]) => input.removeAttachment(id),
      addReferences: (refs: Parameters<typeof input.addReferences>[0]) => input.addReferences(refs),
      canInsertReferences: () => input.canInsertReferences(),
      draftSnapshot: (input as { draftSnapshot?: { quotes?: readonly { length: number }[] } }).draftSnapshot,
      bail: (event: 'slash/input-insert-text', payload: { text: string; span: { start: number; end: number; draftRev: number } }) =>
        scope.bail(event as never, payload as never),
      focus: () => input.focus(),
    }
  }
  const getComposerInput = (sessionId: string) => sessionId === activeSessionId ? getSessionInput(sessionId) : undefined
  const readFileDrag: FileDragService['read'] = transfer => {
    const service: FileDragService | undefined = ctx.get('fileDrag')
    return service?.read(transfer)
  }

  const toastSeat = createToastSeat(tr)
  let summarySessionId: string | undefined
  const summaryRequest = createSummaryRequest(id => id === summarySessionId && !sessionIssue(id), localeId)
  const inputServices = ['inputTriggers'] satisfies (keyof Context)[]
  ctx.inject?.(inputServices, (scope: Pick<Context, (typeof inputServices)[number] | 'effect'>) => {
    const unregister = registerNoteCommands(scope.inputTriggers, {
      getComposerInput, getSessionInput, summary: summaryRequest, say: tr, showToast: toastSeat.showText,
    })
    scope.effect?.(() => unregister)
  })
  let refreshHeaderEntry = () => {}

  // Storage switch outcomes are one-time notices; write failures are already
  // reported by the panel that initiated them, so this only covers background
  // failures (preference writes and workspace seeding).
  ctx.effect(() => {
    const onNotice = notice => {
      if (notice.kind === 'migrated') toastSeat.showText(tr('storage.migrated', { n: notice.count }))
      else if (notice.kind === 'keptLocal') toastSeat.showText(tr('storage.keptLocal'))
      else toastSeat.showText(tr('storage.notSwitched'))
    }
    const onError = (failure: { code: string; message: string }) => {
      if (failure.code === 'STORE_IN_USE') {
        toastSeat.showText(tr('storage.inUse'), null)
        return
      }
      const hostDown = failure.code === 'STORE_UNREACHABLE'
        || failure.code === 'STORE_TIMEOUT'
        || failure.code === 'STORE_UNAVAILABLE'
        || failure.code === 'STORE_OPEN_FAILED'
        || failure.code === 'STORE_FORBIDDEN'
      toastSeat.showText(tr(hostDown ? 'storage.hostError' : 'toast.saveFailed'))
    }
    STORE_NOTICE_LISTENERS.add(onNotice)
    STORE_ERROR_LISTENERS.add(onError)
    return () => {
      STORE_NOTICE_LISTENERS.delete(onNotice)
      STORE_ERROR_LISTENERS.delete(onError)
    }
  }, 'dsh-sideby-note: storage notices')

  const closeMemoPopover = (restoreFocus = true) => {
    const current = activePopover
    if (!current) return
    const hideHeader = hideHeaderPref.getSnapshot()
    const activeEl = document.activeElement
    const hadFocus = restoreFocus && Boolean(
      current.containerRef.current?.contains(activeEl)
      || (hideHeader && current.anchorRef.current !== null && activeEl === current.anchorRef.current),
    )
    updatePanel(null)
    const anchor = current.anchorRef.current
    if (hadFocus) {
      if (!hideHeader && anchor?.isConnected) anchor.focus({ preventScroll: true })
      else if (current.returnFocus?.isConnected) current.returnFocus.focus({ preventScroll: true })
    }
    refreshHeaderEntry()
  }

  ctx.effect(() => {
    const detachHideStorage = hideHeaderPref.attachStorage()
    const detachPlacementStorage = popoverPlacementPref.attachStorage()
    const unsubscribeHide = hideHeaderPref.subscribe(() => {
      if (hideHeaderPref.getSnapshot() && activePopover?.placement === 'center' && activePopover.anchorRef.current !== null) {
        updatePanel({ ...activePopover, anchorRef: { current: null } })
      }
      refreshHeaderEntry()
    })
    const unsubscribePlacement = popoverPlacementPref.subscribe(() => {
      const nextPlacement = popoverPlacementPref.getSnapshot()
      if (activePopover && activePopover.placement !== nextPlacement) {
        if (nextPlacement === 'right') {
          const onConversation = readActivePanelId() === null
          const button = onConversation ? headerEntry.buttonForSession() : null
          updatePanel({
            ...activePopover,
            sessionId: activePopover.sessionId || (onConversation ? activeSessionId : ''),
            placement: 'right',
            anchorRef: { current: button },
          })
        } else {
          const keepAnchor = !hideHeaderPref.getSnapshot() ? activePopover.anchorRef.current : null
          updatePanel({
            ...activePopover,
            placement: 'center',
            anchorRef: { current: keepAnchor },
          })
        }
      }
      refreshHeaderEntry()
    })
    return () => {
      unsubscribePlacement()
      unsubscribeHide()
      detachPlacementStorage()
      detachHideStorage()
    }
  }, 'dsh-sideby-note: entry and placement preferences')

  let mainInsert: { operation: AbortController; sessionId?: string } | undefined
  ctx.effect(() => () => mainInsert?.operation.abort(), 'dsh-sideby-note: cancel pending insert')
  ctx.effect(() => {
    const layout = ctx.get('layout') as { panelInfo?: { subscribe?: (listener: () => void) => () => void } } | undefined
    if (typeof layout?.panelInfo?.subscribe !== 'function') return
    return layout.panelInfo.subscribe(() => {
      const panel = readActivePanelId()
      if (panel === PANEL_ID) closeMemoPopover(false)
      if (panel !== null && panel !== PANEL_ID) mainInsert?.operation.abort()
    })
  }, 'dsh-sideby-note: global panel coordination')

  const panelClicks = new WeakSet<MouseEvent>()

  const getWorkspaceNavigation = (): Pick<UiWorkspace, 'openWorkspace'> | undefined => {
    const service: UiWorkspace | undefined = ctx.get('uiWorkspace')
    return typeof service?.openWorkspace === 'function' ? service : undefined
  }

  const navigateWorkspace = async (workspaceId: string, note?: NoteJump, signal?: AbortSignal) => {
    const panel = note && activePopover
    const navigation = getWorkspaceNavigation()
    if (!navigation || (note && !panel)) return
    const intent = ctx.get('layout')?.beginNavigation?.()
    const available = await checkWorkspace(workspaceId).catch(() => false)
    if (signal?.aborted || intent?.aborted || (panel ? activePopover?.id !== panel.id : !mainMounted)) return
    const target = workspaceById(workspaceId)
    const latest = readWorkspaces()
    if (!available || !target || latest?.phase !== 'ready' || latest.state === 'error'
      || !latest.items.some(item => item.workspaceId === workspaceId)) {
      toastSeat.show('workspaceUnavailable')
      return
    }
    let selected: string | undefined
    try {
      await navigation.openWorkspace(target.workspaceId, sessionId => {
        selected = sessionId
        if (!note || !panel || activePopover?.id !== panel.id) return
        const keyboardTrigger = document.activeElement === note.keyboardTrigger ? note.keyboardTrigger : undefined
        activePopover.navigation = { sessionId, workspace: target, note: { ...note, keyboardTrigger } }
      })
      return selected // The host skips beforeOpen when another navigation wins.
    } catch {
      // uiWorkspace reports the specific creation failure through its native notice.
      return
    }
  }

  const navigateSession = (sessionId: string, note?: NoteJump) => {
    const navigation: UiWorkspace | undefined = ctx.get('uiWorkspace')
    const id = sessionId as Parameters<ISessions['scope']>[0]
    if (sessionIssue(id) || typeof navigation?.openSession !== 'function') {
      toastSeat.show('sessionUnavailable')
      return
    }
    const panel = activePopover
    const pending = note && { sessionId, note }
    if (panel && pending) panel.navigation = pending
    try {
      navigation.openSession(id)
      return id
    } catch {
      if (panel && panel.navigation === pending) delete panel.navigation
      toastSeat.show('sessionUnavailable')
    }
  }

  const openNoteSession = (sessionId: string, note: NoteJump) => {
    if (activePopover && sessionId !== activeSessionId) navigateSession(sessionId, note)
  }

  // A read-only link must never fall through to the main panel's draft insertion.
  let viewerAvailable = false
  let readViewingArchiveId = (): string | null => null
  ctx.inject?.([ARCHIVE_VIEWER_SERVICE], (scope: Pick<Context, 'effect' | 'get'>) => {
    const opener = getArchiveOpener(scope)
    if (!opener) return
    const viewing = (opener as { viewing?: { getSnapshot?: () => string | null; subscribe?: (listener: () => void) => () => void } }).viewing
    scope.effect(() => {
      viewerAvailable = true
      const stopViewing = typeof viewing?.subscribe === 'function' ? viewing.subscribe(() => notifyTodoChange()) : undefined
      if (typeof viewing?.getSnapshot === 'function') {
        readViewingArchiveId = () => {
          try { return viewing.getSnapshot?.() ?? null } catch { return null }
        }
      }
      notifyTodoChange()
      return () => {
        viewerAvailable = false
        stopViewing?.()
        readViewingArchiveId = () => null
        notifyTodoChange()
      }
    })
  })
  const readContextWorkspace = (): NoteWorkspace | null => {
    if (readActivePanelId() !== null) {
      const archiveId = readViewingArchiveId()
      const archiveWorkspace = archiveId ? workspaceForAnySession(archiveId) : null
      if (archiveWorkspace) return archiveWorkspace
    }
    return recentContextWorkspace()
  }
  const archiveLink = (sessionId: string) => {
    const id = sessionId as SessionIdOf
    const eligible = () => {
      const session = readSessionList()?.byId[id]
      return viewerAvailable && session?.id === id && isListedSession(session)
    }
    if (!eligible()) return
    return () => {
      if (sessionIssue(id) !== 'session.archived' || !eligible() || !requestArchive(ctx, id)) {
        toastSeat.show('sessionUnavailable')
        return
      }
      closeMemoPopover(false)
    }
  }

  // The last active id can still refer to a hidden conversation while main is open.
  // Wait for the destination's dock (or blank-session hero) and its addressed editor.
  let mainMounted = false
  let mountedSessionId = ''
  const visibleSession = () => !mainMounted && readActivePanelId() === null && mountedSessionId === activeSessionId ? activeSessionId : ''
  const openInsertTarget = async (target: InsertTarget, operation: AbortController) => {
    mainInsert?.operation.abort()
    mainInsert = { operation }
    const { signal } = operation
    signal.addEventListener('abort', () => {
      if (mainInsert?.operation === operation) mainInsert = undefined
    }, { once: true })
    const id = 'workspaceId' in target ? await navigateWorkspace(target.workspaceId, undefined, signal)
      : navigateSession(target.sessionId)
    if (!id || signal.aborted) return
    mainInsert.sessionId = id
    const win = window
    return new Promise<string | undefined>(resolve => {
      let frame = 0
      const finish = (result?: string) => {
        win.clearTimeout(timeout)
        win.cancelAnimationFrame(frame)
        signal.removeEventListener('abort', cancel)
        resolve(result)
      }
      const cancel = () => finish()
      const timeout = win.setTimeout(() => {
        finish()
        toastSeat.show('insertFailed')
      }, 5000)
      const check = () => {
        const current = visibleSession()
        if (current && current !== id) return finish()
        if (current === id && hasVisibleSessionEditor(id)) return finish(id)
        frame = win.requestAnimationFrame(check)
      }
      signal.addEventListener('abort', cancel, { once: true })
      frame = win.requestAnimationFrame(check)
    })
  }

  const getSessionList = () => (ctx.get('sessions') as ISessions | undefined)?.list
  const subscribeSessions = (listener: () => void) => getSessionList()?.subscribe(listener) ?? (() => {})
  const readSessionList = () => getSessionList()?.getSnapshot()

  function FrameOverlay({ renderFactorySlot, t, useSessionAccess }: Partial<PropsRuntime<'shell.overlay'> & PropsRenderFactories & PropsLocale<typeof NS>>) {
    const active = React.useSyncExternalStore(subscribePanel, readPanel)
    // Keep only the fading surface mounted. The shortcut, anchor and outside
    // click handlers already see a closed panel and can reopen it immediately.
    const [panel, setPanel] = React.useState(active)
    if (active && panel !== active) setPanel(active)
    const closing = panel !== null && !active
    React.useLayoutEffect(() => {
      if (!closing) return
      // The filled entrance animation stays on the panel. Reversing it also
      // handles closing mid-fade without a jump back to full opacity.
      // A panel that has not loaded goes at once, or it could arrive while it fades and take the focus.
      const fade = panelPart.getSnapshot().status === 'ready' && panel.containerRef.current?.firstElementChild?.getAnimations?.()
        .find(animation => 'animationName' in animation && animation.animationName === 'dsh-an-pop-in')
      if (!fade || !fade.currentTime || fade.playState === 'paused') {
        setPanel(null)
        return
      }
      fade.reverse()
      const finish = () => setPanel(current => current === panel ? null : current)
      void fade.finished.then(finish, finish)
    }, [closing, panel])
    const sessions = React.useSyncExternalStore(subscribeSessions, readSessionList)
    const hideHeader = React.useSyncExternalStore(
      hideHeaderPref.subscribe,
      hideHeaderPref.getSnapshot,
      hideHeaderPref.getSnapshot,
    )
    const headerRevision = React.useSyncExternalStore(
      headerEntry.subscribe,
      headerEntry.getRevision,
      headerEntry.getRevision,
    )
    const panelId = active?.id
    const showHeaderEntry = !hideHeader || active?.placement === 'right'
    const blankSessionId = showHeaderEntry && activeSessionId && !headerEntry.hasUtilitiesMount() && !headerEntry.isBlankReady(activeSessionId)
      ? activeSessionId
      : ''
    const findCornerHost = () => (typeof document === 'undefined'
      ? null
      : document.querySelector('[data-conversation-header-corner], [class*="_headerCorner"]'))
    const [cornerHost, setCornerHost] = React.useState<Element | null>(() => (blankSessionId ? findCornerHost() : null))
    React.useLayoutEffect(() => {
      if (!blankSessionId) {
        setCornerHost(null)
        return undefined
      }
      const immediate = findCornerHost()
      if (immediate) {
        setCornerHost(immediate)
        return undefined
      }
      setCornerHost(null)
      let cancelled = false
      let attempts = 0
      let frame = 0
      const poll = () => {
        if (cancelled) return
        const next = findCornerHost()
        if (next) {
          setCornerHost(next)
          return
        }
        attempts += 1
        if (attempts < 4 && typeof requestAnimationFrame === 'function') {
          frame = requestAnimationFrame(poll)
        }
      }
      if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(poll)
      return () => {
        cancelled = true
        if (frame && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
      }
    }, [blankSessionId, headerRevision, panelId])
    const resolvedCornerHost = blankSessionId ? (cornerHost?.isConnected ? cornerHost : findCornerHost()) : null
    React.useEffect(() => {
      if (panelId === undefined) return
      let pendingClose: number | undefined
      let startedInside = false
      const isInside = (event: Event) => {
        const current = readPanel()
        if (!current) return false
        const path = event.composedPath()
        return (current.anchorRef.current !== null && path.includes(current.anchorRef.current))
          || (current.containerRef.current !== null && path.includes(current.containerRef.current))
      }
      const onPointerDown = (event: PointerEvent) => { startedInside = isInside(event) || isAttachmentMenuClick(attachmentMenus.getMenus(), event) }
      const onClick = (event: MouseEvent) => {
        if (event.detail === 0) return
        const inside = startedInside || isInside(event)
        startedInside = false
        if (inside) return

        // Let the target act and React mark clicks from portaled panel children.
        window.clearTimeout(pendingClose)
        pendingClose = window.setTimeout(() => {
          if (readPanel()?.id === panelId && !panelClicks.has(event)) closeMemoPopover(false)
        }, 0)
      }
      window.addEventListener('pointerdown', onPointerDown, true)
      window.addEventListener('click', onClick, true)
      return () => {
        window.removeEventListener('pointerdown', onPointerDown, true)
        window.removeEventListener('click', onClick, true)
        window.clearTimeout(pendingClose)
      }
    }, [panelId])
    return h(React.Fragment, null,
      h(toastSeat.ToastHost, { t }),
      resolvedCornerHost && createPortal(h(HeaderEntryButton, {
        anchorKind: 'corner',
        sessionId: blankSessionId,
        controller: headerEntry,
      }), resolvedCornerHost, 'corner-entry'),
      panel && createPortal(h('div', {
        ref: panel.containerRef,
        inert: closing,
        onClickCapture: (event: React.MouseEvent) => panelClicks.add(event.nativeEvent),
        'data-dsh-memo-popover-root': 'true',
      }, h(FileDragActionsContext.Provider, { value: fileDragActions }, h(AttachmentMenuContext.Provider, { value: attachmentMenus }, h(PopoverFrame, {
        part: panelPart,
        label: tr('title'),
        anchor: panel.anchorRef.current,
        placement: panel.placement,
        focusOnMount: panel.focusComposerOnMount,
        onClose: closeMemoPopover,
      }, showPanel(({ MemoPopover, say, voiceRuntime }) => h(MemoPopover, {
        sessionId: panel.sessionId,
        say,
        locale,
        contextWorkspace: panel.sessionId ? undefined : readContextWorkspace(),
        closing,
        noteToReveal: panel.noteToReveal,
        getComposerInput,
        renderFactorySlot,
        readFileDrag,
        getLocaleId: localeId,
        anchorRef: panel.anchorRef,
        placement: panel.placement,
        focusComposerOnMount: panel.focusComposerOnMount,
        onClose: closeMemoPopover,
        onOpenSession: openNoteSession,
        archiveLink,
        useSessionAccess,
        openInsertTarget,
        sessionIssue,
        getActiveSessionId: () => activeSessionId,
        sessionTitle: id => Object.hasOwn(sessions?.byId ?? {}, id)
          ? sessions?.byId[id as Parameters<ISessions['scope']>[0]]?.displayTitle
          : undefined,
        onToast: toastSeat.show,
        voiceRuntime,
      })))))), document.body, String(panel.id)),
    )
  }

  const openMemoPopover = (sessionId: string, anchor: HTMLButtonElement) => {
    if (activePopover && activePopover.anchorRef.current === anchor) {
      closeMemoPopover()
      return
    }
    closeMemoPopover()
    if (storageMode() === 'host') requestHostRefresh()
    if (workspaceCatalog) void migrateWorkspaceNotes(workspaceCatalog)
    updatePanel({
      id: ++panelSequence,
      containerRef: React.createRef(),
      anchorRef: { current: anchor },
      placement: popoverPlacementPref.getSnapshot(),
      sessionId,
      focusComposerOnMount: true,
    })
    refreshHeaderEntry()
  }

  const toggleFloatingMemoPopover = () => {
    if (activePopover) {
      closeMemoPopover(true)
      return
    }
    const returnFocus = typeof document !== 'undefined' && document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    const onConversation = readActivePanelId() === null
    const sessionId = onConversation ? activeSessionId : ''
    const placement = popoverPlacementPref.getSnapshot()
    const existingButton = onConversation ? headerEntry.buttonForSession() : null
    if (storageMode() === 'host') requestHostRefresh()
    if (workspaceCatalog) void migrateWorkspaceNotes(workspaceCatalog)
    updatePanel({
      id: ++panelSequence,
      containerRef: React.createRef(),
      anchorRef: { current: existingButton },
      returnFocus,
      placement,
      sessionId,
      focusComposerOnMount: true,
    })
    refreshHeaderEntry()
  }

  let shortcuts: Shortcuts | undefined
  const readToggleShortcut = (): ShortcutCatalogEntry | undefined => {
    if (shortcuts?.config.getSnapshot().status === 'loading') return undefined
    return shortcuts?.catalog.getSnapshot().find(row => row.id === toggleCommandId)
  }
  const headerEntry = createHeaderEntry({
    getShortcut: readToggleShortcut,
    getSessionId: () => activeSessionId,
    getActiveAnchor: () => activePopover?.anchorRef.current ?? null,
    getActiveSessionId: () => activePopover?.sessionId ?? null,
    getLocaleId: () => localeId(),
    tr,
    onOpen: openMemoPopover,
    onAnchor: (sessionId, anchor) => {
      const panel = activePopover
      if (!panel || readActivePanelId() !== null) return
      if (!panel.sessionId || panel.sessionId === sessionId) {
        const nextSessionId = panel.sessionId || sessionId
        if (panel.anchorRef.current === anchor && panel.sessionId === nextSessionId) return
        updatePanel({
          ...panel,
          sessionId: nextSessionId,
          anchorRef: { current: anchor },
        })
        refreshHeaderEntry()
      }
    },
  })
  refreshHeaderEntry = headerEntry.refresh

  // A language switch does not necessarily mutate the header DOM, so the native
  // entry has to be refreshed from the locale service as well.
  if (locale && typeof locale.subscribe === 'function') {
    ctx.effect(
      () => locale.subscribe(() => refreshHeaderEntry()),
      'dsh-sideby-note: locale changes',
    )
  }

  ctx.effect(() => headerEntry.attach(() => {
    closeMemoPopover(false)
    disposeDraftUploads()
    clearAllCopyProgress()
    resetHostFileClipboard()
  }), 'dsh-sideby-note: right-side entry')

  // Keep the notes entry available on hosts without the shortcuts service.
  ctx.inject?.(['shortcuts'], (shortcutCtx: Pick<Context, 'effect' | 'get'>) => {
    const service: Shortcuts = shortcutCtx.get('shortcuts')
    shortcutCtx.effect(() => {
      const unregister = service.register({
        id: toggleCommandId,
        label: () => say('shortcut.toggle'),
        aliases: ['sideby note'],
        defaults: {
          'desktop:macos': desktopToggle,
          'desktop:windows': desktopToggle,
          'desktop:linux': desktopToggle,
          'web:macos': webToggle,
          'web:windows': webToggle,
        },
        regions: ['page', 'editable'],
        modals: [],
        resolve: ({ modal }) => {
          if (modal !== null) return { status: 'pass' }
          const activeMainPanel = readActivePanelId()
          if (activeMainPanel === PANEL_ID) return { status: 'pass' }
          if (activePopover) {
            return { status: 'handled', run: () => closeMemoPopover(true) }
          }
          if (hideHeaderPref.getSnapshot() || activeMainPanel !== null) {
            return { status: 'handled', run: () => toggleFloatingMemoPopover() }
          }
          const button = headerEntry.buttonForSession()
          if (!button || !button.getClientRects().length) return { status: 'pass' }
          return { status: 'handled', run: () => button.click() }
        },
      })
      shortcuts = service
      const unsubscribe = service.catalog.subscribe(headerEntry.refreshShortcut)
      headerEntry.refreshShortcut()
      return () => {
        unsubscribe()
        unregister()
        shortcuts = undefined
        headerEntry.refreshShortcut()
      }
    }, 'dsh-sideby-note: toggle shortcut')
  })

  function BoundSessionCapture(props: Partial<PropsRuntime<'conversation.composer.dock'>> & { newSessionPage?: boolean }) {
    const sessionId = props.sessionId || ''
    const hasWorkspaceHook = typeof props.useWorkspaces === 'function'
    const useWorkspaces = hasWorkspaceHook ? props.useWorkspaces : useNoWorkspace
    const useSessions = typeof props.useSessions === 'function' ? props.useSessions : useNoSessions
    const snapshot = useWorkspaces(state => state)
    const summary = useSessions(state => state?.byId?.[sessionId as SessionIdOf])
    const listing = useSessions(state => state?.phase)
    const blank = props.useSession?.(session => session.blank)
    const sessionReady = !blank && !summary?.blank && (!props.newSessionPage || (blank ?? summary?.blank) === false)
    const canSummarize = useSummarizable(props)
    React.useLayoutEffect(() => {
      summarySessionId = canSummarize && sessionReady && !snapshot?.archivedSessionIds?.includes(sessionId as SessionIdOf)
        ? sessionId : undefined
      return () => { if (summarySessionId === sessionId) summarySessionId = undefined }
    }, [sessionId, canSummarize, sessionReady, snapshot])
    const catalog = React.useMemo(
      () => parseWorkspaceCatalog(snapshot, hasWorkspaceHook),
      [hasWorkspaceHook, snapshot],
    )
    const listedWorkspace = catalog?.find(candidate => candidate.sessionIds.includes(sessionId))

    React.useLayoutEffect(() => {
      mountedSessionId = sessionId
      return () => {
        if (mountedSessionId === sessionId) mountedSessionId = ''
        if (mainInsert?.sessionId === sessionId && !mainMounted) mainInsert.operation.abort()
      }
    }, [sessionId])

    React.useEffect(() => {
      const panel = activePopover
      const navigation = panel?.navigation
      const followedJump = navigation?.sessionId === sessionId
      // The host can select the new session before its membership reaches the catalog.
      const workspace = listedWorkspace ?? (followedJump ? navigation.workspace ?? null : null)
      const sessionChanged = activeSessionId !== sessionId
      const workspaceChanged = workspaceForSession(activeSessionId)?.workspaceId !== workspace?.workspaceId
      workspaceState = snapshot
      workspaceCatalog = catalog
      bindWorkspace(sessionId, workspace, sessionReady, catalog, () => listing !== 'pending' && !sessionIssue(sessionId))
      activeSessionId = sessionId
      if (panel && (sessionChanged || workspaceChanged)) {
        updatePanel({
          ...panel,
          sessionId,
          focusComposerOnMount: false,
          noteToReveal: followedJump ? navigation.note : sessionChanged ? undefined : panel.noteToReveal,
          navigation: followedJump
            ? (!listedWorkspace && navigation.workspace ? navigation : undefined)
            : (sessionChanged ? undefined : navigation),
        })
      } else if (panel && followedJump && listedWorkspace) {
        delete panel.navigation
      }
      if (catalog) void migrateWorkspaceNotes(catalog)
      notifyTodoChange()
      refreshHeaderEntry()
    }, [sessionId, listedWorkspace, sessionReady, catalog, snapshot, listing])
    return null
  }

  // Storage boot runs after the entry exists so its ready notification can
  // refresh the badge; it never blocks the panel from mounting.
  ctx.effect(() => {
    const onReady = () => {
      if (storageMode() === 'host') void probeHostFileClipboard(true)
      if (workspaceCatalog) void migrateWorkspaceNotes(workspaceCatalog)
      refreshHeaderEntry()
      notifyTodoChange()
    }
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_MODE_KEY && event.newValue === 'host' && storageMode() === 'local') {
        void retryStorage()
      }
    }
    STORE_READY_LISTENERS.add(onReady)
    window.addEventListener('storage', onStorage)
    void bootStorage()
    return () => {
      STORE_READY_LISTENERS.delete(onReady)
      window.removeEventListener('storage', onStorage)
    }
  }, 'dsh-sideby-note: storage boot')

  ctx.slots.inject('conversation.composer.dock', () =>
    ctx.slots.register(
      {
        name: 'conversation.composer.dock',
        id: PANEL_ID,
        order: 30,
        locale: NS,
      },
      BoundSessionCapture,
    ),
  )

  function NewSessionCapture(props: Partial<PropsRuntime<'conversation.hero.options'>>) {
    return h(BoundSessionCapture, { ...props, newSessionPage: true })
  }

  // The blank new-session page renders hero options but not the composer dock,
  // so this second seat captures the same session/workspace context there. It
  // paints nothing; the entry itself stays the host-owned header button.
  ctx.slots.inject('conversation.hero.options', () =>
    ctx.slots.register(
      {
        name: 'conversation.hero.options',
        id: `${PANEL_ID}.new-session`,
        order: 30,
        locale: NS,
      },
      NewSessionCapture,
    ),
  )

  function HeaderUtilitiesEntry(props: Partial<PropsRuntime<'conversation.session.header.utilities'>>) {
    const hideHeader = React.useSyncExternalStore(
      hideHeaderPref.subscribe,
      hideHeaderPref.getSnapshot,
      hideHeaderPref.getSnapshot,
    )
    const panel = React.useSyncExternalStore(subscribePanel, readPanel, readPanel)
    if (hideHeader && panel?.placement !== 'right') return null
    return h(HeaderEntryButton, {
      anchorKind: 'utilities',
      sessionId: props.sessionId || activeSessionId,
      controller: headerEntry,
    })
  }

  ctx.slots.inject('conversation.session.header.utilities', () =>
    ctx.slots.register(
      {
        name: 'conversation.session.header.utilities',
        id: PANEL_ID,
        order: 90,
        locale: NS,
      },
      HeaderUtilitiesEntry,
    ),
  )

  const mainAnchorRef = { current: null as HTMLButtonElement | null }

  function SidebyNoteMainPage(props: Partial<PropsRuntime<'main'> & PropsRenderFactories & PropsLocale<typeof NS>>) {
    const hasWorkspaceHook = typeof props.useWorkspaces === 'function'
    const useWorkspaces = hasWorkspaceHook ? props.useWorkspaces : useNoWorkspace
    const useSessions = typeof props.useSessions === 'function' ? props.useSessions : useNoSessions
    const workspaceSnapshot = useWorkspaces(state => state)
    const sessionCatalog = useSessions(state => state) ?? readSessionList()
    const catalog = React.useMemo(
      () => parseWorkspaceCatalog(workspaceSnapshot, hasWorkspaceHook),
      [hasWorkspaceHook, workspaceSnapshot],
    )
    React.useLayoutEffect(() => {
      mainInsert?.operation.abort()
      mainMounted = true
      return () => { mainMounted = false }
    }, [])
    React.useEffect(() => {
      closeMemoPopover(false)
      if (storageMode() === 'host') requestHostRefresh()
    }, [])
    React.useEffect(() => {
      if (!hasWorkspaceHook) return
      workspaceState = workspaceSnapshot
      workspaceCatalog = catalog
      syncWorkspaceCatalog(catalog)
      if (catalog) void migrateWorkspaceNotes(catalog)
      notifyTodoChange()
    }, [hasWorkspaceHook, catalog, workspaceSnapshot])
    return h(FileDragActionsContext.Provider, { value: fileDragActions }, h(AttachmentMenuContext.Provider, { value: attachmentMenus }, showPanel(({ MemoPopover, say, voiceRuntime }) => h(MemoPopover, {
      sessionId: '',
      surface: 'main',
      say,
      locale,
      getComposerInput,
      renderFactorySlot: props.renderFactorySlot,
      readFileDrag,
      getLocaleId: localeId,
      anchorRef: mainAnchorRef,
      placement: 'main',
      focusComposerOnMount: false,
      onOpenSession: sessionId => { navigateSession(sessionId) },
      archiveLink,
      useSessionAccess: props.useSessionAccess,
      sessionIssue,
      openInsertTarget,
      getActiveSessionId: visibleSession,
      sessionTitle: id => Object.hasOwn(sessionCatalog?.byId ?? {}, id)
        ? sessionCatalog?.byId[id as Parameters<ISessions['scope']>[0]]?.displayTitle
        : undefined,
      onToast: toastSeat.show,
      voiceRuntime,
    }))))
  }

  function SidebyNoteSidebarIcon({ size }: PropsRuntime<'sidebar.panellist'>) {
    return h(NoteIcon, { size })
  }

  function subscribeGlobalCount(listener: () => void) {
    const onStorage = (event: StorageEvent) => {
      if (event.key === SESSION_STORAGE_KEY || event.key === WORKSPACE_STORAGE_KEY || event.key === null) listener()
    }
    STORE_READY_LISTENERS.add(listener)
    TODO_LISTENERS.add(listener)
    window.addEventListener('storage', onStorage)
    return () => {
      STORE_READY_LISTENERS.delete(listener)
      TODO_LISTENERS.delete(listener)
      window.removeEventListener('storage', onStorage)
    }
  }

  function readGlobalOpenCount(): number | null {
    const mode = storageMode()
    if (mode !== 'host' && mode !== 'local') return null
    return readVisibleNotes(null).filter(item => !item.done).length
  }

  function SidebyNoteSidebarTrailing({ wide }: Partial<PropsRuntime<'sidebar.panellist.trailing'>>) {
    const open = React.useSyncExternalStore(subscribeGlobalCount, readGlobalOpenCount, readGlobalOpenCount)
    if (!wide || open === null || open <= 0) return null
    return h(
      React.Fragment,
      null,
      h('span', { 'aria-hidden': true }, open > 99 ? '99+' : String(open)),
      h('span', { className: 'dsh-an-srOnly' }, tr('dock.count', { n: open })),
    )
  }

  function SidebyNoteBundleConfig(props: Partial<PropsRuntime<'plugins.bundle.config'>>) {
    return h(BundleSettings, {
      view: props.view === 'page' ? 'page' : 'summary',
      headerPreference: hideHeaderPref,
      placementPreference: popoverPlacementPref,
      say: tr,
      locale,
    })
  }

  function SidebySummaryToolRow(props: SummaryToolSlotProps) {
    return h(SummaryToolRow, { ...props, say: tr })
  }

  ctx.slots.inject('tool.call.toolview', () =>
    ctx.slots.register(
      {
        name: 'tool.call.toolview',
        key: SUMMARY_TOOL_NAME,
        locale: NS,
      },
      SidebySummaryToolRow,
    ),
  )

  // Reading aloud and translation sit at 20, and the actions that open another chat start at 30.
  // The native fork always follows the whole slot.
  ctx.slots.inject(REPLY_ACTIONS_SLOT, () => {
    const lifetime = new AbortController()
    const summarize = async (sessionId: string) => {
      const notice = summaryRequest.available(sessionId, getComposerInput(sessionId)?.state.getSnapshot())
        ? await summaryRequest.send(sessionId, '', lifetime.signal) : 'composer.summaryUnavailable'
      if (!lifetime.signal.aborted) toastSeat.showText(tr(notice ?? 'composer.saved'), notice ? null : 'success')
    }
    const unregister = ctx.slots.register(
      {
        name: REPLY_ACTIONS_SLOT,
        id: PANEL_ID,
        order: 25,
        locale: NS,
        inject: () => ({ say: tr, summarize }),
      },
      SummaryAction,
    )
    return () => {
      lifetime.abort()
      unregister()
    }
  })

  const mainPanelId = PANEL_ID as MainPanelId
  ctx.slots.inject('main', () =>
    ctx.slots.register(
      {
        name: 'main',
        key: mainPanelId,
        locale: NS,
      },
      SidebyNoteMainPage,
    ),
  )

  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist',
        id: mainPanelId,
        order: 15,
        locale: NS,
        label: () => say('nav.label'),
      },
      SidebyNoteSidebarIcon,
    ),
  )

  ctx.slots.inject('sidebar.panellist.trailing', () =>
    ctx.slots.register(
      {
        name: 'sidebar.panellist.trailing',
        id: mainPanelId,
        locale: NS,
      },
      SidebyNoteSidebarTrailing,
    ),
  )

  ctx.slots.inject('plugins.bundle.config', () =>
    ctx.slots.register(
      {
        name: 'plugins.bundle.config',
        key: PACKAGE_NAME,
        locale: NS,
      },
      SidebyNoteBundleConfig,
    ),
  )

  // Transient outcomes belong to the frame, not to the panel that raised
  // them; the layout's overlay seat keeps them alive after the panel closes.
  ctx.slots.inject('shell.overlay', () =>
    ctx.slots.register(
      {
        name: 'shell.overlay',
        id: `${PANEL_ID}.toast`,
        order: 60,
        locale: NS,
      },
      FrameOverlay,
    ),
  )
}
