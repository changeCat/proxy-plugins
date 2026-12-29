// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: teal; icon-glyph: tachometer-alt;
// Loon Pulse · iOS 小号、中号和大号组件
// 在 Scriptable 中首次运行，输入本机 Loon MCP 端口和令牌。
// 点击组件进入菜单，查看最新数据、重新测速或打开 Loon。
// 仅连接 IPv4 回环地址，令牌单独存放在 Keychain。不会改写 Loon 设置。
const releaseVersion = "20261229180920"; // 由 stamp-version.cjs 发布时更新
const KEY = "LoonPulse.v1.";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.libraryDirectory(), KEY + "stats.json");
const inApp = config.runsInApp && !config.runsInWidget;
const read = k => Keychain.contains(KEY+k) ? Keychain.get(KEY+k) : "";
const pad = n => ("0"+n).slice(-2);
const clock = t => pad(new Date(t).getHours())+":"+pad(new Date(t).getMinutes());
function cached() {
  try { return JSON.parse(fm.readString(cachePath)) || {}; } catch (_) { return {}; }
}
function size(bytes,compact=false) {
  if(!Number.isFinite(bytes))return "—";
  let n=bytes,i=0;
  while(n>=1024 && i<5){i++;n/=1024;}
  const unit=(compact?["B","K","M","G","T","P"]:["B","KB","MB","GB","TB","PB"])[i];
  return Number(n.toFixed(i===0||n>=100?0:1))+(compact?"":" ")+unit;
}
// 按隧道启动时间区分会话。跨月仍在线时，以新月第一笔读数建立基线。
function accumulate(last,s,now) {
  const date=new Date(now), start=Number(s.startedAt);
  const month=new Date(date.getFullYear(),date.getMonth(),1).getTime();
  const a=s.traffic.directBytes,b=s.traffic.proxyBytes;
  if(![a,b,start].every(x=>Number.isFinite(x)&&x>=0)||!start)throw Error("DATA");
  const same=last && last.month===month;
  const hist=same?last:{md:0,mp:0,from:start>=month?Math.min(start,now):now};
  const delta=(v,prev)=>same && hist.start===start ? Math.max(0,v-prev) : (start>=month?v:0);
  const md=hist.md+delta(a,hist.a),mp=hist.mp+delta(b,hist.b);
  return {month,from:hist.from,start,a,b,md,mp,at:now};
}
function decode(text,id) {
  const raw=text.trim();
  let list;
  if(raw.startsWith("{")||raw.startsWith("[")) list=[JSON.parse(raw)];
  else list=raw.split(/\r?\n\r?\n/).map(block=>{
    const data=block.split(/\r?\n/).filter(x=>x.startsWith("data:")).map(x=>x.slice(5)).join("\n");
    try{return JSON.parse(data);}catch(_){return null;}
  });
  const item=list.flat().find(x=>x&&x.id===id);
  if(!item||item.error||!item.result||item.result.isError)throw Error("RPC");
  return item.result;
}
function connection(token,port) {
  if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535)throw Error("PORT");
  let seq=0, session="", version="2025-06-18";
  async function post(method,params,limit=4,notify=false) {
    const req=new Request("http://127.0.0.1:"+Number(port)+"/mcp");
    req.method="POST"; req.timeoutInterval=limit;
    req.onRedirect=()=>null;
    const headers={"Content-Type":"application/json",Accept:"application/json, text/event-stream",Authorization:"Bearer "+token};
    if(session) headers["Mcp-Session-Id"]=session;
    if(method!=="initialize")headers["MCP-Protocol-Version"]=version;
    req.headers=headers;
    const body={jsonrpc:"2.0",method,params};
    if(!notify)body.id=++seq;
    req.body=JSON.stringify(body);
    const text=await req.loadString();
    const status=req.response.statusCode;
    if(status===401||status===403)throw Error("AUTH");
    if(status<200||status>=300)throw Error("HTTP "+status);
    if(notify)return;
    if(method==="initialize"){
      const h=req.response.headers||{};
      const k=Object.keys(h).find(x=>x.toLowerCase()==="mcp-session-id");
      if(k)session=h[k];
    }
    return decode(text,body.id);
  }
  async function call(name,args={},seconds=4) {
    const result=await post("tools/call",{name:"loon_"+name,arguments:args},seconds);
    if(result.structuredContent)return result.structuredContent;
    return JSON.parse(result.content.find(x=>x.type==="text").text);
  }
  async function init(){
    const r=await post("initialize",{protocolVersion:version,capabilities:{},clientInfo:{name:"LoonPulse",version:"1.0.0"}});
    version=r.protocolVersion||version;
    await post("notifications/initialized",{},4,true);
  }
  return {init,call};
}
async function optional(p) {try{return await p;}catch(_){return null;}}
async function route(s,call,group) {
  if(s.flowMode==="direct")return {label:"全局直连"};
  let name=s.flowMode==="proxy" ? (s.globalPolicy||s.policy) : group;
  if(!name && s.flowMode==="rule") {
    // 仅读取模拟匹配结果，不访问该网站。
    const hit=await optional(call("rule_match",{host:"www.google.com",port:443,protocol:"https"}));
    name=hit && hit.policy;
  }
  if(typeof name!=="string"||!name)return {label:"策略未解析"};
  const groups=new Map();
  let offset=0;
  for(let i=0;i<6;i++){
    const page=await optional(call("policy_list",{offset,limit:100}));
    if(!page||!page.items)return {label:name};
    page.items.forEach(x=>groups.set(x.name,x.selected));
    if(!page.hasMore)break;
    if(!page.nextOffset||i===5)return {label:name};
    offset=page.nextOffset;
  }
  const seen=new Set();
  while(groups.has(name)){
    if(!groups.get(name)||seen.has(name))return {label:name};
    seen.add(name); name=groups.get(name);
  }
  if(/^(DIRECT|REJECT|PROXY|REJECT-DROP)$/i.test(name))return {label:name};
  return {label:name,node:name};
}
function latency(r,node) {
  if(!r||r.result==="failed")return null;
  const sample=r.results && r.results[node];
  for(const v of [r.latencyMs,r.delayMs,r.latency,sample,r.result]) {
    if(typeof v==="number"&&v>=0&&Number.isFinite(v))return Math.round(v);
    if(typeof v==="string"){
      const ms=v.match(/(\d+(?:\.\d+)?)\s*ms\b/ig)||v.match(/^\s*\d+(?:\.\d+)?\s*$/);
      if(ms)return Math.round(parseFloat(ms[ms.length-1]));
    }
  }
  return null;
}
async function collect(force) {
  const api=connection(read("token"),read("port")||"9270");
  await api.init();
  const call=api.call;
  const s=await call("status");
  const at=Date.now(),last=cached();
  const stats=accumulate(last.stats,s,at);
  const path=await route(s,call,read("group"));
  let test=last.test;
  if(!test||test.node!==path.node||at-test.at>3600000)test=null;
  if(path.node && (force||!test||at-test.at>=900000)) {
    const result=await optional(call("benchmark_node",{node:path.node},force?35:4));
    test={node:path.node,at,ms:latency(result,path.node)};
  }
  const record={stats,test,path,mode:s.flowMode};
  const newer=cached().stats;
  if(!newer||newer.at<=at)fm.writeString(cachePath,JSON.stringify(record));
  return record;
}
function model(record,issue) {
  const {stats:t,path,test,mode}=record;
  if(!t)return {node:issue==="设置"?"点按配置 Loon MCP":"点按检查 MCP 连接",mode:"等待连接",
    online:false,status:issue||"离线",month:"—",period:"本月流量",share:null,md:"—",mp:"—",
    sd:"—",sp:"—",session:"—",latency:"—",hint:"暂无数据",time:"未更新"};
  const total=t.md+t.mp;
  const date=new Date(t.from),day=date.getDate();
  let period="本月流量"+(day!==1?" · "+day+" 日起":"");
  const old=new Date(t.at),today=new Date();
  let when=clock(t.at);
  if(issue){
    period=(old.getMonth()+1)+" 月流量 · 缓存";
    if(old.toDateString()!==today.toDateString())when=(old.getMonth()+1)+"/"+old.getDate()+" "+when;
  }
  const valid=path.node&&test&&path.node===test.node;
  const ok=valid&&test.ms!=null;
  return {node:path.label,mode:({rule:"自动分流",direct:"全局直连",proxy:"全局代理"})[mode]||"未知模式",
    online:!issue,status:issue||"正常",month:size(total),period,share:total?t.md/total:null,
    md:size(t.md,true),mp:size(t.mp,true),sd:size(t.a,true),sp:size(t.b,true),session:size(t.a+t.b),
    latency:ok?test.ms+" ms":path.node?"未测得":"—",
    hint:ok?"当前节点 · "+clock(test.at):path.node?"点按重测":"无测速节点",time:when.length>5?when:(issue?"缓存 ":"更新 ")+when};
}

