import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium } from "playwright";
const CAPTCHA_SCRIPT = "https://o.alicdn.com/captcha-frontend/aliyunCaptcha/AliyunCaptcha.js";
const CAPTCHA_SCENE_ID = "1pkmy0x3";
const CAPTCHA_PREFIX = "hk1r5l";

// 阿里云风控会记住设备指纹：同一 UA / 视口连续成功几次后，滑块会稳定判“验证失败”。
// 每次失败换一套真实设备画像，比反复用同一 UA 重试有效。
const PROFILES = [
  {
    name: "android-webview",
    userAgent:
      "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0.0.0 Mobile Safari/537.36",
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.75,
    isMobile: true,
    hasTouch: true,
  },
  {
    name: "iphone-safari",
    userAgent:
      "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
  },
  {
    name: "chrome-desktop",
    viewport: { width: 1440, height: 900 },
  },
];

const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
const jitter = (min, max) => min + Math.random() * (max - min);

async function launchBrowser({ headless, browserChannel, executablePath }) {
  const args = [
    "--disable-blink-features=AutomationControlled",
    "--no-sandbox",
    "--disable-dev-shm-usage",
  ];
  const candidates = [];
  if (executablePath) candidates.push({ executablePath });
  const channel = String(browserChannel || "chrome").trim();
  if (channel && channel !== "chromium") candidates.push({ channel });
  candidates.push({});

  const errors = [];
  for (const candidate of candidates) {
    try {
      const browser = await chromium.launch({ headless, args, ...candidate });
      const label = candidate.channel || (candidate.executablePath ? "executablePath" : "bundled-chromium");
      return { browser, browserLabel: label };
    } catch (error) {
      errors.push(`${candidate.channel || candidate.executablePath || "bundled"}: ${String(error.message).slice(0, 160)}`);
    }
  }
  throw new Error(
    `无法启动 Chrome/Chromium。请安装 Google Chrome，或运行 npx playwright install chromium。\n${errors.join("\n")}`,
  );
}

