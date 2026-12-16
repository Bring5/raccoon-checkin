# 安全说明

## Token 等于账号

`XHX_TOKEN` / `XHX_ACCOUNTS` 里每个 token 都是登录凭证，拿到它的人可以操作对应的小浣熊账号。请：

- 只放在 GitHub 仓库的 **Settings → Secrets and variables → Actions** 中；
- 不要写进代码、Issue、日志、截图或聊天记录；
- 不要把它提交到 Git（`.gitignore` 已忽略 `token.txt`、`result.json`、`debug/`）；
- 如果怀疑泄露，立即在小浣熊网页退出登录，使旧 token 失效，再重新获取。

多账号时不要把 `XHX_ACCOUNTS` 拆成多个 `XHX_TOKEN` 变量提交到仓库；它应整体放在 Actions Secret 中。

## 仓库可见性

推荐使用 **私有仓库**。公开仓库的 Actions 日志、Artifact 和 Step Summary 可能被任何人看到，即使 token 会被掩码，截图或页面文本仍可能包含账号信息。

## 非官方接口风险

本项目调用的是小浣熊网页端接口，并模拟官方验证码流程，不是官方 API。接口、验证码策略或风控规则变化都可能让项目失效；频繁运行、异常 IP、多账号共用同一出口都可能触发风控。请只用于自己的账号，并自行承担风险。

邮件通知的 `SMTP_USERNAME` / `SMTP_PASSWORD` / `MAIL_TO` 同样只放在 Actions Secrets 中；QQ 邮箱请使用授权码而不是登录密码。

## 漏洞报告

如果发现安全问题，请通过 GitHub Security Advisory 私下报告，不要公开提交包含 token 的 Issue。
