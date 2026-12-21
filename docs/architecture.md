# 边记部（Sideby Note）架构

面向维护者的结构说明。用户可见的行为见 [行为规则](./behavior.md)，界面约束见 [面板 UI 规则](./panel-ui-rules.md)，
截图流程见 [截图 SOP](./screenshot-sop.md)。

## 1. 形态与运行时契约

边记部的**界面在浏览器半侧，数据在宿主半侧的本地文件**：浏览器拿不到 `$DSH_HOME`，
所以宿主用 DSH 官方存储（`ctx.storageDomain` + JSON 后端）维护 `~/.dsh/storages/aside_note.json`，
浏览器经同源 `fetch` 访问；宿主另外承担浏览器做不到的「把新版本装进 profile」（见 §8）。
`index.ts` 负责注册这两组端点，构建后由 `index.js` 加载。
浏览器的同步读由启动时 hydrate 的内存快照兜住。

- `package.json` 的 `dsh.bundle.patch` 指向 `cordis.patch.yml`，`dsh.client` 声明 `./client` 与需要预注入的宿主模块。
- 壳把 `./client`（即 `client/client.js`）当 classic script 加载：`window.__ModuleLoader__.load({ id, factory })`。
  `factory(require)` 里的 `require` 绑定到冻结的模块表，只认 `react`、`react/jsx-runtime`、`react-dom`、
  `react-dom/client`、`@deepseek-ai/dsh-client-ui-primitives`；其余依赖全部内联。
- 样式是 `import css from './styles/panel.css?inline'`，
  由入口在 `apply()` 里插入**一张** `<style data-dsh-plugin="dsh-sideby-note">`，dispose 时移除。
  面板与输入框 dock 不在同一棵 React 树里，所以不能做面板级 `<style>`。
- 浏览器侧用 `slots`（`main` 与 `sidebar.panellist` / `sidebar.panellist.trailing` 提供左侧栏全局面板入口、
  展开态行尾待续数与主列全局视图、`plugins.bundle.config` 渲染插件详情页设置、
  `conversation.composer.dock` 捕获当前会话、`conversation.hero.options` 捕获空白新会话、
  `conversation.session.header.utilities` 渲染可选的常规会话顶部入口、`shell.overlay` 渲染可选空白新会话角落入口、
  浮窗与全局 Toast）与 `locale`（注册字典、绑定 `t`，并订阅语言变化让已打开的面板与设置页就地换语言）。
  提供 `shortcuts` 服务时，浏览器侧同时注册面板切换命令，由 DSH 管理键位和用户偏好，
  按浏览器偏好在右上角（默认，同时显露顶部入口按钮）或 `main` 主内容区中央打开或收起浮窗。
  宿主侧使用 `webServer`（路由）、`connection`（校验 Web 请求）与 `storageDomain`（存储领域），
  存储服务缺失时路由返回 503，客户端据此不切换。
- `/note` 与 `/note-summary` 是原生斜杠菜单的客户端动作，由 `ui/noteCommands.ts` 的同一套流程执行。
  菜单可用条件、直接相连时的 `Enter`、取出指令前的文字、长度检查、防重复执行，以及草稿的保留与清空都只写一份。
  每条指令用一个 `DraftCommand` 声明自己的文案、长度上限、文字能否为空、拒绝条件和提交动作。
  新增指令或改动手势时修改这套流程，不为单条指令另写分支。
  DSH 处理光标位置、候选高亮和取消。保存成功后核对会话、草稿版本和内容，避免清除执行期间的新输入。
  菜单关闭后，DSH 只把开头的斜杠交给命令解析，插件不拦截普通消息发送。
  输入框侧另注册一个不提供候选的输入源，只在文字写到指令后面时抛出本地化拒绝提示并保留草稿。