async function installCaptcha(page, { token, claimToken }) {
  const result = await page.evaluate(
    async ({ scriptUrl, sceneId, prefix, accessToken, preparedToken }) => {
      const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const loadScript = () =>
        new Promise((resolve, reject) => {
          if (typeof window.initAliyunCaptcha === "function") return resolve();
          const existing = document.querySelector(`script[src="${scriptUrl}"]`);
          if (existing) {
            existing.addEventListener("load", () => resolve(), { once: true });
            existing.addEventListener("error", () => reject(new Error("验证码脚本加载失败")), { once: true });
            return;
          }
          const script = document.createElement("script");
          script.src = scriptUrl;
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("验证码脚本加载失败"));
          document.head.appendChild(script);
        });

      try {
        try {
          window.AliyunCaptchaConfig = undefined;
          window.initAliyunCaptcha = undefined;
          window.AliyunCaptcha = undefined;
          // 不依赖 SDK 内部闭包缓存的 config（跨静态/动态加载或重载后可能拿到旧配置）。
          await page.addScriptTag({ url: CAPTCHA_SCRIPT, timeout: 15_000 });
          await page.waitForFunction(() => typeof window.initAliyunCaptcha === "function", null, {
            timeout: 10_000,
          });
        } catch (error) {
          throw new Error(
            `验证码初始化失败：阿里云验证码 SDK 加载失败：${String(error?.message || error).slice(0, 300)}`,
          );
        }
        try {
          window.__rcCaptcha?.destroyCaptcha?.();
        } catch {
          // ignore
        }
        document
          .querySelectorAll("#aliyunCaptcha-window-popup, #aliyunCaptcha-mask")
          .forEach((element) => element.remove());
        document.getElementById("rc-captcha-host")?.remove();

        window.__rc = {
          ready: false,
          error: "",
          close: "",
          claim: null,
          business: null,
          events: [],
          onErrorRaw: null,
          initReturn: null,
          initSettled: null,
          getInstanceCalls: 0,
        };
        const state = window.__rc;
        window.addEventListener("error", (event) => {
          if (state.events.length < 80) {
            state.events.push(
              `window.error ${String(event.message || "").slice(0, 200)} @${event.filename || ""}:${event.lineno || 0}`,
            );
          }
        });
        window.addEventListener("unhandledrejection", (event) => {
          if (state.events.length < 80) {
            state.events.push(
              `unhandledrejection ${String(event.reason?.message || event.reason).slice(0, 200)}`,
            );
          }
        });
        // 动态 JS 通过 window.AliyunCaptcha = rw 赋值；包一层 Proxy 捕获构造函数抛出的异常。
        let aliyunCaptchaValue;
        try {
          Object.defineProperty(window, "AliyunCaptcha", {
            configurable: true,
            get() {
              return aliyunCaptchaValue;
            },
            set(value) {
              if (typeof value !== "function") {
                aliyunCaptchaValue = value;
                return;
              }
              const wrapped = new Proxy(value, {
                construct(target, args) {
                  try {
                    return Reflect.construct(target, args);
                  } catch (error) {
                    state.events.push(
                      `AliyunCaptcha ctor threw: ${String(error?.stack || error).slice(0, 500)}`,
                    );
                    throw error;
                  }
                },
              });
              aliyunCaptchaValue = wrapped;
            },
          });
        } catch (error) {
          state.events.push(`AliyunCaptcha trap failed: ${String(error?.message || error).slice(0, 200)}`);
        }
        state.events.push(`sdk loaded; config=${JSON.stringify(window.AliyunCaptchaConfig)}; AliyunCaptcha=${typeof window.AliyunCaptcha}`);
        // 记录 SDK 内部动态 JS 的注入：runner 上曾出现脚本 200 但 window.AliyunCaptcha 未被赋值。
        window.__rcHeadSourceBefore = Array.from(document.head?.children || []).map((node) => node.outerHTML.slice(0, 160));
        window.__rcHeadSourceAfter = () => {
          try {
            return Array.from(document.head?.children || [])
              .map((node) => node.outerHTML.slice(0, 160))
              .filter((html) => !window.__rcHeadSourceBefore.includes(html))
              .slice(-12);
          } catch {
            return [];
          }
        };
        const host = document.createElement("div");
        host.id = "rc-captcha-host";
        const button = document.createElement("button");
        button.id = "rc-captcha-button";
        button.type = "button";
        button.textContent = "安全验证";
        button.style.cssText =
          "position:fixed;left:12px;top:12px;z-index:2147483647;padding:8px 12px";
        host.append(button);
        document.body.append(host);

        const config = {
          SceneId: sceneId,
          mode: "popup",
          element: "#rc-captcha-host",
          button: "#rc-captcha-button",
          language: "cn",
          slideStyle: { width: 320, height: 40 },
          rem: Math.min(1, (window.innerWidth - 32) / 320),
          getInstance(instance) {
            state.getInstanceCalls += 1;
            window.__rcCaptcha = instance;
            state.ready = Boolean(instance);
            state.events.push(`getInstance #${state.getInstanceCalls} stub=${Boolean(instance?.__isFailoverStub)}`);
          },
          async captchaVerifyCallback(param) {
            state.events.push("captchaVerifyCallback");
            try {
              const response = await fetch("/api/web/points/v2/daily-claim", {
                method: "POST",
                credentials: "include",
                headers: {
                  Accept: "application/json",
                  Authorization: `Bearer ${accessToken}`,
                  "Content-Type": "application/json",
                  "X-Raccoon-Language": "zh",
                },
                body: JSON.stringify({
                  claim_token: preparedToken,
                  captcha_param: param,
                }),
              });
              const payload = await response.json().catch(() => ({}));
              state.claim = { status: response.status, payload };
              const code = Number(payload?.code);
              return {
                captchaResult: code === 0 || code === 1000204 || code === 1000206,
                bizResult: code === 0,
              };
            } catch (error) {
              state.error = String(error?.message || error).slice(0, 200);
              return { captchaResult: false, bizResult: false };
            }
          },
          onBizResultCallback(value) {
            state.business = value === true;
            state.events.push(`onBizResultCallback=${state.business}`);
          },
          onError(value) {
            state.onErrorRaw = JSON.stringify(value ?? null).slice(0, 500);
            state.error = String(value?.message || value?.msg || value || "验证码 SDK 错误").slice(0, 300);
            state.events.push(`onError ${state.onErrorRaw}`);
          },
          onClose(value) {
            state.close = String(value || "closed").slice(0, 100);
            state.events.push(`onClose ${state.close}`);
          },
        };
        let ret;
        try {
          ret = window.initAliyunCaptcha(config);
        } catch (error) {
          state.error = `initAliyunCaptcha 抛出异常：${String(error?.message || error)}`.slice(0, 300);
          return { ready: false, error: state.error, events: state.events };
        }
        state.initReturn = ret && typeof ret.then === "function" ? "promise" : String(ret);
        state.events.push(`initAliyunCaptcha returned ${state.initReturn}`);
        if (ret && typeof ret.then === "function") {
          const outcome = await Promise.race([
            ret.then(
              (value) => ({ kind: "resolved", value }),
              (error) => ({ kind: "rejected", value: String(error?.message || error) }),
            ),
            sleep(12_000).then(() => ({ kind: "timeout" })),
          ]);
          state.initSettled = outcome.kind;
          if (outcome.kind === "resolved") {
            let brief;
            try {
              brief = JSON.stringify(outcome.value ?? null).slice(0, 400);
            } catch {
              brief = String(outcome.value).slice(0, 200);
            }
            state.events.push(`init promise resolved: ${brief}`);
          } else if (outcome.kind === "rejected") {
            state.events.push(`init promise rejected: ${String(outcome.value).slice(0, 300)}`);
          } else {
            state.events.push("init promise still pending after 12s");
          }
        }
        // getInstance 可能异步触发：再等最多 6 秒。
        for (let i = 0; i < 24 && !state.ready && !state.error; i += 1) {
          await sleep(250);
        }
        // 若 SDK 的 init promise 已 resolve 但 getInstance 始终没来，尝试手动构造并记录异常。
        if (!state.ready && !state.error && typeof window.AliyunCaptcha === "function") {
          state.events.push("getInstance not fired; trying manual construction");
          try {
            const manual = new window.AliyunCaptcha();
            window.__rcCaptcha = manual;
            state.ready = true;
            state.events.push("manual AliyunCaptcha constructed");
          } catch (error) {
            state.events.push(`manual AliyunCaptcha threw: ${String(error?.stack || error).slice(0, 500)}`);
            state.error = `手动初始化失败：${String(error?.message || error).slice(0, 200)}`;
          }
        }
        return {
          ready: state.ready,
          error: state.error,
          events: state.events,
          initReturn: state.initReturn,
          initSettled: state.initSettled,
          hasAliyunCaptcha: typeof window.AliyunCaptcha,
          headAdded: typeof window.__rcHeadSourceAfter === "function" ? window.__rcHeadSourceAfter() : [],
        };
      } catch (error) {
        return { ready: false, error: String(error?.message || error).slice(0, 200) };
      }
    },
    {
      scriptUrl: CAPTCHA_SCRIPT,
      sceneId: CAPTCHA_SCENE_ID,
      prefix: CAPTCHA_PREFIX,
      accessToken: token,
      preparedToken: claimToken,
    },
  );
  if (!result.ready) {
    const detail = result.error || `init=${result.initReturn} settled=${result.initSettled}`;
    throw new Error(
      `验证码初始化失败：${detail} | ${(result.events || []).slice(-6).join(" ; ")} | headAdded=${JSON.stringify(result.headAdded || []).slice(0, 400)}`.slice(0, 1200),
    );
  }
  // 成功时也把初始化事件写进日志，方便下次排查 runner 上的时序差异。
  console.log(`[captcha] init ok: ${(result.events || []).join(" ; ")}`.slice(0, 1_200));
  console.log(`[captcha] headAdded=${JSON.stringify(result.headAdded || []).slice(0, 500)}`);
  return result;
}

