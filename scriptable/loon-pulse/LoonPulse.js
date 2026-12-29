// Variables used by Scriptable.
// These must be at the very top of the file. Do not edit.
// icon-color: teal; icon-glyph: tachometer-alt;
// Loon Pulse · iOS 大号组件
// 在 Scriptable 中首次运行，输入本机 Loon MCP 端口和令牌。
// 点击组件进入菜单，查看最新数据、重新测速或打开 Loon。
// 仅连接 IPv4 回环地址，令牌单独存放在 Keychain。不会改写 Loon 设置。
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
  const [path,...switches]=await Promise.all([route(s,call,read("group")),
    ...["script","rewrite","mitm"].map(k=>optional(call(k+"_status")))]);
  const flags=switches.map(r=>r&&typeof r.enabled==="boolean"?r.enabled:null);
  let test=last.test;
  if(!test||test.node!==path.node||at-test.at>3600000)test=null;
  if(path.node && (force||!test||at-test.at>=900000)) {
    const result=await optional(call("benchmark_node",{node:path.node},force?35:4));
    test={node:path.node,at,ms:latency(result,path.node)};
  }
  const record={stats,test,flags,path,mode:s.flowMode};
  const newer=cached().stats;
  if(!newer||newer.at<=at)fm.writeString(cachePath,JSON.stringify(record));
  return record;
}
function model(record,issue) {
  const {stats:t,flags,path,test,mode}=record;
  if(!t)return {node:issue==="设置"?"点按配置 Loon MCP":"点按检查 MCP 连接",mode:"等待连接",
    online:false,status:issue||"离线",month:"—",period:"本月流量",share:null,md:"—",mp:"—",
    sd:"—",sp:"—",session:"—",latency:"—",hint:"暂无数据",flags:[null,null,null],time:"未更新"};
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
    hint:ok?"当前节点 · "+clock(test.at):path.node?"点按重测":"无测速节点",flags,time:when.length>5?when:(issue?"缓存 ":"更新 ")+when};
}

