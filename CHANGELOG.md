# Changelog

The 1.0.0–2.0.1 iterations were development builds of the same plugin; the 2.x line was withdrawn
from npm before it became public and the changelog was consolidated at 0.9.10,
the first public release under the `dsh-aside-note` name.
The public line resumes here at 1.0.0, the first stable release.

`dsh-sideby-note` starts its own public line at 0.1.0, the first release of this fork under the new name.
Older sections below it — the `dsh-aside-note` releases from 0.9.10 onward — are inherited history kept for reference.

This file records user-visible changes by release.

## 0.1.12 — 2026-12-30

- Check the session inbox before starting a summary.

## 0.1.11 — 2026-12-29

- Submit composer draft on enter across focused composer controls.
- Add full-window showcase scene for organization profile.

## 0.1.10 — 2026-12-29

- Rename `/note` to `/sideby-note` and `/note-summary` to `/summarize-note`,
  and switch both to standard leading slash-command syntax (`/sideby-note Check orders tomorrow`,
  `/summarize-note`, or `/summarize-note Include next steps`).
- Old `/note`, `/note-summary`, and trailing `<text> /command` forms are no longer recognized
  and will be sent as normal chat messages if submitted unchanged.
  Rewrite saved drafts such as `Check orders tomorrow /note` to `/sideby-note Check orders tomorrow`
  before pressing `Enter`.
- Expose the plugin switch in Atlas settings.
- 将 `/note` 改名为 `/sideby-note`、`/note-summary` 改名为 `/summarize-note`，
  并统一改为前置斜杠命令写法（如 `/sideby-note 明天核对订单`、
  `/summarize-note` 或 `/summarize-note 带上结论和下一步`）。
- 旧的 `/note`、`/note-summary` 与 `正文 /命令` 末尾写法不再识别，未修改直接按 `Enter` 会作为普通消息发出；
  升级后请先把旧草稿（如 `明天核对订单 /note`）改为 `/sideby-note 明天核对订单`。
- 向 Atlas 设置公开插件启用开关。

## 0.1.9 — 2026-12-28

- Load the notes panel and its translations the first time you open it to reduce startup work.
- Use DSH’s built-in connection for session summaries when available.

## 0.1.8 — 2026-12-26

- Support the DSH 0.4.0 release line.
- Notes no longer have a length limit.
  Past about 560 Latin letters or 280 Chinese characters, the composer and `/note` first say the note is a bit long,
  and pressing `Enter` again without editing saves it in full.
  Requests typed before `/note-summary` work the same way past about 1,000 letters or 500 Chinese characters.
  Version 0.1.7 and earlier cannot open the note store once it holds a note longer than 280 characters,
  so shorten such notes before downgrading.
- Long notes start folded to six lines in the list.
  Click the wide arrow below the text to read the rest, and again to fold them.
- All saved attachments in drafts and notes — including non-image files, audio/video cards,
  and image fallback cards — now support DSH's native context menu (Save As on desktop with native location reveal,
  or Download on web) and native file drag-out with original filenames preserved,
  without accidentally toggling inline previews or hijacking manual note reordering.
- Copy and archive now handles notes with attachments progressively without mutating the underlying note:
  on a mixed note, the first click copies the text and hides it from the row while leaving its attachments visible;
  the next click copies all remaining attachments onto the local OS file clipboard at once (on local Desktop/host)
  or copies browser-supported images one by one (on remote Web), archiving the intact original note on the final step.
  While copy progress is active, an inline **Undo** button restores the full note view in one click.
- Click **Summarize to Sideby Note** below the latest reply to save the chat topic as a note, without typing a command.
  Your chat draft is neither read nor changed.
  `/note-summary` still works and accepts a request.
- 便笺不再限制长度。
  超过约 280 个汉字或 560 个西文字母时，录入框和 `/note` 会先提示偏长，不改动再按一次 `Enter` 就完整保存。
  `/note-summary` 前的要求也一样，超过约 500 个汉字或 1000 个西文字母时才提示。
  清单里有超过 280 字符的便笺时，0.1.7 及更早版本无法打开便笺存储，换回旧版本前请先缩短这些便笺。
- 点最后一条回复下方的 **总结至边记部**，不输入指令也能把会话主题记为便笺，输入框里的草稿不受影响。
  需要另提要求时仍用 `/note-summary`。
- 长便笺在清单里默认折叠到 6 行，点正文下方的宽箭头查看全文，再点一次重新折叠。
- 草稿和便笺中的所有已保存附件（含非图片文件、
  音视频卡片及图片预览失败后的回退卡片）现已接入 DSH 原生右键/键盘菜单（桌面端「另存为…」
  并复用保存后显示位置提示，网页端「下载」）与原生文件拖出，保留原文件名与扩展名，拖出时不误触内联预览，
  也不被手动排序的便笺行拖拽劫持。
- 「复制并归档」现已支持带附件便笺的逐件复制与一键撤销：含正文与附件的待续便笺第一次点击先复制正文并在视图中隐藏正文、
  保留剩余附件（不改写底层便笺），随后按平台能力一次将全部剩余附件写入本机系统文件剪贴板并归档（本机桌面/宿主），
  或在纯浏览器端逐张复制图片直至最后一步完整归档原便笺；消费进度期间行尾显示「撤销」按钮，一键恢复整条便笺显示。

## 0.1.7 — 2026-12-22

- Noted on the detail page that these settings are saved only in the current browser or desktop app.
- Adopt continuous dictation merging and left-side refine button via `@miorin/dsh-voice-dictation@0.2.1`,
  expose native details to Atlas, unify third-party notices, and align localized copy.

## 0.1.6 — 2026-12-21

### Added

- With **View archived chats** enabled, click the eye beside a linked chat to read it
  without changing the note or draft.
- 启用「查看归档会话」后，可从浮窗和全局面板点击带眼睛图标的会话名，只读回看原对话，便笺和草稿保持不变。
- Refine a dictated passage automatically or by hand with any speech engine.
  Keep writing around it and undo or redo the change while the passage is still identifiable.
  Review local terminology suggestions for typed, pasted and dictated text in the note toolbar.
  Select any text in the composer to refine it without dictating.
  Edits are compared in the composer itself, and clicking one switches only those words.
- 各识别引擎均可自动或手动润色便笺听写，继续写作后仍能撤销、重做可定位的片段。
  在工具栏里可预览和采用本地术语建议，键入、粘贴和听写均可使用。
  选中录入区里的任意文字也能润色。
  改动在录入框里原位对照，点击可单独换回旧词。
- Type a request before selecting `/note-summary` to steer that one note,
  for example `include the conclusion and next steps /note-summary`.
  An empty input still summarizes right away.
  The request stays in the input until the note is saved.
- 先输入要求再选择 `/note-summary`，即可调整这一条便笺的写法，例如 `带上结论和下一步 /note-summary`。
  输入框为空时仍直接总结。要求会留在输入框里，直到便笺保存成功。

### Changed

- The note composer now accepts drafts longer than 280 characters during typing, pasting, dictation, refinement,
  and glossary review, checking the 280-character limit right before saving instead of blocking or truncating input.
- 边记部录入框不再在输入、粘贴、听写、润色或术语校对期间拦截或截断超过 280 字的文本，改为仅在提交前校验字数上限并提示。
- `/note` no longer requires a space before the command; append it directly and press `Enter`,
  while space- or punctuation-separated invocations keep using the native slash menu.
  The menu description now refers to the entered text.
- `/note` 不再要求前置空格，可直接接在输入后按 `Enter` 保存；用空格或标点分隔时仍使用原生斜杠菜单，
  命令描述中的「正文」改为「已输入文本」。
- `/note-summary` now works like `/note`: append it to text or run it alone,
  press `Enter` when it directly follows the text, and find it in the menu even when it cannot run,
  with the reason shown on selection.
- `/note-summary` 的操作与 `/note` 一致：可接在文字后面或单独执行，直接相连时按 `Enter` 即可，
  暂时不能总结时仍在菜单中，选中后提示原因。
- Merged **Copy** and **Archive** into a single inline **Copy and archive** button
  at the end of open text notes, removing the **More** menu.
  Attachment-only notes keep **Archive**, archived notes show **Unarchive** without touching the clipboard,
  and plain text can still be selected directly to copy without archiving.
- 将待续便笺的 **复制** 与 **归档** 合并为行尾单个 **复制并归档** 按钮，移除 **⋯ 更多** 菜单。
  纯附件便笺保留 **归档**，已归档条目显示 **取消归档** 且不改写剪贴板；只需复制时可直接框选正文。
