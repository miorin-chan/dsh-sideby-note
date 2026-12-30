/**
 * Native DSH context menus for all saved Sideby Note attachments.
 *
 * - Images (`dsh-sideby-note.image`) reuse the host's `image` menu actions,
 *   keeping "Copy image" and trimming duplicate "Download" when "Save as…" is
 *   available.
 * - Non-image files and image fallback cards (`dsh-sideby-note.file`) use the
 *   host's `fileActions` service to lazily fetch original bytes via
 *   `readAttachment` and save or download them with native completion notices.
 */
import React from 'react'
import type { Context } from '@deepseek-ai/cordis'
import type { ContextMenus, ContextMenuTargetMap, MenuAction, MenuActionView } from '@deepseek-ai/dsh-client-ui-context-menu/client'
import type { FileActions, FileActionSource } from '@deepseek-ai/dsh-client-ui-file-actions/client'
import { attachmentUrl, readAttachment, saveMediaTypeFor, type NoteAttachment } from '../domain/attachments'

const IMAGE_TARGET = 'dsh-sideby-note.image'
const FILE_TARGET = 'dsh-sideby-note.file'
const CONTROL_SELECTOR = '.dsh-an-fileCardRemove, .dsh-an-fileCardRetry'

declare module '@deepseek-ai/dsh-client-ui-context-menu/client' {
  interface ContextMenuTargetMap {
    [IMAGE_TARGET]: ContextMenuTargetMap['image']
    [FILE_TARGET]: { readonly attachment: NoteAttachment }
  }
}

type FileActionLabelKey =
  | 'menu.saveAs'
  | 'menu.download'
  | 'menu.saved'
  | 'menu.downloaded'
  | 'menu.downloadStarted'
  | 'menu.saveFailed'
  | 'menu.finder'
  | 'menu.reveal'
  | 'path.revealError'

// English fallback when the host's `fileActions` locale dictionary is unavailable.
const FALLBACK_LABELS: Record<FileActionLabelKey, string> = {
  'menu.saveAs': 'Save as…',
  'menu.download': 'Download',
  'menu.saved': 'Saved',
  'menu.downloaded': 'Download complete',
  'menu.downloadStarted': 'Download started',
  'menu.saveFailed': 'Could not save. Check the source and destination, then retry.',
  'menu.finder': 'Show in Finder',
  'menu.reveal': 'Show in folder',
  'path.revealError': 'Could not show the file location. Try again.',
}

interface DesktopFilesLike {
  open?: (request: { path: string; action: 'reveal' }, signal?: AbortSignal) => Promise<{ ok: boolean }>
}

interface LocaleLike {
  bind?: (namespace: string) => (key: string) => string
}

export interface AttachmentMenusHandle {
  getMenus: () => ContextMenus | undefined
  subscribe: (listener: () => void) => () => void
  hasFileMenu: () => boolean
}

const EMPTY_HANDLE: AttachmentMenusHandle = {
  getMenus: () => undefined,
  subscribe: () => () => {},
  hasFileMenu: () => false,
}

export const AttachmentMenuContext = React.createContext<AttachmentMenusHandle>(EMPTY_HANDLE)

function readFileActionLabel(locale: LocaleLike | undefined, key: FileActionLabelKey): string {
  try {
    const bound = locale?.bind?.('fileActions')
    if (typeof bound === 'function') {
      const value = bound(key)
      if (typeof value === 'string' && value && value !== key) return value
    }
  } catch {
    /* Fall back to English when the locale binding is unavailable. */
  }
  return FALLBACK_LABELS[key]
}