async function readState(page) {
  return page
    .evaluate(() => {
      const state = window.__rc || {};
      const slider = document.getElementById("aliyunCaptcha-sliding-slider");
      return {
        ready: state.ready === true,
        error: state.error || "",
        close: state.close || "",
        events: (state.events || []).slice(-40),
        claim: state.claim || null,
        claimCode: Number(state.claim?.payload?.code),
        sliderVisible: Boolean(
          slider &&
            slider.offsetWidth > 0 &&
            getComputedStyle(slider).display !== "none" &&
            getComputedStyle(slider).visibility !== "hidden",
        ),
        refreshVisible: Boolean(
          document.getElementById("aliyunCaptcha-sliding-refresh")?.offsetWidth,
        ),
      };
    })
    .catch(() => ({}));
}

async function waitForState(page, { timeoutMs = 20_000, needSlider = false } = {}) {
  const deadline = Date.now() + timeoutMs;
  let last = {};
  while (Date.now() < deadline) {
    last = await readState(page);
    if (needSlider && last.sliderVisible) return last;
    if (last.error || last.close) return last;
    // 无痕验证可能先自动尝试一次并返回 1000201，随后才显示滑块；
    // 只有真正成功或已领取才提前结束，否则继续等滑块。
    if (last.claim && (!needSlider || last.claimCode === 0 || last.claimCode === 1000204)) {
      return last;
    }
    await sleep(120);
  }
  return last;
}

