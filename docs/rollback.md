# 回滚与兼容（DEV-32）

## 数据兼容：旧目录直读

仓库不要求迁移数据目录。`~/Data/readlater/library/<slug>/` 下缺字段的老条目照常可读：

| 老数据缺什么 | 行为 |
|---|---|
| `platform` / `platformLabel` | 列表用 `◍` 兜底字形，投影 `source:` 回退到 url 或空 |
| `assets` / `tags` | 当作空数组 |
| `contentHash` | 不参与判定，只影响「有更新」徽标 |
| `annotations.json` | 视为没有标注，投影不产生 `==高亮==` |
| `data/rules-check.json` | 视为没跑过自检，所有站点保持可用 |

**没有任何启动时迁移步骤**，所以把数据目录换回旧版本也能直接跑。

## 代码回滚：装回旧 tgz

```bash
# 1. 看当前版本
dsh plugin list | grep readlater

# 2. 找到旧包（本地保留的 tgz，或从 GitHub Release 下载）
ls ~/Data/readlater/dist/ 2>/dev/null
# 或
curl -LO https://github.com/1578361862-art/dsh-plugin-readlater/releases/download/<tag>/dsh-plugin-readlater-<ver>.tgz

# 3. 卸掉当前版本再装旧版（顺序不能反，否则两条记录并存）
dsh plugin remove dsh-plugin-readlater
dsh plugin add ./dsh-plugin-readlater-<ver>.tgz

# 4. 重启 DSH 桌面端（host 侧改动必须重启，client 刷新页面即可）
```

## 回滚会不会丢数据

**不会**。所有新增能力都是**旁路文件**，不改既有结构：

| 新能力 | 落在哪 | 旧版本怎么对待 |
|---|---|---|
| 高亮与批注 | `library/<slug>/annotations.json` | 不读，正文照常 |
| 消化状态 | `<root>/digestion.json` | 不读 |
| 任务与报告 | `<root>/digest-*`、`<root>/reports/` | 不读 |
| 规则自检结论 | `<root>/rules-check.json` | 不读 |

**唯一不可逆的是投影**：如果新版本把 `==高亮==` 与 `[^n]` 脚注写进了 Obsidian 笔记，
回滚后旧版本再投影同一篇时，那部分会被当成普通正文保留下来。
要清干净，删掉笔记里对应段落，或用新版本先「撤销同步」。

## 回滚后自检闸门的状态

旧版本没有规则自检，所以 `data/rules-check.json` 会被忽略。
新版本重新装上后会再次读取——如果那时结论是 `failed`，对应站点会从「能抓」里摘掉。
想临时恢复，删掉该文件或改状态为 `skipped`。
