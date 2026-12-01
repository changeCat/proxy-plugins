const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const source = fs.readFileSync(path.join(__dirname, "../ChinaMobile.js"), "utf8");
const shop = "https://shop.10086.cn/i/";
const plans = shop + "?f=packremainqry";
const sso = "https://login.10086.cn/SSOCheck.action?channelID=12003&backUrl=" + encodeURIComponent(shop);

function meal(name, resources) {
  const rows = [{ textContent: name, querySelector: () => null }];
  for (const [title, total, left] of resources) {
    const rest = { querySelector: s => s === "p" ? { textContent: "剩余 " + left } : null };
    rows.push({
      textContent: title + " 共 " + total,
      querySelector: s => s === "span[title]" ? { textContent: title } : null,
      nextElementSibling: rest
    }, rest);
  }
  return { rows };
}

function phone() {
  const state = {
    balance: "118.90", keychain: new Map(), files: new Map(), loggedIn: true,
    requests: [], presentations: 0, now: Date.parse("2026-11-30T12:30:00Z"),
    tables: [
      meal("基础套餐", [["国内通用流量（不含港澳台）", "100 GB", "80 GB"], ["国内通话", "100分钟", "98分钟"]]),
      meal("通用加油包", [["移动数据流量", "20GB", "0KB"]]),
      meal("国内非定向流量", [["国内", "512MB", "524288KB"]]),
      meal("视频定向包", [["国内流量", "30GB", "10GB"]]),
      meal("加油包（已失效）", [["全国通用流量", "12GB", "0GB"]])
    ]
  };
  state.render = async ({ app = false, tap = false, choices = [], interval = "" } = {}) => {
    const labels = [];
    const requested = [];
    let widget;
    class Clock extends Date {
      constructor(...args) { super(...(args.length ? args : [state.now])); }
      static now() { return state.now; }
    }
    const node = textContent => ({
      textContent, getClientRects: () => [1], classList: { contains: () => false }
    });
    class WebView {
      async loadRequest(req) {
        requested.push(req.url);
        state.requests.push(req.url);
        this.url = req.url;
        this.loadedAt = state.now;
        if (req.url === sso) {
          if (state.remembered) state.loggedIn = true;
          this.url = shop;
        }
        if (state.offline) throw Error("offline");
        if (state.hang === req.url || state.hang === "both") return new Promise(() => {});
      }
      async present() {
        state.presentations++;
        state.onPresent?.(this.url);
      }
      async evaluateJavaScript(code, useCallback) {
        assert.ok(!useCallback);
        const elapsed = state.now - this.loadedAt;
        const url = this.url;
        const doc = {
          querySelector(s) {
            if (s === "#unlogin" && (!state.loggedIn || elapsed < state.loginPlaceholderMs)) return node("");
            if (url === plans && s === "#remain-block") return node("");
            if (url === shop && s === "#stc_balance" && state.balance != null) return node(elapsed < state.dataDelay ? "--" : state.balance);
            return null;
          },
          querySelectorAll(s) { return url === plans && s === "#mealInfo table.ued-table" && !(elapsed < state.dataDelay) ? state.tables : []; }
        };
        return vm.runInNewContext(code, { location: new URL(url), document: doc });
      }
    }
    class Widget {
      addStack() { return this; }
      addText(text) { labels.push(text); return {}; }
      addImage() { return {}; }
      centerAlignContent() {}
      setPadding() {}
      addSpacer() {}
      async presentSmall() {}
    }
    class Alert {
      addAction() {} addCancelAction() {} addTextField() {}
      textFieldValue() { return interval; }
      async presentAlert() { assert.ok(choices.length); return choices.shift(); }
    }
    await vm.runInNewContext("(async () => {" + source + "})()", {
      args: { queryParameters: tap ? { action: "refresh" } : {} },
      config: { runsInApp: app, runsInWidget: !app }, WebView, Alert,
      Request: class { constructor(url) { this.url = url; } }, Date: Clock,
      Timer: { schedule(ms, repeats, callback) {
        assert.equal(repeats, false);
        if (ms <= 180) { state.now += ms; callback(); return; }
        const id = setTimeout(() => { state.now += ms; callback(); }, state.hang ? 10 : ms);
        return { invalidate() { clearTimeout(id); } };
      } },
      DateFormatter: class { string(d) { return d.toISOString(); } },
      FileManager: { local: () => ({
        joinPath: (a,b) => a + "/" + b, libraryDirectory: () => "library",
        fileExists: k => state.files.has(k), readString: k => state.files.get(k),
        writeString: (k,v) => state.files.set(k,v)
      }) },
      Keychain: { contains: k => state.keychain.has(k), get: k => state.keychain.get(k), set: (k,v) => state.keychain.set(k,v) },
      Script: { setWidget(w) { widget = w; }, complete() {} }, ListWidget: Widget,
      Font: { systemFont() {} }, Color: class {}, Size: class {},
      Data: { fromBase64String: s => Buffer.from(s,"base64") }, Image: { fromData: d => d },
      SFSymbol: { named: name => ({ image: name }) }, URLScheme: { forRunningScript: () => "scriptable:///run?scriptName=ChinaMobile" }
    });
    assert.ok(requested.every(u => u === plans || u === shop || u === sso));
    return { labels, widget, requested };
  };
  return state;
}

