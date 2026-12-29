const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const read = name => fs.readFileSync(path.join(__dirname, "..", name), "utf8");
const source = read("LoonPulse.js").replace(/\r\n/g, "\n");
const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;

// 仅装载脚本函数，测试不会调用 Scriptable 的桌面入口或真实网络。
const api = new AsyncFunction("FileManager", "config",
  source.slice(0, source.lastIndexOf("await main();")) +
  "\nreturn { accumulate, model, decode, route, latency, size };"
)({ local: () => ({ libraryDirectory: () => "", joinPath: () => "cache" }) }, {});

test("安装包与源码一致", () => {
  new AsyncFunction(source);
  const pkg = JSON.parse(read("LoonPulse.scriptable"));
  assert.equal(pkg.script.replace(/\r\n/g, "\n"), source);
  assert.equal(pkg.always_run_in_app, false);
});

test("同一会话不重复计数，重连后累加，跨月重新建立基线", async () => {
  const { accumulate } = await api;
  const jan = new Date(2026, 0, 31).getTime();
  const feb = new Date(2026, 1, 1).getTime();
  const sample = (startedAt, directBytes, proxyBytes) => ({
    startedAt, traffic: { directBytes, proxyBytes }
  });
  let t = accumulate(null, sample(jan, 20, 2), jan + 10);
  t = accumulate(t, sample(jan, 22, 3), jan + 20);
  assert.deepEqual([t.md, t.mp], [22, 3]);
  t = accumulate(t, sample(jan + 30, 6, 10), jan + 40);
  assert.deepEqual([t.md, t.mp], [28, 13]);
  t = accumulate(t, sample(jan + 30, 7, 11), feb);
  assert.deepEqual([t.md, t.mp], [0, 0]);
  t = accumulate(t, sample(jan + 30, 16, 18), feb + 20);
  assert.deepEqual([t.md, t.mp], [9, 7]);
});

test("解析 MCP 的 JSON 和事件流响应，拒绝错误结果", async () => {
  const { decode } = await api;
  const msg = JSON.stringify({ id: 2, result: { ok: true } });
  assert.equal(decode(msg, 2).ok, true);
  assert.equal(decode("event: message\r\ndata: " + msg + "\r\n\r\n", 2).ok, true);
  assert.throws(() => decode(msg, 3), /RPC/);
  assert.throws(() => decode('{"id":2,"result":{"isError":true}}', 2), /RPC/);
});

test("自动分流解析嵌套组，直连和测速失败不伪造延迟", async () => {
  const { route, latency } = await api;
  const calls = [];
  async function call(name) {
    calls.push(name);
    if (name === "rule_match") return { policy: "A" };
    return { items: [{ name: "A", selected: "B" }, { name: "B", selected: "test" }] };
  }
  assert.equal((await route({ flowMode: "rule" }, call)).node, "test");
  assert.equal((await route({ flowMode: "direct" }, call)).node, undefined);
  assert.deepEqual(calls, ["rule_match", "policy_list"]);
  assert.equal(latency({ results: { test: "97ms, 103ms" } }, "test"), 103);
  assert.equal(latency({ result: "failed" }, "test"), null);
});

test("零流量和离线缓存有明确标识", async () => {
  const { model, accumulate, size } = await api;
  const now = Date.now();
  const stats = accumulate(null, { startedAt: now, traffic: { directBytes: 0, proxyBytes: 0 } }, now);
  const record = { stats, path: { label: "全局直连" }, mode: "direct" };
  assert.equal(model(record, "").share, null);
  assert.equal(model(record, "").month, "0 B");
  assert.equal(size(1024 ** 2), "1 MB");
  assert.match(model(record, "离线").period, /缓存/);
  assert.equal(model({}, "设置").online, false);
});