- The `/note` and `/note-summary` menu entries now use the product icon set and describe their result instead
  of repeating the input hint.
- 斜杠菜单的 `/note` 与 `/note-summary` 改用宿主图标，并直接说明执行结果，不再重复输入提示。
- `/note-summary` now wakes the model with a non-human `sideby-note-summary` trigger instead of a visible user bubble,
  so the internal prompt stays collapsed in chat and does not pollute session titles, turn previews, or human history;
  the `save_sideby_summary` call now renders as a localized Sideby Note tool row via `tool.call.toolview`.
- `/note-summary` 改为以非人类 `sideby-note-summary` 来源唤醒模型，
  在会话界面默认收起为触发通知，不再发送用户气泡，也不会污染会话标题、回合导航预览或人类问答；
  `save_sideby_summary` 通过 `tool.call.toolview` 渲染为本地化的边记部工具行。

### Fixed

- Unloading Sideby Note aborts pending summary requests and delayed `/note` actions,
  so late results no longer show stale notices or clear the draft.
- 停用边记部时会中止未完成的总结请求和待执行的 `/note` 动作，迟到的结果不会再显示过期提示或清空草稿。
- Text typed after `/note` or `/note-summary` is now refused with a localized notice and keeps the draft instead
  of being sent as a chat message.
- 文字写在 `/note` 或 `/note-summary` 后面时会提示移到指令前并保留草稿，不再作为普通消息发送。

## 0.1.5 — 2026-12-19

### Added

- Use the arrow beside the scope to view and create notes in another workspace without leaving the conversation.
  Existing drafts keep their destination until you choose a different one in the editor.
- 点面板顶部范围旁的小箭头，可以留在当前对话，临时查看和记录其他工作区的便笺。
  已有草稿保留原归属，点录入区的「记到…」可改选工作区。
- Every note's **More** menu now has **Archive**, so a note can be archived
  without inserting it into a chat, including from the global view.
  Archived notes show **Unarchive** in the same place and return to their slot in **Open**.

### Changed

- Removed the extra download buttons from draft and saved attachments.
  The image menu now shows **Save As** on Desktop and **Download** on the Web.
- 草稿和便笺的附件不再单独显示下载按钮。
  图片右键菜单只保留一个保存入口，桌面版用「另存为」，网页版用「下载」。
- The floating panel fades out in place when closed.
  With reduced motion enabled, it closes immediately.
- 右上角和居中浮窗关闭时原地淡出。
  开启减弱动态效果后，浮窗立即关闭。
- In the global view, click a workspace or linked session under an open note to append it to that chat draft.
  The note is archived after insertion.
  Archived links still open the destination without writing.
- 全局视图移除行首的禁用按钮。点击待续便笺下方带笔的工作区或会话链接，直接写入该工作区的新会话或绑定会话的草稿。
  写入成功后归档，归档条目的链接仍只跳转。
- The slash menu replaces the chat input button and its visibility setting.
  Append a space and `/note` to a draft, then select it in the menu to save the text without sending it.
  Run `/note-summary` in an empty input to summarize the conversation.
- 会话输入框的按钮和显隐设置已移除。
  写完草稿后追加空格和 `/note`，在斜杠菜单中选中即可保存正文，不发送消息。
  在空白输入框单独执行 `/note-summary` 可总结当前会话。
- The note composer draft is now one global record shared across workspaces and sessions;
  old per-workspace drafts are no longer read.
- 边记部录入区草稿改为单条全局记录，所有工作区和会话共用；旧版按工作区保存的草稿不再读取。
- Dictation returns straight to the note draft after insertion.
  Only issues that need attention appear in the toolbar.
- 语音输入成功后直接回到便笺草稿，省去字数提示。
  需要处理的问题在工具栏内显示。
- **Summarize to Sideby Note** now asks for a short title that names the task or question and omits progress updates.
- 「总结至边记部」改用短标题记录要做的事或讨论的问题，省略进度和后续步骤。
- The summary tool now loads on demand and listens only during the requested conversation turn.
- 「总结至边记部」按需加载保存工具，只在发起总结的回合监听会话事件。
- Hovering a note shows the link step, **Rewind** and a closing **More** menu.
  **Copy** moved into **More**, next to **Archive**.

### Fixed

- Archived sessions keep their links but cannot receive notes until restored.
- 归档会话保留关联并显示归档状态，恢复前无法通过便笺打开或填入。
- Blank conversations only offer workspace or unlinked notes, including when saving with `/note`.
- 空白会话中只能绑定工作区或不绑定，`/note` 遵循同一规则。
  旧空白会话链接暂停使用。
- Session links show when the list is loading or the session is missing.
- 会话链接区分目录加载中和会话失效，确认可用前暂停跳转和写入。
- Notes from removed workspaces remain visible in Global with a status label.
- 工作区移除后，全局视图中的便笺标注「工作区已移除」，原会话链接可独立使用。
- Workspace links check the folder before opening a new conversation.
- 打开工作区前先检查目录。无法确认目录可用时保留便笺并提示，避免重建已删除的目录。

## 0.1.4 — 2026-12-15

### Changed

- Support DSH 0.3.0 and make the composer button optional and hidden by default.

### Added
- Registered **Sideby Note** as a top-left global panel in the sidebar (`sidebar.panellist`
  with trailing open-note count and a full-page global view in `main`).
- 在左侧栏上方的全局面板栏注册「边记部」全局栏目（展开态行尾显示待续计数），点击可在主内容区打开全局便笺视图。
- Added **Hide top entry button** (enabled by default) and **Floating window position** (**Top right** by default,
  or **Centered** in the `main` area) settings on the plugin detail page; in **Top right** mode the top-right
  header entry button is revealed simultaneously whenever the floating window is open even if hidden at rest,
  the resize handle adapts dynamically (bottom-left when right-anchored, bottom-right when centered),
  and closing restores focus cleanly.
- 在插件详情页新增「隐藏顶部入口按钮」（默认隐藏）与「浮窗显示位置」（默认「右上角」，
  可选「居中」于 `main` 主内容区）设置；设为「右上角」时，浮窗打开期间会同步显示右上角入口按钮（即使平时已隐藏），
  缩放把手随显示状态在左下角与右下角间动态切换，关闭时归还焦点。
- Dictate into the note composer through DSH's Voice input bundle.
  The transcript lands in the draft for review; a changed draft or the 280-character limit offers explicit insert,
  truncate, copy or discard actions.
- 通过 DSH 的「语音输入」Bundle 在录入区听写；转写先进入草稿。
  草稿在录音期间变化或超过 280 字时，显式提供插入、截断、复制或丢弃，不静默丢字。
- Summarize an idle conversation into a linked Sideby Note using the same session's model and context.
- 在有问答的空闲会话里，用「总结至边记部」让当前模型把结论和下一步写入同一工作区的「待续」。

### Changed
- The **Send to Sideby Note** button is now hidden by default.
  Its visibility setting on the plugin detail page also controls **Summarize to Sideby Note**.
- 会话输入框的「发至边记部」按钮改为默认隐藏，可在插件详情页切换显隐。
  「总结至边记部」共用此设置。
- Unified the left width handle and bottom height handle into a single rounded resize handle at the bottom-left corner
  of the panel; drag diagonally to resize width and height together, or double-click / press `Home` to reset both.
- 面板左侧宽度把手与底部高度把手合并为左下角圆角拖拽把手，可拖动同时调整宽高，双击或按 `Home` 一键复位。
- Swapped the composer's attachment and session-link buttons, so the session link now comes first.
- 录入区交换了「添加附件」与「链接」按钮的位置，现在「链接」在前、「添加附件」在后。
- Clicking the link button in the composer or on a note now cycles
  through **Linked to session → Workspace only → Not linked (Unassigned)**, skipping levels unavailable
  in blank or standalone sessions.
- 点击录入区或条目上的「链接」按钮，现在会依次在「绑定当前会话 → 仅绑定工作区 → 未绑定（未归属）」之间循环切换，
  并在空白会话或独立会话中自动跳过不可用层级。
- Consolidated the composer's destination hints into a single textarea placeholder
  that hides whenever the draft has text or attachments.
- 录入区提示收口为输入框内的单句占位文案，不再额外显示常驻归属提示行，并在草稿已有正文或附件时隐藏。

### Removed
- Removed the footer **Storage** disclosure button and its storage location/copy/reveal details;
  save warnings still appear at the bottom when writes fail.
