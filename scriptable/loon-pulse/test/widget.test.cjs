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
  const record = { stats, path: { label: "全局直连" }, mode: "direct", flags: [true, false, null] };
  assert.equal(model(record, "").share, null);
  assert.equal(model(record, "").month, "0 B");
  assert.equal(size(1024 ** 2), "1 MB");
  assert.match(model(record, "离线").period, /缓存/);
  assert.equal(model({}, "设置").online, false);
});
