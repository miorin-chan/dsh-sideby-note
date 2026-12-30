/**
 * Identity of the host-side note domain, kept free of the schema module so a
 * missing `zod` can only fail the storage endpoints, never plugin activation.
 */
export const DOMAIN_NAME = 'sideby_note'
/** Read-only import source for 0.1.13 and 0.1.14. Remove the reader in 0.1.15. */
export const LEGACY_DOMAIN_NAME = 'aside_note'
/** Domain format version; bump only with `compatibleVersions` per DSH docs. */
export const DOMAIN_VERSION = 1
/** Table names; each must match the backend's unit-name rule. */
export const TABLES = Object.freeze({
  sessions: 'sessions',
  workspaces: 'workspaces',
  forwarded: 'forwarded',
})