async function warmUpMouse(page, count = 6) {
  const viewport = page.viewportSize() || { width: 1280, height: 720 };
  for (let index = 0; index < count; index += 1) {
    await page.mouse.move(
      jitter(240, viewport.width - 120),
      jitter(100, viewport.height - 100),
      { steps: Math.round(jitter(8, 18)) },
    );
    await sleep(jitter(40, 110));
  }
}

async function dragSlider(page) {
  const slider = page.locator("#aliyunCaptcha-sliding-slider");
  const track = page.locator("#aliyunCaptcha-sliding-text-box");
  await slider.waitFor({ state: "visible", timeout: 10_000 });
  const sliderBox = await slider.boundingBox();
  const trackBox = await track.boundingBox();
  if (!sliderBox || !trackBox) throw new Error("无法读取滑块几何信息");

  const viewport = page.viewportSize() || { width: 1280, height: 720 };
  const startX = sliderBox.x + sliderBox.width / 2;
  const startY = sliderBox.y + sliderBox.height / 2;
  // 与已验证的原型一致：略超过文字轨道右边缘，确保滑块压到终点。
  const endX = Math.min(trackBox.x + trackBox.width + 8, viewport.width - 3);

  await page.mouse.move(startX - jitter(20, 55), startY + jitter(-5, 5), { steps: 10 });
  await sleep(jitter(120, 260));
  await page.mouse.move(startX, startY, { steps: 5 });
  await sleep(jitter(80, 160));
  await page.mouse.down();
  await sleep(jitter(55, 110));

  const steps = 64;
  for (let index = 1; index <= steps; index += 1) {
    const progress = index / steps;
    const eased = 1 - (1 - progress) ** 2.2;
    const x = startX + (endX - startX) * eased;
    const y = startY + Math.sin(progress * Math.PI * 3) * 0.65 + jitter(-0.25, 0.25);
    await page.mouse.move(x, y);
    await sleep(12 + Math.random() * 18 + progress * 8);
  }
  await page.mouse.move(endX, startY);
  await sleep(jitter(160, 240));
  await page.mouse.up();
}

async function prepareInPage(page, token) {
  return page.evaluate(async (accessToken) => {
    const response = await fetch("/api/web/points/v2/daily-claim/prepare", {
      method: "POST",
      credentials: "include",
      headers: {
        Accept: "application/json",
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
        "X-Raccoon-Language": "zh",
      },
      body: "{}",
    });
    const text = await response.text();
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      payload = { message: text.slice(0, 300) };
    }
    return { status: response.status, payload };
  }, token);
}

function claimSummary(state) {
  const payload = state?.claim?.payload || {};
  const data = payload.data && typeof payload.data === "object" ? payload.data : {};
  return {
    httpStatus: state?.claim?.status || 0,
    code: Number(payload.code),
    bizCode: payload.biz_code || null,
    message: payload.message || "",
    grantedPoints: Number(data.granted_points) || null,
    availablePoints: Number(data.available_points) || null,
    status: data.status || null,
  };
}

