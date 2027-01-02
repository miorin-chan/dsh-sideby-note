# 边记部（Sideby Note）实现说明

面向维护者的实现说明。产品设计与用户可见行为见[产品设计](../DESIGN.md)，界面约束见[面板 UI 规则](./panel-ui-rules.md)，
测试与 CI 门禁见[测试工程](./testing.md)。

## 1. 形态与运行时契约

边记部的**界面在浏览器半侧，数据在宿主半侧的本地文件**：浏览器拿不到 `$DSH_HOME`，
所以宿主用 DSH 官方存储（`ctx.storageDomain` + JSON 后端）维护 `~/.dsh/storages/sideby_note.json`，
浏览器经同源 `fetch` 访问。
`index.ts` 负责注册便笺存储、附件、本机多附件剪贴板与会话总结端点，构建后由 `index.js` 加载。
浏览器的同步读由启动时 hydrate 的内存快照兜住。

- `package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`dsh.client` 声明 `./client` 与需要预注入的宿主模块。
- 壳把 `./client`（即 `client/client.js`）当 classic script 加载：`window.__ModuleLoader__.load({ id, factory })`。
  `factory(require)` 里的 `require` 绑定到冻结的模块表，只认 `react`、`react/jsx-runtime`、`react-dom`、
  `react-dom/client`、`@deepseek-ai/dsh-client-ui-primitives`；其余依赖全部内联。
- 样式以 `import css from './styles/*.css?inline'` 内联，由入口插入 `<style data-dsh-plugin="dsh-sideby-note">`，
  dispose 时移除。
  启动时插入 `entry.css`，面板加载后再插入 `panel.css`，见[面板按需加载](#面板按需加载)。
  各部分挂在宿主的不同插槽，不在同一棵 React 树里，所以样式都放在文档级。
- 浏览器侧用 `slots`（`main` 与 `sidebar.panellist` / `sidebar.panellist.trailing` 提供左侧栏全局面板入口、
  展开态行尾待续数与主列全局视图、`plugins.bundle.config` 渲染插件详情页设置、
  `conversation.composer.dock` 捕获当前会话、`conversation.hero.options` 捕获空白新会话、
  `conversation.session.header.utilities` 渲染可选的常规会话顶部入口、`shell.overlay` 渲染可选空白新会话角落入口、
  浮窗与全局 Toast）与 `locale`（注册字典、绑定 `t`，并订阅语言变化让已打开的面板与设置页就地换语言）。
  提供 `shortcuts` 服务时，浏览器侧同时注册面板切换命令，由 DSH 管理键位和用户偏好，
  按浏览器偏好在右上角（默认，同时显露顶部入口按钮）或 `main` 主内容区中央打开或收起浮窗。
  宿主侧使用 `webServer`（路由）、`connection`（校验 Web 请求）与 `storageDomain`（存储领域），
  存储服务缺失时路由返回 503，客户端据此不切换。
- `/sideby-note` 与 `/summarize-note` 通过 `inputTriggers.registerSource` 注册，
  由 `@miorin/dsh-client-micro-ui/slash-command` 的 `createSlashCommandSource` 统一承担行首候选、
  `name`/`label` 排序搜索、菜单/空格/`matchClaim` 认领与附件拒绝。
  每条指令在 `ui/noteCommands.ts` 用一个 `DraftCommand` 声明文案、参数提示、长度 budget、
  是否允许为空、拒绝条件与提交逻辑；新增指令只需扩展此列表。
  超长确认记录 `(command, text, draftRev, failed)`：未编辑再按一次回车即可确认，
  编辑会撤回确认，失败后重试同一段内容不再重复提示。
  草稿清空与错误提示交由 DSH 的 `CommandClaim` 提交机接管，插件只在成功时发出成功 toast，
  不再监听全局 `keydown` 或手工截断草稿。
- 回复操作栏按钮注册在 `conversation.chat.assistant-actions`，`order` 为 25。
  宿主的朗读和消息翻译插件用 20，引用到新对话与提炼会话两个插件用 30 和 35，原生分叉固定排在整个插槽之后。
  按钮按 `turn-tail` 数据找出最后一条有正文的回复。
  总结回合只调用工具、没有正文，因此总结后按钮仍留在原回复下。
  按钮与 `/summarize-note` 共用 `ui/summaryRequest.ts` 的同一个实例，任一入口都能重试另一入口未保存的摘要。
  请求期间按钮带 `data-action-ongoing`，让宿主保持操作栏可见。
- 两个入口在发送时读取当前界面语言 `locale`，随 `instruction` 与 `retryOnly` 一起提交。
  宿主校验语言和要求的类型，按 `JSON_BODY_LIMIT` 限制请求体大小。
  要求单独成段放在默认写法之后，固定约束排在最后，保存工具的参数说明也随之改用中性描述。
  宿主把要求与未保存的摘要一起保留。相同或空的要求只重试保存，不同的要求返回 `retry-pending`。
  客户端的重试标记会随页面刷新丢失，因此以宿主的判断为准。
  宿主启动时只为总结注册 owner 专用的 Connection 路由。
  请求通过检查后，`host/summary.ts` 按需加载 `host/summary-tool.ts`，
  由 `host/summary-prompt.ts` 按主语言码选取提示词与通知，缺省或不支持时用英语。
  如果等待期间出现新回合、待处理消息或 Agent 更换，本次请求不再唤醒会话。
  DSH 在 `agent/pre-step` 前解析工具，因此在 `followup` 前将保存工具和两个监听一起挂到目标 Agent。
  唤醒消息使用自定义非人类来源 `sideby-note-summary`（携带标准 `form: 'notice'` 与单行 `summary`）而不是
  `kind: 'user'`，让 DSH 将其归类为默认折叠的 `turn-trigger` 通知行（当前 DSH 对第三方触发源固定显示「收到执行请求」，
  插件不覆写全局 `turn-trigger` 槽位），避免以人类气泡铺开提示词正文或污染会话标题、导航预览与人类权限。
  `save_sideby_summary` 通过 `output.presentationMeta` 写入结构化便笺正文与保存状态，
  客户端经公开 `tool.call.toolview` 槽位（`key: 'save_sideby_summary'`）挂载 `SummaryToolRow`，
  复用宿主 `DisclosureRow`、`TextShimmer` 与 `InspectButton` 呈现本地化工具行，并兼容无 `meta` 的历史调用记录。
  `agent/pre-step` 核对进入回合的请求，`session/event` 在目标回合结束时立即撤销这组注册。
  流程退出或插件卸载也会清理。保存失败时保留原文与原目标，再次总结只重试存储，不注册工具。
- 存储切换是**一次性**的：启动探测宿主 → 可用则迁移后单向使用，不可用则留在 `localStorage` 并提示；
  标记只在成功后写，之后不再回退（见 [上游存储迁移设计 §7](./design/host-storage-migration.md)）。
- 顶部入口与浮窗位置受两个浏览器本地设置控制：`dsh.sideby-note.hide-header-entry`（默认隐藏）
  与 `dsh.sideby-note.popover-placement`（`'right' | 'center'`，默认 `'right'`）。
常显入口或右上角浮窗打开期间，常规会话通过官方 `conversation.session.header.utilities` 槽位挂载入口按钮，
空白新会话由 `shell.overlay` 向 header corner 退路 portal；平时隐藏时可通过 `sidebar.panellist` 进入主列全局面板，
或在会话中按快捷键按所选位置打开浮窗（缩放把手随显示状态在左下角与右下角间动态切换）。
- 主列全局面板与浮窗共用同一套 `MemoPopover` 视图组件（`surface: 'main' | 'popover'`），不维护第二套便笺实现。

### 原生输入框接入

录入区的设计目标见[原生输入框能力与组件复用](./panel-ui-rules.md#原生输入框能力与组件复用)。
`ComposerForm` 持有面板内的文件选择、粘贴与拖放。
`fileDrag.read()` 解析 Web 应用内的原图或附件拖拽，桌面文件拖放直接读浏览器提供的 `File`。
`shell.overlay` 用 portal 将面板渲染到 `body`，
面板通过 `renderFactorySlot('conversation.images.content', …)` 把授权读取的原图预览 URL 交给宿主，
图片回退缩略图在宿主提供 `DraggableImage` 与 `fileDrag.actions` 时同样走原生拖出。
`AttachmentRail`、`FileCard` 和缩略图回退样式固定版本静态复用。
媒体预览、原生拖出、右键保存和填入会话共用便笺的原件接口。
所有已保存附件在草稿与便笺中统一通过边记部专属菜单目标接入宿主 `contextMenus`：
图片缩略图和大图（`dsh-sideby-note.image`）经 `contextMenus.resolve` 复用宿主图片操作并按操作 ID 去掉重复的保存入口；
非图片文件卡及图片预览失败后的回退卡片（`dsh-sideby-note.file`）在宿主同时提供 `contextMenus` 与 `fileActions` 时，
按需通过 `readAttachment` 读取原件并调用 `fileActions.save`（有「另存为」时仅提供「另存为」，否则提供「下载」），
保存后复用宿主 `contextMenus.notify` 与可选 `remote.desktopFiles.open` 显示位置反馈。
菜单显示、选中执行、反馈和浮窗点外收起白名单均与宿主协同。
所有已保存的非图片文件卡与回退卡片通过 `ctx.fileDrag.actions` 接入原生文件拖出：
在指针悬停或主键按下时按需读取原件并准备拖出，离开或卸载时立即中止并释放，保留原始扩展名以免通用 MIME 改写后缀，
并在手动排序的 `useRowReorder` 中放行 `[draggable="true"]` 避免劫持拖出。

便笺上传用原有字节端点，文件卡独立显示传输进度与失败。
宿主确认原件后，草稿立即保存对应引用，保持文件选择顺序。
未完成和失败的 `File` 由当前页面持有，可跨面板关闭和会话切换恢复，刷新后需重新选取。
保存便笺前处理完所有上传项，包括重试或移除失败项。

「填入」经目标会话的原生粘贴入口交接，核对附件 ID 与正文提交到草稿后的结果再归档。
会话附件栏继续显示上传进度和失败。归档失败在当前标签页保留重试记录，再点只重试归档。
混合写入中断时仅尝试移除本次确认加入的草稿 ID。
当前 DSH 的公开移除方法只更新草稿列表，上传及资源释放由原生附件栏管理。
完整的原子交接仍需要宿主提供成批接收和回滚接口。

宿主的 `requestDraftInitialization({ whenDraftExists: 'append' })` 可保留已有引用和附件，
会在已有尾换行后多加一个段落分隔，并把追加合并到编辑历史。
填入沿用可单独撤销的原生粘贴。`conversation.composer.dock` 提供会话绑定的读写接口。
每个会话的 Lexical 编辑器支持一个可编辑根，复用完整录入区需要可绑定独立便笺草稿的宿主入口。

### 语音输入接入

语音输入复用 DSH 可选「语音输入」Bundle 挂载的 `remote.speech` Cordis 服务，不新增 Host 路由。
构建时内联的共享包 `@miorin/dsh-voice-dictation` 提供录音采集、WAV 和 Base64 编码、草稿插入与润色操作。
`panel-chunk.ts` 调用其中的 `connectVoice(ctx)`，由它跟随语音服务、语音设置页和润色计划的挂载与卸载。
源码通过 `link:../../packages/dsh-voice-dictation` 使用工作区版本。
先在共享包执行 `pnpm run build`，再安装并构建便笺插件。
音频仅发送给 `remote.speech`。完整插入后，共享包通过 `miorin/dictation-refine/plan` 查询可选润色计划。
仅计划中的文本回调接收听写片段。没有监听器时保留原文，便笺不持久化润色历史。

当前 DSH 的原生 `VoiceInput` 挂在会话槽位 `conversation.input.activity`，通过会话的 `inputActions` 写草稿。
宿主没有公开能绑定独立草稿的语音组件工厂，也未单独公开录音器和波形组件。
边记部通过已有的原语入口使用 `Button`、图标、`StateDot`、`Tooltip` 和 `observeComposition`。
`createVoiceControls` 绑定共享听写包的 `VoiceControls`、`useVoiceDictation` 和八语种文案。
提交时调用 `clearAction()`，退回便笺时取消旧操作。
面板和草稿各自的会话、工作区及关闭状态构成 `scopeKey`，变更时共享包自动清理旧控制器。
润色只使用草稿实际绑定的会话与工作区，不传未归属清单的内部标识。
`useComposerDraft.insertDraftText` 是语音文本唯一的落盘入口，与键盘输入共用 `saveDraft`。

### 草稿术语校对接入

浮窗和全局面板不再通过独立工厂挂载校对界面，而是直接由共享的 `useVoiceDictation` 监听 `miorinDraftGlossary` 服务，
将草稿归属（`workspaceId: owner`，未归属时传 `null`）与响应式的 `composing` 组字状态一并交给共享控制器。
展开的 `[data-voice-review]` 仅通过 `usePanelEscape` 拦截 `Esc`，使 `Esc` 收起对照层而不关闭浮窗；
聚焦在某个 `[data-voice-edit]` 修改词上时按 `Space` 切换该词，而在顶部录入区任一位置按 `Enter` 均直接保存眼前所见草稿。

## 2. 目录

```text
src/client/
├─ index.ts              # apply(ctx)：样式、locale、slot 注册、入口与 Toast 座位
├─ panel-chunk.ts        # 面板的组件、文案、样式与语音接入，首次显示面板时执行
├─ constants.ts          # 包身份、存储键与上限常量
├─ scope.ts              # 会话 → 工作区绑定与筛选/写入目标解析
├─ env.d.ts              # 客户端环境类型声明
├─ i18n/                 # 启动时用到的文案：zh.ts（键定义源）、其余 7 种 DSH 语言与英文回退
│  └─ panel/             # 只有面板用到的文案，结构相同
├─ domain/               # 纯领域逻辑（不 import React）：三态关联、清洗、排序、递入与剪贴板
├─ storage/              # 浏览器本地草稿/偏好/回退存储与宿主 HTTP 同步层
├─ ui/                   # 面板组件、详情页设置、总结按钮与工具行、斜杠命令、语音/术语接入与 hooks
└─ styles/               # 全局 .dsh-an-* 规则：entry.css 含 --an-* 尺度与启动时用到的部分，panel.css 只管面板
index.ts                 # 宿主入口，注册便笺存储、附件与会话总结端点
host/                    # TypeScript 宿主模块（构建产物与源码同目录，Git 忽略）
scripts/                 # 客户端构建、DSH 类型钉住与截图场景脚本
client/client.js         # esbuild 生成并压缩的浏览器产物，每个页面都加载（Git 忽略，随 npm 包发布）
client/client.panel.js   # 同上，首次显示面板时执行
client/*.js.map          # 两者的源码映射，只供 DevTools 使用（Git 忽略，不随包发布）
index.js                 # tsc 生成的宿主入口（Git 忽略，随 npm 包发布）
cordis.patch.yml         # profile 组合里的一行
atlas/settings.json      # Atlas Profile 只读详情声明
tests/                   # Node 测试与 jsdom / 内存存储替身
docs/assets/screenshots/ # README、详情页与市场截图
```

## 3. 模块职责

| 层 | 模块 | 职责 |
| --- | --- | --- |
| 入口 | `index.ts` | 注入样式 → 注册字典 → 座位入口/Toast/slot，首次显示面板时执行 `panel-chunk.ts` |
| 身份 | `constants.ts` | 包与插件的 id、`dsh-an-*` 相关的键与上限 |
| 文案 | `i18n/`、`i18n/panel/` | 两处的 `zh.ts` 分别定义 `MessageKey` 与 `PanelKey`；其余 7 种 DSH 官方语言用 `Record<…, string>`，缺键编译失败；`makeSay` 的键类型只含对应字典，启动部分误用面板文案也编译失败；运行时未知语言或缺键一律回退英文 |
| 领域 | `domain/binding.ts` | 三态关联（`session` / `workspace` / `none`）的归一化分类、默认仅绑工作区的草稿解析、录入区循环切换（`nextComposerBinding` / `nextBindingActionKey`）与标签文案格式化（`describeDestination`） |
| 领域 | `domain/budget.ts` | 按文字密度计算长度的 `textWeight` 与两个长度 budget |
| 领域 | `domain/items.ts` | `normalizeItems`（防御性清洗、去重）、归档排序、`moveOpenItem`（只重排待续，归档留在原槽位）、相对时间文案 |
| 领域 | `domain/clipboard.ts` | 纯文本复制、浏览器单图转 PNG 写入，以及本机多附件剪贴板探测与调用 |
| 领域 | `domain/takeout.ts` | 逐件复制并归档的纯步骤规划（`planCopyArchiveStep`）与剩余内容投影 |
| 领域 | `domain/editor.ts` | 找到页面上属于某个会话且可编辑的输入框 |
| 领域 | `domain/forward.ts` | 确定目标会话，经原生粘贴交接有序附件与正文，支持插入 `@deepseek-ai/dsh-session-reference/grammar` 跨会话引用芯片并核对草稿结果 |
| 存储 | `storage/copyProgress.ts` | 页内内存态消费进度（按 `noteContentKey` 索引，支持订阅、推进与一键撤销） |
| 存储 | `storage/draftUploads.ts` | 按草稿跟踪上传状态和顺序，逐个保存成功的原件引用 |
| 存储 | `storage/workspace.ts` | 读写各工作区清单，供面板筛选和汇总。宿主写入使用 `list.patch` diff，本地写入先合并并发变更 |
| 存储 | `storage/merge.ts` | 本地回落模式的按 id 合并：双方新增都保留，同一条目取较新的 `updatedAt`，本页相对上次读取删除的条目不再复活 |
| 存储 | `storage/boot.ts` | 启动探测、一次性迁移、模式标记与提示；不可用不切换，成功后单向 host |
| 存储 | `storage/state.ts` / `host-client.ts` / `ops.ts` | 内存快照、同标签广播、同源 HTTP、按 key 串行与乐观/回滚策略 |
| 存储 | `storage/legacy.ts` | 旧 `localStorage` 快照（迁移来源）、`dsh.sideby-note.storage-mode` 切换标记与 `dsh.sideby-note.storage-notice` 提示去重 |
| 范围 | `scope.ts` | 解析当前会话的工作区归属，区分列表筛选和新增便笺的写入目标 |
| 存储 | `storage/prefs.ts` | 筛选选择在宿主模式写入 `global`，面板宽高、分区状态、顶部入口显隐开关与浮窗显示位置留在设备本地 |
| UI 组件 | `ui/MemoPopover.ts` | 组合面板 hook 与组件，同时承载 `shell.overlay` 浮窗（右侧锚定或 `main` 区域居中，动态切换缩放把手角位）与 `main` 全局面板视图 |
| UI 组件 | `ui/BundleSettings.tsx` | 插件详情页设置面板（`plugins.bundle.config`），基于 `@miorin/dsh-plugin-knobs-ui` 提供「隐藏顶部入口按钮」开关与「浮窗显示位置」分段选择 |
| UI 组件 | `ui/SummaryAction.tsx` | 最后一条回复下方的总结按钮，以及按钮与会话捕获共用的可总结判断 |
| UI 组件 | `ui/summaryRequest.ts` | 向宿主请求总结，记录每个会话未保存摘要的要求，供重试使用 |
| UI 组件 | `ui/SummaryToolRow.tsx` | 通过 `tool.call.toolview`（`key: 'save_sideby_summary'`）渲染本地化总结工具行与展开详情卡片，兼容无 `meta` 的旧记录 |
| UI 组件 | `PanelHead` / `ScopeSwitch` / `ComposerForm` / `NoteList` / `ClearConfirm` / `TodoRow` / `EmptyState` | 纯展示，数据与回调由面板传入 |
| UI 组件 | `ui/NoteText.ts` | 便笺正文与长便笺折叠。按 `scrollHeight` 计算实际行数，宽度变化时重新判断，展开状态不落盘 |
| UI 组件 | `PanelFooter` | 仅在写入失败时渲染面板底部的保存警告 |
| UI 组件 | `ui/voice.ts` | 为[共享听写控件](#语音输入接入)绑定 React 和原生组件 |
| UI hooks | `useSessionMemoStore` / `usePanelGeometry` / `useSections` / `useComposerDraft` / `useNoteActions` / `useRowReorder` / `useClearConfirm` / `useListEdge` / `usePanelEscape` | 把状态与副作用从 JSX 里分离；每个 hook 只做一件事 |
| UI 基础设施 | `primitives` / `position` / `toastSeat` / `headerEntry` | 共享图标、Switch、SegmentedControl 与 Tooltip、浮层定位（右侧/`main` 区域居中与动态缩放角位）与吸顶、跨面板 Toast、可选宿主 header 入口与侧栏图标 |

约定：`domain/` 与 `storage/` 不 import React；需要 React 的状态放 `ui/use*.ts`。
浏览器半侧不碰 Node 内置模块与 `process`（契约测试会拦）。

## 4. 数据模型

便笺以 DSH 官方存储的领域写进宿主的 **`$DSH_HOME/storages/sideby_note.json`**（`single` 布局，整文件原子替换）：

```json
{
  "unit": { "name": "sideby_note", "version": 1 },
  "global": { "version": 1, "sidebyNoteScopeMode": "workspace", "sendShortcut": "enter", "forwardPrefix": "…" },
  "tables": {
    "sessions": {},
    "workspaces": { "<workspaceId>": { "workspaceId": "…", "updatedAt": 0, "items": [], "seededSessionIds": [] } },
    "forwarded": { "ws:<workspaceId>": { "<itemId>": true } }
  }
}
```

- `workspaces` 存放所有当前便笺，包含专用的未分配工作区 `sideby-note:unassigned`。
  宿主格式保留 `sessions` 表的 schema 来读取旧会话记录，迁移成功后该表为空。
- `global` 存筛选偏好与迁移标记。
  导入时保留 `scopeMode`、`sendShortcut`、`forwardPrefix` 与 `forwarded` 表，旧插件无法看到导入后的新编辑。
  边记部界面按自己的快捷键与归档规则运行。
- 浏览器在宿主之外仍保留设备本地状态（`localStorage`）：面板宽高、分区展开、
  顶部入口显隐偏好（`dsh.sideby-note.hide-header-entry`，默认隐藏）、
  浮窗显示位置偏好（`dsh.sideby-note.popover-placement`，默认 `'right'`）、首次打开标记、
  未提交草稿（`dsh.sideby-note.drafts`，单条全局记录；旧的按工作区/会话分键格式不再读取）。
- 领域 `version` 是当前格式版本；读旧版本要配 `compatibleVersions`，删字段前必须重写所有记录（官方无值迁移 runner）。
- `Note` 形如 `{ id, text, done, createdAt, updatedAt, completedAt?, attachments?, linkedSessionId? }`；
  `text` 长度与**清单条数都不设上限**。
  长度 budget 只在客户端 `domain/budget.ts` 计算，宿主不校验也不截断。
- 旧版本（0.1.7 及更早）和上游 `dsh-aside-note` 的 schema 要求 `text` 不超过 280 字符，
  读到更长的便笺时会拒绝打开整个存储领域，文件内容不受影响。
  放宽约束不改变格式，因此领域 `version` 保持不变；换回旧版本前需先缩短这些便笺。
- 每次写入整文件替换；数据量远小于文件系统压力，写入排队由领域写链串行化。

### 工作区归属与筛选

「全局」汇总所有工作区清单，包括未分配工作区。「工作区」只显示当前绑定的工作区，绑定后即可选择。
两个筛选下新增便笺默认写入当前工作区，处于独立会话或将草稿显式切为「未绑定」时写入专用的未分配工作区。
全局列表中的行保留所属工作区，归档、退回及重新提交等操作默认写回该工作区。
同一条 id 可出现在不同工作区，相应行通过工作区和便笺 id 一起定位。

便笺关联由存储归属（真实工作区或 `sideby-note:unassigned`）与可选的 `linkedSessionId` 共
同构成三态模型（`domain/binding.ts`）：`session`（绑定会话，保留其工作区归属）、`workspace`（仅绑定工作区，
无 `linkedSessionId`）、`none`（未绑定，存于 `sideby-note:unassigned` 且无 `linkedSessionId`）。
手动新草稿与 `/sideby-note` 默认仅绑定语境推导出的默认工作区（无工作区时为 `none`），不自动写入 `linkedSessionId`；
仅会话总结或用户通过录入区左下角切换按钮 / 行尾归属菜单显式选择「绑定到当前会话」时才写入 `linkedSessionId`。
`MemoPopover.ts` 对空白未钉住的录入草稿按 6 级优先级推导默认工作区：
顶栏当前显式筛选的真实工作区 → 当前对话所属工作区 → `miorinArchivedSessionViewer` 正在查看的归档会话所属
工作区 → `recentContextWorkspace()` 最近活跃对话所属工作区 → 当前可见活跃会话所属工作区 → 工作区目录首项，
仅当目录为空时回退为 `UNASSIGNED_WORKSPACE`。
录入区工具栏左下角由固定原点 `28×28` 切换钮（`nextComposerBinding`）与伴随区组成（「仅工作区」接纯工作区下拉
`WorkspacePicker`，「绑定会话」锁定为会话工作区并按「先会话、后工作区」展示且无下拉框，
「不绑定」显示静态「未归属」且无下拉框），行尾归属按钮统一展示当前状态并打开一步改绑菜单（`RowBindingMenu`）；
`ui/WorkspacePicker.ts` 收敛唯一一套 `WorkspaceMenu` 内核，统一承载 `WorkspacePicker`、`ScopePicker`、
`TargetWorkspacePicker` 与 `RowBindingMenu`，支持跨工作区原子迁移 `list.move`（按 `opId` 幂等去重、
遇同 ID 重新分配、不误删附件）或浏览器单次原子写入。
旧记录缺少 `linkedSessionId` 时按归属读作 `workspace` 或 `none`，旧会话清单迁移也不推断会话绑定。
引用失效不会删除条目或附件，可以继续通过归属菜单改绑或解除。
切回不识别 `linkedSessionId` 的旧版或上游插件并改写条目时，会话绑定可能丢失。

### 旧会话便笺迁移

迁移用 DSH 的完整工作区成员关系解析旧会话记录，包含当前面板以外的会话和工作区。
拿到完整成员关系后，将其中找不到归属的记录移入未分配工作区。

每个目标工作区按便笺 id 合并，同一工作区内 id 重复时保留工作区已有版本，旧记录中其余便笺也一并保留。
迁移会检查旧版仅复制便笺时已记录在 `seededSessionIds` 中的会话，找出旧记录独有的便笺。
确认目标工作区已持久化合并后的便笺，才删除对应的旧会话记录。
若在两步之间中断，重试按同一工作区内的 id 合并。

### 存储键过渡

0.1.12 及以前直接使用上游键。之后两个发布版本读取旧键，只写入新键。
按补丁版本连续发布时，0.1.13 和 0.1.14 提供导入，0.1.15 移除旧领域探测和浏览器旧键读取。
清理兼容逻辑时保留新领域中断导入的恢复能力、浏览器转宿主、会话便笺归入工作区的逻辑和 v1 格式。

宿主从 `aside_note` 向空的 `sideby_note` 导入。新领域已经保存数据时，不合并或覆盖。
宿主没有跨表事务。先将旧快照存入新领域的 `global.domainImport`，再按键补齐三个表，全部写入后改为 `complete`。
出现中断时从暂存快照继续，完成前不对外提供部分结果。
该内部字段不发给客户端。两个领域共用默认附件目录。
删除附件前检查新旧引用，无法确认原引用时保留文件。
旧领域使用 JSON 而新领域使用其他后端时，旧附件仍可读取和复制。
上传新附件需要为新领域配置 JSON 后端。

浏览器只从 `dsh.aside-note` 系列键补齐新键，优先检查宿主模式标记，避免把过期的浏览器便笺导回宿主。
写新键失败时仍可读取旧值，之后读取时再尝试复制。
若浏览器一直拒绝保存，首次切换的标记无法跨重启保留。
新旧位置不双写。旧清单与附件目录的备份方法见[本机验收流程](auto-test-sop.md)。

### 浏览器与宿主存储切换

**切换状态机**（[上游存储迁移设计 §7](./design/host-storage-migration.md)）：

| 状态 | 触发 | 行为 |
| --- | --- | --- |
| 未切换 | 宿主可用且为空 | 有浏览器旧数据则执行两阶段 `migrate`，成功后写浏览器切换标记 |
| 未切换 | 宿主可用且非空 | 写标记，不迁移；本地旧数据保留并提示 |
| 未切换 | 宿主不可用 | 留在 `localStorage`，提示一次（24h 去重），下次启动重试，不写标记 |
| 已切换 | 宿主可用 | 正常读写 |
| 已切换 | 宿主不可用 | 错误态，只读本次快照或空清单，暂停写入，面板内显示原因与「重新连接」 |
| 任意 | 新领域或迁移所需的旧领域已被占用 | 提示解除占用后重连，暂停写入，避免产生两份清单 |

DSH 在同一进程中只允许一个使用者打开同一领域。
迁移前请停用旧插件。

**本地回落模式**（尚未切换或宿主不可用时的 `localStorage` 路径）：

- `dsh.sideby-note`、`.workspaces`、`.drafts` 读取前先校验；解析失败或字段类型不对，
  原始字符串先写到 `<键>.corrupt`（同一键只保留最后一份损坏内容），再把该键当作空清单继续，下一次写入不会静默覆盖证据。
- `writeWorkspaceRecord` 先读回最新工作区记录，再按 id 合并（`storage/merge.ts`）。
  两个标签页同时记便笺时双方新增都保留；同一条目冲突取 `updatedAt` 较新的一方；
  本页相对上次读取删除的条目不被并发写入复活（反向可能复活，宁可复活不丢）。
- 本地存储按浏览器 origin 隔离：桌面端与 `http://127.0.0.1:<port>` 是不同 origin 的两份数据；
  仅当整站存储被拒绝时 `storage()` 才返回 `null`，更常见的是写失败（配额/磁盘/profile 只读）返回 `false`。
  迁移到宿主后这一层只作为回退与恢复来源。

录入区草稿在 `dsh.sideby-note.drafts` 保存单条全局记录（`storage/drafts.ts`），浮窗、
全局面板与各会话读写同一份记录，切换工作区、会话或列表筛选不会换一份草稿。
有内容的草稿保存显式的目标工作区与可选的会话关联，切换上下文后保留，可通过关联按钮修改；
空白草稿不固定归属，下一份草稿恢复当前上下文。
升级前按工作区或会话分键保存的旧格式不再读取，新版本第一次写入草稿时覆盖旧格式。

面板里只有顶部一个编辑区。行尾「退回」把便笺从所属清单移回录入区，带回正文与附件，桌面端自动聚焦。
提交后重新加入原工作区。录入区已有内容时提示先处理当前草稿。
普通录入时按 Enter 添加便笺，按 Shift+Enter 换行，输入法选词时的 Enter 交给输入法。

「填入」把原始附件追加到当前会话草稿，并在已有正文之后另起一行追加便笺正文。
双面板统一由左侧主操作承担写入、跳转或跨会话召回续接：浮窗中绑定了另一条未归档会话的条目改为跳转按钮，
点击导航至原会话并定位该条目；绑定会话已归档时（浮窗与全局面板一致），
在所属工作区（未归属或已移除时取原归档会话所属工作区或经菜单选定目标工作区）开启新会话，
借助 `@deepseek-ai/dsh-session-reference/grammar` 与 `SessionInput.addReferences` 插入
`appearance: 'session'` 的原会话引用芯片，再追加便笺附件与正文，确认写入后归档原便笺。
底部工作区与会话标签在两处面板均只承担筛选或导航：会话归档后，
通过构建时内联的 `@miorin/dsh-session-list/archive` 请求可选客户端服务 `miorinArchivedSessionViewer`，
链接按会话订阅读取和跟随权限，点击复核目录和归档状态，查看器接受请求后收起浮窗，拒绝时保留原面板并提示；
只读跳转不进入草稿写入流程。

全局面板（及无活跃对话时的浮窗）通过 `uiWorkspace.openSession` 打开未归档的绑定会话，
或从 `uiWorkspace.openWorkspace` 的 `beforeOpen` 取得工作区的新会话 ID。
打开工作区前，客户端向现有同源存储端点提交 `workspace.check` 和工作区 ID。
宿主通过 `workspaceRegistry.get(id)` 找到登记项，调用 `status()` 并复核登记项，仅返回可用性。
此检查不接受客户端指定的路径，不访问便笺表。
检查与宿主创建会话分两步执行，期间外部文件系统仍可能变化。
写入请求在全局面板卸载后继续，等待目标会话与可见输入框就绪，并核对原便笺的内容、关联和待续状态。
目标变化或请求被后续导航取代时取消，归档失败只重试归档。
纯附件便笺也使用这条路径。附件先完整读取，再由 DSH 校验整批文件。
读文件失败、输入框不可用或拒收附件时，便笺保持待续。
草稿接收正文和全部附件后，便笺在所属工作区归档（`done: true` 与 `completedAt`）。
各工作区的待续手排顺序由各自的存储数组决定。时间排序和工作区排序只改变显示顺序。
`useRowReorder` 处理指针拖动与 ↑ / ↓ 键，移动范围限于该便笺所属工作区。
拖动期间只改行的内联 `transform`，松手才经 `moveOpenItem` 写入一次，再在 layout effect 里把被拖行从松手处滑入新位置。

## 5. 构建与产物

- `tsc` 按 `tsconfig.host.json` 校验宿主源码并就地生成 ESM 的 `index.js` 和 `host/*.js`。
  `.js` 相对导入在类型检查时解析到 TypeScript 文件，在 npm 包内解析到同名 JavaScript 模块。
- `scripts/build.mts` 使用 `esbuild` 打包 `src/client/index.ts` 与 `src/client/panel-chunk.ts`，
  产物为压缩后的 `client/client.js`、`client/client.panel.js` 和各自的源码映射，
  包装在 DSH 的 `window.__ModuleLoader__.load(...)` 经典脚本壳内（CJS、`target: es2022`）；
  React 与 `@deepseek-ai/*` 外置，其余依赖内联，`.css?inline` 由自定义插件按文本内联。
- Git 跟踪源码与构建配置，忽略生成的 `.js` / `.js.map` / `.mjs`；npm 包发布全部运行文件（`index.js`、
  `host/*.js`、`client/client.js`、`client/client.panel.js`），不包含 `.ts` / `.mts` 源码。
- Node 按 `engines.node` 的版本范围直接执行 `.test.mts` 测试。
  `tsconfig.tools.json` 将 `scripts/build.mts` 与 `scripts/sync-types.mts` 编译为同目录 `.mjs`。
- `pnpm run check` 串起类型检查、构建与测试、产物校验和 DSH 类型钉住校验。
  `pnpm install --frozen-lockfile`、`pnpm test`、`pnpm pack` 与 `npm publish` 均会重建运行产物。
  CI 门禁见[测试工程](./testing.md#ci-门禁)。

### 面板按需加载

每个页面都会加载所有插件的 `client.js`，而多数访问不打开边记部。
因此 `client.js` 只含面板之外的部分：入口按钮与计数、快捷键、斜杠命令、总结按钮与工具行、
Toast、详情页设置，以及它们共用的存储。
面板的组件、语音、文案与样式由 `panel-chunk.ts` 汇总，构建为 `client.panel.js`，启动后在后台下载，
浮窗或主列全局面板首次显示时才执行，之后一直保留到插件停用。

- `@miorin/dsh-client-micro-ui/lazy-panel` 决定何时下载，并在文件到达前显示等待、失败与重试。
- 浮窗的等待由 `ui/PopoverFrame.tsx` 占住面板的位置，超过 300 毫秒才显现。
  它像面板一样取得焦点并响应 `Escape`，否则等待期间输入的文字会落进会话输入框。
  面板加载完成前关闭浮窗时不播放淡出，避免面板迟到后抢走焦点。
- 面板文案注册在 `dsh-sideby-note.panel`，内容是 `i18n/panel/` 加上启动时的文案。
- 两个文件都用到的模块只打包进 `client.js`，面板从那里读取它们的导出，因此存储与订阅只有一份。
  拆分方法写在 `scripts/build.mts`。
- 入口只能从面板的模块导入类型。导入值会把整个面板带回 `client.js`，契约测试会报错。

## 6. 测试

测试文件清单、覆盖范围、运行命令与 CI 门禁统一见[测试工程](./testing.md)。

## 7. 扩展时先看这里

- 改变用户可见行为时，先更新[产品设计](../DESIGN.md)，再改实现和测试。
- 新增文案：只有面板用到的改 `src/client/i18n/panel/*.ts`，其余改 `src/client/i18n/*.ts`；
  8 种语言的键与占位符必须一致；插件列表文案同步改 `locale/*.json`；中文提示不加句号。
- 新增便笺字段（宿主数据）：`host/store-spec.ts` 扩 zod schema（必要时升 `version` 并声明 `compatibleVersions`）→
  `host/store.ts`/`host/normalize.ts` 处理 → 浏览器 `storage/` 模块 → 补宿主与集成测试。
- 新增设备状态：`constants.ts` 加键 → `storage/prefs.ts`/`drafts.ts` 读写 → 补契约测试；不要放进宿主领域。
- 新增面板状态：优先放 `ui/use*.ts`；纯逻辑放 `domain/`，不要 import React。
- 改样式：面板的规则在 `src/client/styles/panel.css`，面板之外和共用的规则在 `entry.css`，
  都遵守[面板 UI 规则](./panel-ui-rules.md)（语义别名、三档字号、0.5px 发丝线、hover 门控）。
- 改完源码后运行 `pnpm run check` 验证类型、构建、测试与类型钉住，只提交源码变更（生成产物由 Git 忽略）。
