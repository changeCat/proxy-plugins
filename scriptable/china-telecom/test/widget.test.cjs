const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const test = require("node:test");
const read = name => fs.readFileSync(path.join(__dirname, name), "utf8");
const plugin = read("../../../loon/china-telecom/telecom.js");
const widget = read("../ChinaTelecom.js");
const base = "https://telecom-widget.invalid";
const pairing = "local-test-only-pairing";

function quota(labels, kind) {
  const index = labels.indexOf(kind);
  assert.ok(index >= 0);
  return labels[index + 1];
}

function phone() {
  const store = new Map();
  const files = new Map();
  const keychain = new Map();
  function run(req, res, account = "default", session) {
    let output;
    vm.runInNewContext(plugin, {
      $argument: { account, pairing, session }, $request: req, $response: res,
      $persistentStore: { read: k => store.get(k), write: (v, k) => store.set(k, v) },
      $done: v => { output = v; }
    });
    return output.response || output;
  }
  function capture(name, body, status = 200) {
    run({ url: "https://e.dlife.cn/user/" + name + ".do" }, { status, body: JSON.stringify(body) });
  }
  function get(url = base + "/v1/usage/china_telecom/default", token = pairing, method = "GET") {
    return run({ url, method, headers: { authorization: "Bearer " + token } });
  }
  async function render(offline = false, token = pairing, upstream, localRequest, options = {}) {
    keychain.set("china-telecom.pairing.default", token);
    const labels = [];
    let result;
    let complete = false;
    class Request {
      constructor(url) { this.url = url; }
      async loadString() {
        if (offline) throw Error();
        assert.equal(this.onRedirect(), null);
        let reply;
        if (this.url.startsWith("https://appgologin.189.cn:9031/") || this.url.startsWith("https://appfuwu.189.cn:9021/")) {
          assert.equal(this.method, "POST");
          reply = options.app(this.url, JSON.parse(this.body));
        } else if (this.url.startsWith("https://e.189.cn/store/user/")) {
          assert.equal(this.method, "POST");
          reply = options.web(this.url, this.headers.Cookie);
        } else if (this.url.startsWith(base + "/")) {
          assert.equal(this.headers.Cookie, undefined);
          localRequest?.(this.url);
          reply = run({ url: this.url, headers: this.headers, method: "GET" });
        } else {
          assert.match(this.url, /^https:\/\/e\.dlife\.cn\/user\/(balance|package_detail)\.do$/);
          assert.equal(this.headers.Authorization, undefined);
          reply = upstream(this.url, this.headers.Cookie);
        }
        this.response = { statusCode: reply.status, cookies: reply.cookies };
        return reply.body;
      }
    }
    class ListWidget {
      layout = [];
      addStack() {
        this.layout.push("row");
        const child = new ListWidget();
        options.rows?.push(child.layout);
        return child;
      }
      centerAlignContent() {}
      layoutVertically() {}
      addImage(image) { this.layout.push(image); return {}; }
      addText(s) { this.layout.push(s); labels.push(s); return {}; }
      setPadding() {}
      addSpacer(length) { this.layout.push(length ?? "flex"); }
      async presentSmall() {}
    }
    class WebView {
      async loadHTML(html) { assert.doesNotMatch(html, /https?:/); this.blank = true; }
      async loadURL(url) {
        assert.ok(["https://e.189.cn/index.do", "https://e.dlife.cn/portal/web/index.html"].includes(url));
        options.visited?.push(url);
        this.portal = (url === "https://e.189.cn/index.do" && options.atEntry) || options.portal;
        this.url = this.portal?.url || url;
      }
      async present() {
        assert.ok(options.action || options.tap);
        options.presented?.push(this.url);
        if (options.afterLogin) { this.portal = options.afterLogin; this.url = this.portal.url; }
      }
      async loadRequest(req) {
        assert.equal(req.method, "POST");
        this.raw = options.browser(req.url);
      }
      async evaluateJavaScript(js, callback) {
        if (this.blank) return vm.runInNewContext(js, { crypto: require("node:crypto").webcrypto, TextEncoder, btoa });
        if (js === "location.origin") {
          if (this.portal === options.atEntry && options.entryPendingReads > 0) {
            options.entryPendingReads--;
            return "https://e.189.cn";
          }
          return new URL(this.url).origin;
        }
        if (!callback && !js.includes("function readPortalPage")) return this.raw;
        const { balance, rows = [], ready = true } = this.portal;
        let now = 0;
        const document = {
          querySelector: s => ({
            "#balanceModal": ready, "#teleBalance .num": balance == null ? null : { textContent: balance },
            "#commonBalance": this.portal.summary ?? !!rows.length
          })[s],
          querySelectorAll: s => s === 'script[type="module"][src]' && this.portal.entry
            ? [{ src: this.portal.entry }] : s === "#balanceModal .bill-list .list" ? rows.map(([type, textContent, title = "国内通用流量"]) => ({
            querySelector: field => field === ".bill-balance" ? { getAttribute: () => type, textContent }
              : field === ".bill-title" ? { textContent: title } : null
          })) : []
        };
        if (!callback) return vm.runInNewContext(js, { location: new URL(this.url), document });
        return new Promise(resolve => vm.runInNewContext(js.replace("url => import(url)", "loadPortalModule"), {
          loadPortalModule: this.portal.loadModule, clearTimeout,
          location: new URL(this.url), document, completion: resolve, Date: class extends Date { static now() { return now; } },
          setTimeout: (fn, ms) => {
            if (ms === 200) { now += ms; fn(); }
            else return setTimeout(fn, ms);
          }
        }));
      }
    }
    class Alert {
      constructor() { this.actions = []; }
      addAction(label) { this.actions.push(label); }
      addCancelAction() {}
      addTextField() {}
      addSecureTextField() {}
      textFieldValue(i) { return options.fields ? options.fields[i] || "" : options.interval; }
      async presentAlert() {
        const selected = options.actions?.[this.title] || (this.title === "自动刷新间隔" ? "保存" : options.action);
        return this.actions.indexOf(selected);
      }
    }
    await vm.runInNewContext("(async () => {" + widget + "})()", {
      Request, ListWidget, WebView, Alert, UUID: { string: require("node:crypto").randomUUID }, Timer: { schedule(ms, repeat, fn) { fn(); } },
      args: options.args || {}, config: { runsInApp: !!options.action || options.tap, runsInWidget: options.widget },
      URLScheme: { forRunningScript: () => "scriptable:///run/ChinaTelecom" },
      Keychain: { contains: k => keychain.has(k), get: k => keychain.get(k), set: (k, v) => keychain.set(k, v),
        remove: k => keychain.delete(k) },
      FileManager: { local: () => ({
        libraryDirectory: () => "/local", joinPath: path.posix.join, readString: k => files.get(k),
        fileExists: k => files.has(k), writeString: (k, v) => files.set(k, v)
      }) },
      Color: class { static dynamic(a) { return a; } },
      LinearGradient: class {}, Size: class {}, Data: { fromBase64String: s => Buffer.from(s, "base64") },
      Image: { fromData: data => { assert.equal(data.toString("ascii", 1, 4), "PNG"); return {}; } },
      SFSymbol: { named: name => { options.icons?.push(name); return { image: name }; } },
      Font: { systemFont() {}, semiboldSystemFont() {} },
      DateFormatter: class { string(date) {
        assert.equal(this.dateFormat, "yyyy-MM-dd HH:mm");
        return date.toISOString().slice(0,16).replace("T", " ");
      } },
      Script: { setWidget(w) { result = w; }, complete() { complete = true; } }
    });
    const delay = result.refreshAfterDate - Date.now();
    if (options.layout) options.layout.push(...result.layout);
    const target = (options.expectedMinutes ?? 60) * 60000;
    assert.ok(complete && delay <= target && delay > target - 5000);
    assert.equal(result.url, "scriptable:///run/ChinaTelecom?action=refresh&account=" + (options.args?.queryParameters?.account || "default"));
    return labels;
  }
  return { get, capture, render, store, files, keychain, provision: cookie => run(undefined, undefined, "default", cookie) };
}