function smallLabels(d) {
  const cachedMonth=d.period.match(/^(\d+) 月流量/);
  return {
    title:d.online && d.mode!==d.node ? d.mode : d.status,
    period:cachedMonth ? cachedMonth[1]+"月" : "本月",
    time:d.time.replace(/^(更新|缓存) /,"").split(" ")[0]
  };
}

// 每个尺寸按桌面上的逻辑点排版，再以 3 倍分辨率绘制。
function paint(d, family, version) {
  const small = family === "small", large = family === "large";
  const W = small ? 158 : 338, H = large ? 354 : 158;
  const c = document.createElement("canvas");
  c.width = W * 3; c.height = H * 3;
  const g = c.getContext("2d"), pi = Math.PI;
  g.scale(3, 3);
  const cyan = "#38E4F8", pink = "#F197FF", ink = "#F1FBFF";
  const soft = "#BECDDF", muted = "#9FACBF", gold = "#FFCF65";
  const active = d.online ? "#52E7B8" : "#FFB970";
  const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  function fill(x,y,w,h,r,color,edge) {
    g.beginPath(); g.moveTo(x+r,y);
    g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r);
    g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r);
    g.closePath(); g.fillStyle=color; g.fill();
    if(edge){ g.lineWidth=0.85; g.strokeStyle=edge; g.stroke(); }
  }
  function gradient(x,y,x2,y2,colors) {
    const v = g.createLinearGradient(x,y,x2,y2);
    colors.forEach((col,i)=>v.addColorStop(i/(colors.length-1),col));
    return v;
  }
  function type(size,weight) {g.font=weight+" "+size+"px "+font;}
  function text(s,x,y,px,color=ink,weight=600,align="left",limit=W) {
    type(px,weight);
    const width=g.measureText(s).width;
    if(width>limit)type(Math.max(px*0.8,px*limit/width),weight);
    g.fillStyle=color; g.textBaseline="middle"; g.textAlign=align;
    g.fillText(s,x,y,limit);
  }
  // 保留线路末尾的编号。省略过长名称时不缩小字号。
  function node(x,y,px,limit,align) {
    let s=d.node.trim().replace(/\s+/g," ");
    type(px,600);
    if(g.measureText(s).width>limit){
      const parts=Array.from(s);
      const end=parts.slice(-2).join("");
      const tail=/\d/.test(end) ? end : "";
      if(tail)parts.splice(-2);
      while(parts.length && g.measureText(parts.join("")+"…"+tail).width>limit)parts.pop();
      s=parts.join("").trimEnd()+"…"+tail;
    }
    text(s,x,y,px,ink,600,align,limit);
  }
  function dot(x,y,r,color) {
    g.save(); g.shadowColor=color; g.shadowBlur=9;
    g.fillStyle=color; g.beginPath(); g.arc(x,y,r,0,pi*2); g.fill(); g.restore();
  }
  function status(x,y,px) {
    type(px,600);
    dot(x-g.measureText(d.status).width-9,y,3.7,active);
    text(d.status,x,y,px,active,600,"right");
  }
  function pill(x,y,px) {
    const w=px*4+19;
    fill(x,y-px*.82,w,px*1.64,px*.82,"#25232A","#AD8840");
    text(d.mode,x+w/2,y+0.3,px,gold,600,"center",w-12);
  }
  function gauge(x,y,r,stroke,numberSize,captionSize) {
    const start=pi, stop=2*pi;
    function arc(a,b,color) {
      if(b<=a)return;
      g.beginPath(); g.arc(x,y,r,a,b);
      g.strokeStyle=color; g.lineWidth=stroke; g.stroke();
    }
    arc(start,stop,"#233448");
    if(d.share!=null) {
      const mid=pi*(1+Math.min(1,Math.max(0,d.share)));
      arc(start,mid,gradient(x-r,y,x+r,y,["#009DBE","#18CFE6","#47E8F5"]));
      arc(mid,stop,gradient(x,y-r,x+r,y,["#AC72F9","#F08DF9"]));
    }
    const caption=large ? d.period : d.period.includes("缓存") ? d.period.split(" · ")[0] : "本月流量";
    text(caption,x,y-r*(large ? .54 : .57),captionSize,soft,500,"center",r*1.34);
    text(d.month,x,y-r*.19,numberSize,cyan,720,"center",r*1.50);
  }
  function key(x,y,label,value,color,px,limit) {
    dot(x,y,px*.24,color);
    text(label,x+px*.68,y,px,color,600);
    text(value,x+px*3.1,y,px,ink,650,"left",limit-px*3.1);
  }
  function footer() {
    const y=large?333:143, pad=small?15:18;
    const when=small ? d.compact.time : d.time;
    text(when,pad,y,small?9.5:11.5,muted,500);
    text("ver: "+version,W-pad,y,small?8.4:10,muted,500,"right",small?86:135);
  }
  g.fillStyle=gradient(0,0,W*.68,H,["#0B2637","#08111F","#090C19","#19132B"]);
  g.fillRect(0,0,W,H);
  if(small) {
    function bar(x,y,w) {
      fill(x,y,w,6,3,"#233448");
      if(d.share==null)return;
      const cut=w*Math.max(0,Math.min(1,d.share));
      g.save();g.clip();
      g.fillStyle=gradient(x,y,x+w,y,["#00A7CA","#42E9EF"]);
      g.fillRect(x,y,cut,6);
      g.fillStyle=pink;g.fillRect(x+cut,y,w-cut,6);
      if(cut>3&&cut<w-3){g.fillStyle="#0A1320";g.fillRect(x+cut-1,y,2,6);}
      g.restore();
    }
    dot(18,20,3.25,active);
    text(d.compact.title,27,20,12.5,active,600,"left",59);
    text(d.latency,143,20,13,ink,600,"right",55);
    node(15,42,13.5,128,"left");
    text(d.compact.period,15,77,13,soft,550,"left",31);
    text(d.month,143,75,28,cyan,700,"right",94);
    bar(15,94,128);
    text("本次",15,116,13,soft,550);
    text(d.session,143,116,16,ink,600,"right",92);
  } else if(!large) {
    gauge(85,88,64,11,29,13);
    key(38,102,"直连",d.md,cyan,13.5,115);
    key(38,123,"代理",d.mp,pink,13.5,115);
    fill(168,16,1,111,0,"#263648");
    pill(183,23,12.5); status(321,23,13);
    node(183,54,14.5,140,"left");
    text("延迟",183,86,14,soft,500);
    text(d.latency,321,86,19,cyan,700,"right",98);
    text("本次",183,115,14,soft,500);
    text(d.session,321,115,19,ink,700,"right",98);
  } else {
    pill(18,27,14.5); status(319,27,15.5);
    gauge(169,171,106,17,42,15);
    node(169,192,18,302,"center");
    key(30,223,"直连",d.md,cyan,16,132);
    key(199,223,"代理",d.mp,pink,16,126);
    const card=gradient(18,243,291,316,["#11293A","#131D32","#1D1933"]);
    for(const x of [15,174])fill(x,243,149,73,16,card,"#284057");
    text("节点延迟",27,258,13.5,soft,550);
    text(d.latency,27,281,24,cyan,700,"left",126);
    text(d.hint,27,303,11.5,soft,500,"left",126);
    text("本次流量",186,258,13.5,soft,550);
    text(d.session,186,281,24,cyan,700,"left",126);
    text("直连 "+d.sd,186,303,11.5,cyan,550,"left",59);
    text("代理 "+d.sp,251,303,11.5,pink,550,"left",60);
  }
  footer();
  return c.toDataURL("image/png").split(",")[1];
}


