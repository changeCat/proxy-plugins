// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: teal; icon-glyph: tachometer-alt;
// Loon Pulse · iOS 小号、中号和大号组件
// 在 Scriptable 中首次运行，输入本机 Loon MCP 端口和令牌。
// 点击组件进入菜单，查看最新数据、重新测速或打开 Loon。
// 仅连接 IPv4 回环地址，令牌单独存放在 Keychain。不会改写 Loon 设置。
const releaseVersion = "20261231095431"; // 由 stamp-version.cjs 发布时更新
const KEY = "LoonPulse.v1.";
const fm = FileManager.local();
const cachePath = fm.joinPath(fm.libraryDirectory(), KEY + "stats.json");
const inApp = config.runsInApp && !config.runsInWidget;
const read = k => Keychain.contains(KEY+k) ? Keychain.get(KEY+k) : "";
const defaultMinutes = 30;
function intervalMinutes(value) {
  const n=Number(value);
  return /^\d+$/.test(value) && n>=5 && n<=1440 ? n : null;
}
const refreshMinutes = () => intervalMinutes(read("interval")) || defaultMinutes;
const pad = n => ("0"+n).slice(-2);
const clock = t => pad(new Date(t).getHours())+":"+pad(new Date(t).getMinutes());
function cached() {
  try { return JSON.parse(fm.readString(cachePath)) || {}; } catch (_) { return {}; }
}
function size(bytes) {
  if(!Number.isFinite(bytes))return "—";
  let n=bytes,i=0;
  while(n>=1024 && i<5){i++;n/=1024;}
  const unit=["B","KB","MB","GB","TB","PB"][i];
  return Number(n.toFixed(i===0||n>=100?0:1))+" "+unit;
}
// 本月直连和代理分别选择单位。小于 0.1 MB 的非零读数仍与零区分。
function monthlySize(bytes) {
  if(!Number.isFinite(bytes)||bytes<0)return "—";
  const mb=bytes/1048576;
  if(mb>0 && mb<.1)return "<0.1MB";
  const gb=mb>=1024, value=gb?mb/1024:mb;
  return Number(value.toFixed(value<100?1:0))+(gb?"GB":"MB");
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
  function request(verb,limit,initializing=false) {
    const req=new Request("http://127.0.0.1:"+Number(port)+"/mcp");
    req.method=verb; req.timeoutInterval=limit;
    req.onRedirect=()=>null;
    const headers={"Content-Type":"application/json",Accept:"application/json, text/event-stream",Authorization:"Bearer "+token};
    if(session) headers["Mcp-Session-Id"]=session;
    if(!initializing)headers["MCP-Protocol-Version"]=version;
    if(!session||verb==="DELETE")headers.Connection="close";
    req.headers=headers;
    return req;
  }
  async function post(method,params,limit=4,notify=false) {
    const req=request("POST",limit,method==="initialize");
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
  async function close(){
    // 仅结束本轮分配的 MCP 会话。服务端可能不支持 DELETE。
    if(session)await request("DELETE",2).load();
  }
  return {init,call,close};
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
async function collect(force,last=cached()) {
  const api=connection(read("token"),read("port")||"9270");
  try {
    await api.init();
    const call=api.call;
    const s=await call("status");
    const at=Date.now(),stats=accumulate(last.stats,s,at);
    const path=await route(s,call,read("group"));
    let test=last.test;
    if(!path.node||!test||test.node!==path.node)test=null;
    if(path.node && (force||!test||at<test.at||at-test.at>=3600000)) {
      const result=await optional(call("benchmark_node",{node:path.node},force?35:4));
      test={node:path.node,at,ms:latency(result,path.node)};
    }
    return {stats,test,path,mode:s.flowMode};
  } finally {
    await optional(api.close());
  }
}

function model(record,issue) {
  const {stats:t,path,test,mode}=record;
  if(!t)return {
    node:issue==="设置"?"点按配置 Loon MCP":"点按检查 MCP 连接",mode:"等待连接",
    online:false,status:issue||"离线",month:"—",usage:"本月已用",
    share:null,md:"—",mp:"—",latency:"—",hint:"暂无数据",
    time:"未更新",shortTime:"未更新"
  };
  const total=t.md+t.mp;
  const old=new Date(t.at), today=new Date();
  const sameMonth=old.getFullYear()===today.getFullYear() && old.getMonth()===today.getMonth();
  const usage=sameMonth?"本月已用":(old.getMonth()+1)+"月已用";
  const date=(old.getMonth()+1)+"/"+old.getDate();
  const shortTime=old.toDateString()===today.toDateString()?clock(t.at):date;
  const time=issue?"缓存 "+(shortTime===date?date+" ":"")+clock(t.at):"更新 "+clock(t.at);
  const valid=path.node&&test&&path.node===test.node;
  const ok=valid&&test.ms!=null;
  return {node:path.label,mode:({rule:"自动分流",direct:"全局直连",proxy:"全局代理"})[mode]||"未知模式",
    online:!issue,status:issue||"正常",month:size(total),usage,
    share:total?t.md/total:null,md:monthlySize(t.md),mp:monthlySize(t.mp),
    latency:ok?test.ms+" ms":path.node?"未测得":"—",
    hint:ok?"测速于 "+clock(test.at):path.node?"点按重测":"无测速节点",time,shortTime};
}

async function notice(title,message){
  const a=new Alert();a.title=title;a.message=message;a.addAction("好");await a.presentAlert();
}
async function setup(){
  const a=new Alert();
  a.title="连接本机 Loon";
  a.message="请先启用 MCP 本机访问。修改时令牌留空可沿用原值。策略组可留空。最后一项为自动请求间隔（5–1440 分钟，留空恢复默认 "+defaultMinutes+" 分钟）。";
  a.addTextField("端口",read("port")||"9270");
  a.addSecureTextField(read("token")?"已保存 · 留空沿用":"MCP 令牌","");
  a.addTextField("策略组名称（可选）",read("group"));
  a.addTextField("请求间隔（分钟）",String(refreshMinutes())).setNumberPadKeyboard();
  a.addAction("保存并预览");a.addCancelAction("取消");
  if(await a.presentAlert()!==0)return false;
  const port=a.textFieldValue(0).trim();
  const token=a.textFieldValue(1).trim().replace(/^Bearer\s+/i,"")||read("token");
  const group=a.textFieldValue(2).trim();
  const minutes=intervalMinutes(a.textFieldValue(3).trim()||String(defaultMinutes));
  if(!minutes){
    await notice("未保存","请求间隔请输入 5 到 1440 之间的整数分钟。");return false;
  }
  if(!/^\d{1,5}$/.test(port)||Number(port)<1||Number(port)>65535||!token||/[\r\n]/.test(token)){
    await notice("未保存","请检查端口和令牌。");return false;
  }
  Keychain.set(KEY+"port",port);Keychain.set(KEY+"token",token);
  Keychain.set(KEY+"interval",String(minutes));
  if(group)Keychain.set(KEY+"group",group);
  else if(Keychain.contains(KEY+"group"))Keychain.remove(KEY+"group");
  return true;
}
function familyFor(name) {
  return name==="small" || name==="medium" ? name : "large";
}

// 图形与文字分开。所有可见文字使用 WidgetText，在桌面按系统分辨率排版。
function arcImage(width,share) {
  const ctx=new DrawContext();
  const r=width/2, stroke=Math.round(width*.077);
  ctx.size=new Size(width,r);
  ctx.opaque=false;
  ctx.respectScreenScale=true;
  function segment(start,end,color) {
    if(end<=start)return;
    const path=new Path(),points=[];
    const count=Math.ceil(120*(end-start));
    for(let i=0;i<=count;i++){
      const angle=Math.PI*(start+(end-start)*i/count);
      const radius=r-stroke/2;
      points.push(new Point(r-radius*Math.cos(angle),r-radius*Math.sin(angle)));
    }
    path.addLines(points);
    ctx.setLineWidth(stroke);
    ctx.setStrokeColor(new Color(color));
    ctx.addPath(path);
    ctx.strokePath();
  }
  if(share==null)segment(0,1,"#DFE8F0");
  else {
    const cut=Math.max(0,Math.min(share,1));
    segment(0,cut,"#0099AF");
    segment(cut,1,"#B85FD0");
  }
  return ctx.getImage();
}
function widget(d,family,nextRefresh) {
  const w=new ListWidget();
  const small=family==="small", large=family==="large";
  const narrow=Device.screenSize().width<=375;
  const ink="#10243B",label="#354960",muted="#5B6D81";
  const cyan="#00758B",purple="#8839AB",state=d.online?"#007756":"#A34B0A";
  const pad=small?(narrow?10:12):large?15:12;
  w.setPadding(large?14:small?12:narrow?6:9,pad,large?11:narrow?6:8,pad);
  w.spacing=0;
  w.url=URLScheme.forRunningScript();
  w.refreshAfterDate=new Date(nextRefresh);
  w.backgroundColor=new Color("#FFFFFF");
  function gradient(colors,locations) {
    const g=new LinearGradient();
    g.colors=colors.map(c=>new Color(c));g.locations=locations;
    return g;
  }
  function text(parent,value,size,color=ink,strong=false,min=.9) {
    const t=parent.addText(value);
    t.font=strong?Font.boldSystemFont(size):Font.semiboldSystemFont(size);
    t.textColor=new Color(color); t.lineLimit=1;t.minimumScaleFactor=min;
    return t;
  }
  function row(parent) {
    const s=parent.addStack();s.layoutHorizontally();s.centerAlignContent();s.spacing=0;
    return s;
  }
  function column(parent) {
    const s=parent.addStack();s.layoutVertically();s.spacing=0;return s;
  }
  function center(parent,value,size,color,strong,min) {
    const line=row(parent);line.addSpacer();
    text(line,value,size,color,strong,min);
    line.addSpacer();
  }
  function pair(parent,title,value,px,numberSize,color=ink) {
    const line=row(parent);text(line,title,px,label);
    line.addSpacer();text(line,value,numberSize,color,true,.81);
  }
  function node(parent,limit,px,centered=false) {
    // 长节点名优先保留末尾的线路编号，避免把整排文字压小。
    const chars=Array.from(d.node.trim().replace(/\s+/g," "));
    const units=s=>s.reduce((n,c)=>n+(/[^\x00-\xff]/.test(c) ? 1 : /[il .]/.test(c) ? .32 : .63),0);
    let name=chars.join("");
    if(units(chars)>limit){
      const suffix=(name.match(/\d{1,5}$/)||[""])[0];
      if(suffix)chars.splice(-suffix.length);
      while(chars.length && units(chars)+1+suffix.length*.63>limit)chars.pop();
      name=chars.join("").trimEnd()+"…"+suffix;
    }
    if(centered)center(parent,name,px,ink,false,.94);
    else text(parent,name,px,ink,false,.94);
  }
  function header(parent) {
    const line=row(parent);
    if(small){
      text(line,"Loon",narrow?10.5:11.5,ink,true);
      line.addSpacer(narrow?4:6);
      text(line,d.online && d.node!==d.mode ? d.mode : d.status,narrow?10:10.5,state);
      line.addSpacer(3);line.addSpacer();
      text(line,d.latency,narrow?10:11,label,false,.9);
      // 补偿下方大号流量数字的行高，让节点名在两行之间视觉居中。
      line.setPadding(0,0,narrow?2:3,0);
    } else {
      text(line,"Loon",large?19:narrow?12.5:14,ink,true);
      line.addSpacer(large?12:narrow?4:6);
      const pill=row(line);
      pill.backgroundColor=new Color("#FFF2D9");pill.cornerRadius=14;
      const inset=large?10:narrow?4:6;
      pill.setPadding(3,inset,3,inset);
      text(pill,d.mode,large?15:narrow?11.5:12,"#884A00");
      line.addSpacer(3);
      line.addSpacer();
      text(line,"●",large?11:8,state);line.addSpacer(large?4:3);
      text(line,d.status,large?16:narrow?12:13,state);
    }
  }
  function bar(parent,height) {
    const line=row(parent);line.size=new Size(0,height);line.cornerRadius=height/2;
    line.addSpacer();
    const f=d.share;
    if(f==null || f<=0 || f>=1){
      line.backgroundColor=new Color(f==null?"#DFE8F0":f<=0?purple:cyan);
    }else{
      const gap=Math.min(.006,f/2,(1-f)/2);
      const bg=gradient(["#0099AF",cyan,purple,"#B85FD0"],[0,f-gap,f+gap,1]);
      bg.startPoint=new Point(0,.5);bg.endPoint=new Point(1,.5);
      line.backgroundGradient=bg;
    }
  }
  function gauge(parent,width) {
    const outer=row(parent); outer.addSpacer();
    const chart=column(outer);chart.size=new Size(width,width/2);
    outer.addSpacer();
    try {chart.backgroundImage=arcImage(width,d.share);}
    catch(_) {bar(chart,5);}
    // 弧顶内侧更窄，标题和读数分别留出安全边距。
    chart.addSpacer();
    if(large){
      center(chart,d.usage,narrow?14:15,label,false,.88);
      chart.addSpacer(2);
    }
    const number=row(chart);
    const inset=Math.ceil(width*.145);
    number.setPadding(0,inset,0,inset);
    number.addSpacer();
    text(number,d.month,large?(narrow?30:34):(narrow?20:23),cyan,true,.74);
    number.addSpacer();
    chart.addSpacer(large?3:2);
  }
  function key(parent,title,amount,color,px) {
    const line=row(parent);
    text(line,"●",px*.65,color);line.addSpacer(5);
    text(line,title,px,color);line.addSpacer(5);
    text(line,amount,px,ink,true,.84);
  }
  function monthlySplit(parent) {
    const titles=row(parent);
    text(titles,"直连",12.5,label);
    titles.addSpacer();
    text(titles,"代理",12.5,label);
    parent.addSpacer(2);
    const values=row(parent);
    const px=narrow?13:14;
    text(values,d.md,px,cyan,true,.8);
    values.addSpacer(3);values.addSpacer();
    text(values,"/",px-1,muted);
    values.addSpacer();values.addSpacer(3);
    text(values,d.mp,px,purple,true,.8);
  }
  if(small) {
    header(w);
    w.addSpacer();
    node(w,narrow?10:11,narrow?11:11.5);
    w.addSpacer();
    const usage=row(w);
    text(usage,d.usage,narrow?12:12.5,label,false,.83);
    usage.addSpacer(4);usage.addSpacer();
    const totalFont=(narrow?19:21)-(d.month.length>7?2:0);
    text(usage,d.month,totalFont,cyan,true,.73);
    w.addSpacer(5);bar(w,5);w.addSpacer(6);
    monthlySplit(w);
  }else if(!large){
    const body=row(w);
    const left=column(body);
    const width=narrow?114:130;
    left.size=new Size(width,0);
    center(left,d.usage,13,label,false,.87);
    left.addSpacer(narrow?1:3);
    gauge(left,width-4);
    left.addSpacer(narrow?1:3);
    const legend=column(left);
    legend.setPadding(0,10,0,0);
    key(legend,"直连",d.md,cyan,13);
    legend.addSpacer(2);key(legend,"代理",d.mp,purple,13);
    body.addSpacer();
    const rule=body.addStack();rule.size=new Size(1,99);rule.backgroundColor=new Color("#DEE7EF");
    body.addSpacer();
    const right=column(body);
    right.size=new Size(narrow?132:151,0);
    header(right);right.addSpacer(narrow?11:14);
    node(right,narrow?9:10,14);
    right.addSpacer(narrow?11:15);
    pair(right,"节点延迟",d.latency,13,narrow?17:19,cyan);
    right.addSpacer(3);
    text(right,d.hint,11.5,muted);
  }else{
    header(w);w.addSpacer();
    gauge(w,narrow?194:218);
    w.addSpacer(7);node(w,narrow?14:16,18,true);
    w.addSpacer();
    const keys=row(w);
    keys.addSpacer();key(keys,"直连",d.md,cyan,16);
    keys.addSpacer();key(keys,"代理",d.mp,purple,16);keys.addSpacer();
    w.addSpacer();
    const latency=row(w);
    latency.setPadding(10,15,10,15);latency.cornerRadius=15;
    latency.backgroundColor=new Color("#F2F7FB");
    latency.borderColor=new Color("#DCE7EF");latency.borderWidth=.7;
    const details=column(latency);
    text(details,"节点延迟",14,label);
    details.addSpacer(3);text(details,d.hint,11.5,muted);
    latency.addSpacer();
    text(latency,d.latency,narrow?23:25,cyan,true,.82);
  }
  w.addSpacer();
  const footer=row(w);
  if(!small && d.status!=="设置")footer.url="loon://";
  text(footer,small?d.shortTime:d.time,small?9.5:11.5,muted);
  footer.addSpacer();text(footer,"ver: "+releaseVersion,small?8.5:10,muted);
  return w;
}

async function refresh(manual,force){
  const now=Date.now(),interval=refreshMinutes()*60000;
  if(!read("token"))return {record:{},issue:"设置",nextRefresh:now+interval};
  let record=cached();
  const last=record.attemptAt || record.stats?.at;
  if(!manual && last<=now && now<last+interval){
    return {record,issue:record.issue,nextRefresh:last+interval};
  }
  // 各尺寸共用同一请求时间。先写入，让采集期间启动的组件也能复用缓存。
  record.attemptAt=now;
  fm.writeString(cachePath,JSON.stringify(record));
  let error;
  try {
    record={...await collect(force,record),attemptAt:now};
  } catch(e) {
    record.issue=e.message==="AUTH"?"鉴权":"离线";
    error=e;
  }
  // 手动刷新可能在本次采集期间开始，避免旧请求覆盖新数据。
  if(cached().attemptAt===now)fm.writeString(cachePath,JSON.stringify(record));
  return {record,issue:record.issue,nextRefresh:now+interval,error};
}
async function main(){
  let manual=inApp,force=false, family=familyFor(config.widgetFamily);
  if(inApp){
    if(!read("token")){
      if(!await setup())return;
    }else{
      const a=new Alert();a.title="Loon Pulse";
      a.message="本月已用为本月记录到的直连和代理流量之和，包含上传和下载。每月重计，可能漏计两次刷新间结束的连接。";
      for(const item of ["刷新并预览","重新测速并预览","连接、策略组与请求间隔","打开 Loon","预览小号","预览中号","预览大号"])a.addAction(item);
      a.addCancelAction("取消");
      const choice=await a.presentSheet();
      if(choice<0)return;
      if(choice===3){Safari.open("loon://");return;}
      if(choice===2&&!await setup())return;
      if(choice>=4){
        family=["small","medium","large"][choice-4];
        manual=false;
      }
      force=choice===1;
    }
  }
  const {record,issue,nextRefresh,error}=await refresh(manual,force);
  if(inApp&&error)await notice(issue==="鉴权"?"令牌未通过验证":"暂时读不到 Loon 数据",
    "请检查 Loon 隧道、MCP 本机访问、端口和令牌。"+(record.stats?"将显示上次缓存。":"")+
    (/^(HTTP \d+|RPC|DATA|PORT)$/.test(error.message)?"\n"+error.message:""));
  const w=widget(model(record,issue),family,nextRefresh);
  Script.setWidget(w);
  if(inApp){
    if(family==="small")await w.presentSmall();
    else if(family==="medium")await w.presentMedium();
    else await w.presentLarge();
  }
}
await main();
Script.complete();