// 绘制大号组件。传入的仅为显示数据，不包含连接设置。
function paint(d, preview) {
  const c = document.createElement("canvas");
  c.width = 1100; c.height = 1144;
  const g = c.getContext("2d"), pi = Math.PI;
  const cyan = "#27DFF8", pink = "#EC80F9", gray = "#ADB8CC", white = "#D6FAFF";
  const font = '-apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif';
  function gradient(x, y, X, Y, colors) {
    const v = g.createLinearGradient(x, y, X, Y);
    colors.forEach(([i, col]) => v.addColorStop(i, col));
    return v;
  }
  function box(x, y, w, h, r, fill, stroke, width) {
    g.beginPath();
    g.moveTo(x+r,y); g.arcTo(x+w,y,x+w,y+h,r); g.arcTo(x+w,y+h,x,y+h,r);
    g.arcTo(x,y+h,x,y,r); g.arcTo(x,y,x+w,y,r); g.closePath();
    if (fill) {g.fillStyle = fill; g.fill();}
    if (stroke) {g.lineWidth = width; g.strokeStyle = stroke; g.stroke();}
  }
  function aura(x,y,r,color) {
    const v = g.createRadialGradient(x,y,0,x,y,r);
    v.addColorStop(0,color); v.addColorStop(1,"transparent");
    g.fillStyle = v; g.fillRect(0,0,1100,1144);
  }
  function dot(x,y,color) {
    g.save(); g.shadowColor=color; g.shadowBlur=19; g.fillStyle=color;
    g.beginPath(); g.arc(x,y,11.7,0,2*pi); g.fill(); g.restore();
  }
  function type(size,weight) {g.font = weight+" "+size+"px "+font;}
  function label(str,x,y,px,col,weight=500,align="left",max=1000,glow=0) {
    g.save(); type(px,weight); g.fillStyle=col; g.textAlign=align; g.textBaseline="middle";
    if (glow) {g.shadowColor=col; g.shadowBlur=glow;}
    g.fillText(str,x,y,max); g.restore();
  }
  function line(pieces,x,y,size,limit,center) {
    type(size,500);
    const width=pieces.reduce((n,p)=>n+g.measureText(p[0]).width,0);
    const scale=Math.min(1,limit/width);
    g.save(); g.translate(center?x-width*scale/2:x,y); g.scale(scale,1);
    let cursor=0;
    for(const [s,color] of pieces) {
      label(s,cursor,0,size,color); cursor+=g.measureText(s).width;
    }
    g.restore();
    return width*scale;
  }
  if(preview) {box(0,0,1100,1144,101,"#080910"); g.clip();}
  g.fillStyle="#070810"; g.fillRect(0,0,1100,1144);
  aura(36,-25,810,"#0b2939"); aura(1030,1110,630,"#21152f");
  aura(95,1160,470,"#0a1a27");
  const rim=gradient(0,0,620,1100,[[0,"#3A788C"],[0.39,"#142333"],[0.72,"#102230"],[1,"#3B465E"]]);
  box(1.5,1.5,1097,1141,100,null,rim,3);
  // 顶栏
  Array.from("LOON").forEach((s,i)=>label(s,64+i*32,84,45,"#E8FDFF",700,"center",29,2));
  box(182,100,24,6,1,cyan);
  const gold="#FFCD4E";
  box(461,50,178,61,31,"rgba(255,198,42,0.045)",gold,3);
  label(d.mode,550,83,34,gold,500,"center",152);
  const statusColor=d.online?"#45E3B0":"#FFC85C";
  dot(941,81,statusColor); label(d.status,1049,83,39,statusColor,600,"right",88);
  // 环的弧长对应直连和代理的字节占比。
  const track = gradient(241,576,854,434,[[0,"#0094B2"],[0.53,"#11B9D5"],[1,"#28E1F7"]]);
  const violet = gradient(870,260,870,600,[[0,"#AF66EF"],[1,pink]]);
  function arc(a,b,col) {
    if(b<=a)return;
    g.beginPath(); g.arc(550,596,307.5,a,b);
    g.lineWidth=52; g.strokeStyle=col; g.stroke();
  }
  arc(pi,2*pi,"#1B2B3C");
  if (d.share!=null) {
    const mid=pi*(1+d.share);
    arc(pi,mid,track); arc(mid,2*pi,violet);
  }
  label(d.month,550,456,77,cyan,700,"center",390,9);
  let node=d.node;
  type(35,500);
  const hasSG = preview && node.startsWith("🇸🇬");
  if(hasSG) node=node.slice(4).trim();
  let available=hasSG?382:434;
  if(g.measureText(node).width>available) {
    const chars=Array.from(node);
    while(chars.length&&g.measureText(chars.join("")+"…").width>available) chars.pop();
    node=chars.join("")+"…";
  }
  if(hasSG) {
    // 在不支持旗帜表情的 Windows 预览中补绘新加坡旗。
    const x=550-(g.measureText(node).width+53)/2;
    g.save();g.translate(x,505);box(0,0,41,28,3,"#fff");g.clip();
    g.fillStyle="#EF3340";g.fillRect(0,0,41,14);
    function circle(x,y,r,col) {g.beginPath();g.arc(x,y,r,0,pi*2);g.fillStyle=col;g.fill();}
    circle(8,7,5.5,"#fff");circle(10.5,7,5.25,"#EF3340");
    for(let i=0;i<5;i++)circle(12+3.2*Math.sin(2*pi*i/5),7-3.2*Math.cos(2*pi*i/5),.8,"white");
    g.restore();
  }
  label(node,hasSG?576:550,521,35,white,450,"center",available,1);
  label(d.period,550,568,31,gray,450,"center",430);
  function key(x,title,value,color) {
    const w=line([[title+" ",color],[value,gray]],x+16,652,34,357,true);
    dot(x-w/2-9,649,color);
  }
  key(223,"直连",d.md,cyan); key(888,"代理",d.mp,pink);
  // 信息卡
  for(const x of [51,560]) {
    const fill=gradient(x,806,x+90,1011,[[0,"#102638"],[.54,"#15162B"],[1,"#101121"]]);
    box(x,806,489,207,56,fill,"#21495B",3);
  }
  label("延迟",82,851,34,gray); label("本次流量",592,851,34,gray);
  label(d.latency,82,918,53,cyan,680,"left",422,8);
  label(d.session,592,918,53,cyan,680,"left",426,8);
  label(d.hint,82,977,31,gray,450,"left",427);
  line([["直连 ",cyan],[d.sd+"  ",gray],["代理 ",pink],[d.sp,gray]],592,977,31,429,false);
  ["脚本","复写","MITM"].forEach((s,i)=>{
    const x=51+280*i, enabled=d.flags[i];
    const col=enabled===true?"#48DAEB":"#576879";
    box(x,1045,260,61,31,enabled?"rgba(24,178,207,.055)":"rgba(98,112,134,.06)",col,3);
    label(s+" "+(enabled==null?"—":enabled?"开":"关"),x+130,1077,31,enabled?white:gray,500,"center",215);
  });
  label(d.time,1049,1079,30,gray,500,"right",156);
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
async function widget(d) {
  const w=new ListWidget();
  w.setPadding(0,0,0,0); w.backgroundColor=new Color("#070810");
  const url=URLScheme.forRunningScript();
  w.url=url;
  w.refreshAfterDate=new Date(Date.now()+(d.online?15:5)*60000);
  try {
    const web=new WebView();
    await web.loadHTML('<!doctype html><meta charset="utf-8">');
    const js="("+paint.toString()+")("+JSON.stringify(d).replace(/\u2028|\u2029/g," ")+",false)";
    const png=await web.evaluateJavaScript(js,false);
    const img=Image.fromData(Data.fromBase64String(png));
    if(!img)throw Error("PNG");
    w.backgroundImage=img;
    w.addSpacer();
    // 底栏打开 Loon，其他位置交给脚本菜单。
    if(d.status!=="设置"){
      const row=w.addStack();
      row.size=new Size(0,37);row.url="loon://";
      row.addSpacer();const t=row.addText("LOON");t.textOpacity=0;t.font=Font.systemFont(16);row.addSpacer();
    }
  } catch (_) {
    // 当系统无法启动 WebView 时仍能显示核心读数。
    w.setPadding(18,18,18,18);
    const add=(s,n,c)=>{const t=w.addText(s);t.font=Font.semiboldSystemFont(n);t.textColor=new Color(c);t.lineLimit=1;t.minimumScaleFactor=.65;};
    add("LOON_    "+d.mode+"    "+d.status,16,"#C4F8FF");w.addSpacer();
    add(d.period,12,"#ADB8CC");add(d.month,32,"#27DFF8");
    add("直连 "+d.md+"    代理 "+d.mp,14,"#ECB5FB");w.addSpacer();
    add(d.node,14,"#C4F8FF");add("延迟 "+d.latency+"    本次 "+d.session,15,"#27DFF8");w.addSpacer();
    add(["脚本","复写","MITM"].map((s,i)=>s+" "+(d.flags[i]==null?"—":d.flags[i]?"开":"关")).join("    "),13,"#C4F8FF");
    add(d.time,11,"#ADB8CC");
  }
  return w;
}
async function main(){
  let force=false;
  if(inApp){
    if(!read("token")){
      if(!await setup())return;
    }else{
      const a=new Alert();a.title="Loon Pulse";
      a.message="本月流量按本机采样累计，可能漏计两次刷新间已结束的会话。节点来自全局策略或分流匹配结果。";
      for(const item of ["刷新并预览","重新测速并预览","连接与策略组","打开 Loon"])a.addAction(item);
      a.addCancelAction("取消");
      const choice=await a.presentSheet();
      if(choice<0)return;
      if(choice===3){Safari.open("loon://");return;}
      if(choice===2&&!await setup())return;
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
  const w=await widget(model(record,issue));
  Script.setWidget(w);
  if(inApp)await w.presentLarge();
}
await main();
Script.complete();
