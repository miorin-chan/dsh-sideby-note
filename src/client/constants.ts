/**
 * Plugin identity, storage keys, limits and platform helpers.
 *
 * Everything whose value is part of the on-disk contract lives here; the
 * storage modules and the panel import it instead of repeating literals.
 */
/** Locale namespace of this plugin's copy (also binds the renderer's `t` prop). */
export const NS = 'dsh-sideby-note'
/** Locale namespace of the texts that load with the panel. */
export const PANEL_NS = 'dsh-sideby-note.panel'
/** Sidebar launcher id and the main panel key it addresses. */
export const PANEL_ID = 'dsh-sideby-note'
/** Session-scoped memo store used by the popover and the session-header entry. */
export const SESSION_STORAGE_KEY = 'dsh.sideby-note'
/** Notes shared by every session of one workspace; kept beside the session key. */
export const WORKSPACE_STORAGE_KEY = 'dsh.sideby-note.workspaces'
/** Unsaved composer drafts, restored when the panel is reopened. */
export const DRAFT_STORAGE_KEY = 'dsh.sideby-note.drafts'
/** Receipts for a completed handoff whose archive write still needs a retry. */
export const ARCHIVE_RETRIES_KEY = 'dsh.sideby-note.archive-retries'
/** Last chosen list scope: the workspace list or the session list. */
export const SCOPE_MODE_KEY = 'dsh.sideby-note.scope-mode'
export const SCOPE_MODE_DEFAULT = 'workspace'
/** Remembered expand/collapse state of the open/archived sections. */
export const SECTION_STATE_KEY = 'dsh.sideby-note.sections'
export const SECTION_STATE_DEFAULT = { open: true, done: false }
export const SECTION_ORDER_KEY = 'dsh.sideby-note.section-order'
/** Visibility preference for the session header button. */
export const HIDE_HEADER_ENTRY_KEY = 'dsh.sideby-note.hide-header-entry'
export const HIDE_ENTRY_DEFAULT = true
/** Preferred placement of the floating notes popover: top-right (default) or centered in main. */
export const POPOVER_PLACEMENT_KEY = 'dsh.sideby-note.popover-placement'
export const POPOVER_PLACEMENT_DEFAULT = 'right'
/** How long the inline clear-completed confirmation waits before it dismisses itself. */
export const CLEAR_CONFIRM_MS = 5000
/** Persisted width of the experimental right-side panel. */
export const PANEL_WIDTH_KEY = 'dsh.sideby-note.panel-width'
export const PANEL_DEFAULT_WIDTH = 360
export const PANEL_MIN_WIDTH = 280
export const PANEL_MAX_WIDTH = 720
/** Persisted height of the experimental right-side panel; 0 means content-sized. */
export const PANEL_HEIGHT_KEY = 'dsh.sideby-note.panel-height'
export const PANEL_MIN_HEIGHT = 240
/** Same-origin host endpoint owned by this package (keep in sync with host/store-route.js). */
export const HOST_STORE_PATH = '/dsh-sideby-note/store'
/** Browser-side marker: written only after the one-way switch to host storage succeeded. */
export const STORAGE_MODE_KEY = 'dsh.sideby-note.storage-mode'
/** Browser-side notice dedupe record: { code, at }. */
export const STORAGE_NOTICE_KEY = 'dsh.sideby-note.storage-notice'
/** Hydration/notice dedupe window for repeated failures. */
export const STORAGE_NOTICE_MS = 24 * 60 * 60 * 1000
/** A snapshot is small; anything slower than this is a broken host, not a busy disk. */
export const HOST_READ_TIMEOUT_MS = 4000
/** A durable write includes fsync; allow a slow disk but never hang the panel. */
export const HOST_WRITE_TIMEOUT_MS = 10000