test("三个尺寸独立绘制，显示发布版本，不请求旧开关", async () => {
  const calls = [];
  const main = source.slice(0, source.lastIndexOf("await main();"));
  const build = new AsyncFunction("FileManager", "config", "Keychain", "mock",
    main + "\nconnection = () => mock; return { collect, paint, model, familyFor, releaseVersion, smallLabels };");
  const mock = {
    init: async () => {},
    async call(name) {
      calls.push(name);
      if (name === "status") return {
        flowMode: "rule", startedAt: Date.now(),
        traffic: { directBytes: 2000, proxyBytes: 1000 }
      };
      if (name === "rule_match") return { policy: "A" };
      if (name === "policy_list") return { items: [{ name: "A", selected: "超长节点名称测试".repeat(4) + "39" }] };
      if (name === "benchmark_node") return { result: "87 ms" };
      throw Error(name);
    }
  };
  const fm = { local: () => ({ libraryDirectory: () => "", joinPath: () => "cache", writeString() {} }) };
  const functions = await build(fm, {}, {contains: () => false}, mock);
  const d = functions.model(await functions.collect(false), "");
  assert.deepEqual(calls, ["status", "rule_match", "policy_list", "benchmark_node"]);
  assert.equal(d.latency, "87 ms");
  assert.match(functions.releaseVersion, /^\d{14}$/);
  const render = new Function("document", "return (" + functions.paint.toString() + ")");
  for (const [family,w,h] of [["small",158,158],["medium",338,158],["large",338,354]]) {
    const labels = [], points = new Map(), bars = [];
    const ctx = new Proxy({
      fillRect: (x,y,width,height) => { if (height===6) bars.push({ x,y,width }); },
      createLinearGradient: () => ({ addColorStop() {} }),
      measureText: s => ({ width: Array.from(s).length * 12 }),
      fillText: (s,x,y) => {
        labels.push(s);
        points.set(s,{x,y});
        assert.ok(x > 0 && x < w && y > 0 && y < h, s);
      }
    }, { get: (obj,key) => obj[key] ?? (() => {}) });
    const canvas = { getContext: () => ctx, toDataURL: () => "data:image/png;base64,test" };
    const paint = render({ createElement: () => canvas });
    const data = family === "small" ? { ...d, compact: functions.smallLabels(d), session: "402 MB" } : d;
    paint(data, functions.familyFor(family), functions.releaseVersion);
    if (family === "small") {
      assert.equal(points.get(data.month).x, points.get(data.session).x);
      assert.equal(points.get("本月").x, points.get("本次").x);
      assert.ok(points.get(data.month).y < bars[0].y && bars[0].y < points.get(data.session).y);
      assert.ok(Math.abs(bars[0].width / (bars[0].width + bars[1].width) - data.share) < 1e-6);
      const offline = functions.smallLabels({ ...d, online:false, status:"离线", period:"12 月流量 · 缓存", time:"12/29 21:00" });
      assert.deepEqual(offline,{title:"离线",period:"12月",time:"12/29"});
    }
    assert.deepEqual([canvas.width,canvas.height],[3*w,3*h]);
    assert.ok(labels.includes("ver: " + functions.releaseVersion));
    assert.ok(labels.includes(d.month) && labels.includes(d.latency));
    assert.ok(labels.some(s => s.endsWith("…39")));
    assert.doesNotMatch(labels.join(" "), /LOON_|脚本|复写|MITM/);
  }
});

test("无 WebView 时各尺寸的备用布局保留版本和关键数据", async () => {
  const api = new AsyncFunction("FileManager","config","Font","Color",
    source.slice(0,source.lastIndexOf("await main();")) + "\nreturn {fallback,model,releaseVersion};");
  const { fallback,model,releaseVersion } = await api(
    {local: () => ({ libraryDirectory: () => "",joinPath: () => "" })}, {},
    {semiboldSystemFont: n => n}, class Color {});
  for (const family of ["small","medium","large"]) {
    const labels = [];
    const w = { setPadding() {},centerAlignContent() {},addSpacer() {},addStack: () => w,addText(s) {labels.push(s);return {};} };
    fallback(w,model({},"设置"),family);
    assert.equal(labels.at(-1),"ver: "+releaseVersion);
    assert.ok(labels.includes("点按配置 Loon MCP"));
    assert.doesNotMatch(labels.join(" "),/LOON_|脚本|复写|MITM/);
  }
});
