/** Panel geometry, list scope and section state. */
import {
  HIDE_ENTRY_DEFAULT,
  HIDE_HEADER_ENTRY_KEY,
  PANEL_DEFAULT_WIDTH,
  PANEL_HEIGHT_KEY,
  PANEL_MAX_WIDTH,
  PANEL_MIN_WIDTH,
  PANEL_WIDTH_KEY,
  POPOVER_PLACEMENT_DEFAULT,
  POPOVER_PLACEMENT_KEY,
  SCOPE_MODE_DEFAULT,
  SCOPE_MODE_KEY,
  SECTION_ORDER_KEY,
  SECTION_STATE_DEFAULT,
  SECTION_STATE_KEY,
} from '../constants'
import { normalizeArchiveOrder, normalizeOpenOrder, type SectionOrders } from '../domain/order'
import type { ScopeMode } from '../scope'
import { readBrowserItem, resetBrowserItem, storage } from './codec'
import { pendingHostScopeMode, setHostScopeMode } from './ops'
import { hostAuthoritative, hostPrefs, storageMode } from './state'

/** Read the persisted right-panel width, clamped for the current viewport. */
export function readPanelWidth() {
  const ls = storage()
  const max = Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, window.innerWidth - 32))
  try {
    const saved = ls && Number(readBrowserItem(ls, PANEL_WIDTH_KEY))
    if (Number.isFinite(saved) && saved > 0) return Math.max(PANEL_MIN_WIDTH, Math.min(max, saved))
  } catch {
    /* fall through */
  }
  return Math.max(PANEL_MIN_WIDTH, Math.min(max, PANEL_DEFAULT_WIDTH))
}

/** Persist the right-panel width so it survives reopening the popover. */
export function writePanelWidth(width) {
  const ls = storage()
  if (!ls) return
  try {
    ls.setItem(PANEL_WIDTH_KEY, String(Math.round(width)))
  } catch {
    /* storage is best effort */
  }
}

/** Read the persisted right-panel height; 0 means content-sized. */
export function readPanelHeight() {
  const ls = storage()
  try {
    const saved = ls && Number(readBrowserItem(ls, PANEL_HEIGHT_KEY))
    if (Number.isFinite(saved) && saved > 0) return saved
  } catch {
    /* fall through */
  }
  return 0
}

/** Persist the right-panel height; 0 restores content sizing. */
export function writePanelHeight(height) {
  const ls = storage()
  if (!ls) return
  try {
    if (height > 0) ls.setItem(PANEL_HEIGHT_KEY, String(Math.round(height)))
    else resetBrowserItem(ls, PANEL_HEIGHT_KEY, '0')
  } catch {
    /* storage is best effort */
  }
}

/** Read the last chosen list scope; "workspace" is the default. */
export function readScopeMode(): ScopeMode {
  if (hostAuthoritative()) {
    const mode = pendingHostScopeMode() ?? hostPrefs().sidebyNoteScopeMode
    return mode === 'global' ? 'global' : SCOPE_MODE_DEFAULT
  }
  try {
    const saved = readBrowserItem(window.localStorage, SCOPE_MODE_KEY)
    return saved === 'global' ? 'global' : SCOPE_MODE_DEFAULT
  } catch {
    return SCOPE_MODE_DEFAULT
  }
}

export function writeScopeMode(mode: ScopeMode) {
  if (storageMode() === 'error') return
  if (storageMode() === 'host') {
    setHostScopeMode(mode)
    return
  }
  try {
    const ls = storage()
    if (ls) ls.setItem(SCOPE_MODE_KEY, mode === 'global' ? 'global' : 'workspace')
  } catch {
    /* storage is best effort */
  }
}

/** Remembered section state; corrupt or missing storage falls back to defaults. */
export function readSectionState() {
  const fallback = { open: SECTION_STATE_DEFAULT.open, done: SECTION_STATE_DEFAULT.done }
  const ls = storage()
  if (!ls) return fallback
  try {
    const raw = readBrowserItem(ls, SECTION_STATE_KEY)
    if (!raw) return fallback
    const saved = JSON.parse(raw)
    if (!saved || typeof saved !== 'object') return fallback
    return {
      open: typeof saved.open === 'boolean' ? saved.open : fallback.open,
      done: typeof saved.done === 'boolean' ? saved.done : fallback.done,
    }
  } catch {
    return fallback
  }
}