async function notice(title,message){
  const a=new Alert();a.title=title;a.message=message;a.addAction("好");await a.presentAlert();
}
async function setup(){
  const a=new Alert();
  a.title="连接本机 Loon";
  a.message="在 Loon 中启用 MCP，填写本机端口和访问令牌。分流模式默认模拟匹配 www.google.com，可选填策略组。修改设置时留空令牌可保留原值。";
  a.addTextField("端口",read("port")||"9270");
  a.addSecureTextField(read("token")?"已保存 · 留空沿用":"MCP 令牌","");
  a.addTextField("策略组名称（可选）",read("group"));
  a.addAction("保存并预览");a.addCancelAction("取消");
  if(await a.presentAlert()!==0)return false;
  const port=a.textFieldValue(0).trim();
  const token=a.textFieldValue(1).trim().replace(/^Bearer\s+/i,"")||read("token");
  const group=a.textFieldValue(2).trim();
  if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535||!token||/[\r\n]/.test(token)){
    await notice("未保存","请检查端口和令牌。");return false;
  }
  Keychain.set(KEY+"port",port);Keychain.set(KEY+"token",token);
  if(group)Keychain.set(KEY+"group",group);
  else if(Keychain.contains(KEY+"group"))Keychain.remove(KEY+"group");
  return true;
}
function familyFor(name) {
  return name==="small" || name==="medium" ? name : "large";
}
function fallback(w,d,family) {
  const small=family==="small",large=family==="large";
  const pad=small?13:16;
  w.setPadding(pad,pad,pad,pad);
  const add=(parent,s,n,c)=>{
    const t=parent.addText(s);
    t.font=Font.semiboldSystemFont(n); t.textColor=new Color(c);
    t.lineLimit=1;t.minimumScaleFactor=.85;
    return t;
  };
  const white="#EDF9FF",cyan="#38E4F8",gray="#BECDDF";
  if(small) {
    const pair=(left,right,px,color,labelColor=gray)=>{
      const row=w.addStack();
      row.centerAlignContent();
      add(row,left,12,labelColor);row.addSpacer();add(row,right,px,color);
    };
    const compact=smallLabels(d);
    pair(compact.title,d.latency,13,white,d.online?"#52E7B8":"#FFC576");
    w.addSpacer(4);
    add(w,d.node,13,white).minimumScaleFactor=1;
    w.addSpacer();
    pair(compact.period,d.month,23,cyan);
    w.addSpacer(5);
    pair("本次",d.session,15,white);
    w.addSpacer();
    const footer=w.addStack();
    add(footer,compact.time,9,gray);footer.addSpacer();add(footer,"ver: "+releaseVersion,8,gray);
    return;
  }
  add(w,d.mode+"  ·  "+d.status,15,d.online?"#52E7B8":"#FFC576");
  w.addSpacer();
  add(w,large?d.period:d.period.split(" · ")[0],13,gray);
  add(w,d.month,large?39:25,cyan);
  if(large)add(w,"直连 "+d.md+"    代理 "+d.mp,16,white);
  w.addSpacer();
  add(w,d.node,large?18:14,white).minimumScaleFactor=1;
  add(w,"延迟 "+d.latency+"  ·  本次 "+d.session,large?17:14,cyan);
  w.addSpacer();
  const foot=w.addStack();
  add(foot,d.time,10,gray);
  foot.addSpacer(); add(foot,"ver: "+releaseVersion,10,gray);
}
async function widget(d,family) {
  const w=new ListWidget();
  w.setPadding(0,0,0,0); w.backgroundColor=new Color("#08111F");
  w.url=URLScheme.forRunningScript();
  w.refreshAfterDate=new Date(Date.now()+(d.online?15:5)*60000);
  try {
    const web=new WebView();
    await web.loadHTML('<!doctype html><meta charset="utf-8">');
    const data=family==="small" ? {...d,compact:smallLabels(d)} : d;
    const params=JSON.stringify([data,family,releaseVersion]).replace(/\u2028|\u2029/g," ");
    const png=await web.evaluateJavaScript("("+paint.toString()+")(..."+params+")",false);
    const img=Image.fromData(Data.fromBase64String(png));
    if(!img)throw Error("PNG");
    w.backgroundImage=img;
  } catch (_) {
    fallback(w,d,family);
    return w;
  }
  w.addSpacer();
  if(family!=="small" && d.status!=="设置"){
    const row=w.addStack();
    row.size=new Size(0,family==="large"?32:25); row.url="loon://";
    row.addSpacer(); const t=row.addText("ver: "+releaseVersion);
    t.textOpacity=0; t.font=Font.systemFont(9); row.addSpacer();
  }
  return w;
}


