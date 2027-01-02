# 测试工程

本文件说明代码测试的分层、命令、约定与 CI 门禁。
用户可见的预期行为与不变量见[产品设计](../DESIGN.md)。

## 测试分层

Node 在 `engines.node` 支持的版本上直接执行 `tests/*.test.mts`。
`pnpm test` 先构建 Host 与 Client，再运行全部测试：

- **契约测试（`contract.test.mts`、`voice-contract.test.mts`）**：检查包清单、patch、宿主/浏览器边界、
  八语字典、设计令牌与样式规则。
- **领域与客户端集成测试（jsdom）**：加载构建产物，覆盖三态关联、工作区/全局范围、读写故障与并发合并、
  草稿与递入、归档只读查看、语音听写与润色、术语校对、语言切换、面板按需加载、尺寸清理与原生菜单/斜杠命令交接。
- **宿主测试（`host-*.test.mts`、`summary.test.mts`）**：通过内存存储领域与本地路由验证持久化、迁移、
  原子合并、附件鉴权去重与按需会话总结。
- **公共装置**：`tests/testkit/` 提供 jsdom 启动器、插槽与原生命令/菜单装置，
  `tests/fake-store.mts` 提供内存存储与鉴权替身。

## 命令

| 命令 | 用途 |
| --- | --- |
| `pnpm test` | 构建并运行全部代码测试 |
| `pnpm run check` | 先编译构建脚本，再依次运行类型检查、构建与测试、构建产物校验和 DSH 类型钉住校验 |
| `pnpm run typecheck` | 检查 Client、Host 与构建脚本的类型，不生成文件 |
| `pnpm run build` | 编译构建脚本并生成 Host 与 Client 产物 |

## 约定

- 改变行为时先更新[产品设计](../DESIGN.md)，再补验证该行为的测试；测试名描述用户可见的结果。
- 有效分支与适用的拒绝、边界分支成对检查；失败时同时确认草稿、清单与归属未被误改，缺陷复现保留为回归测试。
- 测试不联网，不依赖真实 DSH 安装；失败时查明原因，不跳过测试或放宽断言。

## CI 门禁

[CI 工作流](../.github/workflows/ci.yml)在推送到 `main` 和拉取请求时运行，使用 Ubuntu 与 Node 22、24 矩阵：

1. 用 `pnpm install --frozen-lockfile` 安装依赖并构建产物。
2. 连续两次 `pnpm pack` 比较打包结果，确认 Git 不追踪生成的 JavaScript，且包内包含全部运行文件、
   不含 `.ts` / `.mjs` / `.mts` 文件。
3. 运行 `pnpm run typecheck`、`node scripts/build.mjs --check` 与 `node scripts/sync-types.mjs --check`
   （CI 未设置 `DSH_INSTALL_DIR` 时跳过类型版本比对）。
4. 运行 `pnpm test` 重建并执行全部代码测试。

## 已知边界

- 浏览器配额耗尽、磁盘满和 profile 只读通过 jsdom 注入，未在真机重现；真机验收见[本机实装与验收 SOP](auto-test-sop.md)。
- 400 条清单已验证可展示与新增，未测量滚动或渲染性能。
- 面板高度下限 240 px 与用键盘调整高度尚无测试。
- 多个 DSH 进程共用 `$DSH_HOME` 时没有跨进程写锁，测试未覆盖这一场景。