test("official login, unit conversion, multiple packages, eligible calls and account balance", async () => {
  const p = phone();
  p.loggedIn = false;
  p.onPresent = () => { p.loggedIn = true; };
  p.tables.push(meal("语音权益", [["音乐", "60分钟", "20分钟"]]));
  const { labels, widget, requested } = await p.render({ app: true, choices: [1] });
  assert.equal(p.presentations, 1);
  assert.deepEqual(requested, [plans, sso, plans, shop]);
  assert.deepEqual(labels.slice(0, 6), ["118.90元", "流量", "40GB/120.5GB", "通话", "2分钟/100分钟", "时间"]);
  assert.equal(widget.url, "scriptable:///run?scriptName=ChinaMobile&action=refresh");
  assert.equal(widget.refreshAfterDate.getTime(), p.now + 3600000);
  assert.doesNotMatch([...p.files.values()][0], /基础套餐|视频定向包|10086/);
});

test("desktop respects freshness, a tap refreshes immediately, errors retain last successful time", async () => {
  const p = phone();
  await p.render({ app: true, choices: [0] });
  p.now += 60000;
  assert.deepEqual((await p.render()).requested, []);
  p.balance = "-1.23";
  const tap = await p.render({ app: true, tap: true });
  assert.deepEqual(tap.requested, [plans, shop]);
  assert.ok(tap.labels.includes("-1.23元"));
  p.now += 3600001;
  p.offline = true;
  const failed = await p.render();
  assert.deepEqual(failed.labels, [...tap.labels, "网厅连接失败 · 点此重试"]);
});

test("unknown flow or invalid quantities preserve only the affected metric and its time", async () => {
  const p = phone();
  const first = await p.render({ app: true, choices: [0] });
  p.now += 3600001;
  p.balance = "0.00";
  p.tables.push(meal("未分类包", [["移动数据流量", "1GB", "0KB"]]));
  let current = await p.render();
  assert.ok(current.labels.includes("0.00元"));
  assert.deepEqual(current.labels.slice(-2), ["时间", first.labels.at(-1)]);
  p.tables = [meal("通用流量包", [["国内通用流量", "1GB", "2GB"], ["语音", "8分钟", "0分钟"]])];
  p.now += 3600001;
  current = await p.render();
  assert.ok(current.labels.includes("8分钟/8分钟"));
  assert.ok(current.labels.includes("40GB/120.5GB"));
  assert.equal(current.labels.at(-1), first.labels.at(-1));
});

test("login expiry preserves cache, tap prompts once, new login starts with its own readings", async () => {
  const p = phone();
  const first = await p.render({ app: true, choices: [0] });
  p.now += 3600001;
  p.loggedIn = false;
  const expired = await p.render();
  assert.deepEqual(expired.labels, [...first.labels, "后台会话不可用 · 点此刷新"]);
  assert.equal(p.presentations, 0);
  const retry = await p.render({ app: true, tap: true });
  assert.equal(retry.labels.at(-1), "请在移动网厅登录");
  assert.equal(p.presentations, 1);
  p.onPresent = () => { p.loggedIn = true; p.tables = []; p.balance = "9"; };
  const switched = await p.render({ app: true, choices: [1] });
  assert.deepEqual(switched.labels.slice(0, 5), ["9.00元", "流量", "0MB/0MB", "通话", "0分钟/0分钟"]);
});

test("reopening the login menu shows signed-in plans and attempts SSO only if the shop asks", async () => {
  const p = phone();
  await p.render({ app: true, choices: [1] });
  for (const expired of [false, true]) {
    p.now += 3600001;
    p.loggedIn = !expired;
    p.remembered = true;
    const shown = [];
    p.onPresent = url => shown.push([url, p.loggedIn]);
    const result = await p.render({ app: true, choices: [1] });
    assert.deepEqual(shown, [[plans, true]]);
    assert.deepEqual(result.requested, expired ? [plans, sso, plans, shop] : [plans, shop]);
    assert.ok(result.labels.includes("118.90元"));
  }
});

test("after an hour a remembered SSO login restores the shop in the widget without a prompt", async () => {
  const p = phone();
  await p.render({ app: true, choices: [1] });
  p.now += 3600001;
  p.loggedIn = false;
  p.remembered = true;
  p.balance = "8.07";
  const result = await p.render();
  assert.deepEqual(result.requested, [shop, sso, plans]);
  assert.ok(result.labels.includes("8.07元"));
  assert.ok(result.labels.includes("40GB/120.5GB"));
  assert.equal(p.presentations, 1);
});