async function saveDebug(page, debugDir, state) {
  if (!debugDir) return;
  mkdirSync(debugDir, { recursive: true });
  await page.screenshot({ path: join(debugDir, "captcha-failure.png"), fullPage: true }).catch(() => {});
  const html = await page.content().catch(() => "");
  writeFileSync(join(debugDir, "captcha-failure.html"), html);
  writeFileSync(
    join(debugDir, "captcha-failure.json"),
    JSON.stringify(
      {
        url: page.url(),
        state,
        body: await page.locator("body").innerText().catch(() => ""),
      },
      null,
      2,
    ),
  );
}

export async function claimInBrowser({
  token,
  origin = "https://xiaohuanxiong.com",
  headless = true,
  browserChannel = process.env.XHX_BROWSER_CHANNEL || "chrome",
  executablePath = process.env.XHX_BROWSER_EXECUTABLE_PATH || "",
  debugDir = process.env.XHX_DEBUG_DIR || "",
  timeoutMs = 25_000,
} = {}) {
  const started = Date.now();
  const site = origin.replace(/\/+$/, "");
  const { browser, browserLabel } = await launchBrowser({
    headless,
    browserChannel,
    executablePath,
  });
  let browserVersion = "";
  try {
    browserVersion = await browser.version();
  } catch {
    browserVersion = "";
  }
  console.log(`[browser] ${browserLabel} ${browserVersion} headless=${headless}`);

  try {
    let lastFailure = null;
    for (const [profileIndex, profile] of PROFILES.entries()) {
      const context = await browser.newContext({
        locale: "zh-CN",
        timezoneId: "Asia/Shanghai",
        viewport: profile.viewport,
        ...(profile.userAgent ? { userAgent: profile.userAgent } : {}),
        ...(profile.deviceScaleFactor ? { deviceScaleFactor: profile.deviceScaleFactor } : {}),
        ...(profile.isMobile ? { isMobile: true } : {}),
        ...(profile.hasTouch ? { hasTouch: true } : {}),
      });
      const page = await context.newPage();
      const diagnostics = { console: [], pageErrors: [], failedRequests: [], captchaResponses: [] };
      page.on("console", (msg) => {
        if (diagnostics.console.length < 80) {
          diagnostics.console.push(`${msg.type()}: ${msg.text().slice(0, 300)}`);
        }
      });
      page.on("pageerror", (error) => {
        if (diagnostics.pageErrors.length < 30) diagnostics.pageErrors.push(String(error).slice(0, 300));
      });
      page.on("requestfailed", (request) => {
        if (diagnostics.failedRequests.length < 40) {
          diagnostics.failedRequests.push(
            `${request.method()} ${request.url().slice(0, 180)} :: ${request.failure()?.errorText || "unknown"}`,
          );
        }
      });
      page.on("response", (response) => {
        const url = response.url();
        if (!/aliyuncs|alicdn|captcha/i.test(url)) return;
        const type = response.request().resourceType();
        if (type === "script" || type === "stylesheet" || type === "image") {
          if (diagnostics.captchaResponses.length < 60) {
            diagnostics.captchaResponses.push({ status: response.status(), type, url: url.slice(0, 200) });
          }
          return;
        }
        response
          .text()
          .then((body) => {
            if (diagnostics.captchaResponses.length < 60) {
              diagnostics.captchaResponses.push({
                status: response.status(),
                type,
                url: url.slice(0, 200),
                body: body.slice(0, 600),
              });
            }
          })
          .catch(() => {});
      });
      await page.addInitScript(
        "Object.defineProperty(navigator,'webdriver',{get:()=>undefined});",
      );
      await context.addCookies([
        {
          name: "xhx_token",
          value: token,
          domain: ".xiaohuanxiong.com",
          path: "/",
          secure: true,
          sameSite: "Lax",
        },
        {
          name: "raccoon_token",
          value: token,
          domain: ".xiaohuanxiong.com",
          path: "/",
          secure: true,
          sameSite: "Lax",
        },
      ]);

      try {
        await page.goto(`${site}/work/home`, {
          waitUntil: "domcontentloaded",
          timeout: 45_000,
        });
        await sleep(3_500);
        await page.bringToFront().catch(() => {});
        lastFailure = null;
        for (let attempt = 1; attempt <= 2; attempt += 1) {
          if (attempt > 1) {
            await page.reload({ waitUntil: "domcontentloaded", timeout: 45_000 }).catch(() => {});
            await sleep(2_500);
            await page.bringToFront().catch(() => {});
          }
      if (page.url().includes("/login")) {
        throw new Error("登录态无效：浏览器被重定向到登录页，请更新 XHX_TOKEN");
      }

      const prepared = await prepareInPage(page, token);
      const prepareCode = Number(prepared?.payload?.code);
      if (prepareCode === 1000204) {
        return {
          outcome: "already_claimed",
          browser: browserLabel,
          deviceProfile: profile.name,
          attempts: attempt,
          durationMs: Date.now() - started,
        };
      }
      if (prepared.status !== 200 || prepareCode !== 0 || !prepared.payload?.data?.claim_token) {
        lastFailure = `prepare 失败：HTTP ${prepared.status} code=${prepareCode} ${prepared.payload?.message || ""}`;
        continue;
      }
      const claimToken = prepared.payload.data.claim_token;

      await installCaptcha(page, { token, claimToken });
      await warmUpMouse(page, 6);
      await page.locator("#rc-captcha-button").click();

      let state = await waitForState(page, { timeoutMs, needSlider: true });
      const autoCaptchaFailure =
        state.sliderVisible &&
        state.claim &&
        ![0, 1000204].includes(state.claimCode);
      if (state.claim && !autoCaptchaFailure) {
        const summary = claimSummary(state);
        if (summary.code === 0 || summary.code === 1000204) {
          return {
            outcome: summary.code === 0 ? "claimed" : "already_claimed",
            ...summary,
            browser: browserLabel,
            deviceProfile: profile.name,
            attempts: attempt,
            durationMs: Date.now() - started,
          };
        }
        lastFailure = `领取失败：HTTP ${summary.httpStatus} code=${summary.code} ${summary.message}`;
        continue;
      }
      if (!state.sliderVisible) {
        lastFailure = `未出现滑块：${state.error || state.close || "验证码窗口未加载"}`;
        continue;
      }
      // 等弹窗动画稳定再拖，避免抓到还在移动的滑块。
      await sleep(jitter(900, 1_400));
      // 清掉无痕验证自动尝试留下的 1000201，避免拖动后误读旧结果。
      await page.evaluate(() => {
        if (window.__rc) window.__rc.claim = null;
      });

      for (let dragAttempt = 1; dragAttempt <= 3; dragAttempt += 1) {
        if (dragAttempt > 1) {
          const refresh = page.locator("#aliyunCaptcha-sliding-refresh");
          if (!(await refresh.isVisible().catch(() => false))) break;
          await refresh.click();
          await sleep(jitter(500, 900));
        }
        await warmUpMouse(page, 2);
        await dragSlider(page);
        state = await waitForState(page, { timeoutMs: 20_000 });
        if (state.claim) break;
        if (state.error) break;
      }

      if (state.claim) {
        const summary = claimSummary(state);
        if (summary.code === 0 || summary.code === 1000204) {
          return {
            outcome: summary.code === 0 ? "claimed" : "already_claimed",
            ...summary,
            browser: browserLabel,
            deviceProfile: profile.name,
            attempts: attempt,
            durationMs: Date.now() - started,
          };
        }
        if (summary.code === 1000201 && attempt < 2) {
          lastFailure = "验证码未通过，准备重试";
          continue;
        }
        lastFailure = `领取失败：HTTP ${summary.httpStatus} code=${summary.code} ${summary.message}`;
        continue;
      }

      lastFailure = `滑块验证未通过：${state.error || "未收到领取响应"}`;
          await saveDebug(page, debugDir, { profile: profile.name, state });
        }
      } catch (error) {
        lastFailure = `浏览器领取异常（${profile.name}）：${String(error?.message || error).slice(0, 800)}`;
        await saveDebug(page, debugDir, {
          profile: profile.name,
          error: lastFailure,
          diagnostics,
        }).catch(() => {});
      } finally {
        await context.close().catch(() => {});
      }
      if (profileIndex < PROFILES.length - 1) {
        await sleep(jitter(1_200, 2_200));
      }
    }

    throw new Error(lastFailure || "浏览器领取未完成");
  } finally {
    await browser.close().catch(() => {});
  }
}