- 移除面板页脚「存储」按钮及其展开的存储状态与路径详情；写入失败时仍在底部保留保存警告。

## 0.1.1

<!-- app-update-notes:en:start -->
### Added
- New notes link to the current session once it starts, without changing their workspace.
  On a blank new-session page, you can remove existing links but cannot create new ones.
  The composer icon shows the current link state, and the row icon shows the action.
  Only the composer highlights an active link. Use the link button to unlink.
  Separate workspace and session links appear on the same line beneath the note.
  Linked notes only insert into their own session.
- Use **Send to Sideby Note** in the chat input toolbar to move a text draft to the workspace’s open notes.
  The input clears once the note contains the whole draft.
  Edits made during saving stay in the input.
- Toggle the panel with `Mod+E` on Desktop.
  Change or clear the binding in DSH’s keyboard shortcut settings.
  macOS and Windows browsers use `Mod+Alt+E` by default.
  Linux browsers start with no binding.
- Pick, paste, or drop attachments into a note.
  Preview supported images, audio, and video, or download the original files.
  Images in drafts, open notes, and archived notes use DSH’s gallery and original-image viewer.
  Drag an original image from the chat into the note composer.
  Draft file cards show individual upload progress, retry, and removal.
  Saved attachments survive draft recovery and recall.
  **Insert** carries the text and all attachments into the current chat draft.
  Follow upload status in the chat.
  If archiving fails, retry it without inserting again.
- The note composer handles the IME closing keystroke and restores the selection when reopened on desktop.
  Escape returns focus to the entry.

### Changed
- Use the Chinese name alone in the Chinese plugin title, details, and copied update prompt.
- Sideby Note now installs as `@miorin/dsh-sideby-note`.
  Run the scoped installer once to move an existing profile to the new package name.
- The panel now offers **Global** to view notes across all workspaces and **Workspace** to view the current one.
  **Global** is available in new blank sessions.
  **Workspace** is available when a workspace is bound.
  New notes save to the current workspace regardless of the filter.
  Standalone sessions save to an unassigned workspace.
  Row actions and reordering apply within the note’s own workspace.
- Open and archived notes default to newest first.
  Expand a section and hover over its header to change the sort order.
  **By workspace** puts the current workspace first, led by notes linked to the current session.
- The title bar shows open counts for Global and the current workspace on one line.
  A folder icon and the workspace name identify the workspace filter.
  Hover tints the shared background beneath both filters, including the curved gaps at their seam.
  The entry badge shows the current workspace count when available, or the global count in a standalone session.
- In **Global**, click a workspace’s icon or name to start a new conversation there, including in the current workspace.
  The panel stays open, scrolls to the note you clicked, and briefly outlines it.
  The workspace link sits below the note content, with **Insert** to the left of the content.
- Existing session notes move to their owning workspaces.
  Notes with unknown ownership remain visible under **Global**.
  The migration keeps unique legacy notes and preserves the current workspace version when IDs match.
- Notes move to the DSH host when its storage is available.
  The first start can import existing browser notes and keeps their original copy for recovery.
  Browsers connected to the same host share the host lists.
- The footer’s **Storage & updates** section starts collapsed.
  Open it to see the storage status, host file location, and installed version.
  You can also copy the path, reveal the file, or check for updates.
  If host storage becomes unavailable after the switch, the panel shows the reason and **Reconnect**.
  Drafts and panel layout stay with the browser.
- The footer shows a separate update control only when a newer version is available.
- Lists can hold more than 300 notes.
  Local fallback preserves unreadable payloads in a recovery copy.
- Hand to chat is now Insert and uses the list-and-pen icon.
  Insert now sits to the left of the note text.
  Choose **Manual order** in the Open header to drag notes into a different order.
- The note composer uses a borderless return icon button and removes the visible keyboard hint.
- An empty note composer shows a faint “About {workspace}...” hint when the draft has a workspace.
  The save location appears in standalone sessions and for notes recalled from another workspace.
- Rapidly switching between Global and Workspace keeps the latest selection while it saves.

### Fixed
- Click outside the panel to dismiss it without interrupting the clicked control.
  Keyboard session switches and links inside the panel keep it open.
- Hide a note’s action bar again when the pointer leaves after clicking a link or action.
  Keyboard focus still reveals it.
- On macOS, exclude the floating note panel from the window title bar's drag region so its controls stay clickable.
- Multiline drafts use the full width of the note composer, with the action buttons below the text.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- 会话开始后，新增便笺默认绑定当前会话，仍留在原工作区，点绑定图标即可解绑。
  空白新会话可以解除已有绑定，但不能新建绑定。录入区图标显示当前状态，已绑定时高亮。
  条目图标只显示点击后的动作。条目下方的「工作区 / 会话」各自可跳转。
  已绑定便笺只在对应会话中填入。
- 提示词输入框右侧增加「发至边记部」，可把纯文本草稿移入当前工作区的「待续」。
  草稿能完整写入便笺时，保存成功后清空输入框。
  保存期间的编辑会保留。
- 桌面版可用 `Mod+E` 打开或收起面板，可在 DSH 快捷键设置里改键或停用。
  macOS 和 Windows 浏览器版默认用 `Mod+Alt+E`，Linux 浏览器版默认未绑定。
- 便笺可通过选择、粘贴或拖放添加附件，支持预览常见图片、音频和视频，也可下载原文件。
  草稿、待续和归档中的图片使用 DSH 原生画廊和原图查看器，也可直接把会话原图拖入录入区。
  附件逐个显示进度，支持重试和移除。重开面板或退回便笺时会恢复已保存附件。
  「填入」把正文和全部附件带进当前会话草稿，随后在会话附件栏查看上传状态。
  归档失败时可单独重试。
- 录入区处理输入法收尾键，桌面重开面板时恢复选区。
  按 Esc 关闭后焦点回到入口。

### 变更
- 中文插件标题、详情和可复制的更新提示词统一使用「边记部」。
- 边记部的 npm 包改为 `@miorin/dsh-sideby-note`。
  已有用户可运行新安装器，把所选 profile 迁移到新包名。
- 面板可用「全局」查看各工作区的便笺，也可在绑定工作区后用「工作区」查看当前工作区的便笺。
  空白新会话也能用「全局」。新增便笺始终写入当前工作区，独立会话写入未分配工作区。
  行操作和排序都在便笺所属工作区内生效。
- 「待续」和「归档」默认按时间倒序。展开分区后，悬停标题可切换排序。
  选择「按工作区」后，当前工作区优先，其中绑定当前会话的便笺排在最前。
- 单行标题栏显示全局和当前工作区各自的待续数，工作区由文件夹图标和名称表示。
  悬停时，浅高亮铺满两个筛选项共用的外层胶囊，包括交界处的圆角空隙。
  入口角标显示所在工作区的待续数，独立会话显示全局待续数。
- 全局模式下，点击工作区图标或名称可在对应工作区打开新会话，当前工作区也一样。
  面板保持打开，自动滚到刚点击的便笺，并短暂用边框高亮。
  工作区链接放在便笺内容下方，「填入」在正文左侧。
- 旧会话便笺会移入所属工作区，归属未知的便笺可在「全局」查看。
  迁移保留旧会话清单独有的便笺，同一工作区有相同 ID 时保留工作区现有版本。
- DSH 宿主存储可用时，便笺改存宿主文件。
  同一宿主的浏览器共享清单，首次启动可从浏览器导入旧便笺，并保留旧副本供恢复。
- 面板页脚的「存储与更新」默认折叠。
  展开后可查看存储状态、宿主文件路径和当前版本，也可复制路径、在文件管理器中定位或手动检查更新。
  切换到宿主存储后若连接失效，面板直接显示原因与「重新连接」。
  草稿和面板布局仍随浏览器保存。
- 仅在检测到新版时，页脚才显示单独的更新入口。
- 清单可超过 300 条。本地回落遇到无法读取的数据时会保留恢复副本。
- 便笺的「递入对话」改为「填入」，换用列表加笔图标。
  「填入」移到正文左侧。在待续标题选择「手动排序」后，可以拖动便笺调整顺序。
- 便笺录入区移除键盘说明，添加按钮改用无边框的回车图标。
- 有工作区的便笺录入框为空时，淡色显示「关于{工作区}...」。
  独立会话和跨工作区退回便笺时仍会显示保存位置。
- 快速切换全局和工作区时，界面在保存期间会保持最新选择。

### 修复
- 点击面板外部可收起边记部，点击目标照常响应。
  通过键盘切换会话或使用面板内的跳转链接时，面板保持打开。