async function main(){
  let force=false, family=familyFor(config.widgetFamily);
  if(inApp){
    if(!read("token")){
      if(!await setup())return;
    }else{
      const a=new Alert();a.title="Loon Pulse";
      a.message="本月流量按本机采样累计，可能漏计两次刷新间已结束的会话。节点来自全局策略或分流匹配结果。";
      for(const item of ["刷新并预览","重新测速并预览","连接与策略组","打开 Loon","预览小号","预览中号","预览大号"])a.addAction(item);
      a.addCancelAction("取消");
      const choice=await a.presentSheet();
      if(choice<0)return;
      if(choice===3){Safari.open("loon://");return;}
      if(choice===2&&!await setup())return;
      if(choice>=4)family=["small","medium","large"][choice-4];
      force=choice===1;
    }
  }
  let record={},issue="";
  if(!read("token"))issue="设置";
  else {
    try { record=await collect(force); }
    catch(e) {
      record=cached();
      issue=e.message==="AUTH"?"鉴权":"离线";
      if(inApp)await notice(issue==="鉴权"?"令牌未通过验证":"暂时读不到 Loon 数据",
        "请检查 Loon 隧道、MCP 本机访问、端口和令牌。"+(record.stats?"将显示上次缓存。":"")+
        (/^(HTTP \d+|RPC|DATA|PORT)$/.test(e.message)?"\n"+e.message:""));
    }
  }
  const w=await widget(model(record,issue),family);
  Script.setWidget(w);
  if(inApp){
    if(family==="small")await w.presentSmall();
    else if(family==="medium")await w.presentMedium();
    else await w.presentLarge();
  }
}
await main();
Script.complete();
