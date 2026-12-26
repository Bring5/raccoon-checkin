# 🦝 小浣熊自动签到

![daily check-in](https://github.com/Bring5/raccoon-checkin/actions/workflows/daily.yml/badge.svg)

每天自动领取[小浣熊](https://xiaohuanxiong.com/work/home)（Raccoon / 商汤办公小浣熊）的每日积分，跑在 GitHub Actions 上，不需要服务器。

> 非官方项目：调用网页端接口并模拟官方验证码流程。接口或风控变化可能导致失效，请自行评估账号风险。

## 它解决什么问题

2026-12-09 起，小浣熊每日积分从"自动到账"改成了**手动领取 + 阿里云验证码**：

```
GET  /api/web/office/v3/setting_info        → daily_point_claim.status = "claimable"
POST /api/web/points/v2/daily-claim/prepare → claim_token
（页面弹出阿里云滑块，验证通过后拿到 captcha_param）
POST /api/web/points/v2/daily-claim         → { claim_token, captcha_param }
```

关键点：`captcha_param` 必须**在页面的 `captchaVerifyCallback` 里立即提交**，单独抽出来再请求会一直返回 `1000201`。所以这个项目不是"纯 API 脚本"，而是：

1. 先用 API 查询今天是否还需要领取；
2. 需要领取时，启动无头 Chrome 打开官方页面；
3. 在页面里注入阿里云验证码 SDK，用带弧度、变速、抖动的鼠标轨迹拖完滑块；
4. 在验证码回调里直接调用领取接口；
5. 再查一次 `setting_info` 复核，生成日报。

## 功能

- ✅ 每日自动领取，已领取时幂等跳过
- ✅ 多账号支持：一次运行依次为多个账号领取
- ✅ 真实浏览器 + 官方验证码，不依赖第三方打码平台
- ✅ 按 Android / iPhone / 桌面三种设备画像轮换 UA 与视口，规避同一指纹被风控
- ✅ 支持系统 Chrome，失败时回退 Playwright Chromium
- ✅ 失败自动重试（重新 prepare / 刷新滑块），并轮换设备画像
- ✅ 失败保存截图、HTML、页面文本，方便排查
- ✅ GitHub Actions Step Summary 中文日报
- ✅ 可选邮件日报（QQ 邮箱 / Gmail / 任意 SMTP）
- ✅ 可选 webhook 通知（企业微信、飞书、Discord、Slack 等）
- ✅ `--status` 只读巡检，不触发领取
- ✅ 纯 API 查询 + 浏览器领取分层，方便测试

## 快速开始

### 1. 获取登录 Token

Token 就是浏览器 cookie 里的 `xhx_token`。项目提供了一个本地登录助手：

```bash
git clone https://github.com/Bring5/raccoon-checkin.git
cd raccoon-checkin
npm install
npm run login
```

会打开一个真实 Chrome 窗口：

1. 用手机号/验证码或扫码登录小浣熊；
2. 脚本检测到 `xhx_token` 后自动关闭浏览器；
3. 终端输出一行 `XHX_TOKEN=...`，复制它。

Token 当前有效期约 30 天，到期前脚本会在日报里提醒。网页端 cookie 通常只有 `xhx_token`，没有 refresh token；到期后重新 `npm run login` 更新 Secret 即可。不要把 Token 发到聊天、Issue 或提交到 Git。

> 如果 `npm run login` 找不到 Chrome，先安装 Google Chrome，或设置 `XHX_BROWSER_CHANNEL=msedge` 使用 Edge。

### 2. 创建 GitHub 仓库

在 GitHub 新建一个仓库（推荐 **Private**），把代码推上去：

```bash
git init
git add .
git commit -m "feat: 小浣熊每日积分自动领取"
git branch -M main
git remote add origin https://github.com/<你的用户名>/raccoon-checkin.git
git push -u origin main
```

### 3. 配置 Secrets

仓库 **Settings → Secrets and variables → Actions → New repository secret**：

| Secret | 必填 | 说明 |
| --- | --- | --- |
| `XHX_ACCOUNTS` | 二选一 | 多账号 JSON 数组，格式见下方 |
| `XHX_TOKEN` | 二选一 | 单账号 `xhx_token`；不配置 `XHX_ACCOUNTS` 时使用 |
| `XHX_REFRESH_TOKEN` | 可选 | 单账号回退时可用；网页端通常没有 refresh token |
| `NOTIFY_WEBHOOK` | 可选 | 结果 POST 到这个地址，JSON 格式 |
| `SMTP_USERNAME` | 可选 | 发件邮箱，如 `you@qq.com` |
| `SMTP_PASSWORD` | 可选 | SMTP 授权码（不是邮箱登录密码） |
| `MAIL_TO` | 可选 | 收件人，多个用英文逗号分隔 |

多账号推荐配置 `XHX_ACCOUNTS`，值是 JSON 数组，每个元素可以只写 token，也可以带名字：

```json
[
  { "name": "账号A", "token": "eyJhbGciOi..." },
  { "name": "账号B", "token": "eyJhbGciOi..." }
]
```

也支持 `["tokenA", "tokenB"]`。账号会按顺序依次签到，互不影响；某个账号失败不会中断其他账号。单账号用户继续用 `XHX_TOKEN` 即可，旧配置完全兼容。

> GitHub Actions Secret 里粘贴 JSON 时保留双引号，不要加 Markdown 代码块。

#### 邮件日报（可选）

再配置三个 Secret 即可开启邮件通知：

| Secret | 示例 | 说明 |
| --- | --- | --- |
| `SMTP_USERNAME` | `you@qq.com` | 发件邮箱 |
| `SMTP_PASSWORD` | QQ 邮箱授权码 | 不是邮箱登录密码 |
| `MAIL_TO` | `you@qq.com,other@example.com` | 收件人，支持多个 |

默认使用 QQ 邮箱 `smtp.qq.com:465`。用 Gmail 或其他服务时，在仓库 **Variables** 里覆盖：

| Variable | 默认值 | 说明 |
| --- | --- | --- |
| `SMTP_SERVER` | `smtp.qq.com` | SMTP 服务器 |
| `SMTP_PORT` | `465` | 端口 |
| `SMTP_SECURE` | `true` | 465 用 `true`，587 STARTTLS 用 `false` |
| `NOTIFY_EMAIL` | 空 | 设为 `false` / `0` 可临时关闭邮件 |

邮件正文是中文日报（由 Markdown 渲染成 HTML，多账号会汇总成一张表），并附带 `result.json`。不配置这三个 Secret 时，工作流自动跳过邮件，不影响签到。

### 4. 手动跑一次

**Actions → 小浣熊每日积分 → Run workflow**。

第一次建议先只读巡检：

```bash
XHX_TOKEN=... node checkin.mjs --status
```

本地正常后再跑完整领取。成功时日志里会看到 `"status": "claimed"` 或 `"already_claimed"`。

### 5. 定时任务

工作流默认每天 **08:17（北京时间）** 运行，并在 **12:17（北京时间）** 兜底再跑一次：

```yaml
schedule:
  - cron: "17 0 * * *"   # 08:17 北京时间
  - cron: "17 4 * * *"   # 12:17 北京时间，兜底
```

早上那次失败（例如验证码初始化超时）时，中午会自动再试一次；如果早上已经领取成功，中午这次只会查到 `already_claimed`（约 1 秒结束），不会重复发邮件。

GitHub 的 cron 使用 UTC，且高峰期可能延迟几分钟到几小时。要改时间，把 UTC 时间写进 cron 即可（北京时间 = UTC+8）。

### 6. 自托管 runner（可选：托管 runner 被风控时使用）

2026-12-24 起，小浣熊网关会对 GitHub 托管 runner（windows-latest / ubuntu-latest 等）的出口 IP 直接返回 **HTTP 403**（空响应），任何代码都拿不到结果。这时可以让 workflow 跑在你自己家里常开的 Windows 电脑或 NAS 上：

1. 在仓库 **Settings → Actions → Runners → New self-hosted runner** 按提示下载、配置并启动 runner（Windows 需要 Node 22+ 和系统 Chrome/Edge）。
2. 在仓库 **Settings → Secrets and variables → Actions → Variables** 新建变量 `XHX_RUNNER`，值填 runner 的 label（例如你注册时的名字 `raccoon-win-local`）。
3. 不需要改 YAML：工作流已写成

   ```yaml
   runs-on: ${{ vars.XHX_RUNNER || 'windows-latest' }}
   ```

   设了 `XHX_RUNNER` 就在你的机器上跑；不设则仍然是 GitHub 托管 runner（开源用户默认）。

设为自托管后，工作流会跳过 `setup-node` 与 Playwright 浏览器下载（直接使用本机 Node 和系统 Chrome），PowerShell 步骤也兼容 Windows PowerShell 5.1。请保持这台机器开机、runner 常驻（可把 `start-raccoon-runner.cmd` 放进「启动」文件夹），否则定时任务会一直排队。


## 本地使用

```bash
# 只查状态，不领取
XHX_TOKEN=... npm run status

# 完整领取
XHX_TOKEN=... npm run checkin

# 多账号：XHX_ACCOUNTS 是 JSON 数组
XHX_ACCOUNTS='[{"name":"A","token":"..."},{"name":"B","token":"..."}]' npm run multi

# 多账号只读巡检
XHX_ACCOUNTS='[...]' npm run status:multi

# 失败时保存截图/HTML 到 debug/
XHX_TOKEN=... node checkin.mjs --debug

# 今日已领取，仍强制走一次验证码链路（自检）
XHX_TOKEN=... node checkin.mjs --force-browser
```

Windows PowerShell：

```powershell
$env:XHX_TOKEN = "..."
npm run status
```

环境变量：

| 变量 | 默认值 | 说明 |
| --- | --- | --- |
| `XHX_ACCOUNTS` | 空 | 多账号 JSON 数组；配置后优先于 `XHX_TOKEN` |
| `XHX_TOKEN` | 二选一 | 单账号登录 JWT，可带 `Bearer ` 前缀 |
| `XHX_REFRESH_TOKEN` | 空 | 单账号刷新令牌 |
| `XHX_ORIGIN` | `https://xiaohuanxiong.com` | 站点地址 |
| `XHX_BROWSER_CHANNEL` | `chrome` | `chrome` / `msedge` / `chromium` |
| `XHX_BROWSER_EXECUTABLE_PATH` | 空 | 自定义 Chrome 路径 |
| `XHX_HEADLESS` | `1` | `0` 显示浏览器窗口，便于观察 |
| `XHX_DEBUG_DIR` | `debug` | 调试文件目录 |
| `XHX_LOGIN_TIMEOUT_MINUTES` | `10` | 登录助手等待时间 |

## 输出与通知

每次运行会写 `result.json`，并在 Actions Summary 里生成中文日报：

```markdown
## ✅ 小浣熊每日积分 · 2026-12-17

**结果：领取成功**

| 项目 | 内容 |
| --- | --- |
| 今日积分 | 300 |
| 可用积分 | 1500 |
| 执行方式 | 真实浏览器 + 阿里云验证码 |
| Token 到期 | 2027-01-06（剩余 20 天） |
```

多账号时，日报会变成汇总表：

```markdown
## ✅ 小浣熊每日积分 · 2026-12-17

**2 个账号全部成功**

| 账号 | 结果 | 今日积分 | 可用积分 | 备注 |
| --- | --- | ---: | ---: | --- |
| 账号A | ✅ 领取成功 | 300 | 1500 | 画像：android-webview |
| 账号B | ☑️ 今日已领取 | - | 900 | - |

**今日合计：+300 积分**
```

失败时：

- Actions job 变红；
- Summary 显示错误和提醒；
- 如果配置了 SMTP，会收到同样的中文日报邮件（含 `result.json` 附件）；
- `result.json` / `claim.log` / `debug/**` 作为 Artifact 保留 14 天；
- 如果配置了 `NOTIFY_WEBHOOK`，会收到 JSON：

```json
{
  "title": "小浣熊每日积分",
  "status": "failed",
  "ok": false,
  "date": "2026-12-17",
  "granted_points": null,
  "available_points": null,
  "error": "滑块验证未通过：...",
  "text": "❌ 小浣熊每日积分 领取失败\n..."
}
```

## 常见问题

### 返回 `1000201` / 滑块一直失败

验证码判定失败。脚本已经做了缓动、抖动、变速、刷新重试，并在失败后轮换设备画像：

- 它会依次尝试 Android WebView、iPhone Safari、桌面 Chrome 三种 UA / 视口；GitHub Actions 上默认无头模式即可通过；
- 先本地 `node checkin.mjs --debug --force-browser` 观察；
- 看 `debug/captcha-failure.png` 和 `.json`；
- 换 `XHX_BROWSER_CHANNEL=msedge` 或更新 Chrome；
- 不要高频运行，每天一次即可。

### 返回 `1000204`

今天已经领取过。这是正常结果，Actions 会显示成功。

### `验证码初始化失败`（Actions 日志）

阿里云验证码 SDK 的 `initAliyunCaptcha()` 返回后，`getInstance` 偶尔会晚一点才触发。脚本会等 `getInstance` 异步就绪（最多 6 秒）再继续，失败时还会把整轮浏览器流程在 15 秒后重跑一次。12 月 23 日起已验证：每次运行会先检查系统 Chrome / Edge 并打印版本；SDK 改为在 Node 侧用 `page.addScriptTag` 注入，确保 `AliyunCaptchaConfig` 在 SDK 加载前已设置。若仍连续失败，看 artifact 里的 `debug/account-1/captcha-failure.json` 和 Actions 日志开头的「检查验证码浏览器」步骤。

### 为什么托管 runner 上还会返回 `1000201`？

滑块轨迹（变速、弧线、过冲回位）与 SDK 初始化修正后，本机无头 Chrome/Edge 与 Actions runner 上的强制自检都能通过验证码（`captchaVerified: true`）；但托管 runner 出口 IP 偶尔仍被阿里云风控直接判 `captcha_invalid`。工作流已保留每天 08:17、12:17 两次 cron 兜底，仍失败时会如实失败并生成失败日报。想要更稳定的验证码通过率，可改用自建机器或自托管 runner。

### 被重定向到登录页 / `AUTH_ACCESS_TOKEN_MISSING`

Token 失效或复制不完整。重新 `npm run login`，更新 `XHX_TOKEN`。

### Actions 里找不到 Chrome

工作流会先尝试系统 Chrome，再回退 `npx playwright install chromium` 安装的 Chromium。如果仍失败，设置 `XHX_BROWSER_CHANNEL: chromium`。

### 定时任务没有按时跑

GitHub Actions 的 schedule 在高峰期会延迟，且仓库 60 天无活动后可能自动暂停。保持仓库活跃，或手动触发一次。延迟到当天较晚一般仍可领取；跨天则按运行当天计算。

## 项目结构

```text
.
├── checkin.mjs                 # 主流程：查询 → 领取 → 复核 → result.json
├── multi-checkin.mjs           # 多账号驱动：逐个调用 checkin.mjs 并汇总
├── lib/
│   ├── api.mjs                 # 小浣熊 API、错误码、daily_claim 状态
│   ├── accounts.mjs            # XHX_ACCOUNTS / 单账号回退解析
│   ├── browser-claim.mjs       # 无头浏览器 + 设备画像轮换 + 阿里云滑块 + 页面内领取
│   ├── token.mjs               # JWT 解析、过期判断、refresh
│   ├── report.mjs              # 中文日报、webhook
│   └── hermes-webhook.mjs      # Hermes V2 签名发送（可选）
├── notify/
│   └── hermes-checkin-script.py # Hermes 路由脚本（stdin JSON → summary/report_text）
├── scripts/
│   ├── login.mjs               # 本地登录，读取 xhx_token
│   └── report.mjs              # Actions Summary / webhook / 邮件正文
├── test/                       # node:test 单元测试
└── .github/workflows/
    ├── daily.yml               # 每日签到
    └── ci.yml                  # push / PR 测试
```

## 开发

```bash
npm install
npm test
npm run checkin -- --status
```

测试不需要真实账号，覆盖 Token 解析、错误码映射、多账号解析、日报和 webhook。

## 致谢

验证码流程和滑块轨迹思路参考了这些开源项目：

- [5115qwq/magpie-raccoon](https://github.com/5115qwq/magpie-raccoon)
- [Emilelu/raccoon-daily-claim](https://github.com/Emilelu/raccoon-daily-claim)
- [L0NE-6/Raccoon-Daily](https://github.com/L0NE-6/Raccoon-Daily)
- [Bring5/buddy-checkin](https://github.com/Bring5/buddy-checkin)（项目结构与 Actions 风格）

设备画像轮换的思路来自 [Emilelu/raccoon-daily-claim](https://github.com/Emilelu/raccoon-daily-claim) 的 sidecar 说明：同一 UA 连续成功后，阿里云风控会让滑块稳定判“验证失败”，换 UA 后同一账号可立即通过。

## License

[MIT](LICENSE)


## 家庭 NAS 定时运行（推荐，绕过 GitHub 托管 runner 风控）

GitHub 托管 runner 的机房出口 IP 容易被小浣熊/阿里云风控拒绝，因此更推荐在家里的 NAS 上直接运行：

- 定时任务：用户级 systemd timer，每天 **08:17（Asia/Shanghai）**；
- 入口脚本：`/volume1/docker/raccoon-checkin/bin/run.sh`（内部调用 `multi-checkin.mjs` 并生成日报）；
- 账号凭据：`/volume1/docker/raccoon-checkin/state/accounts.json`（权限 `600`，不要提交到 Git、不要共享）；
- 结果：`/volume1/docker/raccoon-checkin/data/result.json`；日志：`/volume1/docker/raccoon-checkin/logs/run-YYYYMMDD.log`；
- 只读取并操作 `/volume1/docker/raccoon-checkin` 目录，不改其它项目；
- 手动补跑：`systemctl --user start raccoon-checkin.service`；只读巡检：`/volume1/docker/raccoon-checkin/bin/run.sh --status`。

GitHub Actions 保留 `workflow_dispatch` 手动触发用于排查/发版验证，不再自动定时，避免和 NAS 重复执行；NAS 上生成报告后如需邮件或 webhook，可在 `run.sh` 中配置。Token 当前约 30 天过期，需在到期前更新 `accounts.json` 中的 token。

## Hermes Webhook → 微信日报（可选，自托管）

不用邮箱，也可以把日报推到你已接入 Hermes 的微信通道（`deliver_only: true`，不经过 AI 模型）。

1. 在仓库 Secrets 配置：
   - `HERMES_WEBHOOK_URL`：例如 NAS 上的 `http://172.17.0.3:8644/webhooks/raccoon-checkin`（docker bridge 地址，容器重建后可能变），或 `https://...` 公网地址；只允许 HTTPS、localhost 或 10/172.16-31/192.168/127 网段的内网 HTTP。
   - `HERMES_WEBHOOK_SECRET`：Hermes 路由的 secret（至少 32 字符，不要写进仓库）。
2. Hermes 路由使用 **generic V2 签名**，不是 GitHub 的 X-Hub-Signature-256（带了会走 GitHub 校验并被 401 拒绝，脚本因此不发它）：
   - `X-Webhook-Timestamp`：Unix 秒；
   - `X-Webhook-Signature-V2` = `hex(HMAC_SHA256(secret, "<timestamp>." + rawBody))`（±300 秒内有效）；
   - `X-GitHub-Event: raccoon_checkin`（payload 顶层也有 `event_type: "raccoon_checkin"`）与 `X-GitHub-Delivery`。
3. Hermes 侧（/opt/data，管理员/root 操作）：把 `notify/hermes-checkin-script.py`（等价文件 `notify/raccoon_checkin_push.py`）放到 `/opt/data/scripts/raccoon_checkin_push.py`；路由 `raccoon-checkin`：`events: ["raccoon_checkin"]`、`deliver: weixin`、`deliver_only: true`、`script: raccoon_checkin_push.py`、`prompt: "📮 小浣熊签到日报\n\n{summary}\n\n{report_text}"`。脚本把日报 payload 转成 `summary`/`report_text`，不联网、不调用模型。
4. 验证：Hermes 返回 `{"status":"delivered"}` 才算送达；脚本写入 `::warning::Hermes 未送达` 并把步骤标失败。测试助手见 Hermes 的 `/opt/data/scripts/hermes_raccoon_test.py`（--dry）。
5. 网络：GitHub 托管 runner 访问不到 NAS 内网。要在 NAS systemd timer 的 `run.sh` 里 export 这两个变量，或在 `workflow_dispatch` 的自托管 runner 上配置；不要把 8644 暴露公网。
