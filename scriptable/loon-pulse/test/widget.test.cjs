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
    close:async()=>{},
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
      const next=Date.now()+1800000;
      const tree = widget({...d,month:"22.2 GB",md:"20.6GB",mp:"1.6GB",share:20.6/22.2},family,next);
      assert.equal(+tree.refreshAfterDate,next);
      assert.equal(tree.backgroundColor.hex,"#FFFFFF");
      assert.equal(tree.backgroundGradient,undefined);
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
      const nodeRow=nodes.find(n=>n.children?.some(c=>c.value==="39"));
      assert.equal(nodeRow.axis,"row");
      assert.equal(nodeRow.spacing,0);
      const parts=nodeRow.children.filter(n=>n.font);
      assert.deepEqual(parts.map(n=>n.value),[d.node.slice(0,-2),"39"]);
      assert.equal(parts[1].minimumScaleFactor,1);
      assert.equal(nodeRow.children.filter(n=>n.gap===null).length,family==="large"?2:0);
      if (family==="small") {
        const index=tree.children.indexOf(nodeRow);
        assert.ok(index>0);
        assert.equal(tree.children[index-1].gap,null);
        assert.equal(tree.children[index+1].gap,null);
        const slash = labels.indexOf("/");
        assert.deepEqual(labels.slice(slash-1,slash+2),["20.6GB","/","1.6GB"]);
        assert.equal(text[slash-1].textColor.hex,"#00758B");
        assert.equal(text[slash+1].textColor.hex,"#8839AB");
      }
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

test("不同宽度下将完整节点名交给系统单行排版，保留旗帜、空格和线路编号", async () => {
  for(const width of [320,375,390,430]) {
    const {widget,model}=await renderAPI(width);
    for(const node of ["🇸🇬 新加坡 IEPL 高速专线 Premium 008","🇭🇰 Hong Kong 低延迟专线".repeat(3),"专线 2","12345"]) {
      for(const family of ["small","medium","large"]) {
        const tree=widget({...model({},"设置"),node},family,Date.now());
        const line=flatten(tree).find(n=>n.children?.some(t=>t.value && node.startsWith(t.value)));
        const parts=line.children.filter(n=>n.font);
        assert.equal(parts.map(t=>t.value).join(""),node);
        assert.ok(parts.every(t=>t.lineLimit===1));
        if(node.endsWith("008")) assert.equal(parts.at(-1).value," 008");
      }
    }
  }
});

test("首次配置、零流量、全代理和全直连均保留文字", async () => {
  const {widget,model} = await renderAPI(390);
  for(const family of ["small","medium","large"]) {
    for(const share of [null,0,1]){
      const tree=widget({...model({},"设置"),share},family,Date.now()+1800000);
      assert.ok(flatten(tree).some(n=>n.value==="Loon"));
      assert.ok(flatten(tree).some(n=>n.value==="点按配置 Loon MCP"));
    }
  }
});

// 每次运行都重新装载脚本，仅保留各尺寸共享的本地文件和钥匙串。
function device() {
  const keys=new Map([["LoonPulse.v1.token","test"]]);
  const state={now:Date.now(),keys,requests:[],node:"A",session:true};
  const env=environment();
  env.Date=class extends Date {static now(){return state.now;}};
  env.FileManager.local=()=>({
    libraryDirectory:()=>"",joinPath:()=>"cache",
    readString:()=>state.cache,writeString:(_,data)=>{state.cache=data;}
  });
  env.Keychain={contains:k=>keys.has(k),get:k=>keys.get(k),set:(k,v)=>keys.set(k,v),remove:k=>keys.delete(k)};
  env.Alert=class {
    addTextField(){return {setNumberPadKeyboard(){}};}
    addSecureTextField(){} addAction(){} addCancelAction(){}
    async presentAlert(){return 0;}
    textFieldValue(i){return ["9270","","",state.input][i];}
  };
  env.Request=class {
    constructor(url){this.url=url;}
    async load(){
      state.requests.push(this);
      if(state.closeFails)throw Error("timeout");
    }
    async loadString(){
      state.requests.push(this);
      const {method,id,params}=JSON.parse(this.body);
      this.rpc=params.name||method;
      this.response={statusCode:state.fail===this.rpc ? 401 : 200,headers:{}};
      if(method==="initialize"){
        if(state.session)this.response.headers["mcp-session-id"]="s1";
        return JSON.stringify({id,result:{protocolVersion:"2025-03-26"}});
      }
      if(method==="notifications/initialized")return "";
      const content={
        loon_status:{flowMode:"proxy",globalPolicy:state.node,startedAt:state.now-1000,
          traffic:{directBytes:12,proxyBytes:1}},
        loon_policy_list:{items:[]},loon_benchmark_node:{latencyMs:25}
      };
      return JSON.stringify({id,result:{structuredContent:content[this.rpc]}});
    }
  };
  const load=new AsyncFunction(...Object.keys(env),source.slice(0,source.lastIndexOf("await main();"))+
    "\nreturn {refresh,setup};");
  state.run=async(manual=false,force=false)=>(await load(...Object.values(env))).refresh(manual,force);
  state.setup=async input=>{
    state.input=input;
    return (await load(...Object.values(env))).setup();
  };
  return state;
}