const appProfileKey = "china-telecom.app-account.default";
const appOK = data => ({ status: 200, body: JSON.stringify(data) });
const sampleUsage = appOK({ responseData: { resultCode: "0000", data: {
  balanceInfo: { indexBalanceDataInfo: { balance: "3.08" } }, flowInfo: { commonFlow: { used: "12", balance: "1048576" } },
  voiceInfo: { voiceDataInfo: { total: "200", used: "0" } }
} } });
const appExpired = appOK({ headerInfos: { code: "X201" } });
const loginOK = appOK({ responseData: { resultCode: "0000", data: {
  loginSuccessResult: { token: "new-token", provinceCode: "p", cityCode: "c" }
} } });

function appPhone(cookie = "") {
  const p = phone();
  p.keychain.set(appProfileKey, JSON.stringify({ phone: "13800000001", password: "100001", device: "1234567890123456",
    revision: "first", cacheId: "mock-cache", token: "old-token", cookie }));
  return p;
}

test("password setup uses local encryption, then saved token; widget cache and manual refresh skip login", async () => {
  const p = phone();
  const password = " Demo#Pass9 ";
  const calls = [];
  const app = (url, body) => {
    calls.push(body.headerInfos.code);
    if (url.includes("userLoginNormal")) {
      const field = body.content.fieldData;
      assert.equal(field.authentication, Array.from(password, c => String.fromCharCode(c.charCodeAt(0) + 2)).join(""));
      assert.equal(Buffer.from(field.loginAuthCipherAsymmertric, "base64").length, 128);
      assert.equal(field.deviceUid.length, 16);
      return loginOK;
    }
    assert.equal(body.headerInfos.token, "new-token");
    return sampleUsage;
  };
  const labels = await p.render(false, pairing, null, null, { app, action: "手机号和服务密码",
    actions: { "掌厅账号": "保存并查询", "沿用同号码的备用 Cookie？": "仅使用掌厅账号" }, fields: ["13800000001", password] });
  assert.ok(labels.includes("3.08 元") && labels.includes("1 GB") && labels.includes("200 分钟"));
  await p.render(false, pairing, null, null, { app, widget: true });
  await p.render(false, pairing, null, null, { app, action: "立即查询" });
  assert.deepEqual(calls, ["userLoginNormal", "qryImportantData", "qryImportantData"]);
  assert.doesNotMatch([...p.files.values()].join(), /13800000001|new-token|Demo#Pass9/);
});

test("token expiry checks the same account cookie before considering password", async () => {
  const p = appPhone("fixture=1");
  const calls = [];
  const labels = await p.render(false, pairing, (url, cookie) => {
    assert.equal(cookie, "fixture=1");
    calls.push("cookie");
    return appOK(url.includes("balance.do") ? { totalBalanceAvailable: 200 } : { totalCommon: 150, usageCommon: 20 });
  }, null, { app: (url, body) => { calls.push(body.headerInfos.code); return appExpired; } });
  assert.ok(labels.includes("2.00 元"));
  assert.deepEqual(calls, ["qryImportantData", "cookie", "cookie"]);
});

test("ambiguous token or cookie failures never submit the password", async () => {
  for (const [tokenReply, cookieReply] of [
    [null, 401], [{ status: 429, body: "" }, 401], [appOK(null), 401], [appOK({}), 401],
    [appExpired, 503], [appExpired, 200], [appExpired, "partial"]
  ]) {
    const p = appPhone("fixture=1");
    const calls = [];
    await p.render(false, pairing, url => {
      if (cookieReply === "partial") return url.includes("balance.do") ? appOK({ totalBalanceAvailable: 0 }) : { status: 401, body: "" };
      return { status: cookieReply, body: "malformed" };
    }, null, { app: (url, body) => {
      calls.push(body.headerInfos.code);
      if (!tokenReply) throw Error("timeout");
      return tokenReply;
    } });
    assert.deepEqual(calls, ["qryImportantData"]);
  }
});

test("explicit expiration of both credentials permits one login, and carrier refusal pauses later retries", async () => {
  for (const success of [true, false]) {
    const p = appPhone("fixture=1");
    const calls = [];
    const app = (url, body) => {
      calls.push(body.headerInfos.code);
      if (url.includes("userLoginNormal")) return success ? loginOK : appOK({ responseData: { resultCode: "3006" } });
      return body.headerInfos.token === "new-token" ? sampleUsage : appExpired;
    };
    const cookie = () => appOK({ result: -10001 });
    await p.render(false, pairing, cookie, null, { app });
    await p.render(false, pairing, cookie, null, { app, action: "立即查询" });
    assert.equal(calls.filter(k => k === "userLoginNormal").length, 1);
    const profile = JSON.parse(p.keychain.get(appProfileKey));
    if (success) assert.equal(profile.token, "new-token");
    else assert.match(profile.pause, /设备/);
  }
});

test("1022 reports SMS only when the carrier explicitly requests it and pauses password retries", async () => {
  for (const [reason, sms] of [["请使用短信验证码登录", true], ["当前无法发送短信验证码", false], ["", false]]) {
    const p = appPhone();
    let attempts = 0;
    const app = url => {
      if (!url.includes("userLoginNormal")) return appExpired;
      attempts++;
      return appOK({ responseData: { resultCode: "1022", resultDesc: reason } });
    };
    await p.render(false, pairing, null, null, { app });
    await p.render(false, pairing, null, null, { app });
    const pause = JSON.parse(p.keychain.get(appProfileKey)).pause;
    assert.match(pause, /1022/);
    assert.equal(pause.includes("电信要求短信验证"), sms);
    assert.equal(attempts, 1);
  }
});

test("a newly issued token rejected immediately pauses authentication across later refreshes", async () => {
  const p = appPhone();
  const calls = [];
  const app = (url, body) => {
    calls.push(body.headerInfos.code);
    return url.includes("userLoginNormal") ? loginOK : appExpired;
  };
  await p.render(false, pairing, null, null, { app });
  const stored = JSON.parse(p.keychain.get(appProfileKey));
  assert.match(stored.pause, /新登录凭据/);
  stored.loginAt = Date.now() - 7200000;
  p.keychain.set(appProfileKey, JSON.stringify(stored));
  await p.render(false, pairing, null, null, { app });
  assert.equal(calls.filter(k => k === "userLoginNormal").length, 1);
});

test("local RSA block matches OpenSSL with known nonzero padding", () => {
  const { publicEncrypt, constants, createPublicKey } = require("node:crypto");
  const pem = [
    "-----BEGIN PUBLIC KEY-----",
    "MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDBkLT15ThVgz6/NOl6s8GNPofd",
    "WzWbCkWnkaAm7O2LjkM1H7dMvzkiqdxU02jamGRHLX/ZNMCXHnPcW/sDhiFCBN18",
    "qFvy8g6VYb9QtroI09e176s+ZCtiv7hbin2cCTj99iUpnEloZm19lwHyo69u5UMi",
    "PMpq0/XKBO8lYhN/gwIDAQAB",
    "-----END PUBLIC KEY-----"
  ];
  const key = createPublicKey(pem.join("\n"));
  const text = "example-test-login";
  const block = Buffer.alloc(128, 0x51);
  block[0] = 0;
  block[1] = 2;
  block[127 - text.length] = 0;
  block.write(text, 128 - text.length);
  const expected = publicEncrypt({ key, padding: constants.RSA_NO_PADDING }, block);
  const start = widget.indexOf("function encryptLogin(");
  const end = widget.indexOf("function appTimestamp()", start);
  const actual = vm.runInNewContext("(" + widget.slice(start, end) + ")(text)", {
    text, TextEncoder, btoa, crypto: { getRandomValues: bytes => bytes.fill(0x51) }
  });
  assert.equal(actual, expected.toString("base64"));
});

test("response → scoped JSON → widget, including zero, amounts and original dates", async () => {
  const p = phone();
  p.capture("balance", { totalBalanceAvailable: "-305", extra: "ignore-me" });
  p.capture("package_detail", { items: [{ items: [
    { unitTypeId: 3, ratableResourcename: "国内通用流量", balanceAmount: "1048576" }, { unitTypeId: 3, ratableResourcename: "国内通用流量", balanceAmount: 1048576 },
    { unitTypeId: 1, balanceAmount: 999 }
  ] }] });
  const labels = await p.render();
  assert.ok(labels.includes("-3.05元") && quota(labels, "流量") === "—");
  assert.doesNotMatch([...p.store.values(), ...p.files.values()].join(), /ignore-me|local-test-only-pairing/);
  assert.deepEqual((await p.render(true)).slice(0, -1), labels.slice(0, -1));
  assert.equal((await p.render(true)).at(-1), "本机接口未连通");
  p.capture("balance", { totalBalanceAvailable: 0 });
  assert.ok((await p.render()).includes("0.00元"));
});

test("paired widget queries both carrier endpoints without opening the carrier app", async () => {
  const p = phone();
  const session = "demo=fixture-A";
  p.provision(session);
  const route = base + "/v1/credential/china_telecom/default";
  const revision = () => JSON.parse(p.get(route).body).revision;
  assert.equal(revision(), 1);
  p.provision(session);
  assert.equal(revision(), 1);
  assert.equal(p.get(route, "bad").status, 403);
  assert.equal(p.get(route + "/extra").status, 404);
  const calls = [];
  const labels = await p.render(false, pairing, (url, cookie) => {
    assert.equal(cookie, session);
    calls.push(url);
    return { status: 200, body: JSON.stringify(url.endsWith("balance.do") ? { totalBalanceAvailable: "308" } :
      { items: [{ items: [{ unitTypeId: 3, ratableResourcename: "国内通用流量", balanceAmount: "1024" }] }] }) };
  });
  assert.equal(calls.length, 2);
  assert.ok(labels.includes("3.08元") && quota(labels, "流量") === "—");
  assert.ok([...p.files.values()].every(raw => !raw.includes(session)));
  const failed = await p.render(false, pairing, () => ({ status: 200, body: "{}" }));
  assert.deepEqual(failed.slice(0, -1), labels);
  assert.equal(failed.at(-1), "部分数据格式无法识别");
});

test("only explicit login failure rereads once and only newer revision retries the failed metric", async () => {
  for (const rotate of [false, true]) {
    const p = phone();
    p.provision("demo=old");
    let reads = 0;
    const calls = [];
    const labels = await p.render(false, pairing, (url, cookie) => {
      calls.push(cookie);
      if (url.endsWith("balance.do")) return { status: 200, body: '{"totalBalanceAvailable":0}' };
      return { status: 401, body: "" };
    }, () => {
      reads++;
      if (rotate && reads === 2) p.provision("demo=new");
    });
    assert.equal(reads, 2);
    assert.deepEqual(calls, rotate ? ["demo=old", "demo=old", "demo=new"] : ["demo=old", "demo=old"]);
    assert.equal(labels.at(-1), "登录态失效，请更新凭据");
  }
});

test("health, pairing, method and exact account restrictions", () => {
  const p = phone();
  assert.deepEqual(JSON.parse(p.get(base + "/v1/health").body), { version: 1 });
  assert.equal(p.get(undefined, "").status, 403);
  assert.equal(p.get(undefined, pairing, "POST").status, 405);
  for (const route of ["usage/china_telecom/other", "usage/china_telecom/default?all", "credential", "usage"]) {
    assert.equal(p.get(base + "/v1/" + route).status, 404);
  }
  assert.match(p.get().headers["Content-Type"], /application\/json/);
});

test("invalid responses and unknown allowances preserve last successful metric and timestamp", async () => {
  const p = phone();
  const detail = n => ({ items: [{ items: [{ unitTypeId: "3", ratableResourcename: "国内通用流量", balanceAmount: n }] }] });
  p.capture("package_detail", detail(0));
  const first = JSON.parse(p.get().body).remainingKB;
  for (const body of [null, {}, detail(null), detail("999999999999"), detail(-4)]) {
    p.capture("package_detail", body);
    assert.deepEqual(JSON.parse(p.get().body).remainingKB, { ...first, status: "unknown_format" });
  }
  p.capture("balance", {}, 401);
  assert.equal((await p.render()).at(-1), "请在电信 App 重新登录");
});

test("empty first run, cache after pairing failure, and Loon store cleared", async () => {
  const p = phone();
  assert.ok((await p.render()).includes("—"));
  p.capture("balance", { totalBalanceAvailable: "1234" });
  await p.render();
  let labels = await p.render(false, "incorrect");
  assert.ok(labels.includes("12.34元") && labels.includes("请检查两端配对码"));
  p.store.clear();
  labels = await p.render();
  assert.ok(labels.includes("12.34元") && labels.includes("请打开电信余额及流量页"));
});

const GB = 1048576;
function packageRow(totalGB, usedGB) {
  return { unitTypeId: "3", ratableResourcename: "国内通用流量", ratableAmount: String(totalGB * GB), usageAmount: String(usedGB * GB),
    balanceAmount: String((totalGB - usedGB) * GB) };
}
const details = { result: 0, items: [
  { items: [{ unitTypeId: "1", usageAmount: 1, ratableAmount: 100 }, packageRow(100, 0)] },
  { items: [packageRow(20, 20), packageRow(30, 0)] }
], total: 150 * GB, balance: 130 * GB };
const balance = { result: "0", totalBalanceAvailable: 17810, realTimeFee: 6900 };

test("general scope excludes directed data in snapshots and portal, including a tap refresh", async () => {
  const p = phone();
  const dedicated = { ...packageRow(50, 17), ratableResourcename: "视频定向流量" };
  const body = { items: [{ items: [packageRow(120, 20), dedicated] }], total: 170 * GB, balance: 133 * GB };
  p.capture("package_detail", body);
  assert.ok((quota((await p.render()), "流量") === "20GB/120GB"));
  p.capture("package_detail", { items: [{ items: [dedicated] }] });
  const onlyDirected = JSON.parse(p.get().body).remainingKB;
  assert.equal(onlyDirected.totalKB, 0);
  const portal = { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "1.50", rows: [
    ["3", "已使用20GB / 120GB", "国内通用流量"], ["3", "已使用17GB / 50GB", "视频定向流量"]
  ] };
  await p.render(false, pairing, null, null, { action: "登录中国电信", portal });
  const tapped = await p.render(false, pairing, null, null, { tap: true, args: {queryParameters: {action:"refresh", account:"default"}},
    portal: { ...portal, balance: "2.50" } });
  assert.ok(tapped.includes("2.50元") && (quota(tapped, "流量") === "20GB/120GB"));
});

test("an unscoped summary cannot restore mixed totals from an old cache or an older Loon", async () => {
  const p = phone();
  p.capture("balance", balance);
  p.capture("package_detail", details);
  await p.render();
  const cachePath = [...p.files.keys()][0];
  const legacy = JSON.parse(p.files.get(cachePath));
  delete legacy.remainingKB.scope;
  p.files.set(cachePath, JSON.stringify(legacy));
  p.store.set("simbox:v1:cache:china_telecom:default:remainingKB", JSON.stringify(legacy.remainingKB));
  p.capture("package_detail", { total: 150 * GB, balance: 130 * GB });
  const labels = await p.render();
  assert.ok(labels.includes("178.10元") && !(quota(labels, "流量") === "20GB/150GB"));
  assert.equal(JSON.parse(p.get().body).remainingKB.value, null);
});

test("current official portal queries without Loon and sums displayed mixed-unit package rows", async () => {
  const p = phone();
  const portal = { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "178.1", summary: false, rows: [
    ["1", "已使用1分钟 / 100分钟"], ["3", "已使用0.00MB / 100.00GB"], ["3", "已使用20.00GB / 20.00GB"],
    ["3", "已使用0.00MB / 30.00GB"], ["3", "已使用512.00MB / 1024.00MB"]
  ] };
  const render = options => p.render(false, pairing, null, () => assert.fail("unexpected Loon request"), options);
  const labels = await render({ action: "登录中国电信", portal });
  assert.equal(p.keychain.get("china-telecom.web-session.default"), "portal");
  assert.ok(labels.includes("178.10元") && (quota(labels, "流量") === "20.5GB/151GB"));
  const refresh = await render({ portal: { ...portal, balance: "0", rows: [["3", "未知格式"]] } });
  assert.ok(refresh.includes("0.00元") && (quota(refresh, "流量") === "20.5GB/151GB"));
  assert.ok(refresh.some(s => s.endsWith("套餐行格式有变")));
  const expired = await render({ portal: { url: portal.url + "login" } });
  assert.ok(expired.includes("后台会话不可用 · 点此刷新") && (quota(expired, "流量") === "20.5GB/151GB"));
});

test("branded card shows centered balance, used/total rows and the full timestamp", async () => {
  const p = phone();
  const icons = [];
  const layout = [];
  const rows = [];
  const portal = { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "118.90", rows: [
    ["1", "已使用0分钟 / 50分钟"], ["1", "已使用2分钟 / 50分钟"], ["3", "已使用30GB / 150GB"]
  ] };
  const labels = await p.render(false, pairing, null, null, { action: "登录中国电信", portal, icons, layout, rows });
  assert.equal(layout[0], "flex");
  assert.equal(layout.at(-1), "flex");
  assert.ok(!layout.slice(1, -1).includes("flex"), "surplus height must stay outside the content group");
  assert.deepEqual(icons, ["antenna.radiowaves.left.and.right", "phone.fill", "arrow.triangle.2.circlepath"]);
  assert.deepEqual(labels.slice(0, -1), ["118.90元", "流量", "30GB/150GB", "通话", "2分钟/100分钟", "时间"]);
  assert.deepEqual(rows.at(-1), ["arrow.triangle.2.circlepath", 5, "时间", 3, "flex", labels.at(-1)]);
  assert.match(labels.at(-1), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);

  const next = await p.render(false, pairing, null, null, { portal: { ...portal, rows: portal.rows.slice(2) } });
  assert.ok((quota(next, "通话") === "2分钟/100分钟") && next.includes("语音为上次读数"));
});

test("both Loon paths use the voice summary once, including a fully consumed allowance", async () => {
  const p = phone();
  const body = { ...details, voiceAmount: "100", voiceBalance: 0 };
  p.capture("package_detail", body);
  assert.ok((quota((await p.render()), "通话") === "100分钟/100分钟"));
  p.provision("test=fixture");
  const live = await p.render(false, pairing, url => ({
    status: 200, body: JSON.stringify(url.endsWith("balance.do") ? balance : body)
  }));
  assert.ok((quota(live, "通话") === "100分钟/100分钟"));
});

test("portal without readings shows each missing metric and does not mark login as verified", async () => {
  const p = phone();
  const labels = await p.render(false, pairing, null, null, { action: "登录中国电信",
    portal: { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "- -" } });
  assert.ok(labels.at(-1).includes("官网余额无读数") && labels.at(-1).includes("套餐明细未加载"));
  assert.ok(!p.keychain.has("china-telecom.web-session.default"));
});

test("interval persists per account and an early widget refresh reuses successful portal readings", async () => {
  const p = phone();
  const portal = { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "12.50", rows: [
    ["3", "已使用2GB / 10GB"], ["1", "已使用1分钟 / 100分钟"]
  ] };
  await p.render(false, pairing, null, null, { action: "登录中国电信", portal });
  await p.render(false, pairing, null, null, { action: "设置刷新间隔", interval: "37", expectedMinutes: 37, portal });
  const labels = await p.render(true, pairing, null, null, { widget: true, expectedMinutes: 37 });
  assert.ok(labels.includes("12.50元") && quota(labels, "流量") === "2GB/10GB");
  await p.render(true, pairing, null, null, { widget: true, args: { queryParameters: { account: "work" } } });
});

test("tap retries in the app and opens the login page once only for an explicit auth failure", async () => {
  const p = phone();
  p.keychain.set("china-telecom.web-session.default", "portal");
  const presented = [];
  const tap = { tap: true, args: { queryParameters: { action: "refresh" } }, presented };
  const wrongPage = await p.render(false, pairing, null, null, { ...tap, portal: { url: "https://e.dlife.cn/other" } });
  assert.ok(wrongPage.at(-1).includes("账户页未就绪"));
  assert.equal(presented.length, 0);
  const login = await p.render(false, pairing, null, null, { ...tap,
    portal: { url: "https://e.dlife.cn/portal/web/index.html#/login" }, afterLogin: {
      url: "https://e.dlife.cn/portal/web/index.html#/", balance: "3.50", rows: [["3", "已使用1GB / 2GB"]]
    } });
  assert.ok(login.includes("3.50元") && quota(login, "流量") === "1GB/2GB");
  assert.equal(presented.length, 1);
});

test("reopening the login menu presents the signed-in account page before visiting the login entry", async () => {
  const p = phone();
  const home = "https://e.dlife.cn/portal/web/index.html";
  const portal = { url: home + "#/", balance: "7.20", rows: [["3", "已使用1GB / 2GB"]] };
  const options = { action: "登录中国电信", portal };
  await p.render(false, pairing, null, null, options);
  const visited = [], presented = [];
  const labels = await p.render(false, pairing, null, null, { ...options, visited, presented,
    portal: { ...portal, balance: "6.50" }, atEntry: { url: home + "#/login" } });
  assert.deepEqual(visited, [home]);
  assert.deepEqual(presented, [portal.url]);
  assert.ok(labels.includes("6.50元"));
});

test("manual login tries the official entry when the saved portal asks for login", async () => {
  const home = "https://e.dlife.cn/portal/web/index.html";
  const signedIn = { url: home + "#/", balance: "8.00", rows: [["3", "已使用1GB / 2GB"]] };
  const login = { url: home + "#/login" };
  for (const atEntry of [signedIn, login]) {
    const p = phone();
    p.keychain.set("china-telecom.web-session.default", "portal");
    const visited = [], presented = [];
    const labels = await p.render(false, pairing, null, null, { action: "登录中国电信", visited, presented,
      portal: login, atEntry, afterLogin: atEntry === login ? signedIn : null });
    assert.deepEqual(visited, [home, "https://e.189.cn/index.do"]);
    assert.deepEqual(presented, [atEntry.url]);
    assert.ok(labels.includes("8.00元"));
  }
});

test("background and tap recover at the carrier entry before asking for login", async () => {
  for (const widget of [true, false]) {
    const p = phone();
    p.keychain.set("china-telecom.web-session.default", "portal");
    const visited = [], presented = [];
    const labels = await p.render(false, pairing, null, null, { widget, tap: !widget, visited, presented,
      entryPendingReads: 3,
      args: { queryParameters: { action: "refresh" } },
      portal: { url: "https://e.dlife.cn/portal/web/index.html#/login" },
      atEntry: { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "4.80",
        rows: [["3", "已使用1GB / 2GB"], ["1", "已使用2分钟 / 10分钟"]] }
    });
    assert.deepEqual(visited, ["https://e.dlife.cn/portal/web/index.html", "https://e.189.cn/index.do"]);
    assert.deepEqual(presented, []);
    assert.ok(labels.includes("4.80元") && quota(labels, "流量") === "1GB/2GB");
  }
});

test("missing portal rows query first-party detail once and preserve readings on carrier error", async () => {
  const p = phone();
  const entry = "https://static.e.189.cn/portal/web/assets/index-example.js";
  const calls = [];
  let body = { ...details, result: 10000, serviceResultCode: "0", mobile: "private-fixture" };
  const portal = { url: "https://e.dlife.cn/portal/web/index.html#/", balance: "12.00", entry,
    loadModule: async src => ({ m: { getPackageDetail: async args => {
      calls.push([src, args.data]); return body;
    } } }) };
  const login = await p.render(false, pairing, null, null, { action: "登录中国电信", portal });
  assert.ok((quota(login, "流量") === "20GB/150GB") && login.includes("12.00元") && (quota(login, "通话") === "1分钟/100分钟"));
  assert.deepEqual(calls, [[entry, "a"]]);
  assert.doesNotMatch([...p.files.values()].join(), /private-fixture/);
  body = { ...body, serviceResultCode: "1" };
  const failed = await p.render(false, pairing, null, null, { portal });
  assert.ok((quota(failed, "流量") === "20GB/150GB") && failed.includes("流量：官网套餐查询未成功"));
  assert.equal(calls.length, 2);
});

test("all seven flow allowances across four groups contribute to both providers' totals", async () => {
  const detail = { result: 0, items: [
    { items: [packageRow(100, 0), { unitTypeId: "1", usageAmount: 1, ratableAmount: 100 }] },
    { items: [packageRow(20, 20), packageRow(30, 0)] },
    { items: [packageRow(10, 4), packageRow(5, 5), { unitTypeId: "2", usageAmount: 12, ratableAmount: 50 }] },
    { items: [packageRow(3, 0), packageRow(2, 1)] }
  ] };
  const p = phone();
  p.capture("package_detail", detail);
  assert.ok((quota((await p.render()), "流量") === "30GB/170GB"));

  const browser = url => JSON.stringify(url.endsWith("balance_new.do") ? balance : detail);
  const login = await p.render(false, pairing, null, null, {
    action: "登录中国电信", web: () => ({ status: 401, body: "" }), browser
  });
  assert.ok((quota(login, "流量") === "30GB/170GB"));
  const expired = await p.render(false, pairing, null, null, { browser: () => '{"result":-10001}' });
  assert.ok((quota(expired, "流量") === "30GB/170GB") && expired.includes("后台会话不可用 · 点此刷新"));
});

const cookies = [
  { name: "sid", value: "fixture", domain: ".189.cn", path: "/" },
  { name: "other", value: "omit", domain: "unrelated.invalid", path: "/" }
];
const websiteReply = url => ({ status: 200, cookies,
  body: JSON.stringify(url.endsWith("balance_new.do") ? balance : details) });

test("login in Scriptable → verified session → widget queries without Loon, then retains ratio on expiry", async () => {
  const p = phone();
  const args = [false, pairing, undefined, () => assert.fail("web mode contacted Loon")];
  const first = await p.render(...args, { action: "登录中国电信", web: websiteReply, browser: url => websiteReply(url).body });
  assert.ok(first.includes("178.10元") && (quota(first, "流量") === "20GB/150GB"));
  assert.equal(p.keychain.get("china-telecom.web-session.default"), "sid=fixture");
  const live = await p.render(...args, { web: (url, cookie) => {
    assert.equal(cookie, "sid=fixture");
    return websiteReply(url);
  } });
  assert.match(live.at(-1), /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  const expired = await p.render(...args, { web: () => ({ status: 200, body: '{"result":-10001}' }),
    browser: () => '{"result":-10001}' });
  assert.deepEqual(expired.slice(0, -1), live);
  assert.equal(expired.at(-1), "后台会话不可用 · 点此刷新");
  assert.match([...p.keychain.entries()].find(([key]) => key.startsWith("china-telecom.last-web-query.default."))[1], /要求验证/);
  assert.ok([...p.files.values()].every(raw => !raw.includes("fixture") && !raw.includes("realTimeFee")));
});

test("browser-managed session supports summary-only data without an issued cookie", async () => {
  const p = phone();
  const opts = { web: () => ({ status: 401, body: "" }), browser: url => JSON.stringify(
    url.endsWith("balance_new.do") ? balance : { result: 0, totalCommon: 120 * GB, usageCommon: 20 * GB }
  ) };
  const login = await p.render(false, pairing, null, null, { ...opts, action: "登录中国电信" });
  assert.ok((quota(login, "流量") === "20GB/120GB"));
  assert.equal(p.keychain.get("china-telecom.web-session.default"), "browser");
  const result = await p.render(false, pairing, null, null, opts);
  assert.ok((quota(result, "流量") === "20GB/120GB") && result.includes("通话"));
});

test("cancelled or unverified web login does not replace the selected source", async () => {
  const p = phone();
  const result = await p.render(false, pairing, null, null, { action: "登录中国电信",
    web: () => ({ status: 200, body: '{"result":-10001}' }), browser: () => '{"result":-10001}' });
  assert.equal(result.at(-1), "电信网页需要登录");
  assert.ok(!p.keychain.has("china-telecom.web-session.default"));
});

test("a different native session cannot replace the observed website readings", async () => {
  const p = phone();
  const opts = { action: "登录中国电信", web: websiteReply, browser: url =>
    url.endsWith("balance_new.do") ? '{"result":0,"totalBalanceAvailable":"0"}' : JSON.stringify(details) };
  const labels = await p.render(false, pairing, null, null, opts);
  assert.ok(labels.includes("0.00元") && (quota(labels, "流量") === "20GB/150GB"));
  assert.equal(p.keychain.get("china-telecom.web-session.default"), "browser");
  const partial = await p.render(false, pairing, null, null, { browser: url =>
    url.endsWith("balance_new.do") ? JSON.stringify(balance) : '{"result":0,"items":[]}' });
  assert.ok(partial.includes("178.10元") && (quota(partial, "流量") === "20GB/150GB"));
  assert.equal(partial.at(-1), "部分数据格式无法识别");
  const visited = [];
  const partialAuth = await p.render(false, pairing, null, null, { visited, browser: url =>
    url.endsWith("balance_new.do") ? JSON.stringify(balance) : '{"result":-10001}' });
  assert.ok(partialAuth.includes("178.10元") && partialAuth.includes("流量未更新"));
  assert.deepEqual(visited, []);
});

test("passively captured quota agrees with login and survives an unparseable update", async () => {
  const p = phone();
  p.capture("package_detail", details);
  assert.ok((quota((await p.render()), "流量") === "20GB/150GB"));
  p.capture("package_detail", { items: [{ items: [{ unitTypeId: 3, ratableResourcename: "国内通用流量", balanceAmount: "unknown" }] }] });
  const result = await p.render();
  assert.ok((quota(result, "流量") === "20GB/150GB") && result.includes("部分数据格式无法识别"));
});
