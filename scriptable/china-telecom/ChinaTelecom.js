// Variables used by Scriptable.
// icon-color: blue; icon-glyph: signal;

const account = String(args.widgetParameter || args.queryParameters?.account || "default").trim();
const origin = "https://telecom-widget.invalid";
const pairingKey = "china-telecom.pairing." + account;
const webKey = "china-telecom.web-session." + account;
const webOrigin = "https://e.189.cn";
const portalOrigin = "https://e.dlife.cn";
const portalHome = portalOrigin + "/portal/web/index.html";
const webEndpoints = {
  balanceFen: webOrigin + "/store/user/balance_new.do",
  remainingKB: webOrigin + "/store/user/package_detail.do"
};

function decode(raw) {
  const data = JSON.parse(raw);
  if (data.appId !== "china_telecom" || data.accountId !== account) throw Error();
  if (data.remainingKB?.value != null && data.remainingKB.scope !== "general") {
    data.remainingKB = { value: null, updatedAt: null, status: "missing", note: "等待读取通用流量" };
  }
  const records = [data.balanceFen, data.remainingKB];
  for (const metric of records) {
    if (!metric || !["missing", "ok", "login_required", "unknown_format", "upstream_error"].includes(metric.status)) throw Error();
    if (metric.value === null && metric.updatedAt === null && metric.status !== "ok") continue;
    if (!Number.isSafeInteger(metric.value) || typeof metric.updatedAt !== "string" ||
        !Number.isFinite(Date.parse(metric.updatedAt))) throw Error();
  }
  if (data.remainingKB.value < 0) throw Error();
  const voice = data.voice;
  if (voice && (![voice.used, voice.total].every(n => Number.isSafeInteger(n) && n >= 0) ||
      !Number.isFinite(Date.parse(voice.updatedAt)))) delete data.voice;
  const { usedKB, totalKB } = data.remainingKB;
  if ((usedKB != null || totalKB != null) &&
      (![usedKB, totalKB].every(Number.isSafeInteger) || usedKB < 0 || totalKB < 0)) throw Error();
  return data;
}

const webSteps = [];
const webReportKey = "china-telecom.last-web-query." + account + ".";
function saveWebReport() {
  if (!webSteps.length) return;
  const context = config.runsInWidget ? "后台" : "前台";
  try {
    Keychain.set(webReportKey + context, context + " " + shortDate(new Date().toISOString()) + "\n" + webSteps.join(" → "));
  } catch (_) { /* Diagnostics must not interrupt the query. */ }
}

function lastWebReports() {
  try {
    return ["后台", "前台"].map(context => webReportKey + context)
      .filter(key => Keychain.contains(key)).map(key => Keychain.get(key)).join("\n");
  } catch (_) { return ""; }
}

function shortDate(iso) {
  if (!iso) return "";
  const formatter = new DateFormatter();
  formatter.dateFormat = "yyyy-MM-dd HH:mm";
  return formatter.string(new Date(iso));
}

const intervalKey = "china-telecom.refresh-minutes." + account;
const defaultMinutes = 60;

function validMinutes(value) {
  const n = Number(value);
  return /^\d+$/.test(String(value)) && Number.isSafeInteger(n) && n > 0 &&
    Number.isFinite(new Date(Date.now() + n * 60000).getTime());
}

function refreshMinutes() {
  try {
    if (Keychain.contains(intervalKey)) {
      const saved = Keychain.get(intervalKey);
      if (validMinutes(saved)) return Number(saved);
    }
  } catch (_) { /* A locked Keychain should not prevent rendering. */ }
  return defaultMinutes;
}

// China Telecom wordmark from anker1209/icon (zgdx-big.png), bundled for offline use.
const telecomLogo = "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";

// Layout based on the 2Ya & 脑瓜 China Telecom widget.
function drawAppCard(w, data, status) {
  const medium = config.widgetFamily === "medium";
  const flow = data?.remainingKB;
  const voice = data?.voice;
  const kb = flow?.value;
  const balance = data?.balanceFen?.value;
  const flowText = kb == null ? "—" : kb >= 1048576 ? Number((kb / 1048576).toFixed(2)) + " GB" : Number((kb / 1024).toFixed(1)) + " MB";
  const mins = voice && Math.max(0, voice.total - voice.used);
  const metrics = [
    ["剩余话费", balance == null ? "—" : (balance / 100).toFixed(2) + " 元", "#0C54D9", null, null],
    ["剩余通用流量", flowText, "#E26623", "antenna.radiowaves.left.and.right", flow?.totalKB ? kb / flow.totalKB : null],
    ["剩余语音", voice ? mins + " 分钟" : "—", "#669800", "phone.fill", voice?.total ? mins / voice.total : null]
  ];
  function label(stack, value, size, color, bold) {
    const t = stack.addText(value);
    t.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size);
    t.textColor = new Color(color);
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.65;
  }
  function icon(stack, symbol, color, fraction) {
    let image = symbol ? SFSymbol.named(symbol).image : Image.fromData(Data.fromBase64String(telecomLogo));
    const ring = medium && symbol && fraction != null;
    if (ring) {
      const ctx = new DrawContext();
      ctx.size = new Size(54, 54);
      ctx.respectScreenScale = true;
      ctx.setLineWidth(4);
      ctx.setStrokeColor(new Color(color, 0.16));
      ctx.strokeEllipse(new Rect(3, 3, 48, 48));
      const path = new Path();
      path.move(new Point(27, 3));
      const ratio = Math.max(0, Math.min(1, fraction));
      for (let i = 1; i <= 64; i++) {
        const angle = 2 * Math.PI * ratio * i / 64;
        path.addLine(new Point(27 + 24 * Math.sin(angle), 27 - 24 * Math.cos(angle)));
      }
      ctx.addPath(path);
      ctx.setStrokeColor(new Color(color));
      ctx.strokePath();
      ctx.setFont(Font.semiboldSystemFont(13));
      ctx.setTextColor(new Color(color));
      ctx.setTextAlignedCenter();
      ctx.drawTextInRect(Math.round(ratio * 100) + "%", new Rect(2, 18, 50, 20));
      image = ctx.getImage();
    }
    const node = stack.addImage(image);
    node.imageSize = symbol ? new Size(medium ? 48 : 19, medium ? 48 : 19) : new Size(medium ? 65 : 44, medium ? 21 : 16);
    if (symbol && !ring) node.tintColor = new Color(color);
  }
  w.setPadding(8, 10, 7, 10);
  const body = w.addStack();
  if (!medium) body.layoutVertically();
  metrics.forEach(([title, value, color, symbol, fraction], index) => {
    if (index) body.addSpacer(medium ? 7 : 3);
    const card = body.addStack();
    const gradient = new LinearGradient();
    gradient.colors = [new Color(color, 0.12), new Color(color, 0.035)];
    gradient.locations = [0, 1];
    card.backgroundGradient = gradient;
    card.cornerRadius = 12;
    card.setPadding(medium ? 8 : 3, 7, medium ? 8 : 3, 7);
    if (medium) {
      card.layoutVertically();
      card.addSpacer();
      const top = card.addStack();
      top.addSpacer();
      icon(top, symbol, color, fraction);
      top.addSpacer();
      card.addSpacer(6);
      label(card, value, 16, color, true);
      label(card, title, 11, color);
      card.addSpacer();
    } else {
      card.centerAlignContent();
      const left = card.addStack();
      left.layoutVertically();
      label(left, title, 10, color);
      label(left, value, 15, color, true);
      card.addSpacer();
      icon(card, symbol, color, fraction);
    }
  });
  const dates = [data?.balanceFen, flow, voice].map(m => Date.parse(m?.updatedAt)).filter(Number.isFinite);
  const time = dates.length ? shortDate(Math.min(...dates)) : "";
  const note = status === "电信查询成功" ? (voice?.cached ? "语音为上次读数" : "") : status;
  w.addSpacer(2);
  label(w, [time, note].filter(Boolean).join(" · "), 9, "#526172");
}

