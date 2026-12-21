# 项目文档

- [使用说明（English）](../README.md) · [中文](../README.zh.md)
- [产品设计](../DESIGN.md)是用户可见行为与不变量的唯一来源。
- [实现说明](IMPLEMENTATION.md)记录运行时契约、数据模型、目录与构建流程。
- [面板 UI 规则](panel-ui-rules.md)记录录入区的原生输入框能力目标、组件复用与界面约束。
- [测试工程](testing.md)记录代码测试、覆盖与 CI 门禁。
- [存储待修复清单](storage-issues.md)跟踪目录同步失败后的数据一致性和跨工作区整库重写。
- [本机实装与验收 SOP](auto-test-sop.md)说明如何备份便笺数据、更新现用 profile 的已有条目并验收。
- [上游存储迁移设计](design/host-storage-migration.md)记录 `dsh-aside-note` 1.2.0 的历史设计背景。
- [版本日志](../CHANGELOG.md)记录各版本用户可见变化。
- [通用规则](../AGENTS.md)与[项目约定](../AGENTS.local.md)说明开发、验证、发布和文档职责。

## 重拍宣发截图

截图场景位于 [`scripts/shots.mts`](../scripts/shots.mts)，
由公开工具 [`@miorin/dsh-plugin-shots`](https://github.com/miorin-chan/dsh-plugin-shots) 驱动。
在本仓库根目录运行 `npx @miorin/dsh-plugin-shots` 生成候选图，
目检无误后加 `--write` 原地更新 `docs/assets/screenshots/`。
`screenshots.json` 指向中文主图与入口图的明暗四张；中英文 README 分别展示各自语言的四张，
DSH 详情页分别展示对应语言的浅色主图。
市场位图图标 `icon.png` 由 `docs/assets/storefront-icon.svg` 渲染为 180×180 像素。