- 总结请求携带 `instruction` 与 `retryOnly`，宿主校验要求的类型与 500 字符上限。
  要求单独成段放在默认写法之后，固定约束排在最后，保存工具的参数说明也随之改用中性描述。
  宿主把要求与未保存的摘要一起保留。相同或空的要求只重试保存，不同的要求返回 `retry-pending`。
  客户端的重试标记会随页面刷新丢失，因此以宿主的判断为准。
  宿主启动时只为总结注册 owner 专用的 Connection 路由。
  请求通过检查后，`host/summary.ts` 按需加载 `host/summary-tool.ts`，首次加载时创建提示词和工具参数。
  如果等待期间出现新回合、待处理消息或 Agent 更换，本次请求不再唤醒会话。
  DSH 在 `agent/pre-step` 前解析工具，因此在 `followup` 前将保存工具和两个监听一起挂到目标 Agent。
  唤醒消息使用自定义非人类来源 `sideby-note-summary`（携带标准 `form: 'notice'` 与
  单行 `summary`）而不是 `kind: 'user'`，
  让 DSH 将其归类为默认折叠的 `turn-trigger` 通知行（DSH `0.3.0-rc.4` 对第三方触发源固定显示「收到执行请求」，
  插件不覆写全局 `turn-trigger` 槽位），避免以人类气泡铺开提示词正文或污染会话标题、导航预览与人类权限。
  `save_sideby_summary` 通过 `output.presentationMeta` 写入结构化便笺正文与保存状态，
  客户端经公开 `tool.call.toolview` 槽位（`key: 'save_sideby_summary'`）挂载 `SummaryToolRow`，
  复用宿主 `DisclosureRow`、`TextShimmer` 与 `InspectButton` 呈现本地化工具行，并兼容无 `meta` 的历史调用记录。
  `agent/pre-step` 核对进入回合的请求，`session/event` 在目标回合结束时立即撤销这组注册。
  流程退出或插件卸载也会清理。保存失败时保留原文与原目标，再次执行 `/note-summary` 只重试存储，不注册工具。
- 存储切换是**一次性**的：启动探测宿主 → 可用则迁移后单向使用，不可用则留在 `localStorage` 并提示；
  标记只在成功后写，之后不再回退（见 [上游存储迁移设计 §7](./design/host-storage-migration.md)）。
- 顶部入口与浮窗位置受两个浏览器本地设置控制：`dsh.aside-note.hide-header-entry`（默认隐藏）
  与 `dsh.aside-note.popover-placement`（`'right' | 'center'`，默认 `'right'`）。
常显入口或右上角浮窗打开期间，常规会话通过官方 `conversation.session.header.utilities` 槽位挂载入口按钮，
空白新会话由 `shell.overlay` 向 header corner 退路 portal；平时隐藏时可通过 `sidebar.panellist` 进入主列全局面板，
或在会话中按快捷键按所选位置打开浮窗（缩放把手随显示状态在左下角与右下角间动态切换）。
- 主列全局面板与浮窗共用同一套 `MemoPopover` 视图组件（`surface: 'main' | 'popover'`），不维护第二套便笺实现。

### 原生输入框接入