function draw(data, status, nextRefresh, appStyle) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#FFFFFF");
  if (appStyle) drawAppCard(w, data, status);
  else drawLegacyCard(w, data, status);
  w.refreshAfterDate = new Date(nextRefresh || Date.now() + refreshMinutes() * 60000);
  const runURL = URLScheme.forRunningScript();
  w.url = runURL + (runURL.includes("?") ? "&" : "?") + "action=refresh&account=" + encodeURIComponent(account);
  return w;
}

function drawLegacyCard(w, data, status) {
  w.setPadding(5, 12, 5, 12);
  const showStatus = status !== "电信查询成功" || data?.voice?.cached;
  const rowGap = showStatus ? 6 : 8;
  const ink = new Color("#111111");
  const muted = new Color("#536172");
  function textIn(stack, label, size, color) {
    const text = stack.addText(label);
    text.font = Font.systemFont(size);
    text.textColor = color;
    text.lineLimit = 1;
    text.minimumScaleFactor = 0.72;
  }

  // Only the outer margins stretch when WidgetKit provides extra height.
  w.addSpacer();
  const header = w.addStack();
  header.addSpacer();
  const logo = header.addImage(Image.fromData(Data.fromBase64String(telecomLogo)));
  logo.imageSize = new Size(108, 30);
  header.addSpacer();
  w.addSpacer(showStatus ? 5 : 9);
  const amount = w.addStack();
  amount.addSpacer();
  const balance = data?.balanceFen?.value;
  textIn(amount, balance == null ? "—" : (balance / 100).toFixed(2) + "元", 20, ink);
  amount.addSpacer();
  w.addSpacer(showStatus ? 7 : 11);

  function detail(symbol, tint, label, value, valueSize = 12) {
    const row = w.addStack();
    row.centerAlignContent();
    const sf = SFSymbol.named(symbol);
    if (sf) {
      const image = row.addImage(sf.image);
      image.imageSize = new Size(12, 12);
      image.tintColor = new Color(tint);
      row.addSpacer(5);
    }
    textIn(row, label, 12, ink);
    row.addSpacer(3);
    row.addSpacer();
    textIn(row, value, valueSize, ink);
  }
  const metric = data?.remainingKB;
  const voice = data?.voice;
  const divisor = metric?.totalKB >= 1048576 ? 1048576 : 1024;
  const unit = divisor === 1048576 ? "GB" : "MB";
  const flowValue = kb => Number((kb / divisor).toFixed(2)) + unit;
  const traffic = Number.isSafeInteger(metric?.usedKB) && Number.isSafeInteger(metric?.totalKB)
    ? flowValue(metric.usedKB) + "/" + flowValue(metric.totalKB) : "—";
  detail("antenna.radiowaves.left.and.right", "#00AAF4", "流量", traffic);
  w.addSpacer(rowGap);
  detail("phone.fill", "#20BA64", "通话", voice ? voice.used + "分钟/" + voice.total + "分钟" : "—");
  w.addSpacer(rowGap);
  const dates = [data?.balanceFen, metric?.usedKB != null ? metric : null, voice]
    .map(m => Date.parse(m?.updatedAt)).filter(Number.isFinite);
  detail("arrow.triangle.2.circlepath", "#FB6967", "时间", dates.length ? shortDate(Math.min(...dates)) : "—", 10);
  if (showStatus) {
    const message = status === "电信查询成功" ? "语音为上次读数" : status === "请查看各项查询状态"
      ? [data?.balanceFen?.note, metric?.note].filter(Boolean).join(" · ") || status : status;
    w.addSpacer(2);
    textIn(w, message, 9, muted);
  }
  w.addSpacer();
}

function resultStatus(data) {
  const states = [data.balanceFen.status, data.remainingKB.status];
  if (states.includes("login_required")) return "请在电信 App 重新登录";
  if (states.includes("unknown_format")) return "部分数据格式无法识别";
  if (states.includes("upstream_error")) return "电信查询失败";
  if (states.includes("missing")) return "请打开电信余额及流量页";
  return "已读取 App 查询结果";
}

async function local(path, pairing) {
  const req = new Request(origin + "/v1/" + path + "/china_telecom/" + account);
  req.timeoutInterval = 4;
  req.headers = { Authorization: "Bearer " + pairing };
  req.onRedirect = () => null;
  const raw = await req.loadString();
  return { raw, code: req.response.statusCode };
}

function credential(raw) {
  const record = JSON.parse(raw);
  if (record.appId !== "china_telecom" || record.accountId !== account ||
      !Number.isSafeInteger(record.revision) || record.revision < 1 || record.status !== "available" ||
      typeof record.auth?.cookie !== "string" || !record.auth.cookie || /[\r\n]/.test(record.auth.cookie)) throw Error();
  return record;
}

function asInteger(input) {
  if (typeof input !== "number" && !(typeof input === "string" && /^-?\d+$/.test(input))) throw Error();
  const n = Number(input);
  if (!Number.isSafeInteger(n)) throw Error();
  return n;
}

function allowance(n) {
  const amount = asInteger(n);
  if (amount < 0 || amount >= 999999999999) throw Error();
  return amount;
}

function parseVoice(body) {
  const minutes = value => {
    if (typeof value !== "number" && !(typeof value === "string" && /^\d+$/.test(value))) return null;
    const n = Number(value);
    return Number.isSafeInteger(n) && n >= 0 && n < 999999999999 ? n : null;
  };
  const limit = minutes(body.voiceAmount);
  const left = minutes(body.voiceBalance);
  const record = (used, total) => ({ used, total, updatedAt: new Date().toISOString() });
  if (limit !== null && left !== null && left <= limit) return record(limit - left, limit);
  let used = 0, total = 0, found = false;
  for (const group of Array.isArray(body.items) ? body.items : []) {
    if (!Array.isArray(group?.items)) return null;
    for (const item of group.items) {
      if (String(item?.unitTypeId) !== "1") continue;
      const quota = minutes(item.ratableAmount);
      let amount = minutes(item.usageAmount);
      if (quota === null) return null;
      if (amount === null) {
        const remaining = minutes(item.balanceAmount);
        if (remaining === null || remaining > quota) return null;
        amount = quota - remaining;
      }
      used += amount;
      total += quota;
      found = true;
    }
  }
  return found && Number.isSafeInteger(used) && Number.isSafeInteger(total) ? record(used, total) : null;
}