export function registerAttachmentMenus(ctx: Pick<Context, 'get' | 'inject'>): AttachmentMenusHandle {
  let menus: ContextMenus | undefined
  let fileMenuRegistered = false
  const listeners = new Set<() => void>()
  const notify = () => {
    for (const listener of listeners) listener()
  }

  const menuServices = ['contextMenus'] satisfies (keyof Context)[]
  ctx.inject?.(menuServices, (scope: Pick<Context, (typeof menuServices)[number] | 'effect'>) => scope.effect(() => {
    const service = scope.contextMenus
    const unregister = service.register({
      id: IMAGE_TARGET, target: IMAGE_TARGET, order: 0,
      async resolve(image, signal) {
        const original = service.resolve({ kind: 'image', value: image })
        // The registry disposes the outer menu just before invoking its selected action.
        // Let that action select the original callback in the same turn.
        signal.addEventListener('abort', () => queueMicrotask(original.dispose), { once: true })
        await original.ready
        if (signal.aborted) return []
        const actions = original.source.getSnapshot()
        const canSaveAs = actions.some(action => action.id === 'file-actions.image/saveAs' && !action.disabled)
        const forward = ({ children, ...action }: MenuActionView): MenuAction => children
          ? { ...action, children: children.map(forward) }
          : { ...action, run: () => original.select(action.id) }
        return actions.filter(action => !canSaveAs || action.id !== 'file-actions.image/download').map(forward)
      },
    })
    menus = service
    const unsubscribeKinds = typeof service.registeredKinds?.subscribe === 'function'
      ? service.registeredKinds.subscribe(notify)
      : undefined
    notify()
    return () => {
      unsubscribeKinds?.()
      if (service.active.getSnapshot()?.kind === IMAGE_TARGET) service.close()
      menus = undefined
      unregister()
      notify()
    }
  }))

  const fileServices = ['contextMenus', 'fileActions'] satisfies (keyof Context)[]
  ctx.inject?.(fileServices, (scope: Pick<Context, (typeof fileServices)[number] | 'effect' | 'get'>) => scope.effect(() => {
    const service = scope.contextMenus
    const actions: FileActions = scope.fileActions
    const lifetime = new AbortController()
    const resolveLocale = (): LocaleLike | undefined => (
      typeof scope.get === 'function'
        ? (scope.get('locale') as LocaleLike | undefined)
        : (scope as { locale?: LocaleLike }).locale
    ) ?? (typeof ctx.get === 'function' ? (ctx.get('locale') as LocaleLike | undefined) : undefined)
    const resolveDesktopFiles = (): DesktopFilesLike | undefined => (
      typeof scope.get === 'function'
        ? (scope.get('remote:desktopFiles') as DesktopFilesLike | undefined)
          ?? ((scope.get('remote') ?? (typeof ctx.get === 'function' ? ctx.get('remote') : undefined)) as
            | { desktopFiles?: DesktopFilesLike }
            | undefined)?.desktopFiles
        : (scope as { remote?: { desktopFiles?: DesktopFilesLike } }).remote?.desktopFiles
    )
    const label = (key: FileActionLabelKey) => readFileActionLabel(resolveLocale(), key)
    const saveAttachment = async (attachment: NoteAttachment, mode: 'saveAs' | 'download') => {
      lifetime.signal.throwIfAborted()
      const mediaType = saveMediaTypeFor(attachment)
      const source: FileActionSource = {
        url: attachmentUrl(attachment.id),
        name: attachment.name,
        ...(mediaType ? { mediaType } : {}),
        read: async signal => {
          const readSignal = AbortSignal.any([signal, lifetime.signal])
          const blob = await readAttachment(attachment, readSignal)
          return mediaType === blob.type ? blob : blob.slice(0, blob.size, mediaType)
        },
      }
      const result = await actions.save(source, mode)
      lifetime.signal.throwIfAborted()
      if (result.status === 'cancelled') return
      const desktopFiles = resolveDesktopFiles()
      const canReveal = result.status === 'saved' && typeof desktopFiles?.open === 'function'
      service.notify(
        label(result.status === 'requested' ? 'menu.downloadStarted' : mode === 'download' ? 'menu.downloaded' : 'menu.saved'),
        true,
        !canReveal ? undefined : {
          label: label(document.documentElement.dataset.platform === 'darwin' ? 'menu.finder' : 'menu.reveal'),
          failureLabel: label('path.revealError'),
          run: async () => {
            lifetime.signal.throwIfAborted()
            const opened = await desktopFiles.open!({ path: result.path, action: 'reveal' }, lifetime.signal)
            if (!opened.ok) throw new Error('File location unavailable')
          },
        },
      )
    }
    const unregister = service.register({
      id: FILE_TARGET, target: FILE_TARGET, order: 0,
      resolve({ attachment }) {
        const mode: 'saveAs' | 'download' = actions.canSaveAs ? 'saveAs' : 'download'
        return [{
          id: mode,
          icon: { key: mode === 'saveAs' ? 'file-actions.save' : 'file-actions.download' },
          label: label(mode === 'saveAs' ? 'menu.saveAs' : 'menu.download'),
          failureLabel: label('menu.saveFailed'),
          run: () => saveAttachment(attachment, mode),
        }]
      },
    })
    fileMenuRegistered = true
    notify()
    return () => {
      lifetime.abort()
      fileMenuRegistered = false
      if (service.active.getSnapshot()?.kind === FILE_TARGET) service.close()
      unregister()
      notify()
    }
  }))

  const hasFileMenu = () => Boolean(
    fileMenuRegistered && menus?.registeredKinds.getSnapshot().includes(FILE_TARGET),
  )
  return {
    getMenus: () => menus,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    hasFileMenu,
  }
}