- 点击便笺链接或条目按钮后，鼠标移出条目即可收起操作栏，键盘聚焦仍会显示。
- 在 macOS 上将边记部浮层排除出窗口标题栏拖拽区，避免面板按钮的点击被窗口接管。
- 多行草稿可使用录入区的完整宽度，操作按钮放在正文下方。
<!-- app-update-notes:zh:end -->

<!-- app-update-notes:en:start -->
### Added
- **Drag to reorder:** each open note now starts with a grip instead of a checkbox.
  Drag it to move the note, or focus it and press ↑ / ↓; Esc cancels a drag in flight.
  Archived notes stay in archive order.

### Changed
- **Hand to chat archives the note:** the old forward action is now **Hand to chat**, with a new icon.
  It appends the note to the open conversation's composer as plain text and archives the note
  in the same step; when no composer is on screen nothing changes.
  Notes can no longer be checked off by hand, and the forwarded check badge is gone.
- **Quiet archive wording:** the second section is **Archived**, its clear action **Clear archived**,
  and the note action **Hand to chat**; the Chinese panel reads 「待续 / 归档」 — short labels,
  with the explanations kept out of the panel.
- **Lighter note rows:** notes sit directly on the panel without a card frame or dividers.
  At rest a row shows its text and age; on hover the age gives way to Rewind, Copy and Hand to chat.
  Archived notes are shown in secondary ink instead of struck through.
- **Enter matches the main composer:** the add box now sends on Enter and inserts a line break on Shift+Enter,
  exactly like the conversation composer; an Enter that belongs to an IME candidate pick is left to the browser.

### Removed
- **Forward prefix and list markers:** the Settings › Hand to chat prefix field is gone,
  and notes are no longer written as `-` list items.
  Each hand-over lands as plain text; several notes stack on new lines after whatever is already in the composer.
  A previously stored `dsh.aside-note.forward-prefix` value is ignored.
- **Forward marks:** the forward button no longer keeps a "forwarded" check;
  a previously stored `dsh.aside-note.forwarded` value is ignored.
- **Send shortcut setting:** the Settings card no longer offers an Enter / ⌘+Enter choice.
  Enter always sends, and a previously stored `dsh.aside-note.send-shortcut` value is ignored.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **拖动排序：** 待续便笺开头的勾选圈换成了拖动把手。
  按住拖动即可调整先后，键盘聚焦把手后用 ↑ / ↓ 逐条移动，拖动中按 Esc 取消；已归档按归档时间排列。

### 变更
- **递入对话即归档：** 原来的「转发到会话」改为「递入对话」，并换了图标。
  它把便笺正文作为纯文本追加到当前会话输入框，同时直接把这条便笺归档；找不到输入框时什么都不改。
  不再手动打勾完成，转发后的勾选标识也已去掉。
- **「归档」说得轻一点：** 第二个分区叫「归档」，清除按钮是「清空归档」，行操作是「递入对话」，
  第一个分区叫「待续」；主界面只留短标签，解释句子退回设置与提示。
- **更轻的便笺行：** 便笺直接铺在面板上，去掉卡片外框与分隔线。
  静置时只显示正文与时间，悬停时时间让位给「退回 / 复制 / 递入对话」；归档改用次级墨色，不再划删除线。
- **Enter 与主会话一致：** 录入框改为 Enter 发送、Shift+Enter 换行，与对话输入框完全一致；
  输入法选词时的 Enter 交给浏览器处理。

### 移除
- **递入前缀与列表标记：** 设置里的「递入对话」前缀提示词已移除，便笺也不再写成 `-` 列表项。
  每次递入都是纯文本；多条便笺按换行接在已有输入框内容后面。
  之前保存的 `dsh.aside-note.forward-prefix` 会被忽略。
- **转发标识：** 不再在转发按钮上记录「已转发」勾选；之前保存的 `dsh.aside-note.forwarded` 会被忽略。
- **发送快捷键设置：** 设置卡不再提供 Enter / ⌘+Enter 的选择，Enter 固定发送；
  之前保存的 `dsh.aside-note.send-shortcut` 会被忽略。
<!-- app-update-notes:zh:end -->

## 0.1.0

<!-- app-update-notes:en:start -->
### Added
- **First release under the new name:** `dsh-sideby-note` 0.1.0 is the first published version
  of this fork, branded 边记部 / Sideby Note; notes and settings already stored
  under the shared `dsh.aside-note.*` keys are read as-is.
- **All official DSH languages:** the panel, the note-entry tooltips
  and the plugin listing now follow every language the DSH client ships — Chinese, English, Japanese,
  Spanish, French, German, Russian and Brazilian Portuguese — and switch immediately with the DSH language setting.

### Fixed
- **Panel language follows DSH:** the panel now reads DSH's live locale (`active`) instead
  of a field the locale service no longer exposes, and re-binds its dictionary
  when a client-plugin reload replaces the locale service.
  Previously it could fall back to English while DSH was set to Chinese.

### Changed
- **One editor for note text:** a note can now be edited only in the top composer.
  Each row's inline editor and delete button are gone; **Rewind** (↺) moves the text back
  into the composer and removes the row, submitting adds it back, and clearing the composer removes the note.
  An existing draft is never overwritten.

### Removed
- **Anonymous feature statistics:** the panel no longer reports usage events.
  The Settings › Privacy switch, the bundled analytics SDK and the anonymous visitor id are gone,
  so no analytics data leaves the browser.