test("a transient logged-out placeholder during a tap does not start login", async () => {
  const p = phone();
  p.loginPlaceholderMs = 1800;
  const result = await p.render({ app: true, tap: true });
  assert.deepEqual(result.requested, [plans, shop]);
  assert.ok(result.labels.includes("118.90元"));
  assert.equal(p.presentations, 0);
});

test("custom interval drives the next refresh and cancelled settings do not query", async () => {
  const p = phone();
  const { widget } = await p.render({ app: true, choices: [2, 0], interval: "45" });
  assert.equal(widget.refreshAfterDate.getTime(), p.now + 45 * 60000);
  p.now += 10 * 60000;
  assert.deepEqual((await p.render()).requested, []);
  assert.deepEqual((await p.render({ app: true, choices: [-1] })).requested, []);
});

test("partial recovery after an unreadable login cannot combine readings from two numbers", async () => {
  const p = phone();
  await p.render({ app: true, choices: [0] });
  p.tables = [];
  p.balance = null;
  const failed = await p.render({ app: true, choices: [1] });
  assert.ok(failed.labels.includes("118.90元"));
  p.balance = "2.00";
  const recovered = await p.render();
  assert.deepEqual(recovered.labels.slice(0, 5), ["2.00元", "流量", "0MB/0MB", "通话", "0分钟/0分钟"]);
});

test("first desktop render needs no WebView, partial data is cached without recording placeholder quotas", async () => {
  const p = phone();
  const first = await p.render();
  assert.deepEqual(first.requested, []);
  assert.deepEqual(first.labels.slice(0, 5), ["—", "流量", "0MB/0MB", "通话", "0分钟/0分钟"]);
  p.tables = [];
  const partial = await p.render({ app: true, choices: [0] });
  assert.equal(partial.labels.at(-1), "通话未更新");
  const cached = await p.render();
  assert.deepEqual(cached.requested, []);
  assert.deepEqual(cached.labels, partial.labels);
  const saved = JSON.parse([...p.files.values()][0]);
  assert.equal(saved.remainingKB, undefined);
  assert.equal(saved.voice, undefined);
});

test("missing flow without a previous reading silently displays zero in the app and cached widget", async () => {
  const p = phone();
  p.tables = [meal("基础套餐", [["移动数据流量", "1GB", "0KB"], ["国内通话", "100分钟", "98分钟"]])];
  const fresh = await p.render({ app: true, choices: [0] });
  assert.deepEqual(fresh.labels.slice(0, 6), ["118.90元", "流量", "0MB/0MB", "通话", "2分钟/100分钟", "时间"]);
  assert.equal(fresh.labels.length, 7);
  const cached = await p.render();
  assert.deepEqual(cached.requested, []);
  assert.deepEqual(cached.labels, fresh.labels);
});

test("only directed data in parsed rows produces confirmed zero general data and zero voice", async () => {
  const p = phone();
  p.tables = [meal("视频定向流量包", [["国内流量", "30GB", "10GB"]])];
  const result = await p.render({ app: true, choices: [0] });
  assert.deepEqual(result.labels.slice(0, 5), ["118.90元", "流量", "0MB/0MB", "通话", "0分钟/0分钟"]);
  assert.equal(result.labels.length, 7);
  assert.equal(JSON.parse([...p.files.values()][0]).complete, true);
});

test("hourly refresh waits for actual readings after both pages display placeholders", async () => {
  const p = phone();
  await p.render({ app: true, choices: [0] });
  p.now += 3600001;
  p.dataDelay = 2700;
  p.balance = "98.06";
  p.tables = [meal("国内通用流量", [["国内流量", "5GB", "2GB"]])];
  const result = await p.render();
  assert.ok(result.labels.includes("98.06元") && result.labels.includes("3GB/5GB"));
  assert.deepEqual(result.requested, [shop, plans]);
  assert.equal(p.presentations, 0);
});

test("a stuck desktop navigation yields to one overall deadline and preserves successful readings", async () => {
  const p = phone();
  const initial = await p.render({ app: true, choices: [0] });
  p.now += 3600001;
  p.hang = "both";
  const before = p.now;
  const failed = await p.render();
  assert.deepEqual(failed.requested, [shop, plans]);
  assert.equal(p.now - before, 8000);
  assert.match(p.keychain.get("china-mobile.last-web-query.后台"), /余额页超时 → 套餐页超时/);
  assert.deepEqual(failed.labels, [...initial.labels, "网厅加载超时 · 点此重试"]);
  p.hang = plans;
  p.balance = "2.55";
  const partial = await p.render();
  assert.ok(partial.labels.includes("2.55元"));
  assert.ok(partial.labels.includes("40GB/120.5GB"));
  p.now += 3600001;
  p.hang = shop;
  p.tables = [meal("国内通用流量", [["国内流量", "2GB", "1GB"]])];
  const plansOnly = await p.render();
  assert.ok(plansOnly.labels.includes("1GB/2GB"));
  assert.ok(plansOnly.labels.includes("2.55元"));
});