function flowKind(name) {
  const text = String(name || "").replace(/\s+/g, "").replace(/非定向/g, "通用");
  if (/非通用|定向|专属|专用|免流|闲时|夜间|限时段|漫游|国际|港澳台/.test(text)) return "restricted";
  if (/通用(?:上网)?流量/.test(text)) return "general";
  return "unknown";
}

function parseFlow(body) {
  let rows;
  try { rows = commonFlowRows(body); } catch (_) { /* Try the carrier's scoped summary. */ }
  if (rows?.totalKB != null) return rows;
  if (body.totalCommon == null || body.usageCommon == null) {
    if (rows) return rows;
    throw Error();
  }
  const totalKB = allowance(body.totalCommon);
  const usedKB = allowance(body.usageCommon);
  return { value: Math.max(0, totalKB - usedKB), usedKB, totalKB, scope: "general" };
}

function commonFlowRows(body) {
  let remaining = 0;
  let used = 0;
  let total = 0;
  let found = false;
  let complete = true;
  let restricted = false;
  for (const group of body.items ?? []) {
    if (!Array.isArray(group.items)) throw Error();
    for (const item of group.items) {
      if (item.unitTypeId == null) throw Error();
      if (String(item.unitTypeId) !== "3") continue;
      const kind = flowKind(item.ratableResourcename);
      if (kind === "restricted") { restricted = true; continue; }
      if (kind !== "general") throw Error();
      found = true;
      if (item.ratableAmount == null) {
        remaining += allowance(item.balanceAmount);
        complete = false;
        continue;
      }
      const limit = allowance(item.ratableAmount);
      const consumed = item.usageAmount == null ? limit - allowance(item.balanceAmount) : allowance(item.usageAmount);
      if (consumed < 0) throw Error();
      used += consumed;
      total += limit;
      remaining += item.balanceAmount == null ? Math.max(0, limit - consumed) : allowance(item.balanceAmount);
    }
  }
  if ((found || restricted) && complete) return { value: asInteger(remaining), usedKB: asInteger(used), totalKB: asInteger(total), scope: "general" };
  if (found) return { value: asInteger(remaining), scope: "general" };
  throw Error();
}

function parseMetric(key, raw, website = false) {
  let voice;
  try {
    const body = JSON.parse(raw);
    if (website && String(body.result) === "-10001") return { status: "login_required" };
    if (website && (!["0", "10000"].includes(String(body.result)) ||
        (body.serviceResultCode != null && String(body.serviceResultCode) !== "0"))) return { status: "upstream_error" };
    if (key === "remainingKB") voice = parseVoice(body);
    const values = key === "balanceFen" ? { value: asInteger(body.totalBalanceAvailable) } : parseFlow(body);
    return { ...values, voice, status: "ok", updatedAt: new Date().toISOString() };
  } catch (_) { return { status: "unknown_format", voice }; }
}

async function queryMetric(key, cookie) {
  const endpoint = key === "balanceFen" ? "balance.do" : "package_detail.do";
  const req = new Request("https://e.dlife.cn/user/" + endpoint);
  req.timeoutInterval = 4;
  req.headers = { Cookie: cookie, "X-Telecom-Widget": "1" };
  req.onRedirect = () => null;
  let raw;
  try { raw = await req.loadString(); }
  catch (_) { return { status: "upstream_error" }; }
  if (req.response.statusCode === 401) return { status: "login_required" };
  if (req.response.statusCode !== 200) return { status: "upstream_error" };
  try {
    const body = JSON.parse(raw);
    if (String(body?.result) === "-10001") return { status: "login_required" };
    if ((body?.serviceResultCode != null && String(body.serviceResultCode) !== "0") ||
        (body?.result != null && !["0", "10000"].includes(String(body.result)))) return { status: "upstream_error" };
  } catch (_) { return { status: "unknown_format" }; }
  return parseMetric(key, raw);
}

async function queryUsage(current, pairing, cached) {
  const data = { appId: "china_telecom", accountId: account };
  async function query(keys, cookie) {
    await Promise.all(keys.map(async key => {
      const metric = await queryMetric(key, cookie);
      if (key === "remainingKB") { data.voice = metric.voice; delete metric.voice; }
      data[key] = metric.status === "ok" ? metric : {
        value: null, updatedAt: null, ...cached?.[key], status: metric.status
      };
    }));
  }
  const keys = ["balanceFen", "remainingKB"];
  await query(keys, current.auth.cookie);
  const expired = keys.filter(key => data[key].status === "login_required");
  if (expired.length) {
    try {
      const reply = await local("credential", pairing);
      if (reply.code === 200) {
        const next = credential(reply.raw);
        if (next.revision > current.revision) await query(expired, next.auth.cookie);
      }
    } catch (_) { /* Keep the original authentication failure visible. */ }
  }
  return data;
}

// Only retain cookies issued by the website that apply to both read-only query URLs.
function issuedCookie(cookies) {
  return (cookies || []).filter(item => {
    const domain = String(item.domain || "").replace(/^\./, "").toLowerCase();
    const path = item.path || "/";
    return ["189.cn", "e.189.cn"].includes(domain) && path.startsWith("/") &&
      Object.values(webEndpoints).every(url => (url.slice(webOrigin.length) + "/").startsWith(path.replace(/\/?$/, "/"))) &&
      /^[\w.-]+$/.test(item.name) && typeof item.value === "string" && item.value && !/[;\r\n]/.test(item.value);
  }).map(item => item.name + "=" + item.value).join("; ");
}

async function webMetric(key, session, view) {
  const url = webEndpoints[key];
  const req = new Request(url);
  req.method = "POST";
  req.timeoutInterval = 6;
  try {
    if (view) {
      await view.loadRequest(req);
      const raw = await view.evaluateJavaScript(
        "location.origin + location.pathname === " + JSON.stringify(url) + " ? document.body.innerText : null"
      );
      return raw == null ? { status: "upstream_error" } : parseMetric(key, raw, true);
    }
    req.headers = session ? { Cookie: session } : {};
    req.onRedirect = () => null;
    const raw = await req.loadString();
    if (req.response.statusCode === 401) return { status: "login_required" };
    if (req.response.statusCode !== 200) return { status: "upstream_error" };
    const metric = parseMetric(key, raw, true);
    if (!session && metric.status === "ok") metric.issuedCookie = issuedCookie(req.response.cookies);
    return metric;
  } catch (_) { return { status: "upstream_error" }; }
}

async function websiteUsage(session, view) {
  const data = { appId: "china_telecom", accountId: account };
  if (view) {
    // Navigations in a single WebView must finish before the next POST starts.
    data.balanceFen = await webMetric("balanceFen", null, view);
    data.remainingKB = await webMetric("remainingKB", null, view);
  } else {
    [data.balanceFen, data.remainingKB] = await Promise.all([
      webMetric("balanceFen", session), webMetric("remainingKB", session)
    ]);
  }
  data.voice = data.remainingKB.voice;
  delete data.remainingKB.voice;
  for (const key of ["balanceFen", "remainingKB"]) {
    if (data[key].status !== "ok") data[key] = { value: null, updatedAt: null, status: data[key].status };
  }
  return data;
}

