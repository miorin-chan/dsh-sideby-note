# AGENTS.local

本文件补充 [AGENTS.md](AGENTS.md)，记录边记部（Sideby Note）的项目约定。
与通用规则冲突时以本文件为准。维护文档入口见 [docs/README.md](docs/README.md)。

## 文档职责与语言

- [README.md](README.md) 是英文主用户文档，[README.zh.md](README.zh.md) 是中文版。
  两份都说明安装、使用与数据保存范围。
- 插件详情页要整体短、每项一眼能懂。在 `locale/*.json` 中设置各语言的 `meta.title` 和 `meta.description`，
  用 `meta.detail` 指向简短的打包 Markdown，使用入口和安装步骤留在 README 并用绝对 HTTPS 链接指过去。
  插件文档（含 README、详情页、设计与实现说明、本地约定）不写具体 DSH 版本号；
  宿主兼容版本统一由 `package.json` 的 `engines.dsh`、npm `dist-tag` 与 Git 标签表达。
- [产品设计](DESIGN.md)是本项目的产品设计与用户可见行为入口，定义用户问题、目标体验、
  边界与不变量；修改产品行为前先阅读它，成功标准只描述预期目标，不标记为已实现或已通过。
  [测试工程](docs/testing.md)记录代码测试的组织、运行、覆盖与 CI 门禁。
- 修改宿主存储、总结保存或失败重试时，先看[存储待修复清单](docs/storage-issues.md)中的复现条件和验收项。
- [实现说明](docs/IMPLEMENTATION.md)记录运行时契约、数据模型与构建。
  [面板 UI 规则](docs/panel-ui-rules.md)记录录入区的原生输入框能力目标、组件复用与界面约束。
  进度、排期与调试记录留在任务记录；任务收尾前将已确认的产品决定写回[产品设计](DESIGN.md)，并在任务记录中留链接。
  维护文档沿用中文。
- [本机实装与验收 SOP](docs/auto-test-sop.md)维护本地实装备份与验收步骤，
  宣发截图重拍流程见 [docs/README.md](docs/README.md#重拍宣发截图)。
- [CHANGELOG.md](CHANGELOG.md) 按版本记录用户可见变化。

## 结构与命名

- 公开 npm 包为 `@miorin/dsh-sideby-note`，Cordis 行 ID 为 `dsh-sideby-note`，界面名称为「边记部 / Sideby Note」。
  保留上游的 `dsh.aside-note` 存储键及兼容格式，具体契约见[实现说明](docs/IMPLEMENTATION.md)。
- 本插件可以独立安装、启用与停用。
  `index.ts` 与 `host/` 中的 TypeScript 源码承载宿主存储、附件和会话总结端点。
  便笺优先保存在与上游共用的宿主 `aside_note` 领域，草稿和面板布局留在浏览器。
- 客户端源码在 `src/client/`。`npm run build` 生成 `index.js`、`host/*.js` 和 `client/client.js`。
  测试直接用 `engines.node` 所支持的 Node 运行 `tests/*.test.mts`。
  Git 忽略生成的 `.js` / `.mjs` 产物，CI 核对 npm 包包含全部运行文件且连续打包得到同一份内容。
- `locale/*.json` 提供插件列表文案，`src/client/i18n/` 提供界面文案。
  更新各自的全部八种 DSH 语言，保持界面字典的键与占位符一致。
- 变更设置或依赖时遵循工作区 `tools/new-dsh-plugin/README.md` 的「Atlas 按需接入」，
  保持独立可用并同步维护 `atlas/settings.json`。

## 复用 DSH 原生界面

录入区的设计基准见[原生输入框能力与组件复用](docs/panel-ui-rules.md#原生输入框能力与组件复用)。

- 优先复用 DSH 原生组件、行为、主题 token 和同类界面布局，以减少自写代码和维护成本。
- 当前版本有受支持的运行时入口且性能可接受时，优先通过公开插槽、
  组件工厂或宿主提供的可加载模块动态复用，让宿主提供组件实现。
  只有现有组件和扩展点无法满足需求时，才补足必要的插件实现。
- 静态引入或打包官方代码或资源时，在引用处标注上游包名、版本或提交、源码路径及符号名，便于升级时回看和同步，
  并保留适用的许可证与署名。

## 开发约束

- 常见操作按钮优先使用易识别的图标，仅在图标无法明确表达操作含义时使用可见文字。
- 编写插件时，除非有特殊说明，否则使用 TypeScript。
  复用与目标 DSH 版本匹配的官方类型，在接口、配置和事件中保留类型信息，对未知输入先校验再收窄，并同步维护类型依赖。
- 新实现只使用 DSH 支持的插件 API 和扩展点。
  禁止修改 DSH 源码或安装产物，也禁止用全局猴子补丁或覆写内部实现绕过边界。
  扩展点不足时说明缺口，并将实现限制在插件能力内。

## 验证与发布

- 本地交付按[本机实装与验收 SOP](docs/auto-test-sop.md)先备份 `.dsh` 中的宿主便笺和附件，
  再构建并更新当前 profile 里的已有边记部条目。
  本地实装只复用现有 bundle 和安装来源，并在现用 GUI 验收。
  若源码接入现用 profile，备份须先于构建。
- 检出源码运行 `pnpm install --frozen-lockfile`，运行 `npm run check` 执行类型检查、构建、`tests/` 下的全部测试、
  产物校验和 DSH 类型版本校验。
- 在工作区根目录运行 `node tools/new-dsh-plugin/cli.mts --check plugins/dsh-sideby-note` 检查骨架。
- 发版前用 `npm pack --dry-run` 检查发布包内容；
  有 UI 变化时先运行 `npx @miorin/dsh-plugin-shots --write` 更新 `docs/assets/screenshots/` 并随发版前提交。
- 发布编排与 `.github/workflows/publish.yml` 同步统一使用工作区 `node tools/dsh-release/cli.mts`（`plan`
  / `prep` / `sync-workflow`），推送 `vX.Y.Z` 附注标签触发组织级 OIDC 发布工作流。
  升号条件与主版本授权遵循 [AGENTS.md](AGENTS.md#release-versioning)。

## Markdown

- 在项目根目录用 `docs/scripts/reflow md <path>` 重排改动过的 Markdown，需要 Python 3.11 或更新版本。
- 在项目根运行 `prek install` 后，钩子会重排符合条件的暂存 Markdown，跳过通用 `AGENTS.md`。
- 在 DSH 沙箱内提交时，用 `PREK_HOME="${TMPDIR:?}/prek-dsh" git commit -m "<commit message>"`，
  让 reflow 钩子照常运行，并把 `prek` 的缓存和日志写到可写的临时目录。