### Contributors
- [@LighghtEeloo](https://github.com/LighghtEeloo) —
  [#4](https://github.com/Rayle8/dsh-aside-note/pull/4) follow the live locale snapshot and rebind after a reload
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **新名称的首个版本：** `dsh-sideby-note` 0.1.0 是本次改版的首个公开版本（边记部 / Sideby Note）；
  沿用 `dsh.aside-note.*` 键的既有便笺与设置会原样读取。
- **支持全部 DSH 官方语言：** 面板、入口提示与插件列表现在跟随 DSH 客户端提供的全部语言——
  中文、英语、日语、西班牙语、法语、德语、俄语和巴西葡萄牙语，并随 DSH 语言设置即时切换。

### 修复
- **面板语言跟随 DSH：** 面板改为读取 DSH 当前语言的 `active` 字段（不再读语言服务已不提供的旧字段），
  并在客户端插件热重载替换语言服务后重新绑定字典；此前可能在 DSH 为中文时回退成英文。

### 变更
- **便笺正文只保留一个编辑区：** 行内编辑器与行尾「删除」按钮已移除，改为「退回」（↺）——
  把正文放回顶部输入框并从清单移除，改完提交后重新加入；清空输入框即删除该条。
  录入框已有内容时不会覆盖。

### 移除
- **匿名功能统计：** 面板不再上报使用事件。
  设置 › 隐私开关、内置统计 SDK 与匿名访客 ID 均已移除，不会有统计数据的请求离开浏览器。

### 贡献者
- [@LighghtEeloo](https://github.com/LighghtEeloo) — [#4](https://github.com/Rayle8/dsh-aside-note/pull/4)
  跟随语言快照并在重载后重新绑定
<!-- app-update-notes:zh:end -->

## 1.2.0

<!-- app-update-notes:en:start -->
### Changed
- **Stable release:** 1.2.0 is the first stable release of the host-file storage introduced in 1.2.0-beta.1;
  no code changes since that beta.
- **Notes live in a DSH host file:** notes are now stored
  in `$DSH_HOME/storages/aside_note.json` (DSH's official storage stack) instead of the browser's `localStorage`.
  Every browser on the same host reads the same notes, and clearing site data
  or switching browsers no longer loses them.
- **The switch is one-way and automatic:** the first start after upgrading checks host storage.
  If it is available, existing browser notes are migrated once and every later read/write uses the host;
  the old browser copy is kept untouched as a recovery source.
  If the host cannot store, notes stay in the browser, a notice explains why, and the next start retries.
- **Two tabs no longer overwrite each other:** host writes send only the changed notes
  and the host merges them atomically; the browser fallback also reads the latest list and merges before saving.
- **No note cap:** a list can now grow past 300 notes; the plugin no longer drops the 301st note silently.
- **Storage details in Settings:** Settings now has a dedicated **Data storage** section above Privacy.
  It shows the full path of the host file and can copy it or reveal the file in the system file manager;
  About keeps only version, update and author details.
- **Unchanged:** the Workspace/Session scope, one-time workspace merge, keyboard shortcuts,
  forward marks and the panel UI behave exactly as before.
  Device-local state (panel size, section expansion, analytics switch, drafts) still lives in the browser.

### Fixed
- **Legacy notes no longer duplicate:** a stored note without an id used to get a new random id on every read,
  so the next save could leave two copies; ids are now derived from the note's content and stay stable.
- **A damaged fallback store no longer loses notes:** when the browser payload cannot be parsed,
  the raw text is kept verbatim under a `.corrupt` copy before the plugin continues from an empty list,
  so the next write cannot overwrite the only copy.

### Limitations
- Different hosts or machines do not sync; copy the JSON file or back up the DSH home to move notes.
- A damaged or unsupported host file surfaces an error instead of being rebuilt automatically.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **稳定版发布：** 1.2.0 是 1.2.0-beta.1 引入的宿主文件存储的首个稳定版，自该 beta 以来没有代码改动。
- **便笺改为保存在 DSH 宿主的本地文件：** 便笺不再放在浏览器 `localStorage`，
  而是由 DSH 官方存储写入 `$DSH_HOME/storages/aside_note.json`。
  同一 Host 的所有浏览器共享同一份便笺，清站点数据或换浏览器都不再丢。
- **切换一次完成、自动判断：** 升级后首次启动检查宿主存储。
  可用则把浏览器里已有的便笺一次性迁入，之后读写只走宿主；旧浏览器副本原样保留作恢复来源。
  宿主不可用则继续保存在浏览器、提示原因，下次启动重试。
- **两个标签页不再互相覆盖：** 宿主模式只提交改动的条目、由宿主原子合并；本地回落模式也会先读回最新清单再合并保存。
- **不再限制条目数：** 单份清单可以超过 300 条，不再静默丢弃第 301 条。
- **设置新增独立的数据存储分组：** 位于「隐私」之上，显示宿主文件的完整路径，可拷贝路径或直接在文件管理器中定位；
  「关于」只保留版本、更新与作者信息。
- **保持不变：** 工作区/会话范围、工作区首次合并、快捷键、转发标记与面板 UI 的行为都不变；面板宽高、
  分区展开、匿名统计开关、草稿等设备状态仍留在浏览器。

### 修复
- **旧便笺不再重复：** 存储里没有 id 的条目此前每次读取都会拿到新 id，下一次保存可能留下两份；现在按内容生成稳定 id。
- **本地回落存储损坏时不再丢便笺：** 浏览器里的数据无法解析时，原始内容先原样保存到后缀为 `.corrupt` 的副本，
  再按空清单继续；后续写入不会覆盖这唯一一份原数据。

### 限制
- 不同 Host / 不同机器之间不同步；要迁移请拷贝该 JSON 文件或备份 DSH home。
- 宿主文件损坏或版本不支持时面板显示错误，不会自动重建。
<!-- app-update-notes:zh:end -->


## 1.2.0-beta.1

<!-- app-update-notes:en:start -->
### Changed
- **Notes live in a DSH host file:** notes are now stored
  in `$DSH_HOME/storages/aside_note.json` (DSH's official storage stack) instead of the browser's `localStorage`.
  Every browser on the same host reads the same notes, and clearing site data
  or switching browsers no longer loses them.
- **The switch is one-way and automatic:** the first start after upgrading checks host storage.
  If it is available, existing browser notes are migrated once and every later read/write uses the host;
  the old browser copy is kept untouched as a recovery source.
  If the host cannot store, notes stay in the browser, a notice explains why, and the next start retries.
- **Two tabs no longer overwrite each other:** host writes send only the changed notes
  and the host merges them atomically; the browser fallback also reads the latest list and merges before saving.
- **No note cap:** a list can now grow past 300 notes; the plugin no longer drops the 301st note silently.
- **Storage details in Settings:** Settings now has a dedicated **Data storage** section above Privacy.
  It shows the full path of the host file and can copy it or reveal the file in the system file manager;
  About keeps only version, update and author details.
- **Unchanged:** the Workspace/Session scope, one-time workspace merge, keyboard shortcuts,
  forward marks and the panel UI behave exactly as before.
  Device-local state (panel size, section expansion, analytics switch, drafts) still lives in the browser.

### Fixed
- **Legacy notes no longer duplicate:** a stored note without an id used to get a new random id on every read,
  so the next save could leave two copies; ids are now derived from the note's content and stay stable.
- **A damaged fallback store no longer loses notes:** when the browser payload cannot be parsed,
  the raw text is kept verbatim under a `.corrupt` copy before the plugin continues from an empty list,
  so the next write cannot overwrite the only copy.

### Limitations
- Different hosts or machines do not sync; copy the JSON file or back up the DSH home to move notes.
- A damaged or unsupported host file surfaces an error instead of being rebuilt automatically.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **便笺改为保存在 DSH 宿主的本地文件：** 便笺不再放在浏览器 `localStorage`，
  而是由 DSH 官方存储写入 `$DSH_HOME/storages/aside_note.json`。
  同一 Host 的所有浏览器共享同一份便笺，清站点数据或换浏览器都不再丢。
- **切换一次完成、自动判断：** 升级后首次启动检查宿主存储。
  可用则把浏览器里已有的便笺一次性迁入，之后读写只走宿主；旧浏览器副本原样保留作恢复来源。
  宿主不可用则继续保存在浏览器、提示原因，下次启动重试。
- **两个标签页不再互相覆盖：** 宿主模式只提交改动的条目、由宿主原子合并；本地回落模式也会先读回最新清单再合并保存。
- **不再限制条目数：** 单份清单可以超过 300 条，不再静默丢弃第 301 条。
- **设置新增独立的数据存储分组：** 位于「隐私」之上，显示宿主文件的完整路径，可拷贝路径或直接在文件管理器中定位；
  「关于」只保留版本、更新与作者信息。
- **保持不变：** 工作区/会话范围、工作区首次合并、快捷键、转发标记与面板 UI 的行为都不变；面板宽高、
  分区展开、匿名统计开关、草稿等设备状态仍留在浏览器。

### 修复
- **旧便笺不再重复：** 存储里没有 id 的条目此前每次读取都会拿到新 id，下一次保存可能留下两份；现在按内容生成稳定 id。
- **本地回落存储损坏时不再丢便笺：** 浏览器里的数据无法解析时，原始内容先原样保存到后缀为 `.corrupt` 的副本，
  再按空清单继续；后续写入不会覆盖这唯一一份原数据。

### 限制
- 不同 Host / 不同机器之间不同步；要迁移请拷贝该 JSON 文件或备份 DSH home。
- 宿主文件损坏或版本不支持时面板显示错误，不会自动重建。
<!-- app-update-notes:zh:end -->

## 1.1.4

<!-- app-update-notes:en:start -->
### Added
- **All official DSH languages:** the panel, the note-entry tooltips
  and the plugin listing now follow every language the DSH client ships — Chinese, English, Japanese,
  Spanish, French, German, Russian and Brazilian Portuguese — and switch immediately with the DSH language setting.

### Changed
- **Marketplace icon:** the plugin listing and marketplace detail page now use the gradient note-card mark
  over a chat bubble, which stays legible in dark mode; the in-app buttons and panel UI are unchanged.

### Fixed
- **Localized default forward prompt:** when the prefix prompt was never customized,
  forwarding now uses the default for the active language, resolved at click time;
  a customized prompt is used verbatim, an explicitly cleared prompt adds no lead-in,
  and a reset control returns to the localized default.

### Contributors
- [@LighghtEeloo](https://github.com/LighghtEeloo) —
  [#2](https://github.com/Rayle8/dsh-aside-note/pull/2) all official DSH languages,
  [#3](https://github.com/Rayle8/dsh-aside-note/pull/3) marketplace icon
- [@Rayle8](https://github.com/Rayle8) — English fallback and the localized forward prompt
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **支持全部 DSH 官方语言：** 面板、入口提示与插件列表现在跟随 DSH 客户端提供的全部语言——
  中文、英语、日语、西班牙语、法语、德语、俄语和巴西葡萄牙语，并随 DSH 语言设置即时切换。

### 变更
- **市场上架图标：** 插件列表与市场详情页换用渐变便签卡叠对话气泡的新标识，深色模式下更清晰；应用内按钮与面板 UI 不变。

### 修复
- **默认转发提示词跟随语言：** 未自定义前缀提示词时，转发会按当前语言解析默认提示词；自定义内容按原文使用，
  主动清空则不加前缀，并提供一键恢复默认提示词。

### 贡献者
- [@LighghtEeloo](https://github.com/LighghtEeloo) — [#2](https://github.com/Rayle8/dsh-aside-note/pull/2)
  全部 DSH 官方语言、[#3](https://github.com/Rayle8/dsh-aside-note/pull/3) 市场上架图标
- [@Rayle8](https://github.com/Rayle8) — 英文回退与默认转发提示词修复
<!-- app-update-notes:zh:end -->

## 1.1.3

<!-- app-update-notes:en:start -->
### Added
- **New-session entry:** a blank new session now shows the notes button at the top right,
  beside the right-sidebar control.
  Until the first message it reads the workspace list and hides the session option; once the session starts,
  the entry moves into the conversation header and the switch becomes available.
- **Scope tooltips:** hovering or focusing the Workspace / Session switch explains what each list is for;
  a blank new session says the workspace list is the only one until the session starts.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **新会话入口：** 空白新会话右上角也会出现旁边记按钮，位于右侧栏按钮左侧。
  发出第一条消息前只读取工作区清单，不显示「会话」选项；会话开始后入口回到对话头部，切换随之可用。
- **范围提示：** 悬停或聚焦「工作区 / 会话」切换时，会说明两种清单各自的用途；空白新会话则提示当前只能记到工作区，
  会话开始后才可切换。
<!-- app-update-notes:zh:end -->

## 1.1.2

<!-- app-update-notes:en:start -->
### Added
- **Anonymous feature statistics:** the panel reports a small set of anonymous events
  to the Tencent Cloud Observability Platform — panel opened, note created/completed/edited/deleted/forwarded,
  scope switched, update checked — to see which features are used and where people get stuck.
  Events carry the action and outcome, the plugin version, an anonymous visitor ID and basic environment details such
  as network, region and device type; note text, conversations and account details are never read.
  Only custom events are sent: page performance, web vitals, JS errors, API and asset speed are off,
  and Do Not Track drops reports.
- **Privacy switch:** Settings › Privacy now has an “Anonymous feature statistics” switch, on by default.
  Turning it off stops reporting immediately; the final event only records that choice,
  and the preference stays in this browser.

### Changed
- **In-app updates now run through the host:** the plugin no longer uses the plugin market.
  The host installs over the running copy and verifies the version on disk;
  prerelease builds also read the `next` dist-tag, while stable builds keep reading `latest` only.
- **Failed updates stay actionable:** a failed update states its cause.
  When the host has no update route or refuses an in-place install, the card hands
  over a command pinned to the offered version; prereleases also pin the npmjs registry,
  and the installer retries npmjs when the configured mirror has not caught up.
- **No more waiting on unrelated work:** updates no longer queue behind the plugin market
  or wait for an unrelated agent to finish.
- **No “Restart DSH” button:** after an update the card offers a page refresh and says the new version lands
  at the next start.
- **One neutral footer line:** both the workspace and session scopes now read “Notes are saved only on this device”;
  the switch under the title shows which list is visible.

### Fixed
- **Settings card scrolling:** in a short window the settings card now scrolls inside the panel instead
  of being cut off below its bottom edge, while a tall panel still shows the whole card.
- **Manual update command:** when an older host sends a fallback command without the offered version,
  or without the npmjs pin for a prerelease, the card replaces it with its own pinned command
  so it cannot install the stable line.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **匿名功能统计：** 面板通过腾讯云可观测平台上报少量匿名事件——打开面板、新建/完成/编辑/删除/转发便笺、
  切换清单、检查更新等，用来判断哪些功能常用、哪里容易卡住。
  事件带操作类型与结果、插件版本、匿名访客 ID，以及网络、地域、设备类型等基础环境信息；不读取便笺正文、对话或账号信息。
  只上报自定义事件，页面性能、Web Vitals、JS 报错、接口与资源测速均关闭，浏览器开启 DNT 时丢弃上报。
- **隐私开关：** 设置 › 隐私新增「匿名功能统计」开关，默认开启。
  关闭后不再上报，最后一条事件只记录这次选择；开关状态仅保存在本机。

### 变更
- **应用内更新改走宿主：** 不再使用插件市场。
  宿主就地覆盖安装并回读磁盘版本；预发布版同时读取 `next` 标签，稳定版仍只读 `latest`。
- **更新失败仍可继续：** 失败时说明原因；宿主没有更新路由或拒绝就地覆盖时，卡片给出固定目标版本的命令。
  预发布还会固定 npmjs registry，安装器在默认镜像缺版本时也会用 npmjs 重试。
- **更新不再被无关任务阻塞：** 不再排队等插件市场，也不会因为别的 agent 正在运行而拒绝更新。
- **不再提供「重启 DSH」按钮：** 更新完成后提供「刷新页面」，并说明新版本在下次启动生效。
- **页脚统一为一条中性说明：** 工作区与会话都显示「便笺数据仅保存在本地」，当前清单只由标题下方的切换表示。

### 修复
- **设置卡滚动：** 窗口偏矮时设置卡在面板内滚动，不再被面板下沿裁掉；面板够高时仍完整显示。
- **手动更新命令：** 旧宿主返回的兜底命令如果没带目标版本、或预发布没带 npmjs 固定，
  卡片会换成自己生成的固定版本命令，避免装回稳定版。
<!-- app-update-notes:zh:end -->


## 1.1.2-beta.8

<!-- app-update-notes:en:start -->
### Fixed
- **Manual update command:** when a host from an older build sends a fallback command without the offered version,
  or without the npmjs pin for a prerelease, the card now replaces it with its own pinned command instead
  of handing over one that could install the stable line.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 修复
- **手动更新命令：** 旧宿主返回的兜底命令如果没带目标版本、或预发布没带 npmjs 固定，
  卡片会用自己生成的固定版本命令替换它，避免把用户带回稳定版。
<!-- app-update-notes:zh:end -->

## 1.1.2-beta.7

<!-- app-update-notes:en:start -->
### Changed
- **Updates:** the plugin no longer probes or calls the plugin market.
  An update is one request to the host, and when that route is unavailable the card states a command pinned
  to the offered version; prereleases also pin the npmjs registry.
  The installer retries a prerelease against npmjs when the configured registry has not caught up.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **更新：** 插件不再探测或调用插件市场，更新只走宿主一个请求；宿主没有路由时，
  卡片直接给出带目标版本与 profile 目录的命令，预发布还会固定 npmjs registry；
  安装器在默认 registry 缺版本时也会用 npmjs 重试一次。
<!-- app-update-notes:zh:end -->

## 1.1.2-beta.6

<!-- app-update-notes:en:start -->
### Changed
- **Analytics copy:** the settings switch now says the statistics come from the Tencent Cloud Observability Platform
  and what they are for — seeing which features are used and where people get stuck — and spells out what travels
  with each event: an anonymous visitor ID plus basic environment details such as network, region and device type.
  Notes, conversations and account details are never read.
### Fixed
- **Settings:** opening Settings in a short window no longer cuts the card off below the panel edge with no scrollbar.
  The card now scrolls on its own rail, and the note list gives up its height first,
  so the whole card still fits whenever the panel is tall enough.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **统计说明：** 设置开关现在写明统计通过腾讯云可观测平台完成，用途是找出常用功能和卡点；
  同时写明事件会带上匿名访客 ID，以及网络、地域、设备类型等基础环境信息；不读取便笺、对话或账号信息。
### 修复
- **设置：** 窗口偏矮时打开设置，设置卡不再被面板下沿裁掉、也没有滚动条。
  设置卡改为在面板内的轨道里滚动，列表先让出高度，面板够高时整张卡片仍然完整显示。
<!-- app-update-notes:zh:end -->

## 1.1.2-beta.5

<!-- app-update-notes:en:start -->
### Added
- **Privacy switch:** Settings now has a switch for anonymous usage statistics.
  Turning it off stops reporting immediately and sends one final event recording the choice;
  the preference is stored only in this browser.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **隐私开关：** 设置里新增「匿名使用统计」开关。
  关闭后立即停止上报，并在关闭这一刻发送最后一条事件记录该选择；开关状态只保存在本机。
<!-- app-update-notes:zh:end -->

## 1.1.2-beta.4

<!-- app-update-notes:en:start -->
### Added
- **Anonymous usage statistics:** the panel reports a few anonymous events to Tencent Cloud RUM —
  panel opened (first / repeat), panel closed with a dwell-time bucket, settings opened,
  update checked (auto / manual + result), update started (host / market / copy-update-prompt + result), note created,
  completed/uncompleted, edited, deleted, forwarded, scope switched, and how many completed notes a clear removed.
  Events carry the scope kind and a `done` / `open` status only,
  plus an anonymous visitor id (`uin`) so the console can count unique users.
  Only custom events are reported: page performance, web vitals, global JS errors, API and asset speed stay off,
  the reported page name is a constant, and Do Not Track drops the reports.

### Changed
- **Footer:** the panel footer no longer names the Workspace/Session scope;
  both scopes now read “Notes are saved only on this device”, and the switch under the title says which list is showing.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **匿名使用统计：** 面板会向腾讯云 RUM 上报几条匿名事件——打开面板（首次 / 再次）、
  关闭面板（停留时长按 `<5s` / `5-30s` / `30-120s` / `2-10m` / `>=10m` 分档）、打开设置、
  检查更新（自动 / 手动 + 结果）、开始更新（宿主 / 应用内市场 / 复制更新提示词 + 结果）、新建、
  完成/取消完成、编辑、删除、转发便笺，切换清单范围，以及一次清空删掉了多少条已完成。
  事件只带清单范围（`workspace` / `session`）、`done` / `open` 状态和一个匿名访客 ID（`uin`，用于统计 UV），
  不含便笺正文、会话 ID 或对话内容；只上报自定义事件，页面性能、web vitals、全局 JS 报错、接口与资源测速都关闭，
  页面名固定为常量，浏览器开启「请勿追踪」时丢弃上报。

### 变更
- **页脚：** 面板页脚不再区分工作区 / 会话，两种范围都显示「便笺数据仅保存在本地」；当前清单看标题下方的范围切换。

## 1.1.2-beta.3

<!-- app-update-notes:en:start -->
### Changed
- **Updating no longer requires the plugin market:** the card asks the host first and reads the market only
  when the host has no update route, so a DSH without the market can still update in-app.
  The terminal command now appears after an attempt finds no path, instead of whenever the market is missing.
- **No more "Restart DSH" button:** this panel does not own the host's lifecycle.
  After an update it offers a page reload and says the new version lands at the next start.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **更新不再依赖插件市场：** 卡片先问宿主，只有宿主没有更新路由时才去读市场，所以没装市场的 DSH 也能在应用内更新。
  终端命令改为「尝试过、确实无路可走」才出现，而不是一发现市场缺失就出现。
- **去掉「重启 DSH」按钮：** 宿主生命周期不归这个面板管。
  更新后提供刷新页面，并说明新版本在下次启动生效。
<!-- app-update-notes:zh:end -->

## 1.1.2-beta.2

<!-- app-update-notes:en:start -->
### Changed
- **Second beta:** 1.1.2-beta.2 follows the first beta
  so the in-app update can be exercised between two prerelease builds; nothing outside the update path changed.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **第二个 beta：** 1.1.2-beta.2 接在首个 beta 之后，用于验证两个预发布版本之间的应用内更新；
  除更新链路外没有其它行为变化。
<!-- app-update-notes:zh:end -->

## 1.1.2-beta.1

<!-- app-update-notes:en:start -->
### Changed
- **In-app update works on Desktop:** the panel now installs a newer build
  from the host instead of only asking the plugin market.
  The market replaces a package by removing it first, and Desktop refuses to remove a bundle
  that is in use — which this panel always is while it is open.
  The host installs over the running copy (DSH's installer, then `dsh plugin add`,
  then the profile's own package manager) and checks the version on disk before reporting success.
- **Update failures name their cause:** refusals such as `bundle-in-use`, `already-installed`
  and `management-required` now say what happened and offer the terminal command, instead of a bare "update failed".
- **Pre-release builds update themselves:** a build installed from the `next` dist-tag now reads that tag too,
  so a beta tester is offered the next beta (and its notes).
  Stable builds keep reading `latest` alone, so a pre-release can never reach a regular user.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **桌面端可在应用内更新：** 面板现在由宿主安装新版本，不再只依赖插件市场。
  市场的更新会先移除再安装，而桌面端不允许移除正在使用的插件——面板打开时恰好一直是这个状态。
  宿主改为就地覆盖（DSH 安装器 → `dsh plugin add` → profile 自带包管理器），并在报告成功前核对磁盘上的版本。
- **更新失败会说明原因：** `bundle-in-use`、`already-installed`、`management-required` 这类拒绝现在会讲清楚发生了什么，
  并给出终端命令，而不是只回一句"更新失败"。
- **预发布版可自我更新：** 从 `next` 标签安装的版本也会读取该标签，beta 测试者能收到下一个 beta 及其说明。
  稳定版仍只读 `latest`，预发布永远不会推给普通用户。
<!-- app-update-notes:zh:end -->

## 1.1.1

<!-- app-update-notes:en:start -->
### Changed
- **Update:** when the market refuses an update because an agent is running, the card now names that refusal and hands
  over the terminal command plus **Copy update prompt**, the same way it already did for a busy or missing market.
  The command does not go through the market, so it is the way to update while an agent runs.
- **Update copy:** the card calls the in-app update **automatic update** instead of naming the plugin market —
  “the market is running another update” read as an internal detail the user cannot act on.
- **Drafts follow the workspace:** unsaved add and edit drafts are shared by every conversation in a workspace,
  so switching conversations or the Workspace/Session switch never loses half-typed text;
  submitting still writes the list selected at that moment.
  Sessions outside a workspace keep their own draft, and the first workspace open
  after upgrading folds the current session's old draft into the shared one.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **更新：** 市场因「有 agent 正在运行」拒绝更新时，卡片现在会说明这一点，
  并像忙碌/无市场那样给出终端命令与「拷贝更新提示词」。
  该命令不经过市场，所以 agent 运行期间也能更新。
- **更新文案：** 卡片把应用内更新称为**自动更新**，不再直呼插件市场——
  「市场正在执行另一个更新」读起来像用户无法处置的内部细节。
- **草稿跟随工作区：** 工作区内所有会话共用一份新增/编辑草稿，切换会话或在「工作区 / 会话」之间切换都不会丢字；
  提交时仍写入当前选中的清单。
  工作区之外的会话按会话保存草稿，升级后首次打开工作区会把当前会话的旧草稿并入共享草稿。
<!-- app-update-notes:zh:end -->

## 1.1.0

<!-- app-update-notes:en:start -->
### Added
- **Workspace-shared notes:** sessions in one workspace now read and write a single list,
  so switching conversations keeps the same tasks in view.
  Notes already recorded per session are folded in once on first open; sessions outside a workspace keep their own list.
- **Forward to the open conversation:** forwarding a shared note appends it to the composer
  of the conversation currently on screen, not the one the panel was opened from.
- **Workspace / session switch:** the panel header switches between the workspace list and the current session's list;
  the choice is remembered across panel openings.
- **Separate storage keys:** session notes stay under `dsh.aside-note` with their original shape,
  while workspace notes live under `dsh.aside-note.workspaces`;
  adding the workspace list never rewrites existing session data.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **工作区共享：** 同一工作区的会话现在共用一份清单，切换会话也能接着看同一批事项；
  首次打开时会把各会话已有的便笺合并一次，工作区之外的会话仍各自独立。
- **转发到当前会话：** 共享便笺会追加到当前屏幕上打开的会话输入框，而不是面板最初打开时所在的会话。
- **工作区 / 会话切换：** 面板顶部可在工作区清单与当前会话清单之间切换，选择会被记住，下次打开沿用。
- **独立存储键：** 会话便笺仍保存在 `dsh.aside-note`，结构不变；工作区清单使用 `dsh.aside-note.workspaces`，
  新增工作区不会改写原有会话数据。
<!-- app-update-notes:zh:end -->

## 1.0.3

<!-- app-update-notes:en:start -->
### Fixed
- **Install:** the one-command installer runs `pnpm install` through the node
  and pnpm DeepSeek Harness ships (it falls back to the pnpm on PATH,
  and `DSH_RUNTIME_DIR` pins a runtime), so a profile is never written by another pnpm major —
  which surfaced as `ERR_PNPM_UNEXPECTED_STORE` on the host's next install.
  When pnpm asks to purge a store left by another major it re-runs once with `CI=true`.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 修复
- **安装：** 安装器改用 DeepSeek Harness 自带的 node 与 pnpm 执行 `pnpm install`（找不到运行时回退到 PATH 上的 pnpm，
  可用 `DSH_RUNTIME_DIR` 指定），避免 profile 被另一个主版本的 pnpm 写入、
  导致宿主下次安装报 `ERR_PNPM_UNEXPECTED_STORE`；pnpm 要求清空旧 store 时会自动用 `CI=true` 重跑一次。
<!-- app-update-notes:zh:end -->

## 1.0.2

<!-- app-update-notes:en:start -->
### Fixed
- **Update:** when the market is busy with another operation, “Update now” waits and retries before reporting it.
  If the market stays busy — or is not installed at all —
  the card now states the command (`npx -y dsh-aside-note install`, or the Plugins page)
  and offers **Copy update prompt**, instead of stopping at “another update is already running — try again shortly”.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 修复
- **更新：** 市场正在执行别的操作时，「立即更新」会先等待并重试；如果市场一直忙、或根本没有安装市场，
  卡片不再停在「市场正在执行另一个更新，请稍后再试」，而是直接给出命令（`npx -y dsh-aside-note install`，
  或到「插件」页更新），并提供「拷贝更新提示词」。
<!-- app-update-notes:zh:end -->

## 1.0.1

<!-- app-update-notes:en:start -->
### Changed
- **Install:** the installer now closes by telling the user that the 旁边记 entry sits
  at the top right of the conversation after install — no restart — and, when it is still missing,
  to refresh the Plugins page and toggle the plugin off and on once, which recomposes the running host.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **安装：** 安装器结束时不再只说「无需重启」，而是明确告诉用户安装后会话右上角即可看到「旁边记」；入口没出现时，
  到「插件」页刷新并把插件关闭再开启一次，运行中的 Host 会随之重新组合。
<!-- app-update-notes:zh:end -->

## 1.0.0

<!-- app-update-notes:en:start -->
### Changed
- **Naming:** the Chinese product name is now **旁边记** (English: AsideNote)
  with the tagline “让想法留在对话旁边” / “Keep your ideas beside the conversation”.
  The panel title, empty state and composer placeholder carry the new name, and Settings › About shows the tagline.
- **Storage:** local storage keys now follow the package name: the notes key is `dsh.aside-note`, with `.drafts`,
  `.forwarded`, `.sections`, `.panel-width`, `.panel-height`, `.send-shortcut` and `.forward-prefix` beside it.
  The old `dsh.aside-notes.*.v2` keys and the 1.x `dsh.session-memos.v1` / `dsh.memo.*.v1` keys are not read
  or migrated; rename your data under `localStorage` after upgrading to keep it.
- **Install:** the installer defaults to `^1.0.0` now,
  so a fresh `npx dsh-aside-note install` follows the stable 1.x line instead of pinning the profile to 0.9.x.

### Fixed
- **Update check:** a manual check no longer flashes the running version as a newly available release
  before settling on “up to date”.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **命名：** 产品中文名定为**旁边记**（英文名沿用 AsideNote），slogan 为「让想法留在对话旁边」。
  浮窗标题、空状态与输入占位改用新名字，设置 › 关于展示 slogan。
- **存储：** 本地存储键统一到包名：便笺键为 `dsh.aside-note`，其余为 `.drafts`、`.forwarded`、
  `.sections`、`.panel-width`、`.panel-height`、`.send-shortcut` 与 `.forward-prefix`。
  旧的 `dsh.aside-notes.*.v2` 与 1.x 的 `dsh.session-memos.v1` / `dsh.memo.*.v1` 键不再读取，也不自动迁移；
  升级后如需保留数据，请在 `localStorage` 中手动改名。
- **安装：** 安装器默认范围改为 `^1.0.0`，`npx dsh-aside-note install` 会接入稳定的 1.x 线，
  而不是把 profile 固定在 0.9.x。

### 修复
- **检查更新：** 手动检查不会再先把当前版本短暂显示为新版本，再回到「已是最新版本」。
<!-- app-update-notes:zh:end -->

## 0.9.10

<!-- app-update-notes:en:start -->
### Changed
- **Identity:** the npm package, plugin id and repository are now `dsh-aside-note`;
  install with `npx dsh-aside-note install`.
  Storage keys (`dsh.aside-notes.*.v2`) and CSS prefixes are unchanged, so existing notes and settings carry over.
- **First public release:** 0.9.9 was withdrawn before it became public; this version starts the name cleanly.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 变更
- **命名：** npm 包名、插件 id 与仓库统一为 `dsh-aside-note`；安装命令为 `npx dsh-aside-note install`。
  存储键（`dsh.aside-notes.*.v2`）与 CSS 前缀保持不变，已有便笺和设置直接沿用。
- **首个公开版本：** 0.9.9 在公开前已撤回，本版本以新名字重新开始。
<!-- app-update-notes:zh:end -->

## 0.9.9

<!-- app-update-notes:en:start -->
### Added
- **Panel:** a top-right header entry with an open-count badge opens a floating, resizable right panel;
  Open and Completed keep their own sticky, collapsible sections, and the panel size,
  drafts and section state are restored per session.
- **Notes:** quick add, edit, complete, copy, forward to the composer, delete,
  and clear completed behind an inline confirmation; the composer and editor grow with wrapped text.
- **Settings:** a send/newline shortcut (⌘ or Ctrl aware), a one-click forward prefix,
  the version and author in About, and the full Chinese/English copy from one dictionary.
- **Update centre:** Settings › About checks npm (npmmirror, then the GitHub Release fallback),
  lists pending releases newest-first, and updates in place through the plugin market with a refresh hint.
- **Installer:** `npx dsh-aside-note install` (`scripts/install.mjs`, shipped
  as the package's `bin`) resolves the DSH profile (`DSH_PROFILE_DIR`, `--profile`, `--profile-dir`),
  backs up the manifest and lockfile, adds the dependency plus the `dsh.profile.bundles` entry,
  runs `pnpm install` and verifies the installed `client/client.js`; `--dry-run`
  and `--no-install` keep it reviewable and re-running is idempotent.
  `docs/install-prompt.md` carries a shareable agent prompt, and a page reload is enough after install or upgrade.

### Changed
- **Design:** the panel is rebuilt on DSH semantic tokens — a 12/13/14 type scale at weight 500
  or less, 0.5px hairlines, shared radii and elevation, the DSH scrollbar skin,
  and hover styles gated behind `@media (hover:hover)` — with feedback routed through `shell.overlay` toasts.
- **Identity:** renamed 一点待办 → Memo → Notes → **AsideNote** (`dsh-aside-note`); storage moved
  to `dsh.aside-notes.*.v2` with a one-time copy of 1.x data, and the old keys are kept so a rollback still works.
<!-- app-update-notes:en:end -->

<!-- app-update-notes:zh:start -->
### 新增
- **面板：** 右上角标题栏入口带未完成计数角标，点开是可拖拽缩放的浮动右侧面板；
  「未完成」「已完成」各自保留可折叠的吸顶分组，面板尺寸、草稿和分组状态按会话恢复。
- **便笺：** 快速添加、编辑、完成、复制、转发到输入框、删除，以及带内联确认的清空已完成；
  输入框与编辑器会随换行自动增高。
- **设置：** 发送/换行快捷键（识别 ⌘ 与 Ctrl）、一键转发前缀、关于区的版本与作者，以及由同一份词典提供的中英文文案。
- **更新中心：** 设置 › 关于 会检查 npm（失败时回退 npmmirror，再到 GitHub Release），
  按版本从新到旧列出待更新说明，并通过插件市场就地更新、完成后提示刷新。
- **安装工具：** `npx dsh-aside-note install`（`scripts/install.mjs`，
  随包发布为 `bin`）会定位 DSH profile（支持 `DSH_PROFILE_DIR`、`--profile`、`--profile-dir`）、
  备份清单与 lockfile、写入依赖和 `dsh.profile.bundles` 条目、执行 `pnpm install` 并校验安装后的 `client/client.js`；
  `--dry-run` 与 `--no-install` 便于先审阅，重复执行是幂等的。
  `docs/install-prompt.md` 提供可直接交给 agent 的安装提示词；安装或升级后刷新页面即可，无需重启。

### 变更
- **设计：** 面板改用 DSH 语义 token 重建——12/13/14 字号、字重不超过 500、0.5px 描边、统一圆角与投影、
  DSH 滚动条皮肤，悬停样式只在支持悬停的设备生效，操作反馈统一走 `shell.overlay` toast。
- **命名：** 一点待办 → Memo → Notes → **AsideNote**（`dsh-aside-note`）；存储迁移到 `dsh.aside-notes.*.v2`，
  首次加载时复制 1.x 数据，旧键保留以便回退。
<!-- app-update-notes:zh:end -->
