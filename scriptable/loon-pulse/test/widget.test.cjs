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
  "\nreturn { accumulate, model, decode, route, latency, size, monthlySize };"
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
  assert.match(model(record, "离线").time, /缓存/);
  assert.equal(model({}, "设置").online, false);
});

const environment = require("./native.cjs");
const flatten = node => [node, ...(node.children || []).flatMap(flatten)];
function renderAPI(width, mock) {
  const env = environment(width);
  const main = source.slice(0,source.lastIndexOf("await main();"));
  return new AsyncFunction(...Object.keys(env), "mock", main +
    "\nconnection=()=>mock; return {widget,collect,model,releaseVersion};")(...Object.values(env), mock);
}

test("本月直连、代理分别使用 MB 或 GB", async () => {
  const { monthlySize } = await api;
  const mb = 1024 ** 2;
  assert.equal(monthlySize(0), "0MB");
  assert.equal(monthlySize(32), "<0.1MB");
  assert.equal(monthlySize(24.6 * mb), "24.6MB");
  assert.equal(monthlySize(437 * mb), "437MB");
  assert.equal(monthlySize(1024 * mb), "1GB");
  assert.equal(monthlySize(1536 * mb), "1.5GB");
  assert.equal(monthlySize(undefined), "—");
});

test("所有用量和占比仅使用月累计，重新连接后仍保留前次用量", async () => {
  const { model } = await api;
  const now = new Date(), from = new Date(now.getFullYear(), now.getMonth(), 1).getTime();
  const mb=1024**2;
  const stats = {from,at:+now,md:3*1024*mb,mp:1024*mb,a:1536*mb,b:24.6*mb};
  const d = model({stats,path:{label:"示例"},mode:"rule"},"");
  assert.equal(d.usage,"本月已用");
  assert.equal(d.share,.75);
  assert.equal(d.month,"4 GB");
  assert.equal(d.md,"3GB");
  assert.equal(d.mp,"1GB");
  assert.ok(!("sd" in d) && !("sp" in d));
  const cached = model({stats:{...stats,at:from-1,from:from-5000},path:{label:"测试"}},"离线");
  assert.equal(cached.usage, (new Date(from-1).getMonth()+1)+"月已用");
  assert.match(cached.time,/缓存/);
});

test("三种桌面尺寸使用原生文字，只有半圆是图像", async () => {
  const calls = [];
  const mock = {
    init:async()=>{},
    async call(name) {
      calls.push(name);
      if (name === "status") return {flowMode:"rule",startedAt:Date.now(),traffic:{directBytes:2000,proxyBytes:1000}};
      if (name === "rule_match") return {policy:"A"};
      if (name === "policy_list") return {items:[{name:"A",selected:"超长节点名称测试".repeat(4)+"39"}]};
      if (name === "benchmark_node") return {result:"87 ms"};
      throw Error(name);
    }
  };
  const normal = await renderAPI(390,mock);
  const d = normal.model(await normal.collect(false),"");
  assert.deepEqual(calls,["status","rule_match","policy_list","benchmark_node"]);
  assert.equal(d.latency,"87 ms");
  assert.match(normal.releaseVersion,/^\d{14}$/);
  for (const width of [375,390]) {
    const {widget,releaseVersion} = await renderAPI(width);
    for (const family of ["small","medium","large"]) {
      const tree = widget({...d,month:"22.2 GB",md:"20.6GB",mp:"1.6GB",share:20.6/22.2},family);
      const nodes = flatten(tree);
      const text = nodes.filter(n=>n.font);
      const labels = text.map(n=>n.value);
      assert.equal(labels.filter(s=>s==="Loon").length,1);
      assert.ok(labels.includes(d.mode));
      assert.ok(labels.includes("ver: "+releaseVersion));
      assert.ok(labels.includes("22.2 GB") && labels.includes(d.latency));
      assert.equal(labels.filter(s=>s==="直连").length,1);
      assert.equal(labels.filter(s=>s==="代理").length,1);
      assert.equal(labels.filter(s=>s==="20.6GB").length,1);
      assert.equal(labels.filter(s=>s==="1.6GB").length,1);
      assert.doesNotMatch(labels.join(" "),/本次|连接用量/);
      if (family==="small") {
        const index=tree.children.findIndex(n=>n.value?.endsWith("…39"));
        assert.ok(index>0);
        assert.equal(tree.children[index-1].gap,null);
        assert.equal(tree.children[index+1].gap,null);
        const slash = labels.indexOf("/");
        assert.deepEqual(labels.slice(slash-1,slash+2),["20.6GB","/","1.6GB"]);
        assert.equal(text[slash-1].textColor.hex,"#46EAFC");
        assert.equal(text[slash+1].textColor.hex,"#F39AFF");
      }
      assert.ok(labels.some(s=>s.endsWith("…39")));
      assert.match(labels.join(" "),/本月已用/);
      assert.doesNotMatch(labels.join(" "),/起|本次连接|462 ?MB/);
      assert.doesNotMatch(labels.join(" "),/LOON_|脚本|复写|MITM/);
      assert.ok(text.every(t=>t.lineLimit===1 && t.font.weight>=600));
      assert.equal(tree.backgroundImage,undefined);
      if (family==="small") {
        const bar=nodes.find(n=>n.size?.height===5);
        const stops=bar.backgroundGradient.locations;
        assert.ok(Math.abs((stops[1]+stops[2])/2-20.6/22.2)<.0001);
      } else {
        const arc=nodes.find(n=>n.backgroundImage).backgroundImage;
        assert.equal(arc.segments.length,2);
        assert.equal(arc.size.width,2*arc.size.height);
      }
    }
  }
});

test("首次配置、零流量、全代理和全直连均保留文字", async () => {
  const {widget,model} = await renderAPI(390);
  for(const family of ["small","medium","large"]) {
    for(const share of [null,0,1]){
      const tree=widget({...model({},"设置"),share},family);
      assert.ok(flatten(tree).some(n=>n.value==="Loon"));
      assert.ok(flatten(tree).some(n=>n.value==="点按配置 Loon MCP"));
    }
  }
});
