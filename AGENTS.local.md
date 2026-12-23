# AGENTS.local

Project rules for Sideby Note (边记部).
This file supplements [AGENTS.md](AGENTS.md) and takes precedence where the two conflict.
Inside `default-workspace`, shared plugin development, UI, Atlas, and release rules live
in the workspace root's `AGENTS.local.md` and `.agents/skills/`; keep only rules specific to this bundle here.

## Documentation and locales

Keep `README.md` (English) and `README.zh.md` (Chinese) for users; both cover installation,
usage, and where data is saved.
Write maintenance documents in Chinese and index them in [docs/README.md](docs/README.md).
Before starting, read the one for the task:

| Task | Document |
| --- | --- |
| Product behavior | [Product design](DESIGN.md) |
| Runtime contracts, data model, and build | [Implementation notes](docs/IMPLEMENTATION.md) |
| Host storage, saving summaries, or retrying failures | Reproduction and acceptance items in [storage issues](docs/storage-issues.md) |
| Input area and panel UI | [Panel UI rules](docs/panel-ui-rules.md) |
| Test organization, coverage, and CI gates | [Testing](docs/testing.md) |
| Local installation and acceptance | [Local acceptance SOP](docs/auto-test-sop.md) |

- `locale/*.json` holds the plugin list text and `src/client/i18n/` the UI text.
  Maintain all eight DSH locales in both, and keep the UI dictionaries' keys and placeholders identical.
- Keep the plugin page to a short `meta.description` plus one image and a guide link in `docs/DETAIL.md` (English)
  and `docs/DETAIL.zh.md` (Chinese); other locales fall back to English.

## Structure and boundaries

- Keep this bundle independently installable and toggleable,
  using supported DSH plugin APIs only (do not modify DSH or patch its internals).
  Update `atlas/settings.json` when settings or dependencies change.
- The npm package is `@miorin/dsh-sideby-note`, the Cordis row id is `dsh-sideby-note`,
  and the UI name is 边记部 / Sideby Note.
  Keep the upstream `dsh.aside-note` storage key and compatible formats, as specified
  in the [implementation notes](docs/IMPLEMENTATION.md).
- `index.ts` and `host/` hold the Host storage, attachments, and session summary endpoints;
  client source lives in `src/client/`.
  Generated `.js` and `.mjs` files are ignored by Git.
- Save notes in the Host `aside_note` domain shared with upstream; drafts and panel layout stay in the browser.

## Reusing native DSH UI

The [input area rules](docs/panel-ui-rules.md#原生输入框能力与组件复用) set the design baseline.
Prefer reusing host components at runtime.
When official code or styles must be included statically, annotate the reference with the upstream package,
version or commit, source path, and symbol name, and keep the license and attribution.

## Build, check, and release

- For local delivery, follow the [SOP](docs/auto-test-sop.md): back up the Host notes and attachments in `.dsh` first,
  then build and update the existing Sideby Note entry in the current profile.
  Reuse the existing bundle and installation source, and accept the result in the GUI in use.
  When the source is linked into the current profile, the backup must come before the build.
- Run `pnpm install --frozen-lockfile` on checkout, and `npm run check` after changes.
- Before a release, inspect the package with `npm pack --dry-run`; if the UI changed,
  first [retake the promotional screenshots](docs/README.md#重拍宣发截图).
- Format edited Markdown with `docs/scripts/reflow md <path>`, and run `prek install` once
  after cloning, because Git does not copy hooks (in the DSH sandbox,
  commit with `PREK_HOME="${TMPDIR:?}/prek-dsh" git commit -m "..."`).
