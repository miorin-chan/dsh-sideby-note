# 测试工程

本文件说明代码测试如何组织、运行和作为合入门禁。
用户可见的预期行为与不变量见[产品设计](../DESIGN.md)。

## 结构

Node 在 `engines.node` 支持的版本上直接执行 `.mts` 测试源码。
`npm test` 先构建 Host 与 Client，再用 `node --test "tests/*.test.mts"` 运行全部测试。

| 文件或目录 | 职责 |
| --- | --- |
| `tests/contract.test.mts` | 读取源码、配置、样式和产物，检查打包约定、宿主与浏览器边界、字典及界面约束 |
| `tests/binding.test.mts` | 验证三态关联模型（会话 / 工作区 / 未绑定）的归一化、循环迁移与不可用层级跳过 |
| `tests/bundle.test.mts` | 在 jsdom 启动构建产物，验证加载、入口、面板主流程、工作区清单与浏览器存储 |
| `tests/resilience.test.mts` | 验证读写故障、跨标签页刷新、迁移重试、大清单、确认时限和宽度边界 |
| `tests/forward.test.mts` | 验证递入的目标、原文与附件顺序、宿主拒收、回滚和交错操作 |
| `tests/draft-uploads.test.mts` | 验证草稿上传限额、异步完成与取消、失败重试及引用恢复 |
| `tests/host-store.test.mts` | 验证宿主存储格式、路由校验、迁移、原子合并、偏好与路径 |
| `tests/host-bundle.test.mts` | 用假宿主端点驱动构建产物，验证存储切换、故障恢复、附件、两条会话输入框指令的共用流程、摘要重试 |
| `tests/testkit/image-menu.mts` | 加载对应版本的 DSH 右键菜单和文件操作客户端产物。对照桌面与网页的图片操作，记录另存为参数，不写入本机文件 |
| `tests/testkit/slash.mts` | 加载对应版本的 DSH 命令和输入触发器客户端产物，由原生控制器处理候选、Tab、回车和 Esc。用测试替身模拟会话和编辑器提交时序 |
| `tests/summary.test.mts` | 验证总结工具按需加载、附加要求的校验与提示词、回合隔离、监听清理和失败后只重试保存 |
| `tests/host-attachments.test.mts` | 验证宿主附件的鉴权、按内容去重、原件读写、有效引用与清理 |
| `tests/linked-session-bundle.test.mts` | 验证面板绑定与解绑、退回后保留绑定、返回目标及只在目标会话填入 |
| `tests/linked-session-storage.test.mts` | 验证会话绑定在浏览器与宿主模式下的读写和旧记录兼容 |
| `tests/reference-targets.test.mts` | 验证归档会话只读查看、已移除工作区处理及权限订阅行为 |
| `tests/locale-reload.test.mts` | 验证语言服务更换后译文和语言标识随之更新 |
| `tests/voice-bundle.test.mts` | 在构建产物中验证语音 Remote 缺失/挂载、麦克风与未就绪引导 |
| `tests/voice-flow.test.mts` | 用模拟采集验证录音、云端标识、静默插入、焦点与选区、超长草稿直插与提交拦截、空白结果、重试、后台释放麦克风和取消。覆盖润色重试、警告、原位对照、逐处与整段切换、润色选中文字，以及编辑、提交、切换或关闭后拒绝迟到结果 |
| `tests/voice-contract.test.mts` | 验证共享控件与原生语音服务边界。插入空格、WAV 编码和服务接线的规则由共享包自己的测试覆盖 |
| `tests/glossary.test.mts` | 验证无语音输入时的术语校对、草稿归属、超长草稿替换和切换后旧建议失效 |
| `tests/resize-cleanup.test.mts` | 验证拖拽取消、失焦与卸载时清理尺寸交互、页面样式和观察器 |
| `tests/testkit/` | 提供 jsdom 产物启动器和插槽装置，可注入存储故障、计时与语言状态 |
| `tests/fake-store.mts` | 提供内存存储领域、宿主上下文和请求鉴权替身 |

## 命令

| 命令 | 用途 |
| --- | --- |
| `npm test` | 构建并运行全部代码测试 |
| `npm run check` | 先编译构建脚本，再依次运行类型检查、构建与测试、构建产物校验和 DSH 类型钉住校验 |
| `npm run typecheck` | 检查 Client、Host 与构建脚本的类型，不生成文件 |
| `npm run build` | 编译构建脚本并生成 Host 与 Client 产物 |

## 约定

- 改变行为时先更新[产品设计](../DESIGN.md)，再补验证该行为的测试。
  测试名描述用户可见的结果。
- 有效分支与适用的拒绝、边界分支成对检查。
  失败除了检查提示或错误，还要检查草稿、清单、归属等状态未被误改。
  缺陷的复现保留为回归测试。
- 契约测试读源码，断言必须维持的约束。集成测试在 jsdom 中启动构建产物并驱动交互。
  宿主测试通过内存 fake store 或假端点模拟 DSH。
- 测试不联网，不依赖真实 DSH 安装。
  测试失败时先查明原因，不跳过测试或放宽断言来掩盖问题。

## 覆盖概览

| 维度 | 已验证的行为 |
| --- | --- |
| 文本与边界 | 空白拒绝、录入不截断与提交前 280 字符拦截、相对时间分档和畸形记录清洗 |
| 范围与归属 | 全局与工作区筛选、空白或独立会话、旧会话迁移、跨工作区操作写回原清单、绑定会话隔离与归档只读查看 |
| 存储与并发 | 损坏备份、读写故障与输入保留、跨标签页同步、冲突合并、宿主切换与中断恢复、大清单、存储路径 |
| 草稿与递入 | 全局草稿共享、上传限额与重试、保存会话草稿、正文与原始附件有序递入、拒收后保留待续、归档重试 |
| 面板与交互 | 入口与计数、分区折叠、拖动和键盘排序、点外收起、快捷键、二次确认时限、尺寸边界与清理 |
| 语言 | 八种字典的键和占位符、面板即时切换、未知语言英文回落 |
| 产物与加载 | 构建产物加载与卸载、插槽和样式 |

## CI 门禁

[CI 工作流](../.github/workflows/ci.yml)在推送到 `main` 和拉取请求时运行，使用 Ubuntu 与 Node 22、24 矩阵。
各检查按下列顺序执行。

1. 用 `pnpm install --frozen-lockfile` 安装依赖并构建产物。
2. 连续两次 `npm pack` 比较打包结果，确认 Git 不追踪生成的 JavaScript，并检查包内应有的运行文件，
   以及不含 `.ts` / `.mjs` / `.mts` 文件。
3. 用 `npm run typecheck` 检查类型。
4. 用 `node scripts/build.mjs --check` 校验构建产物，用 `node scripts/sync-types.mjs --check` 校验 DSH 类型钉住。
   CI 未设置 `DSH_INSTALL_DIR` 时跳过类型版本比对。
5. 用 `npm test` 重建并运行全部代码测试。

## 已知边界

- 浏览器配额耗尽、磁盘满和 profile 只读通过 jsdom 注入，未在真机重现。
  真机验收见[本机实装与验收 SOP](auto-test-sop.md)。
- 400 条清单已验证可展示与新增，未测量滚动或渲染性能。
- 面板高度下限 240 px 与用键盘调整高度尚无测试。
- 多个 DSH 进程共用 `$DSH_HOME` 时没有跨进程写锁，测试未覆盖这一场景。