录入区的设计目标见[原生输入框能力与组件复用](./panel-ui-rules.md#原生输入框能力与组件复用)。
`ComposerForm` 持有面板内的文件选择、粘贴与拖放。
`fileDrag.read()` 解析 Web 应用内的原图拖拽，桌面文件拖放直接读浏览器提供的 `File`。
`shell.overlay` 用 portal 将面板渲染到 `body`，
面板通过 `renderFactorySlot('conversation.images.content', …)` 把授权读取的原图预览 URL 交给宿主。
`AttachmentRail`、`FileCard` 和缩略图回退样式固定版本静态复用。
媒体预览和填入会话共用便笺的原件接口。
图片缩略图和大图使用边记部专属的菜单目标，通过 `contextMenus.resolve` 取得宿主图片操作。
按操作 ID 去掉重复的保存入口，菜单显示、选中执行和反馈仍由宿主负责。

便笺上传用原有字节端点，文件卡独立显示传输进度与失败。
宿主确认原件后，草稿立即保存对应引用，保持文件选择顺序。
未完成和失败的 `File` 由当前页面持有，可跨面板关闭和会话切换恢复，刷新后需重新选取。
保存便笺前处理完所有上传项，包括重试或移除失败项。

「填入」经目标会话的原生粘贴入口交接，核对附件 ID 与正文提交到草稿后的结果再归档。
会话附件栏继续显示上传进度和失败。归档失败在当前标签页保留重试记录，再点只重试归档。
混合写入中断时仅尝试移除本次确认加入的草稿 ID。
DSH `0.2.2-rc.5` 的公开移除方法只更新草稿列表，上传及资源释放由原生附件栏管理。
完整的原子交接仍需要宿主提供成批接收和回滚接口。

同版本的 `requestDraftInitialization({ whenDraftExists: 'append' })` 可保留已有引用和附件，
会在已有尾换行后多加一个段落分隔，并把追加合并到编辑历史。
填入沿用可单独撤销的原生粘贴。`conversation.composer.dock` 提供会话绑定的读写接口。
每个会话的 Lexical 编辑器支持一个可编辑根，复用完整录入区需要可绑定独立便笺草稿的宿主入口。

### 语音输入接入

语音输入复用 DSH 可选「语音输入」Bundle 挂载的 `remote.speech` Cordis 服务，不新增 Host 路由。
`index.ts` 用 `ctx.inject(['remote.speech'], …)` 观察挂载并经 `scope.get('remote.speech')` 读取服务。
客户端顶层 `inject` 未声明 `remote`，直接读 `scope.remote` 会触发 Cordis 未注入属性异常。
构建时内联的共享包 `@miorin/dsh-voice-dictation` 提供录音采集、WAV 和 Base64 编码、
`VoiceRuntime` 桥接、草稿插入与润色操作。
源码通过 `link:../../packages/dsh-voice-dictation` 使用工作区版本。
先在共享包执行 `npm run build`，再安装并构建便笺插件。
音频仅发送给 `remote.speech`。完整插入后，共享包通过 `miorin/dictation-refine/plan` 查询可选润色计划。
仅计划中的文本回调接收听写片段。没有监听器时保留原文，便笺不持久化润色历史。

DSH `0.3.0-rc.4` 的原生 `VoiceInput` 挂在会话槽位 `conversation.input.activity`，通过会话的 `inputActions` 写草稿。
宿主没有公开能绑定独立草稿的语音组件工厂，也未单独公开录音器和波形组件。
边记部通过已有的原语入口使用 `Button`、图标、`StateDot`、`Tooltip` 和 `observeComposition`。
`createVoiceControls` 绑定共享听写包的 `VoiceControls`、`useVoiceDictation` 和八语种文案。
提交时调用 `clearAction()`，退回便笺时取消旧操作。
面板和草稿各自的会话、工作区及关闭状态构成 `scopeKey`，变更时共享包自动清理旧控制器。
润色只使用草稿实际绑定的会话与工作区，不传未归属清单的内部标识。
`useComposerDraft.insertDraftText` 是语音文本唯一的落盘入口，与键盘输入共用 `saveDraft`。

草稿有内容且可编辑时，通过可选工厂 `dsh-draft-glossary.review` 展示本地术语校对。
受控文本框通过工具栏计数打开预览。校对组件随编辑上下文重新挂载，旧回调失效。
`replaceDraftText` 比对当前和已存草稿，核对编辑状态、归属和 280 字上限后经原写入路径保存整段正文。

## 2. 目录

```text
src/client/
├─ index.ts              # apply(ctx)：样式、locale、slot 注册、入口、Toast 座位
├─ constants.ts          # 包身份、存储键、平台相关常量
├─ scope.ts              # 会话 → 工作区绑定；解析查看筛选与新增便笺的工作区
├─ dsh.d.ts              # 宿主 ctx / locale / slots 的最小 ambient 类型
├─ i18n/                 # zh.ts（键的唯一来源）、其余 7 种 DSH 官方语言、index.ts（fill / makeSay）
├─ domain/               # id、binding（三态关联模型与切换规则）、clipboard、forward（写入会话输入框）、items（归一化/排序/时间/手排移动）
├─ storage/              # 设备本地：codec（含损坏备份）、merge（本地回落时的并发合并）、drafts、设备级 prefs；
│                        # 宿主：host-client（HTTP）、state（缓存/模式）、boot（探测/迁移）、
│                        # ops（diff 写）、legacy（迁移来源与标记）；workspace/prefs 双介质分发
├─ ui/                   # 面板外壳与纯展示组件、hooks、primitives、定位
│                        # 更新中心：useUpdateCenter（检查/说明/更新与命令兜底）、UpdateNotice
├─ update/               # latest（版本与 Release 探测）、releaseNotes（标记解析）、
│                        # releaseHistory（多版本区间）、
│                        # host（宿主更新端点客户端）
└─ styles/panel.css      # 全局 .dsh-an-* 规则与 --an-* 尺度
index.ts                 # 宿主入口，注册更新、便笺存储和附件端点
host/                    # TypeScript 宿主模块（构建产物与源码同目录）：
                         # route（两个更新端点）、apply-update（三级安装）、profile、versions、exec
                         # store-spec（aside_note 领域与 zod schema）、store（懒打开/快照/原子变更/迁移）、
                         # store-route（GET/POST /dsh-sideby-note/store）、normalize、http
client/client.js         # tsdown 生成的浏览器产物
index.js                 # tsc 生成的宿主入口
scripts/install.mts      # npm 安装器源码，编译为 scripts/install.mjs
cordis.patch.yml         # profile 组合里的一行
tests/                   # *.test.mts（代码测试）、testkit/（jsdom 装置）、fake-store.mts（内存存储替身）
tools/screenshots/       # 截图流水线（见 screenshot-sop.md）
docs/assets/             # README 截图（preview-* 与 features/）
```

## 3. 模块职责

| 层 | 模块 | 职责 |
| --- | --- | --- |
| 入口 | `index.ts` | 注入样式 → 注册字典 → 座位入口/Toast/slot |
| 身份 | `constants.ts` | 包与插件的 id、`dsh-an-*` 相关的键与上限 |
| 文案 | `i18n/` | `zh.ts` 定义键集合与 `MessageKey`；其余 7 种 DSH 官方语言用 `Record<MessageKey, string>`，缺键编译失败；运行时未知语言或缺键一律回退英文 |
| 领域 | `domain/binding.ts` | 三态关联（`session` / `workspace` / `none`）的归一化分类、循环状态迁移、草稿落盘映射与提示文案拼装 |
| 领域 | `domain/items.ts` | `normalizeItems`（防御性清洗、去重）、归档排序、`moveOpenItem`（只重排待续，归档留在原槽位）、相对时间文案 |
| 领域 | `domain/forward.ts` | 确定目标会话，经原生粘贴交接有序附件与正文，并核对提交到草稿后的结果 |
| 存储 | `storage/draftUploads.ts` | 按草稿跟踪上传状态和顺序，逐个保存成功的原件引用 |
| 存储 | `storage/workspace.ts` | 读写各工作区清单，供面板筛选和汇总。宿主写入使用 `list.patch` diff，本地写入先合并并发变更 |
| 存储 | `storage/merge.ts` | 本地回落模式的按 id 合并：双方新增都保留，同一条目取较新的 `updatedAt`，本页相对上次读取删除的条目不再复活 |
| 存储 | `storage/boot.ts` | 启动探测、一次性迁移、模式标记与提示；不可用不切换，成功后单向 host |
| 存储 | `storage/state.ts` / `host-client.ts` / `ops.ts` | 内存快照、同标签广播、同源 HTTP、按 key 串行与乐观/回滚策略 |
| 存储 | `storage/legacy.ts` | 旧 `localStorage` 快照（迁移来源）、兼容上游的 `dsh.aside-note.storage-mode` 切换标记与 `dsh.aside-note.storage-notice` 提示去重 |
| 范围 | `scope.ts` | 解析当前会话的工作区归属，区分列表筛选和新增便笺的写入目标 |
| 存储 | `storage/prefs.ts` | 筛选选择在宿主模式写入 `global`，面板宽高、分区状态、顶部入口显隐开关与浮窗显示位置留在设备本地 |
| UI 组件 | `ui/MemoPopover.ts` | 组合面板 hook 与组件，同时承载 `shell.overlay` 浮窗（右侧锚定或 `main` 区域居中，动态切换缩放把手角位）与 `main` 全局面板视图 |
| UI 组件 | `ui/BundleSettings.tsx` | 插件详情页设置面板（`plugins.bundle.config`），基于 `@miorin/dsh-plugin-knobs-ui` 提供「隐藏顶部入口按钮」开关与「浮窗显示位置」分段选择 |
| UI 组件 | `ui/SummaryToolRow.tsx` | 通过 `tool.call.toolview`（`key: 'save_sideby_summary'`）渲染本地化总结工具行与展开详情卡片，兼容无 `meta` 的旧记录 |
| UI 组件 | `PanelHead` / `ScopeSwitch` / `ComposerForm` / `NoteList` / `ClearConfirm` / `TodoRow` / `EmptyState` | 纯展示，数据与回调由面板传入 |
| UI 组件 | `PanelFooter` | 仅在写入失败时渲染面板底部的保存警告 |
| UI 组件 | `ui/voice.ts` | 为[共享听写控件](#语音输入接入)绑定 React 和原生组件 |
| UI 组件 | `ui/GlossaryReview.ts` | 为可选术语校对工厂提供当前可编辑的便笺草稿 |
| UI hooks | `useSessionMemoStore` / `usePanelGeometry` / `useSections` / `useComposerDraft` / `useNoteActions` / `useRowReorder` / `useClearConfirm` / `useListEdge` / `useOutsideDismiss` | 把状态与副作用从 JSX 里分离；每个 hook 只做一件事 |
| UI 基础设施 | `primitives` / `position` / `toastSeat` / `headerEntry` | 共享图标、Switch、SegmentedControl 与 Tooltip、浮层定位（右侧/`main` 区域居中与动态缩放角位）与吸顶、跨面板 Toast、可选宿主 header 入口与侧栏图标 |

约定：`domain/` 与 `storage/` 不 import React；需要 React 的状态放 `ui/use*.ts`。
浏览器半侧不碰 Node 内置模块与 `process`（契约测试会拦）。

## 4. 数据模型

便笺以 DSH 官方存储的领域写进宿主的 **`$DSH_HOME/storages/aside_note.json`**（`single` 布局，整文件原子替换）：

```json
{
  "unit": { "name": "aside_note", "version": 1 },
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
  上游的 `scopeMode`、`sendShortcut`、`forwardPrefix` 与 `forwarded` 表保留在宿主格式中，供换回上游时继续使用。
  边记部界面按自己的快捷键与归档规则运行。
- 浏览器在宿主之外仍保留设备本地状态（`localStorage`）：面板宽高、分区展开、
  顶部入口显隐偏好（`dsh.aside-note.hide-header-entry`，默认隐藏）、
  浮窗显示位置偏好（`dsh.aside-note.popover-placement`，默认 `'right'`）、首次打开标记、
  未提交草稿（`dsh.aside-note.drafts`，单条全局记录；旧的按工作区/会话分键格式不再读取）。
- 领域 `version` 是当前格式版本；读旧版本要配 `compatibleVersions`，删字段前必须重写所有记录（官方无值迁移 runner）。
- `Note` 形如 `{ id, text, done, createdAt, updatedAt, completedAt?, attachments?, linkedSessionId? }`；
  `text` 上限 280，**清单条数不设上限**。
- 每次写入整文件替换；数据量远小于文件系统压力，写入排队由领域写链串行化。

### 工作区归属与筛选

「全局」汇总所有工作区清单，包括未分配工作区。「工作区」只显示当前绑定的工作区，绑定后即可选择。
两个筛选下新增便笺默认写入当前工作区，处于独立会话或将草稿显式切为「未绑定」时写入专用的未分配工作区。
全局列表中的行保留所属工作区，归档、退回及重新提交等操作默认写回该工作区。
同一条 id 可出现在不同工作区，相应行通过工作区和便笺 id 一起定位。

便笺关联由存储归属（真实工作区或 `sideby-note:unassigned`）与可选的 `linkedSessionId` 共
同构成三态模型（`domain/binding.ts`）：`session`（绑定会话，保留其工作区归属）、`workspace`（仅绑定工作区，
无 `linkedSessionId`）、`none`（未绑定，存于 `sideby-note:unassigned` 且无 `linkedSessionId`）。
点击链接按钮按 `session → workspace → none → session` 循环，
自动跳过当前上下文不可用的层级（如空白工作区会话在 `workspace` 与 `none` 间切换，
独立会话在 `session` 与 `none` 间切换）。
新草稿在开始录入或添加附件时按当前状态记录目标工作区与会话关联，手动切换、
退回或上下文切换的结果在附件上传和重开面板期间保留；空白草稿跟随当前上下文，提交后下一份新草稿恢复默认。
退回编辑时草稿保留原归属与绑定状态，也可继续切换。
已有条目在同一工作区内调整 `linkedSessionId` 时沿用 `list.patch`；
跨工作区（工作区 ↔ 未分配工作区）变更时走宿主原子操作 `list.move`（按 `opId` 幂等去重、
遇同 ID 重新分配、不误删附件）或浏览器单次原子写入。
旧记录缺少 `linkedSessionId` 时按归属读作 `workspace` 或 `none`，旧会话清单迁移也不推断会话绑定。
引用失效不会删除条目或附件，可以继续通过链接按钮降级或解除。
切回不识别 `linkedSessionId` 的旧版或上游插件并改写条目时，会话绑定可能丢失。

### 旧会话便笺迁移

迁移用 DSH 的完整工作区成员关系解析旧会话记录，包含当前面板以外的会话和工作区。
拿到完整成员关系后，将其中找不到归属的记录移入未分配工作区。

每个目标工作区按便笺 id 合并，同一工作区内 id 重复时保留工作区已有版本，旧记录中其余便笺也一并保留。
迁移会检查旧版仅复制便笺时已记录在 `seededSessionIds` 中的会话，找出旧记录独有的便笺。
确认目标工作区已持久化合并后的便笺，才删除对应的旧会话记录。
若在两步之间中断，重试按同一工作区内的 id 合并。

### 浏览器与宿主存储切换

**切换状态机**（[上游存储迁移设计 §7](./design/host-storage-migration.md)）：

| 状态 | 触发 | 行为 |
| --- | --- | --- |
| 未切换 | 宿主可用且为空 | 有浏览器旧数据则执行两阶段 `migrate`，成功后写浏览器切换标记 |
| 未切换 | 宿主可用且非空 | 写标记，不迁移；本地旧数据保留并提示 |
| 未切换 | 宿主不可用 | 留在 `localStorage`，提示一次（24h 去重），下次启动重试，不写标记 |
| 已切换 | 宿主可用 | 正常读写 |
| 已切换 | 宿主不可用 | 错误态，只读本次快照或空清单，暂停写入，面板内显示原因与「重新连接」 |
| 任意 | `aside_note` 已由另一个插件打开 | 提示停用占用插件后重试，暂停写入，避免产生两份清单 |

两个插件沿用同一宿主存储格式。DSH 在一个进程中只允许一个插件持有该存储领域，所以切换插件时先停用当前使用者。

**本地回落模式**（尚未切换或宿主不可用时的 `localStorage` 路径）：

- `dsh.aside-note`、`.workspaces`、`.drafts` 读取前先校验；解析失败或字段类型不对，
  原始字符串先写到 `<键>.corrupt`（同一键只保留最后一份损坏内容），再把该键当作空清单继续，下一次写入不会静默覆盖证据。
- `writeWorkspaceRecord` 先读回最新工作区记录，再按 id 合并（`storage/merge.ts`）。
  两个标签页同时记便笺时双方新增都保留；同一条目冲突取 `updatedAt` 较新的一方；
  本页相对上次读取删除的条目不被并发写入复活（反向可能复活，宁可复活不丢）。
- 本地存储按浏览器 origin 隔离：桌面端与 `http://127.0.0.1:<port>` 是不同 origin 的两份数据；
  仅当整站存储被拒绝时 `storage()` 才返回 `null`，更常见的是写失败（配额/磁盘/profile 只读）返回 `false`。
  迁移到宿主后这一层只作为回退与恢复来源。

录入区草稿在 `dsh.aside-note.drafts` 保存单条全局记录（`storage/drafts.ts`），浮窗、
全局面板与各会话读写同一份记录，切换工作区、会话或列表筛选不会换一份草稿。
有内容的草稿保存显式的目标工作区与可选的会话关联，切换上下文后保留，可通过关联按钮修改；
空白草稿不固定归属，下一份草稿恢复当前上下文。
升级前按工作区或会话分键保存的旧格式不再读取，新版本第一次写入草稿时覆盖旧格式。

面板里只有顶部一个编辑区。行尾「退回」把便笺从所属清单移回录入区，带回正文与附件，桌面端自动聚焦。
提交后重新加入原工作区。录入区已有内容时提示先处理当前草稿。
录入框按 Enter 添加便笺，按 Shift+Enter 换行，输入法选词时的 Enter 交给输入法。

「填入」把原始附件追加到当前会话草稿，并在已有正文之后另起一行追加便笺正文。
浮窗中已绑定便笺只可填入对应会话，链接只导航。会话归档后，
两处面板都通过构建时内联的 `@miorin/dsh-session-list/archive` 请求可选客户端服务 `miorinArchivedSessionViewer`。
链接按会话订阅读取和跟随权限。点击时复核目录和归档状态，查看器接受请求后收起浮窗，拒绝时保留原面板并提示。
只读跳转不进入草稿写入流程。

全局面板的待续条目通过 `uiWorkspace.openSession` 打开未归档的绑定会话，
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
- `tsdown.config.ts` 用 rolldown 打包客户端源码，产物为单个 `client/client.js`，
  沿用 CJS closure factory、`target: es2022`、无压缩和无 sourcemap 的设置。
  CSS 由 `?inline` 虚拟模块载入，虚拟 id 使用相对路径。
- `tsc` 按 `tsconfig.install.json` 把 `scripts/install.mts` 编译为 `scripts/install.mjs`。
  构建保留 `#!/usr/bin/env node`，并把产物设为可执行的 npm bin。
- Git 记录源码与构建配置。npm 包发布全部运行文件，并保留原包内的三份宿主 TypeScript 文件。
- Node 按 `engines.node` 的版本范围直接执行维护脚本和 `.test.mts` 测试。
  `tsconfig.tools.json` 编译发布脚本（构建与类型同步），`tsconfig.tools-check.json` 检查截图工具的类型。
- 版本号在 `src/client/constants.ts`，契约测试保证与 `package.json` 一致。
- `npm run check` 串起类型检查、构建与测试、产物校验和 DSH 类型钉住校验。
  `npm ci`、`npm pack` 和 `npm publish` 通过 `prepare` 构建。
  CI 门禁见 [测试工程](./testing.md#ci-门禁)。

## 6. 测试

| 文件 | 覆盖 |
| --- | --- |
| `tests/contract.test.mts` | 清单与 patch 形状、工具链约定、样式令牌、无障碍与交互规则、字典完整性 |
| `tests/bundle.test.mts` | 在 jsdom 运行构建产物，覆盖插槽、样式、入口、面板流程与清单范围 |
| `tests/resilience.test.mts` | 浏览器存储故障和重试、跨标签页刷新、空白与独立会话、大清单及面板边界 |
| `tests/forward.test.mts`、`tests/draft-uploads.test.mts` | 递入时的会话草稿交接、附件上传与失败恢复 |
| `tests/host-store.test.mts`、`tests/host-attachments.test.mts` | 宿主迁移与原子合并、存储和附件路由、附件去重与原件读取 |
| `tests/host-bundle.test.mts` | 用假宿主端点验证切换、不可用、重连与附件流程 |
| `tests/linked-session-bundle.test.mts`、`tests/linked-session-storage.test.mts` | 会话绑定的面板行为、递入隔离与存储兼容 |
| `tests/locale-reload.test.mts`、`tests/resize-cleanup.test.mts` | 语言服务切换与尺寸交互清理 |
| `tests/install.test.mts`、`tests/screenshot-notes.test.mts` | 安装器行为和截图 SOP 与演示数据的一致性 |
| `tests/testkit/`、`tests/fake-store.mts` | jsdom 启动器、插槽、宿主存储与鉴权替身 |

完整文件清单、覆盖与运行约定见 [测试工程](./testing.md)。

## 7. 扩展时先看这里

- 改变用户可见行为时，先更新 [行为规则](./behavior.md)，再改实现和测试。
- 新增文案：改 `src/client/i18n/*.ts` 的 8 种语言，键与占位符必须一致；插件列表文案同步改 `locale/*.json`；
  中文提示不加句号。
- 新增便笺字段（宿主数据）：`host/store-spec.ts` 扩 zod schema（必要时升 `version` 并声明 `compatibleVersions`）→
  `host/store.ts`/`host/normalize.ts` 处理 → 浏览器 `storage/` 模块 → 补宿主与集成测试。
- 新增设备状态：`constants.ts` 加键 → `storage/prefs.ts`/`drafts.ts` 读写 → 补契约测试；不要放进宿主领域。
- 新增面板状态：优先放 `ui/use*.ts`；纯逻辑放 `domain/`，不要 import React。
- 改样式：只动 `src/client/styles/panel.css`，遵守 [面板 UI 规则](./panel-ui-rules.md)（语义别名、三档字号、
  0.5px 发丝线、hover 门控）。
- 改完源码后用 `npm run build` 更新运行文件，并提交改动的源码。

## 8. 更新路径

自 1.1.2 起，更新走**宿主**，不走插件市场。市场的更新是「先移除 bundle 再安装」，
而运行中的 Desktop 拒绝移除正被 fiber 使用的插件（`bundle-in-use`）——面板打开时它永远处于这个状态。
宿主改为就地覆盖，三级降级：

1. `pluginManager.installBundle('@miorin/dsh-sideby-note@<v>', { enabled: false })`（`enabled: false` 表示只换包，
   不动 profile 的 bundle 选择）
2. 若被拒为 `already-installed`：`dsh plugin add <spec> --save-exact`
3. 仍不可用：用该 profile 自带的包管理器 `add <spec> --save-exact`

装完回读 `node_modules/@miorin/dsh-sideby-note/package.json`，必须等于目标版本，否则报 `RESOLVED_VERSION_MISMATCH`。
成功返回 `restartRequired: true`——DSH 不重载已加载的包，新版本在下次启动生效。

更新有两个同源端点，请求须通过 DSH 会话校验，写入使用 POST：`GET /dsh-sideby-note/update/probe`、
`POST /dsh-sideby-note/update/apply`（body `{ target }`）。
`link:` 安装会被直接拒绝：覆盖 checkout 的依赖声明等于把工作副本悄悄换成 registry 版本。

自 1.1.2-beta.7 起，客户端不再保留插件市场客户端或探测：宿主没有路由、
或拒绝码属于「终端命令能绕过」的一类时，卡片直接给出手动命令。
命令由宿主生成，带目标版本与 profile 目录；预发布还会固定 `npx` 的 npmjs registry，避免装回稳定版。

包名切换由显式执行的安装器完成。它备份目标 profile 的 manifest 与 lockfile，替换旧依赖与组合包条目；
Cordis 行 id 沿用 `dsh-sideby-note`，按行 id 匹配的自定义 patch 继续生效。
若自定义 patch 还用旧包名限定匹配，需把其中的 `name` 改为 scoped 包名。

### 为何不查「有 agent 正在运行」

DSH 插件市场在更新前会拒绝 `runningAgentsForGuard()` 非空的请求（除非显式 `confirmAgentsRunning`）。
**本插件的更新端点刻意不做这项检查**，理由：

- 便笺是纯 UI：agent 不 import 本包的任何文件；宿主半边只是更新与存储端点及一个存储领域，且随宿主启动就已在内存里。
  替换包文件不改变 agent 正在执行的代码。
- 反过来，把「更新一个界面插件」挡在「别的 agent 正在跑」后面，会让用户在等待时无法升级，成本大于收益。

所以这是**有意的行为差异，不是漏检**。
审查时看到 apply 里没有 `agents` 判断，请先读本节，不要直接补检查。

**需要重新评估的条件**：一旦本包出现 agent 会加载的东西——tools、skills、agent 侧 provider，
或宿主半边开始被 agent 调用——就必须补上与市场一致的守卫（含 `confirmAgentsRunning` 逃生阀），
并让 `useUpdateCenter` 把该拒绝码交给 `UpdateNotice` 的命令兜底路径。

### 安装器命令行与卸载

`npx @miorin/dsh-sideby-note install` 支持 `--profile <name>`、`--dry-run` 与 `--version <ver>`，
并读取 `DSH_PROFILE_DIR` 与 `DSH_RUNTIME_DIR`（优先使用 DSH 自带的 Node 与 pnpm，避免与宿主 store 版本冲突）。
执行前先将 `package.json` 与 `pnpm-lock.yaml` 备份到 `.local-backup/`，幂等写入依赖并替换旧的无 scope 包。
卸载时从 profile 的 `dsh.profile.bundles` 移除 `@miorin/dsh-sideby-note` 并运行 `pnpm remove @miorin/dsh-sideby-note`
即可。