export function isAttachmentMenuClick(menus: ContextMenus | undefined, event: Event) {
  const kind = menus?.active.getSnapshot()?.kind
  return (kind === IMAGE_TARGET || kind === FILE_TARGET)
    && event.target instanceof Element
    && event.target.closest('[role="menu"]') !== null
}

// React capture also reaches the gallery's portaled lightbox. Only claim the
// original image and its trigger, leaving remove, close and backdrop untouched.
export function useImageMenu(
  url: string | undefined,
  name: string,
  mediaType?: string,
): React.HTMLAttributes<HTMLDivElement> {
  const { getMenus } = React.useContext(AttachmentMenuContext)
  const open = (event: React.MouseEvent | React.KeyboardEvent) => {
    if (!url || event.defaultPrevented || !(event.target instanceof Element)) return
    const menus = getMenus()
    if (!menus?.registeredKinds.getSnapshot().includes('image')) return
    const button = event.target.closest('button')
    const image = event.target instanceof HTMLImageElement ? event.target : button?.querySelector('img')
    if (image?.src !== url) return
    const trigger = button ?? image
    const rect = trigger.getBoundingClientRect()
    const point = 'clientX' in event && (event.clientX || event.clientY)
      ? { x: event.clientX, y: event.clientY } : { x: rect.left, y: rect.bottom }
    event.preventDefault()
    event.stopPropagation()
    trigger.focus({ preventScroll: true })
    menus.open({ kind: IMAGE_TARGET, value: { url, name, ...(mediaType ? { mediaType } : {}) } }, point)
  }
  return {
    onContextMenuCapture: open,
    onKeyDownCapture(event) {
      if (event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
      if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) open(event)
    },
  }
}

/** Native context-menu bindings for non-image and fallback file cards. */
export function useFileMenu(
  attachment: NoteAttachment,
  enabled: boolean,
  hasFocusableBody: boolean,
): {
  containerProps: React.HTMLAttributes<HTMLDivElement>
  cardTabIndex: number | undefined
} {
  const handle = React.useContext(AttachmentMenuContext)
  const ready = React.useSyncExternalStore(handle.subscribe, handle.hasFileMenu, handle.hasFileMenu)
  const active = enabled && ready

  if (!active) return { containerProps: {}, cardTabIndex: undefined }

  const open = (event: React.MouseEvent<HTMLDivElement> | React.KeyboardEvent<HTMLDivElement>) => {
    if (event.defaultPrevented || !(event.target instanceof Element)) return
    if (event.target.closest(CONTROL_SELECTOR)) return
    const menus = handle.getMenus()
    if (!menus?.registeredKinds.getSnapshot().includes(FILE_TARGET)) return
    const focusTarget = event.currentTarget.querySelector<HTMLElement>('.dsh-an-attachmentBody')
      ?? event.currentTarget.querySelector<HTMLElement>('.dsh-an-fileCard')
      ?? event.currentTarget
    const rect = focusTarget.getBoundingClientRect()
    const point = 'clientX' in event && (event.clientX || event.clientY)
      ? { x: event.clientX, y: event.clientY } : { x: rect.left, y: rect.bottom }
    event.preventDefault()
    event.stopPropagation()
    focusTarget.focus({ preventScroll: true })
    menus.open({ kind: FILE_TARGET, value: { attachment } }, point)
  }

  return {
    cardTabIndex: hasFocusableBody ? undefined : 0,
    containerProps: {
      onContextMenu: open,
      onKeyDown(event) {
        if (event.repeat || event.nativeEvent.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
        if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey)) open(event)
      },
    },
  }
}