test("默认半小时共享一次采集，提前唤醒不推迟刷新，旧缓存仍可用",async()=>{
  const d=device(),due=d.now+30*60000;
  const first=await d.run();
  assert.equal(first.nextRefresh,due);
  assert.equal(first.record.test.ms,25);
  delete first.record.attemptAt;
  d.cache=JSON.stringify(first.record);
  d.requests=[];
  d.now=due-1;
  assert.equal((await d.run()).nextRefresh,due);
  assert.equal(d.requests.length,0);
  d.now=due;
  await d.run();
  assert.ok(d.requests.some(r=>r.rpc==="loon_status"));
  const tests=()=>d.requests.filter(r=>r.rpc==="loon_benchmark_node").length;
  assert.equal(tests(),0);
  d.now+=30*60000;
  await d.run();
  assert.equal(tests(),1);
  d.now++;
  await d.run(true,true);
  assert.equal(tests(),2);
  d.node="B";
  await d.run(true);
  assert.equal(tests(),3);
});

test("自定义间隔校验、保存和恢复默认，手动刷新跳过等待",async()=>{
  const d=device();
  assert.equal(await d.setup("45"),true);
  for(const value of ["4","1441","5.5","30m"])assert.equal(await d.setup(value),false);
  assert.equal((await d.run()).nextRefresh,d.now+45*60000);
  d.now+=30*60000;
  d.requests=[];
  await d.run();
  assert.equal(d.requests.length,0);
  assert.equal((await d.run(true)).nextRefresh,d.now+45*60000);
  assert.ok(d.requests.length>0);
  assert.equal(await d.setup(""),true);
  assert.equal((await d.run()).nextRefresh,d.now+30*60000);
});

test("多个尺寸在同轮采集中启动时只初始化一次",async()=>{
  const d=device();
  const [first,second]=await Promise.all([d.run(),d.run()]);
  assert.equal(first.nextRefresh,second.nextRefresh);
  assert.equal(d.requests.filter(r=>r.rpc==="initialize").length,1);
  assert.equal((await d.run()).record.test.ms,25);
});

test("鉴权失败保留上次读数与错误状态，无缓存时也不频繁重试",async()=>{
  for(const empty of [true,false]){
    const d=device();
    if(!empty)await d.run();
    d.fail="loon_status";
    const failed=await d.run(true);
    assert.equal(failed.issue,"鉴权");
    d.now+=5*60000;
    d.requests=[];
    const again=await d.run();
    assert.equal(again.issue,"鉴权");
    assert.equal(again.record.stats?.md,empty?undefined:12);
    assert.equal(again.nextRefresh,failed.nextRefresh);
    assert.equal(d.requests.length,0);
    d.fail=null;
    d.now=failed.nextRefresh;
    assert.equal((await d.run()).issue,undefined);
    assert.ok(d.requests.length>0);
  }
});

test("仅结束服务端分配的会话，采集或清理失败时保留原结果",async()=>{
  for(const fail of [null,"notifications/initialized","loon_status"]){
    const d=device();
    d.fail=fail;
    d.closeFails=true;
    const result=await d.run();
    assert.equal(result.issue,fail?"鉴权":undefined);
    const end=d.requests.at(-1);
    assert.equal(end.method,"DELETE");
    assert.equal(end.url,"http://127.0.0.1:9270/mcp");
    assert.equal(end.headers.Authorization,"Bearer test");
    assert.equal(end.headers["Mcp-Session-Id"],"s1");
    assert.equal(end.headers["MCP-Protocol-Version"],"2025-03-26");
    assert.equal(end.headers.Connection,"close");
    assert.equal(end.onRedirect(),null);
    assert.equal(end.body,undefined);
  }
  const d=device();
  d.session=false;
  assert.equal((await d.run()).record.test.ms,25);
  assert.ok(d.requests.every(r=>r.method==="POST"&&r.headers.Connection==="close"));
});
