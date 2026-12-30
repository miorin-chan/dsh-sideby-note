/**
 * Native DSH file-drag bridge for saved note attachments.
 *
 * The preparation/release state machine and click-after-drag suppression adapt
 * `@deepseek-ai/dsh-client-ui-primitives` 0.3.0-rc.4, `src/client/image-drag.ts`,
 * `useImageDrag` (MIT) to read host attachment bytes lazily on hover or primary
 * press and hand them to `ctx.fileDrag.actions`.
 */
import React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { FileDragService } from '@deepseek-ai/dsh-client-ui-file-drag/client'
import type { FileDragActions, PreparedFileDrag } from '@deepseek-ai/dsh-client-ui-primitives'
import { dragSourceFor, readAttachment, type NoteAttachment } from '../domain/attachments'

export interface FileDragActionsStore {
  getSnapshot: () => FileDragActions | undefined
  subscribe: (listener: () => void) => () => void
}

const EMPTY_STORE: FileDragActionsStore = {
  getSnapshot: () => undefined,
  subscribe: () => () => {},
}

export const FileDragActionsContext = React.createContext<FileDragActionsStore>(EMPTY_STORE)

export function registerFileDragActions(ctx: Pick<Context, 'get' | 'inject'>): FileDragActionsStore {
  let mounted: FileDragActions | undefined
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }
  const dragServices = ['fileDrag'] satisfies (keyof Context)[]
  ctx.inject?.(dragServices, (scope: Pick<Context, (typeof dragServices)[number] | 'effect'>) => scope.effect(() => {
    mounted = scope.fileDrag?.actions
    notify()
    return () => {
      mounted = undefined
      notify()
    }
  }))
  const getSnapshot = (): FileDragActions | undefined => {
    if (mounted) return mounted
    const service = ctx.get?.('fileDrag') as FileDragService | undefined
    return service?.actions
  }
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  }
  return { getSnapshot, subscribe }
}

export function useFileDragActions(): FileDragActions | undefined {
  const store = React.useContext(FileDragActionsContext)
  return React.useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot)
}

interface Preparation {
  abort: AbortController
  prepared?: PreparedFileDrag
  failed: boolean
}

const CONTROL_SELECTOR = '.dsh-an-fileCardRemove, .dsh-an-fileCardRetry'

function isControlTarget(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest(CONTROL_SELECTOR) !== null
}

/**
 * Prepare a saved attachment for native Desktop/Web file drag on hover or primary
 * press, releasing immediately when the pointer leaves or the card unmounts.
 */
export function useAttachmentDrag(
  attachment: NoteAttachment,
  enabled: boolean,
): React.HTMLAttributes<HTMLElement> {
  const actions = useFileDragActions()
  const active = enabled && Boolean(actions)
  const { id, name, type, size } = attachment
  const state = React.useRef<Preparation | undefined>(undefined)
  const dragged = React.useRef(false)

  const release = React.useCallback(() => {
    const previous = state.current
    state.current = undefined
    previous?.abort.abort()
    previous?.prepared?.release()
  }, [])

  React.useEffect(() => release, [release, active, actions, id, name, type, size])

  const prepare = React.useCallback((node: HTMLElement) => {
    if (!active || !actions || state.current !== undefined) return
    const current: Preparation = { abort: new AbortController(), failed: false }
    state.current = current
    const { signal } = current.abort
    window.addEventListener('pointerup', event => {
      if (!(event.target instanceof Node) || !node.contains(event.target)) release()
    }, { signal })
    window.addEventListener('blur', release, { once: true, signal })
    const snapshot: NoteAttachment = { id, name, type, size }
    void (async () => {
      const blob = await readAttachment(snapshot, signal)
      if (signal.aborted) return
      const prepared = await actions.prepare(dragSourceFor(snapshot, blob), signal)
      if (signal.aborted) {
        prepared.release()
        return
      }
      current.prepared = prepared
    })().catch(() => {
      // Speculative hover preparation stays silent; a later drag gesture surfaces failure.
      if (!signal.aborted) current.failed = true
    })
  }, [active, actions, id, name, type, size, release])

  if (!active) return {}

  return {
    draggable: true,
    onPointerEnter(event) {
      if (event.defaultPrevented || event.pointerType === 'touch') return
      prepare(event.currentTarget)
    },
    onPointerDown(event) {
      dragged.current = false
      if (event.defaultPrevented || event.button !== 0 || event.pointerType === 'touch' || isControlTarget(event.target)) return
      prepare(event.currentTarget)
    },
    onPointerLeave(event) {
      // Browsers may leave a small target before dispatching dragstart while the button is held.
      if (event.buttons !== 1) release()
    },
    onDragStart(event) {
      if (event.defaultPrevented) return
      if (isControlTarget(event.target)) {
        event.preventDefault()
        release()
        return
      }
      dragged.current = true
      const current = state.current
      if (current?.prepared !== undefined) {
        if (!current.prepared.start(event.dataTransfer, event.currentTarget)) {
          event.preventDefault()
          release()
        }
        return
      }
      event.preventDefault()
      if (current?.failed === true) {
        actions?.reportFailure()
        release()
      }
      prepare(event.currentTarget)
    },
    onDragEnd: release,
    onClickCapture(event) {
      if (event.detail === 0) {
        dragged.current = false
        return
      }
      if (!dragged.current) return
      event.preventDefault()
      event.stopPropagation()
      dragged.current = false
    },
  }
}
