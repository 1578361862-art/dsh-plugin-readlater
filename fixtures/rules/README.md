# fixtures/rules

规则自检（DEV-12）用的**录下来的页面**。放这里而不是联网抓，是因为：

- 小红书裸 note URL 必被风控（error_code 300031），联网抓必然失败，自检永远过不了
- 联网抓的样本不可复现：页面一改，自检结果就随机变
- 自检要能离线跑，CI 里不许连外网

## 目录约定

```
fixtures/rules/<ruleId>/0.html      # 该规则第 1 条样本
fixtures/rules/<ruleId>/1.html      # 第 2 条样本（如果有多条）
fixtures/rules/<ruleId>/sample.html # 兜底名，单样本时可以直接用这个
```

## 怎么录

公众号不需要登录态，直接抓：

```bash
curl -sL '<文章 URL>' -o fixtures/rules/wechat/0.html
```

小红书需要 App/网页分享出来的 `xhslink` 短链（重定向后带 `xsec_token`），
用无头 Chrome 打开**带 token 的最终地址**再存页面 —— 裸 note URL 抓不到。

## 当前状态

四条规则都还没有 fixture，所以 `node scripts/rules-check.mjs` 现在全部报 `skipped`。
`skipped` 不是通过：报告里单独计数，`--strict` 下也按不通过退出。

录到 fixture 之后跑：

```bash
node scripts/rules-check.mjs            # 用 fixtures 跑
node scripts/rules-check.mjs --write    # 结论写进 data/rules-check.json，启动时生效
node scripts/rules-check.mjs --live     # 真的联网抓（小红书会失败，属预期）
```
