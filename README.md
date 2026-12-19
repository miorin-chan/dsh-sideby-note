# 边记部

[English](README.en.md) | 中文

> **个人改版说明**：本项目由 [光吟（LighghtEeloo）](https://github.com/LighghtEeloo) 改版，基于 [阿三石（Rayle8）](https://github.com/Rayle8) 的 [dsh-aside-note](https://github.com/Rayle8/dsh-aside-note)（旁边记 / AsideNote），仅作个人使用。主要区别：
>
> - 中文界面名称为「边记部」；包名与更新通道为 `@miorin/dsh-sideby-note`，插件 ID 为 `dsh-sideby-note`。
> - **移除匿名统计**：不含腾讯云 RUM SDK 及相关隐私开关与存储键。
> - 沿用 `dsh.aside-note.*` 存储键，升级时自动迁移旧会话便笺；下方截图来自本改版。

边记部是面向 DeepSeek Harness（DSH）的轻量工作区便笺。
在对话旁随手记下待办或想法，支持附件（最多 10 个文件、单文件 25 MiB）、按工作区或全局筛选，
需要时一键填入当前对话草稿并归档。

## 界面与入口

**便笺面板**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/main-dark.png"> <img
width="381" alt="边记部面板展开待续与归档便笺" src="docs/assets/screenshots/main-light.png"> </picture>

**右上角入口**

<picture> <source media="(prefers-color-scheme: dark)" srcset="docs/assets/screenshots/entry-dark.png">
<img width="86" alt="边记部右上角入口按钮与待续计数" src="docs/assets/screenshots/entry-light.png"> </picture>

## 安装与使用

通过命令行或 agent 安装进当前 profile（也可在 **脉络模块化改良计划** 中启用；
从无 scope 的 `dsh-sideby-note` 升级时直接运行下方命令覆盖）：

```sh
npx @miorin/dsh-sideby-note install
```

点击左侧栏上方全局面板栏中的「边记部」入口进入全局视图，
或在对话中按 `Mod+E`（macOS / Windows 浏览器为 `Mod+Alt+E`）打开浮窗，输入后按 `Enter` 保存。
会话顶部右侧的入口按钮默认在平时隐藏，可在插件详情页设置显隐与「浮窗显示位置」（默认「右上角」——
浮窗出现期间同步显示右上角入口按钮并锚定其下方；也可切换为「居中」在主内容区中央打开）。

**临时切换工作区**时，点浮窗或全局面板顶部范围旁的小箭头，选一个工作区查看和新建便笺。
对话保持原样，点「全局」或关闭面板即可退出。
已有草稿仍记到原处，点录入区的「记到…」可以改选。

**写完才想留作便笺？** 在会话草稿末尾加一个空格，再输入 `/note`，例如 `明天检查订单导出 /note`。
点击菜单里的 `/note`，或等它高亮后按 `Tab` 或 `Enter`，就能把「明天检查订单导出」存入「待续」，不会发给模型。
支持最多 280 字符的纯文本，保存失败会保留正文。
按 `Esc` 取消会保留整段输入，菜单关闭后按回车可能发送消息。

**总结当前会话**时，等一次问答成功结束、会话空闲后，在空白输入框单独执行 `/note-summary`。
模型会把会话主题写成一条短标题存入「待续」，例如「修复订单 CSV 乱码」。
若写入失败，在同一次 DSH 运行期间再次执行该指令即可重试保存原摘要。

**从全局视图写入草稿**时，点待续便笺下方带笔的工作区名，打开该工作区的新会话。
点带笔的会话名，回到绑定会话。两者都会把正文和附件追加到所选草稿，成功后归档，不会发送消息。
浮窗里仍可点行首的 **填入** 写入当前对话。

空白新会话中只能绑定工作区或不绑定。归档、空白或失效的会话链接会显示状态，暂时不能使用。
工作区移除后，便笺仍在「全局」。可以解除绑定，或点 **退回**，从「记到…」选其他工作区再保存。

悬停条目时行尾依次是关联切换、**退回**（重新编辑）和 **复制并归档**（纯附件为 **归档**，
归档条目为 **取消归档**）；便笺默认写入宿主文件 `~/.dsh/storages/aside_note.json`，草稿、
入口显示偏好与面板尺寸留在当前浏览器。

启用 DSH 的 **语音输入** Bundle 后，录入区会多一个麦克风：点击录音、再点停止，转写写入草稿，确认后按 `Enter` 保存；
模型未就绪时只提示准备入口，不会自行下载或上传。

启用 **口述整理** 后，若本次听写支持润色，点麦克风旁的星光按钮即可润色刚插入的片段。
用弯箭头撤销或重做，看到警告圆点时请核对改动。若出现单独的警告三角，点开可查看改动前后的片段。
编辑正文后，这些操作会消失。

[项目文档](docs/README.md) · [行为规则](docs/behavior.md) · [版本日志](CHANGELOG.md) · [MIT 许可证](LICENSE)
