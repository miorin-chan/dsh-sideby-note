# 边记部本机实装与验收 SOP

本地交付在当前使用的 DSH profile 里完成。
先备份 `.dsh` 中的宿主便笺和附件，再构建、更新并验收现有的 `@miorin/dsh-sideby-note` 条目。
沿用原包名、安装来源与 `dsh-sideby-note` 行 ID。

## 1. 备份宿主便笺和附件

- 记录运行中的 profile、现有插件来源和待部署的 Git 提交。
  可在「插件」详情或 DSH 插件管理工具中确认来源。
- 核对 `$DSH_HOME/storages/sideby_note.json` 和兼容期旧清单 `aside_note.json` 的实际位置。
  等正在保存的便笺和附件写入完毕后，一起复制清单及其旁边的 `dsh-sideby-note-attachments/`。
  两份清单位于同一目录时只备份一份附件。
- 备份范围限于 `$DSH_HOME` 下的宿主清单和附件目录。
  宿主清单尚未创建时，在验收记录中写明该状态。
- 备份留在本机私有目录。验收记录只保留备份路径、数据范围和校验结果。

宿主清单存在时，在 macOS 可用下面的命令复制并核对宿主文件。
自定义后端目录时，分别设置 `SIDEBY_NOTE_STORE` 和 `SIDEBY_NOTE_LEGACY_STORE` 为新旧清单的完整路径。
`SIDEBY_NOTE_BACKUP_ROOT` 可指定已有写权限的本机备份目录。

```bash
set -e
umask 077
sideby_home=${DSH_HOME:-$HOME/.dsh}
sideby_store=${SIDEBY_NOTE_STORE:-$sideby_home/storages/sideby_note.json}
sideby_legacy=${SIDEBY_NOTE_LEGACY_STORE:-$(dirname "$sideby_store")/aside_note.json}
sideby_backup_root=${SIDEBY_NOTE_BACKUP_ROOT:-$sideby_home/backups/sideby-note}
mkdir -p "$sideby_backup_root"
sideby_backup=$(mktemp -d "${sideby_backup_root%/}/sideby-note.XXXXXXXX")
for name in sideby_note aside_note; do
  source_file=$sideby_store
  if [ "$name" = aside_note ]; then source_file=$sideby_legacy; fi
  source_dir=$(dirname "$source_file")
  destination="$sideby_backup/$name"
  mkdir -p "$destination"
  if [ -f "$source_file" ]; then
    cp -p "$source_file" "$destination/$name.json"
    cmp -s "$source_file" "$destination/$name.json"
  else
    printf 'Missing: %s\n' "$source_file"
  fi
  if [ "$name" = aside_note ] && [ "$source_dir" = "$(dirname "$sideby_store")" ]; then continue; fi
  attachments="$source_dir/dsh-sideby-note-attachments"
  if [ -d "$attachments" ]; then
    cp -R -p -P "$attachments" "$destination/"
    diff -qr "$attachments" "$destination/dsh-sideby-note-attachments"
  fi
done
printf 'Backup: %s\n' "$sideby_backup"
```

## 2. 构建并直接更新现有条目

1. 备份完成后在现有源码目录运行 `pnpm run check`，生成 Host 和 Client 产物并通过自动化检查。
   本地安装的文件可能与源码产物共享硬链接，所以备份要先于会重建产物的命令，包括 `pnpm install` 和 `pnpm test`。
2. 对照现有安装的 `index.js`、`client/client.js` 和 `client/client.panel.js` 的 SHA-256。
   若两处产物已一致，现有条目已具备部署文件，继续确认运行中的 Host 和页面实际加载情况。
   若不一致，通过 DSH 插件管理按原来源更新现有条目。
3. 根据 DSH 返回的应用状态完成重载，必要时刷新当前页面。
   仅在 DSH 明确要求时安排重启。如果操作被拒绝，记录当前状态和阻塞原因。
4. 再检查安装文件的 SHA-256、原条目的启用状态和当前页面的入口。
   相同的插槽 ID 可用于确认入口已注册，安装文件校验与实际界面验收分别记录。

## 3. 在当前 GUI 验收

- 打开现有会话的边记部，确认入口、角标、面板和既有便笺可读。
- 升级时核对新清单、旧便笺、附件、草稿和入口偏好。
  关闭再打开一次，确认内容没有重复，旧清单没有被写入。
- 按改动场景走一遍主要交互。列表排序可用已有数据切换工作区与「全局」，核对待续、归档及工作区跳转后的顺序。
- 验收斜杠指令时，在空白输入框键入 `/` 并确认仅行首显示 `/sideby-note` 与 `/summarize-note`，
  正文后输入 `/` 不再列出这两项；在行首分别用 `Tab`、`Enter`、点击及空格认领 `/sideby-note`，
  确认不会提前保存，输入测试正文后再按 `Enter` 保存。
  再直接键入 `/sideby-note 测试正文` 并按 `Enter` 验证直输保存，检查「待续」中正文不含指令且聊天没有新增消息。
  在有成功问答的空闲会话中，分别运行裸 `/summarize-note` 与 `/summarize-note <要求>`，
  核对输入框清空且便笺按要求书写；再在输入框留一段草稿，点最后一条回复下方的「总结至边记部」，
  核对按钮位于各种新开会话的按钮之前、草稿未变、便笺只新增一条。
  指令和按钮都会调用模型。
- 新增、归档和失败路径由自动化测试覆盖。需要在界面验证写入时，使用可识别的测试便笺并核对其归属。
  保留当前 GUI 的存储与草稿供对照。
  用于发布的截图按[重拍宣发截图](./README.md#重拍宣发截图)生成。
- 在 `.test/<时间戳>/` 留下检查日志及验收结论。
  分别记录自动化测试结果、构建与安装校验、实机交互结果和待验证项。
  没有可操作的页面时，记录实机交互未核验。

如果更新引起数据读取异常，先停止写入，记录错误和当前文件状态。
先恢复之前的插件版本或安装来源，再判断是否需要恢复数据。
确认要从备份恢复时，在写入停止后一起恢复宿主清单和附件。
保留更新后新增的数据副本，便于核对。