function websiteStatus(data) {
  const states = [data.balanceFen.status, data.remainingKB.status];
  if (states.every(state => state === "login_required")) {
    return config.runsInApp ? "电信网页需要登录" : "后台会话不可用 · 点此刷新";
  }
  if (states.includes("login_required")) {
    return (states[0] === "login_required" ? "余额" : "流量") + "未更新";
  }
  if (data.balanceFen.status === "ok" && data.remainingKB.status === "ok") return "电信查询成功";
  if (data.balanceFen.status === "ok" && data.remainingKB.note) return "流量：" + data.remainingKB.note;
  if (data.remainingKB.status === "ok" && data.balanceFen.note) return "余额：" + data.balanceFen.note;
  if (data.balanceFen.note || data.remainingKB.note) return "请查看各项查询状态";
  return resultStatus(data);
}

// Runs inside the official account page. Return only the displayed monetary and quota values.
function readPortalPage() {
  if (location.origin !== "https://e.dlife.cn" || !location.pathname.startsWith("/portal/web/")) return { ready: false };
  if (/^#\/?login(?:[/?]|$)/i.test(location.hash)) return { login: true };
  const select = selector => document.querySelector(selector);
  const ready = !!select("#balanceModal");
  const balance = select("#teleBalance .num")?.textContent.trim() ?? null;
  const rows = Array.from(document.querySelectorAll("#balanceModal .bill-list .list"));
  let packages = null;
  let restricted = false, unknownScope = false;
  const minutes = [];
  let invalidRows = false, invalidVoice = false;
  if (rows.length) {
    packages = [];
    for (const row of rows) {
      const field = row.querySelector(".bill-balance");
      const type = field?.getAttribute("data-id");
      if (!/^\d+$/.test(type || "")) { invalidRows = invalidVoice = true; continue; }
      if (type === "1") {
        const match = field.textContent.match(/已使用\s*(\d+)\s*分钟\s*\/\s*(\d+)\s*分钟\s*$/);
        if (match) minutes.push({ unitTypeId: 1, usageAmount: match[1], ratableAmount: match[2] });
        else invalidVoice = true;
      }
      if (type !== "3") continue;
      const kind = flowKind(row.querySelector(".bill-title")?.textContent);
      if (kind === "restricted") { restricted = true; continue; }
      if (kind !== "general") { unknownScope = true; continue; }
      const match = field.textContent.match(/已使用\s*([\d.]+)\s*(MB|GB)\s*\/\s*([\d.]+)\s*(MB|GB)\s*$/i);
      if (match) packages.push(match.slice(1));
      else invalidRows = true;
    }
  }
  return { ready, balance, invalidRows, unknownScope, restricted,
    packages: invalidRows || unknownScope ? null : packages, minutes: invalidVoice ? [] : minutes };
}

// Ask the same first-party client as the account page, inside its existing WebView session.
async function portalPackageDetail(loadModule) {
  if (location.origin !== "https://e.dlife.cn" || !location.pathname.startsWith("/portal/web/")) {
    return { status: "upstream_error", note: "账户页未就绪" };
  }
  if (/^#\/?login(?:[/?]|$)/i.test(location.hash)) return { status: "login_required", note: "请登录电信网页" };
  const entry = Array.from(document.querySelectorAll('script[type="module"][src]')).find(script =>
    /^https:\/\/static\.e\.189\.cn\/portal\/web\/assets\/index-[\w-]+\.js$/.test(script.src));
  if (!entry) return null;
  const modules = await loadModule(entry.src);
  const client = Object.values(modules).find(item => typeof item?.getPackageDetail === "function");
  if (!client) return { status: "upstream_error", note: "官网套餐入口有变" };
  const body = await client.getPackageDetail({ data: "a" });
  if (String(body?.result) === "-10001") return { status: "login_required", note: "请登录电信网页" };
  if (String(body?.result) !== "10000" || (body.serviceResultCode != null && String(body.serviceResultCode) !== "0")) {
    return { status: "upstream_error", note: "官网套餐查询未成功" };
  }
  const voice = parseVoice(body);
  try { return { status: "ok", ...parseFlow(body), voice }; }
  catch (_) { return { status: "unknown_format", note: "官网未返回可合计的流量", voice }; }
}

async function waitForPortalPage(view) {
  let page;
  // An SSO redirect replaces the document and drops timers installed inside it.
  const read = `${flowKind.toString()}; (${readPortalPage.toString()})()`;
  const until = Date.now() + 4500;
  for (let attempt = 0; attempt < 24; attempt++) {
    try { page = await view.evaluateJavaScript(read); }
    catch (_) { page = null; }
    if (page?.balance != null && (page.packages?.length || page.restricted || page.unknownScope)) break;
    if (Date.now() >= until || attempt === 23) break;
    await new Promise(resolve => Timer.schedule(200, false, resolve));
  }
  return page;
}

async function portalUsage(view) {
  const missing = note => ({ value: null, updatedAt: null, status: "unknown_format", note });
  const page = await waitForPortalPage(view);
  const absent = page?.ready ? "官网未显示" : "账户页未就绪";
  const data = { appId: "china_telecom", accountId: account,
    balanceFen: missing(absent), remainingKB: missing(absent) };
  if (page?.login) {
    for (const metric of [data.balanceFen, data.remainingKB]) {
      metric.status = "login_required";
      metric.note = "请登录电信网页";
    }
    return data;
  }
  const updatedAt = new Date().toISOString();
  data.voice = parseVoice({ items: [{ items: page?.minutes || [] }] });
  if (page?.balance != null) {
    const fen = Math.round(Number(page.balance) * 100);
    data.balanceFen = /^-?\d+(?:\.\d{1,2})?$/.test(page.balance) && Number.isSafeInteger(fen)
      ? { status: "ok", value: fen, updatedAt } : missing("官网余额无读数");
  }
  if (page?.unknownScope) data.remainingKB = missing("无法确认通用流量");
  else if (page?.invalidRows) data.remainingKB = missing("套餐行格式有变");
  else if (page?.ready) data.remainingKB = missing(page.packages ? "明细中没有流量包" : "套餐明细未加载");
  if (page?.packages && (page.packages.length || page.restricted)) {
    try {
      const kb = (amount, unit) => {
        if (!/^\d+(?:\.\d+)?$/.test(amount)) throw Error();
        return allowance(Math.round(Number(amount) * (unit.toUpperCase() === "GB" ? 1048576 : 1024)));
      };
      let usedKB = 0, totalKB = 0;
      for (const [used, usedUnit, limit, limitUnit] of page.packages) {
        usedKB += kb(used, usedUnit);
        totalKB += kb(limit, limitUnit);
      }
      data.remainingKB = { status: "ok", scope: "general", value: Math.max(0, totalKB - usedKB),
        usedKB: asInteger(usedKB), totalKB: asInteger(totalKB), updatedAt };
    } catch (_) { data.remainingKB = missing("套餐数值无效"); }
  }
  if ((data.remainingKB.status !== "ok" || !data.voice) && page?.ready) {
    try {
      const detail = await view.evaluateJavaScript(`(() => {
        ${asInteger.toString()}
        ${allowance.toString()}
        ${flowKind.toString()}
        ${commonFlowRows.toString()}
        ${parseFlow.toString()}
        ${parseVoice.toString()}
        const query = (${portalPackageDetail.toString()});
        const timer = setTimeout(() => finish({status:"upstream_error", note:"官网套餐查询超时"}), 6000);
        let done = false;
        function finish(result) {
          if (done) return;
          done = true;
          clearTimeout(timer);
          completion(result);
        }
        query(url => import(url)).then(finish, () => finish({status:"upstream_error", note:"官网套餐查询失败"}));
      })()`, true);
      if (detail?.voice) data.voice = detail.voice;
      if (detail && data.remainingKB.status !== "ok") {
        delete detail.voice;
        data.remainingKB = detail.status === "ok" ? { ...detail, updatedAt: new Date().toISOString() }
          : { ...missing(detail.note), status: detail.status };
      }
    } catch (_) { /* Preserve the more specific page reading if WebView cannot run the fallback. */ }
  }
  return data;
}

async function loginWebsite(interactive, webSession, view = new WebView()) {
  try {
    let openEntry = true;
    if (interactive && webSession === "portal") {
      await view.loadURL(portalHome);
      const page = await waitForPortalPage(view);
      openEntry = !(page?.ready || page?.balance != null);
    }
    if (openEntry) {
      await view.loadURL(webOrigin + "/index.do");
      if (webSession === "portal") {
        // The entry document can finish loading before its redirect to the account portal.
        let origin;
        for (let attempt = 0; attempt < 11; attempt++) {
          try { origin = await view.evaluateJavaScript("location.origin"); }
          catch (_) { origin = null; }
          if ((origin && origin !== "null" && origin !== webOrigin) || attempt === 10) break;
          await new Promise(resolve => Timer.schedule(200, false, resolve));
        }
        if (interactive && origin === portalOrigin) await waitForPortalPage(view);
      }
    }
    if (interactive) await view.present(false);
  } catch (_) { return { status: "电信登录页未能打开" }; }

  let result = await readWebsiteSession(view);
  if (!interactive && account === "default" && config.runsInApp && args.queryParameters?.action === "refresh" &&
      result.data && requiresWebsiteLogin(result.data)) {
    webSteps.push("官网恢复后仍要求验证，打开登录页");
    // Legacy queries navigate the WebView to a JSON response.
    if (await view.evaluateJavaScript("location.origin") !== portalOrigin) await view.loadURL(webOrigin + "/index.do");
    await view.present(false);
    result = await readWebsiteSession(view);
    result.interactive = true;
  }
  return result;
}

function requiresWebsiteLogin(data) {
  return data.balanceFen.status === "login_required" && data.remainingKB.status === "login_required";
}

function recordWebResult(page, data) {
  const states = { ok: "成功", login_required: "要求验证", upstream_error: "请求失败", unknown_format: "无可识别读数" };
  const balance = states[data.balanceFen.status] || "无数据";
  const flow = states[data.remainingKB.status] || "无数据";
  webSteps.push(page + (balance === flow ? balance : "（余额" + balance + "、流量" + flow + "）"));
}

async function readWebsiteSession(view) {
  const currentOrigin = await view.evaluateJavaScript("location.origin");
  if (currentOrigin === portalOrigin) {
    const data = await portalUsage(view);
    const verified = [data.balanceFen, data.remainingKB].some(metric => metric.status === "ok");
    return { data, session: verified ? "portal" : null, status: websiteStatus(data) };
  }
  // Read the session the user actually saw before considering the native HTTP client's cookie jar.
  const observed = await websiteUsage(null, view);
  if (observed.balanceFen.status !== "ok" && observed.remainingKB.status !== "ok") {
    return { data: observed, status: websiteStatus(observed) };
  }
  // A reusable first-party session also works in widget processes with a separate WebView store.
  const probe = await webMetric("remainingKB", null, null);
  const cookie = probe.issuedCookie;
  if (cookie) {
    const data = await websiteUsage(cookie, null);
    const sameReadings = ["balanceFen", "remainingKB"].every(key =>
      observed[key].status === "ok" && data[key].status === "ok" && observed[key].value === data[key].value
    ) && observed.remainingKB.totalKB === data.remainingKB.totalKB && observed.remainingKB.usedKB === data.remainingKB.usedKB;
    if (sameReadings) return { data, session: cookie };
  }
  // Some iOS versions keep the website login inside WebView. Let the browser send its own cookies.
  return { data: observed, session: "browser" };
}

const appKey = "china-telecom.app-account." + account;
const appQueryURL = "https://appfuwu.189.cn:9021/query/qryImportantData";
const appLoginURL = "https://appgologin.189.cn:9031/login/client/userLoginNormal";

function getAppAccount() {
  return Keychain.contains(appKey) ? JSON.parse(Keychain.get(appKey)) : null;
}

// Encrypt locally using the carrier's RSA public key, RSAES-PKCS1-v1_5.
// This function executes in an empty WebView to use WebKit's cryptographic RNG.
function encryptLogin(text) {
  const modulus = BigInt("0xc190b4f5e53855833ebf34e97ab3c18d3e87dd5b359b0a45a791a026eced8b8e43351fb74cbf3922a9dc54d368da9864472d7fd934c0971e73dc5bfb0386214204dd7ca85bf2f20e9561bf50b6ba08d3d7b5efab3e642b62bfb85b8a7d9c0938fdf625299c4968666d7d9701f2a3af6ee543223cca6ad3f5ca04ef2562137f83");
  const message = new TextEncoder().encode(text);
  if (message.length > 117) throw Error("登录参数过长");
  const block = new Uint8Array(128);
  block[1] = 2;
  const paddingEnd = 127 - message.length;
  for (let i = 2; i < paddingEnd;) {
    for (const byte of crypto.getRandomValues(new Uint8Array(128))) {
      if (byte && i < paddingEnd) block[i++] = byte;
    }
  }
  block.set(message, paddingEnd + 1);
  const input = BigInt("0x" + Array.from(block, n => n.toString(16).padStart(2, "0")).join(""));
  let result = input;
  for (let i = 0; i < 16; i++) result = result * result % modulus;
  const hex = (result * input % modulus).toString(16).padStart(256, "0");
  return btoa(String.fromCharCode(...hex.match(/../g).map(n => parseInt(n, 16))));
}

function appTimestamp() {
  return new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace(/\D/g, "");
}

function carrierEncode(value) {
  return Array.from(value, ch => String.fromCharCode(ch.charCodeAt(0) + 2)).join("");
}

async function appRequest(url, profile, fieldData, timestamp) {
  const login = url === appLoginURL;
  const req = new Request(url);
  req.method = "POST";
  req.onRedirect = () => null;
  req.timeoutInterval = 10;
  req.headers = { "Content-Type": "application/json" };
  req.body = JSON.stringify({
    content: { fieldData, attach: login ? "iPhone" : "test" },
    headerInfos: {
      code: login ? "userLoginNormal" : "qryImportantData", clientType: "#12.2.0#channel50#iPhone 14 Pro#",
      timestamp, shopId: "20002", source: "110003", sourcePassword: "Sid98s",
      userLoginName: carrierEncode(profile.phone), ...(login ? {} : { token: profile.token })
    }
  });
  const raw = await req.loadString();
  if (req.response.statusCode === 401 && !login) return null;
  if (req.response.statusCode !== 200) throw Error("掌厅接口暂不可用");
  const reply = JSON.parse(raw);
  if (!reply || typeof reply !== "object") throw Error("掌厅响应异常");
  return reply;
}

async function passwordSession(profile, attempt) {
  const ts = appTimestamp();
  const view = new WebView();
  await view.loadHTML("<!doctype html><meta charset=utf-8>");
  const input = "iPhone 14 15.4.0" + profile.device.slice(0, 12) + profile.phone + ts + profile.password + "0$$$0.";
  const encrypted = await view.evaluateJavaScript("(" + encryptLogin.toString() + ")(" + JSON.stringify(input) + ")");
  if (getAppAccount()?.attempt !== attempt) throw Error("账号已更新");
  const body = await appRequest(appLoginURL, profile, {
    loginType: "4", accountType: "", isChinatelecom: "", systemVersion: "15.4.0", deviceUid: profile.trustedDevice || profile.device,
    phoneNum: carrierEncode(profile.phone), authentication: carrierEncode(profile.password),
    androidId: "", loginAuthCipherAsymmertric: encrypted
  }, ts);
  const reply = body?.responseData;
  const session = reply?.data?.loginSuccessResult;
  if (reply?.resultCode === "0000" && typeof session?.token === "string" && session.token.trim()) {
    return { token: session.token, provinceCode: session.provinceCode || "", cityCode: session.cityCode || "" };
  }
  const code = String(reply?.resultCode || body?.headerInfos?.code || "");
  const messages = { "3005": "电信要求安全验证", "3006": "电信要求验证设备", "3007": "电信提示登录过于频繁",
    "3008": "电信账号已锁定", "3009": "电信服务密码已锁定" };
  const reference = /^[A-Za-z]?\d{1,6}$/.test(code) && code !== "0000" ? "（" + code + "）" : "";
  // Display the carrier's requested action without storing raw responses or identifiers.
  const reasons = [reply?.resultDesc, body?.headerInfos?.reason].filter(s => typeof s === "string");
  if (!messages[code] && reasons.some(s => /(?:请(?:先|使用|通过|进行|完成|输入|获取|采用|用)*|需要|必须)(?:手机)?短信(?:验证码|验证|登录)/.test(s))) {
    throw Error("电信要求短信验证" + reference);
  }
  throw Error(messages[code] || "掌厅登录未成功" + reference + "，请确认掌厅凭据或验证要求");
}

function appReadings(raw) {
  const updatedAt = new Date().toISOString();
  const missing = () => ({ value: null, updatedAt: null, status: "unknown_format" });
  const data = { appId: "china_telecom", accountId: account, balanceFen: missing(), remainingKB: missing() };
  const yuan = raw.balanceInfo?.indexBalanceDataInfo?.balance ?? raw.balance;
  if (/^-?\d+(\.\d{1,2})?$/.test(String(yuan))) {
    const value = Math.round(Number(yuan) * 100);
    if (Number.isSafeInteger(value)) data.balanceFen = { value, updatedAt, status: "ok" };
  }
  const flow = raw.flowInfo?.commonFlow;
  if (flow) {
    try {
      const usedKB = allowance(flow.used);
      const value = allowance(flow.balance);
      const totalKB = flow.total == null ? asInteger(usedKB + value) : allowance(flow.total);
      data.remainingKB = { usedKB, value, totalKB, scope: "general", updatedAt, status: "ok" };
    } catch (_) { /* Leave an unrecognised quota stale. */ }
  }
  const voice = raw.voiceInfo?.voiceDataInfo;
  if (voice) {
    try {
      const total = allowance(voice.total);
      const used = voice.used == null ? total - allowance(voice.balance) : allowance(voice.used);
      if (used >= 0) data.voice = { used, total, updatedAt };
    } catch (_) { /* A missing voice reading must not discard flow and balance. */ }
  }
  return data;
}

async function tokenUsage(profile) {
  const reply = await appRequest(appQueryURL, profile, {
    account: carrierEncode(profile.phone), shopId: "20002", isChinatelecom: "0",
    provinceCode: profile.provinceCode, cityCode: profile.cityCode
  }, appTimestamp());
  if (reply === null || reply?.headerInfos?.code === "X201") return null;
  if (reply?.responseData?.resultCode !== "0000" || !reply.responseData.data) throw Error("掌厅查询异常");
  return appReadings(reply.responseData.data);
}

async function backupUsage(profile) {
  if (profile.cookieSource === "website") return websiteUsage(profile.cookie, null);
  const [balanceFen, remainingKB] = await Promise.all(["balanceFen", "remainingKB"].map(async key => {
    const metric = await queryMetric(key, profile.cookie);
    return metric.status === "ok" ? metric : { ...metric, value: null, updatedAt: null };
  }));
  const voice = remainingKB.voice;
  delete remainingKB.voice;
  return { appId: "china_telecom", accountId: account, balanceFen, remainingKB, voice };
}

async function loadAppUsage(files, profile) {
  const cache = files.joinPath(files.libraryDirectory(), "china-telecom.app." + profile.cacheId + ".json");
  let data = null;
  try { if (files.fileExists(cache)) data = decode(files.readString(cache)); } catch (_) {}
  const last = Math.min(Date.parse(data?.balanceFen.updatedAt), Date.parse(data?.remainingKB.updatedAt));
  const nextRefresh = last + refreshMinutes() * 60000;
  if (config.runsInWidget && data?.balanceFen.status === "ok" && data?.remainingKB.status === "ok" &&
      last <= Date.now() && nextRefresh > Date.now()) return { data, status: "电信查询成功", nextRefresh };
  const save = fresh => saveResult(files, cache, data, fresh, websiteStatus(fresh));
  let uncertain = false;
  if (profile.token) {
    try {
      const fresh = await tokenUsage(profile);
      if (fresh) return save(fresh);
    } catch (_) { uncertain = true; }
  }
  if (profile.cookie) {
    try {
      const fresh = await backupUsage(profile);
      if (!requiresWebsiteLogin(fresh)) return save(fresh);
    } catch (_) { uncertain = true; }
  }
  if (uncertain) return { data, status: "查询异常，已保留上次读数" };

  // Re-read before reserving the only password attempt for this credential generation.
  const current = getAppAccount();
  if (current?.revision !== profile.revision || current.token !== profile.token) return { data, status: "账号已更新，稍后刷新" };
  if (current.pause) return { data, status: current.pause };
  if (Date.now() - (current.loginAt || 0) < 3600000) return { data, status: "近期已登录，稍后再查" };
  const attempt = UUID.string();
  const reserved = { ...current, attempt, loginAt: Date.now(), pause: "密码登录已暂停，请在账号设置中确认" };
  Keychain.set(appKey, JSON.stringify(reserved));
  let session;
  try { session = await passwordSession(profile, attempt); }
  catch (error) {
    const status = /^电信|^掌厅登录未成功/.test(error.message) ? error.message : "登录请求未完成";
    const pause = status + " · 已暂停重试";
    if (getAppAccount()?.attempt === attempt) Keychain.set(appKey, JSON.stringify({ ...reserved, pause }));
    return { data, status: pause };
  }
  if (getAppAccount()?.attempt !== attempt) return { data, status: "账号已更新，稍后刷新" };
  const updated = { ...reserved, ...session, pause: "", attempt: "" };
  Keychain.set(appKey, JSON.stringify(updated));
  try {
    const fresh = await tokenUsage(updated);
    if (fresh) return save(fresh);
    const pause = "新登录凭据未被接受 · 已暂停重试";
    const stored = getAppAccount();
    if (stored?.revision === updated.revision && stored.token === updated.token) {
      Keychain.set(appKey, JSON.stringify({ ...stored, pause }));
    }
    return { data, status: pause };
  } catch (_) { /* The new token is already saved. Do not repeat the login. */ }
  return { data, status: "登录后查询未成功，已保留上次读数" };
}

async function configureApp() {
  const prior = getAppAccount();
  const form = new Alert();
  form.title = "掌厅账号";
  form.message = "填写中国电信手机营业厅使用的服务密码。天翼账号网页登录请选「登录中国电信」。编辑同一号码时留空可保留密码和 Cookie，Cookie 填 - 可移除。";
  form.addTextField("手机号", prior?.phone || "");
  form.addSecureTextField("服务密码");
  form.addSecureTextField("同一号码的 e.dlife.cn 查询 Cookie（可选）");
  form.addTextField("本机已验证的掌厅设备 ID（可选）", prior?.trustedDevice || "");
  form.addAction(prior?.pause ? "确认设置并恢复一次登录" : "保存并查询");
  form.addCancelAction("取消");
  if (await form.presentAlert() < 0) return null;
  const phone = form.textFieldValue(0).trim();
  const same = phone === prior?.phone ? prior : null;
  const password = form.textFieldValue(1) || same?.password || "";
  const inputCookie = form.textFieldValue(2).trim();
  const trustedDevice = form.textFieldValue(3).trim();
  let cookie = inputCookie === "-" ? "" : inputCookie || same?.cookie || "";
  let cookieSource = inputCookie ? "portal" : same?.cookieSource || "portal";
  let problem;
  if (!/^1[3-9]\d{9}$/.test(phone)) problem = "请输入有效的 11 位手机号";
  else if (!password.trim()) problem = "请输入手机营业厅的服务密码";
  else if (cookie && (!cookie.includes("=") || /[\r\n]/.test(cookie))) problem = "请核对备用 Cookie";
  else if (!/^[\w-]{0,128}$/.test(trustedDevice)) problem = "请核对可选的设备 ID";
  if (problem) {
    const warning = new Alert();
    warning.title = problem;
    warning.addAction("好");
    await warning.presentAlert();
    return null;
  }
  if (!prior && !inputCookie) {
    const web = Keychain.contains(webKey) ? Keychain.get(webKey) : "";
    const hasWebCookie = web.includes("=");
    if (hasWebCookie || Keychain.contains(pairingKey)) {
      const choice = new Alert();
      choice.title = "沿用同号码的备用 Cookie？";
      choice.message = "仅在确认原配置也属于尾号 " + phone.slice(-4) + " 时选择沿用。";
      choice.addAction("仅使用掌厅账号");
      choice.addAction(hasWebCookie ? "沿用网页 Cookie" : "读取已配对的 Loon Cookie");
      choice.addCancelAction("取消");
      const selected = await choice.presentAlert();
      if (selected < 0) return null;
      if (selected === 1 && hasWebCookie) { cookie = web; cookieSource = "website"; }
      else if (selected === 1) {
        try {
          const reply = await local("credential", Keychain.get(pairingKey));
          if (reply.code !== 200) throw Error();
          cookie = credential(reply.raw).auth.cookie;
        } catch (_) {
          const warning = new Alert();
          warning.title = "未读到 Loon 凭据，请核对配对或选择仅使用掌厅账号";
          warning.addAction("好");
          await warning.presentAlert();
          return null;
        }
      }
    }
  }
  const allowRetry = same?.pause || (same && (password !== same.password || trustedDevice !== same.trustedDevice));
  const profile = { ...same, phone, password, cookie, cookieSource, trustedDevice,
    device: same?.device || BigInt("0x" + UUID.string().replace(/-/g, "")).toString().slice(0, 16),
    revision: UUID.string(), cacheId: same?.cacheId || UUID.string(), attempt: "", pause: "",
    loginAt: allowRetry ? 0 : same?.loginAt || 0 };
  Keychain.set(appKey, JSON.stringify(profile));
  return "query";
}

async function configure(existing, website) {
  const alert = new Alert();
  alert.title = "中国电信 · " + account;
  const profile = getAppAccount();
  alert.message = profile ? "掌厅账号 · 尾号 " + profile.phone.slice(-4) : "可用手机号和服务密码查询话费和流量。";
  if (profile?.pause) alert.message += "\n" + profile.pause;
  if (!profile && website) alert.message = lastWebReports() || alert.message;
  const choices = [];
  if (existing || website || profile) choices.push(["立即查询", "query"]);
  choices.push([profile ? "编辑掌厅账号" : "手机号和服务密码", "password"]);
  if (profile) choices.push(["移除掌厅账号", "remove"]);
  if (account === "default") choices.push(["登录中国电信", "login"]);
  choices.push([website ? "切换为 Loon 配对" : "设置配对码", "pair"]);
  choices.push(["设置刷新间隔", "interval"]);
  for (const [label] of choices) alert.addAction(label);
  alert.addCancelAction("取消");
  const action = await alert.presentAlert();
  if (action < 0) return null;
  if (choices[action][1] === "password") return configureApp();
  if (choices[action][1] === "remove") {
    const confirm = new Alert();
    confirm.title = "移除本机保存的掌厅账号及余量缓存？";
    confirm.addDestructiveAction("移除");
    confirm.addCancelAction("取消");
    if (await confirm.presentAlert() >= 0) {
      const fm = FileManager.local();
      const cache = fm.joinPath(fm.libraryDirectory(), "china-telecom.app." + profile.cacheId + ".json");
      if (fm.fileExists(cache)) fm.remove(cache);
      Keychain.remove(appKey);
    }
    return null;
  }
  if (choices[action][1] === "interval") {
    const form = new Alert();
    form.title = "自动刷新间隔";
    form.message = "单位为分钟，例如 30、60 或 120。iOS 决定实际刷新时间。";
    form.addTextField("分钟", String(refreshMinutes()));
    form.addAction("保存");
    form.addCancelAction("取消");
    if (await form.presentAlert() < 0) return null;
    const value = form.textFieldValue(0).trim();
    if (!validMinutes(value)) {
      const warning = new Alert();
      warning.title = "请输入正整数分钟";
      warning.addAction("好");
      await warning.presentAlert();
      return null;
    }
    Keychain.set(intervalKey, String(Number(value)));
    return "query";
  }
  if (choices[action][1] !== "pair") return choices[action][1];
  const form = new Alert();
  form.title = "设置配对码";
  form.addSecureTextField("20–128 位字母、数字、下划线或短横线");
  form.addAction("保存并查询");
  form.addCancelAction("取消");
  if (await form.presentAlert() < 0) return false;
  const value = form.textFieldValue(0).trim();
  if (!/^[A-Za-z0-9_-]{20,128}$/.test(value)) {
    const warning = new Alert();
    warning.title = "配对码格式有误";
    warning.addAction("好");
    await warning.presentAlert();
    return false;
  }
  Keychain.set(pairingKey, value);
  if (profile) Keychain.remove(appKey);
  if (website) Keychain.remove(webKey);
  return "query";
}

async function loadUsage(action) {
  const files = FileManager.local();
  if (action !== "login") {
    try {
      const profile = getAppAccount();
      if (profile) return { ...await loadAppUsage(files, profile), appStyle: true };
    } catch (_) { return { data: null, status: "掌厅账号暂不可用", appStyle: true }; }
  }
  let webSession;
  let keychainFailed = false;
  try { if (Keychain.contains(webKey)) webSession = Keychain.get(webKey); }
  catch (_) { keychainFailed = true; }
  const website = action === "login" || !!webSession;
  const cache = files.joinPath(files.libraryDirectory(), (website ? "china-telecom.web." : "china-telecom-") + account + ".json");
  let data = null;
  try { if (files.fileExists(cache)) data = decode(files.readString(cache)); } catch (_) {}
  if (keychainFailed) return { data, status: "钥匙串暂不可用" };
  if (website) {
    if (config.runsInWidget && action === "query" && data?.balanceFen?.status === "ok" && data.remainingKB.status === "ok") {
      const last = Math.min(Date.parse(data.balanceFen.updatedAt), Date.parse(data.remainingKB.updatedAt));
      const nextRefresh = last + refreshMinutes() * 60000;
      if (last <= Date.now() && nextRefresh > Date.now()) return { data, status: "电信查询成功", nextRefresh };
    }
    let fresh;
    let view;
    try {
      if (action !== "login") {
        if (webSession === "portal") {
          view = new WebView();
          await view.loadURL(portalHome);
          fresh = await portalUsage(view);
        } else {
          if (webSession === "browser") view = new WebView();
          fresh = await websiteUsage(webSession, view);
        }
      }
      if (fresh) recordWebResult(webSession === "portal" ? "账户页" : "余量查询", fresh);
      const states = fresh && [fresh.balanceFen.status, fresh.remainingKB.status];
      if (action === "login" || (states.includes("login_required") && !states.includes("ok"))) {
        const result = await loginWebsite(action === "login", webSession, view);
        if (result.data) recordWebResult(result.interactive || action === "login" ? "关闭登录页后" : "官网恢复后", result.data);
        else webSteps.push("官网入口未打开");
        if (!result.session) {
          if (result.data) {
            if (!data) data = result.data;
            else for (const key of ["balanceFen", "remainingKB"]) data[key].note = result.data[key].note;
          }
          return { data, status: result.status };
        }
        Keychain.set(webKey, result.session);
        if (action === "login" && Keychain.contains(appKey)) Keychain.remove(appKey);
        fresh = result.data;
        data = null; // The account returned by the login entry may have changed.
      }
    } catch (_) { webSteps.push("网页查询失败"); return { data, status: "网页查询暂不可用" }; }
    return saveResult(files, cache, data, fresh, websiteStatus(fresh));
  }
  let pairing;
  try {
    if (Keychain.contains(pairingKey)) pairing = Keychain.get(pairingKey);
  } catch (_) { return { data, status: "钥匙串暂不可用" }; }
  if (!pairing) return { data, status: "请在 Scriptable 中登录或配对" };
  let fresh;
  let status;
  let reply;
  try { reply = await local("credential", pairing); }
  catch (_) { return { data, status: "本机接口未连通" }; }
  if (reply.code === 403 || reply.code === 503) return { data, status: "请检查两端配对码" };
  try {
    if (reply.code === 200) {
      fresh = await queryUsage(credential(reply.raw), pairing, data);
      status = resultStatus(fresh);
      if (fresh.balanceFen.status === "ok" && fresh.remainingKB.status === "ok") status = "电信查询成功";
      if ([fresh.balanceFen.status, fresh.remainingKB.status].includes("login_required")) status = "登录态失效，请更新凭据";
    } else if (reply.code === 404 && JSON.parse(reply.raw).error === "missing") {
      // The app's own observations are available before an independent query session is configured.
      const snapshot = await local("usage", pairing);
      if (snapshot.code !== 200) return { data, status: "读取本机余量失败" };
      fresh = decode(snapshot.raw);
      status = resultStatus(fresh);
      if (status === "已读取 App 查询结果") status = "App 记录 · 请配置查询凭据";
    } else {
      return { data, status: reply.code === 404 ? "请核对账号别名" : "本机接口异常" };
    }
  } catch (_) { return { data, status: "本机接口数据异常" }; }
  return saveResult(files, cache, data, fresh, status);
}

function saveResult(files, cache, data, fresh, status) {
  if (data?.voice && (!fresh.voice || Date.parse(fresh.voice.updatedAt) < Date.parse(data.voice.updatedAt))) {
    fresh.voice = { ...data.voice, cached: true };
  }
  for (const key of ["balanceFen", "remainingKB"]) {
    if (data?.[key]?.value != null && (fresh[key].value === null ||
        Date.parse(fresh[key].updatedAt) < Date.parse(data[key].updatedAt))) {
      fresh[key] = { ...data[key], status: fresh[key].status, note: fresh[key].note };
    }
  }
  try { files.writeString(cache, JSON.stringify(fresh)); }
  catch (_) { return { data: fresh, status: "缓存写入失败" }; }
  return { data: fresh, status };
}

async function main() {
  let result = { data: null, status: "账号别名无效" };
  if (/^[A-Za-z0-9_-]{1,32}$/.test(account)) {
    let action = "query";
    if (config.runsInApp && args.queryParameters?.action !== "refresh") {
      action = await configure(Keychain.contains(pairingKey), Keychain.contains(webKey));
    }
    if (!action) return;
    result = await loadUsage(action);
  }
  saveWebReport();
  const widget = draw(result.data, result.status, result.nextRefresh, result.appStyle);
  Script.setWidget(widget);
  if (config.runsInApp) await widget.presentSmall();
}

await main();
Script.complete();