/** Persist the section state immediately; storage failures are ignored. */
export function writeSectionState(state) {
  const ls = storage()
  if (!ls) return
  try {
    ls.setItem(SECTION_STATE_KEY, JSON.stringify({ open: state.open === true, done: state.done === true }))
  } catch {
    /* storage is best effort */
  }
}

export function readSectionOrders(): SectionOrders {
  try {
    const saved = JSON.parse(readBrowserItem(window.localStorage, SECTION_ORDER_KEY) ?? 'null')
    return { open: normalizeOpenOrder(saved?.open), done: normalizeArchiveOrder(saved?.done) }
  } catch {
    return { open: 'time', done: 'time' }
  }
}

export function writeSectionOrders(patch: Partial<SectionOrders>) {
  try {
    storage()?.setItem(SECTION_ORDER_KEY, JSON.stringify({ ...readSectionOrders(), ...patch }))
  } catch {
    /* storage is best effort */
  }
}

export interface EntryPreference {
  getSnapshot: () => boolean
  subscribe: (listener: () => void) => () => void
  setHidden: (hidden: boolean) => void
  attachStorage: () => () => void
}

/** The session header button is opt-in per browser. */
export function createEntryPreference(): EntryPreference {
  const readHidden = () => {
    try {
      const raw = readBrowserItem(window.localStorage, HIDE_HEADER_ENTRY_KEY)
      if (raw === 'false' || raw === 'true') return raw === 'true'
    } catch {
      /* fall through */
    }
    return HIDE_ENTRY_DEFAULT
  }
  let hidden = readHidden()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  const setHidden = (next: boolean) => {
    const normalized = Boolean(next)
    try {
      storage()?.setItem(HIDE_HEADER_ENTRY_KEY, String(normalized))
    } catch {
      /* storage is best effort */
    }
    if (hidden === normalized) return
    hidden = normalized
    emit()
  }
  const attachStorage = () => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== HIDE_HEADER_ENTRY_KEY && event.key !== null) return
      const next = readHidden()
      if (next === hidden) return
      hidden = next
      emit()
    }
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('storage', onStorage) }
  }
  return {
    getSnapshot: () => hidden,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setHidden,
    attachStorage,
  }
}

export type PopoverPlacement = 'right' | 'center'

/** Normalize external/stored floating window placement values; invalid values fall back to default. */
export function normalizePopoverPlacement(value: unknown): PopoverPlacement {
  return value === 'center' ? 'center' : POPOVER_PLACEMENT_DEFAULT
}

/** Preferred floating window placement; defaults to top-right ('right'). */
export function readPopoverPlacement(): PopoverPlacement {
  try {
    return normalizePopoverPlacement(readBrowserItem(window.localStorage, POPOVER_PLACEMENT_KEY))
  } catch {
    return POPOVER_PLACEMENT_DEFAULT
  }
}

export function writePopoverPlacement(placement: PopoverPlacement): void {
  try {
    storage()?.setItem(POPOVER_PLACEMENT_KEY, normalizePopoverPlacement(placement))
  } catch {
    /* storage is best effort */
  }
}

export interface PopoverPlacementPreference {
  getSnapshot: () => PopoverPlacement
  subscribe: (listener: () => void) => () => void
  setPlacement: (placement: PopoverPlacement) => void
  attachStorage: () => () => void
}

/** Reactive browser preference for the floating window display position. */
export function createPopoverPlacementPreference(): PopoverPlacementPreference {
  let placement: PopoverPlacement = readPopoverPlacement()
  const listeners = new Set<() => void>()
  const emit = () => {
    for (const listener of [...listeners]) listener()
  }
  const setPlacement = (next: PopoverPlacement) => {
    const normalized = normalizePopoverPlacement(next)
    writePopoverPlacement(normalized)
    if (placement === normalized) return
    placement = normalized
    emit()
  }
  const attachStorage = () => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== POPOVER_PLACEMENT_KEY && event.key !== null) return
      const next = readPopoverPlacement()
      if (next === placement) return
      placement = next
      emit()
    }
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('storage', onStorage) }
  }
  return {
    getSnapshot: () => placement,
    subscribe: listener => {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    setPlacement,
    attachStorage,
  }
}
