// Variables used by Scriptable.
// icon-color: green; icon-glyph: signal;

const shop = "https://shop.10086.cn/i/";
const plans = shop + "?f=packremainqry";
const ssoCheck = "https://login.10086.cn/SSOCheck.action?channelID=12003&backUrl=" + encodeURIComponent(shop);

const webSteps = [];
const webReportKey = "china-mobile.last-web-query.";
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

const intervalKey = "china-mobile.refresh-minutes";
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

// China Mobile wordmark from anker1209/icon (zgyd-big.png), bundled for offline use.
const mobileLogo = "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";

function draw(data, status, nextRefresh) {
  const w = new ListWidget();
  w.backgroundColor = new Color("#FFFFFF");
  w.setPadding(5, 12, 5, 12);
  const showStatus = Boolean(status);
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
  const logo = header.addImage(Image.fromData(Data.fromBase64String(mobileLogo)));
  logo.imageSize = new Size(108, 34);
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
    ? flowValue(metric.usedKB) + "/" + flowValue(metric.totalKB) : "0MB/0MB";
  detail("antenna.radiowaves.left.and.right", "#00AAF4", "流量", traffic);
  w.addSpacer(rowGap);
  detail("phone.fill", "#20BA64", "通话", voice ? voice.used + "分钟/" + voice.total + "分钟" : "0分钟/0分钟");
  w.addSpacer(rowGap);
  const dates = [data?.balanceFen, metric?.usedKB != null ? metric : null, voice]
    .map(m => Date.parse(m?.updatedAt)).filter(Number.isFinite);
  detail("arrow.triangle.2.circlepath", "#FB6967", "时间", dates.length ? shortDate(Math.min(...dates)) : "—", 10);
  if (showStatus) {
    w.addSpacer(2);
    textIn(w, status, 9, muted);
  }
  w.addSpacer();
  w.refreshAfterDate = new Date(nextRefresh || Date.now() + refreshMinutes() * 60000);
  const runURL = URLScheme.forRunningScript();
  w.url = runURL + (runURL.includes("?") ? "&" : "?") + "action=refresh";
  return w;
}

// This function runs inside the official shop WebView. Only numeric readings leave it.
function readShop(kind) {
  const visible = node => !!node?.getClientRects().length;
  if (location.origin !== "https://shop.10086.cn" || !location.pathname.startsWith("/i/")) {
    if (location.origin !== "https://login.10086.cn") return null;
    const fields = document.querySelectorAll("input[type=password], input[type=tel], input[autocomplete=one-time-code], input#account");
    return Array.from(fields).some(visible) ? { login: true } : null;
  }
  if (visible(document.querySelector("#unlogin"))) return { login: true };
  if (kind === "balance") {
    const el = document.querySelector("#stc_balance");
    if (!visible(el) || el.classList.contains("sub-site-loading")) return null;
    const text = el.textContent.trim();
    const fen = Math.round(Number(text) * 100);
    return /^-?\d+(?:\.\d{1,2})?$/.test(text) && Number.isSafeInteger(fen) ? { balanceFen: { value: fen } } : null;
  }
  const tables = document.querySelectorAll("#mealInfo table.ued-table");
  if (!tables.length && !visible(document.querySelector("#remain-block"))) return null;

  const totals = {
    flow: { used: 0, total: 0, valid: true },
    voice: { used: 0, total: 0, valid: true }
  };
  let hasParsedRows = false;
  function quantity(match, voice) {
    if (!match) return null;
    const factor = (voice ? { "分钟": 1 } : { KB: 1, MB: 1024, GB: 1048576 })[match[2].toUpperCase()];
    const n = Number(match[1]) * factor;
    if (!Number.isFinite(n) || (voice && !Number.isInteger(n))) return null;
    return Number.isSafeInteger(Math.round(n)) ? Math.round(n) : null;
  }
  for (const table of tables) {
    const packageName = table.rows[0]?.textContent || "";
    if (/已失效/.test(packageName)) continue;
    for (const row of table.rows) {
      const title = row.querySelector("span[title]");
      if (!title) continue;
      const resource = title.textContent.trim();
      const label = row.textContent.replace(/\s+/g, "");
      const rest = row.nextElementSibling?.querySelector("p")?.textContent.replace(/\s+/g, "") || "";
      const total = label.match(/共(\d+(?:\.\d+)?)(KB|MB|GB|分钟)$/i);
      const remaining = rest.match(/^剩余(\d+(?:\.\d+)?)(KB|MB|GB|分钟)$/i);
      if (total && remaining) hasParsedRows = true;
      const name = (packageName + " " + resource).replace(/非定向/g, "通用")
        .replace(/(?:不含|不包括|不包含)港澳台(?:地区)?/g, "");
      const isVoice = /语音|通话|主叫/.test(resource) ||
        (/分钟$/.test(label) && /^(?:\d+-)?(?:国内|全国|本地)$/.test(resource));
      if (/视频通话|WLAN|短信|彩信/i.test(resource)) continue;
      if (!isVoice && !/(?:KB|MB|GB)$/i.test(label) && !/流量/.test(resource)) continue;
      if (!isVoice && (/^10-/.test(resource) || /定向|专属|专用|免流|闲时|夜间|限时段|校园|省内|本地|区域|漫游|国际|港澳台/.test(name))) continue;
      const metric = isVoice ? totals.voice : totals.flow;
      if (!isVoice && !/通用|(?:全国|国内)(?:移动数据|上网)?流量/.test(name) &&
          !/^(?:\d+-)?(?:国内|全国)$/.test(resource)) {
        metric.valid = false;
        continue;
      }
      const limit = quantity(total, isVoice);
      const left = quantity(remaining, isVoice);
      if (limit == null || left == null || left > limit) { metric.valid = false; continue; }
      metric.total += limit;
      metric.used += limit - left;
    }
  }
  if (!hasParsedRows) return null;
  const usable = m => m.valid && Number.isSafeInteger(m.total) && Number.isSafeInteger(m.used);
  return {
    remainingKB: usable(totals.flow) ? { usedKB: totals.flow.used, totalKB: totals.flow.total } : null,
    voice: usable(totals.voice) ? { used: totals.voice.used, total: totals.voice.total } : null
  };
}

async function openPage(view, url) {
  const request = new Request(url);
  request.timeoutInterval = 6;
  await view.loadRequest(request);
}

async function readLoaded(view, kind, waitMs) {
  const end = Date.now() + waitMs;
  const read = `(${readShop.toString()})(${JSON.stringify(kind)})`;
  let loginSince;
  while (true) {
    let result;
    try { result = await view.evaluateJavaScript(read); }
    catch (_) { /* A redirect can replace the document while it is being read. */ }
    if (result?.login) loginSince ??= Date.now();
    else loginSince = null;
    const confirmLoginMs = config.runsInWidget ? 720 : 2400;
    if (result && (!result.login || Date.now() - loginSince >= confirmLoginMs)) return result;
    const left = end - Date.now();
    if (left <= 0) return { unavailable: "timeout" };
    await new Promise(resolve => Timer.schedule(Math.min(left, 180), false, resolve));
  }
}

async function readPage(view, kind, deadline, url = kind === "balance" ? shop : plans) {
  let timer;
  let result;
  try {
    const left = deadline - Date.now();
    if (left <= 0) return { unavailable: "timeout" };
    const limit = new Promise(resolve => {
      timer = Timer.schedule(left, false, () => resolve({ unavailable: "timeout" }));
    });
    const load = async () => {
      await openPage(view, url);
      const remaining = deadline - Date.now();
      if (remaining <= 0) return { unavailable: "timeout" };
      return readLoaded(view, kind, Math.min(remaining, 4500));
    };
    result = await Promise.race([limit, load()]);
  } catch (_) { result = { unavailable: "connection" }; }
  finally {
    timer?.invalidate();
    const page = url === ssoCheck ? "恢复登录" : kind === "balance" ? "余额页" : "套餐页";
    const status = !result || result.unavailable === "timeout" ? "超时" : result.unavailable ? "连接失败" :
      result.login ? "要求验证" : result.balanceFen || result.remainingKB || result.voice ? "已读到数据" : "无可识别读数";
    webSteps.push(page + status);
  }
  return result;
}

async function query(showLogin, existingView) {
  let view = existingView || new WebView();
  let packages;
  if (showLogin) {
    if (!existingView) {
      const page = await readPage(view, "plans", Date.now() + 12000);
      if (page.login) {
        const accountPage = await readPage(view, "balance", Date.now() + 12000, ssoCheck);
        if (accountPage.balanceFen) await openPage(view, plans);
      }
    }
    await view.present(false);
    try {
      const current = await readLoaded(view, "plans", 0);
      if (current?.remainingKB || current?.voice) packages = current;
    } catch (_) { /* The login flow may have ended on another page. */ }
  }
  let balance;
  let recovered = false;
  const deadline = Date.now() + (config.runsInWidget ? 8000 : 24000);
  if (config.runsInWidget) {
    // A WebView navigation can outlive Request.timeoutInterval. Cap both pages together.
    balance = await readPage(view, "balance", deadline - 4000);
    if (balance.unavailable) view = new WebView();
    if (!balance.login) packages = await readPage(view, "plans", deadline);
  } else {
    packages = packages || await readPage(view, "plans", Date.now() + 12000);
    if (!packages.login) balance = await readPage(view, "balance", Date.now() + 12000);
  }
  if ((packages?.login || balance?.login) && !balance?.balanceFen && !packages?.remainingKB && !packages?.voice) {
    if (showLogin) return { login: true };
    // The shop and the carrier's single sign-on service have separate sessions.
    const recoveryDeadline = config.runsInWidget ? Date.now() + 4500 : deadline;
    balance = await readPage(view, "balance", recoveryDeadline, ssoCheck);
    if (balance.login) return { login: true, view };
    if (balance.unavailable) return balance;
    packages = await readPage(view, "plans", recoveryDeadline);
    if (packages.login && !balance.balanceFen) return { login: true, view };
    recovered = true;
  }
  return { recovered, remainingKB: packages?.remainingKB, voice: packages?.voice, balanceFen: balance?.balanceFen,
    unavailable: packages?.unavailable || balance?.unavailable };
}

const fields = ["balanceFen", "remainingKB", "voice"];
const files = FileManager.local();
const cachePath = files.joinPath(files.libraryDirectory(), "china-mobile.shop.v1.json");
function validMetric(key, metric) {
  if (!metric) return false;
  if (key === "balanceFen") return Number.isSafeInteger(metric.value);
  const [used, total] = key === "voice" ? [metric.used, metric.total] : [metric.usedKB, metric.totalKB];
  return Number.isSafeInteger(used) && Number.isSafeInteger(total) && used >= 0 && used <= total;
}

function readCache() {
  const data = {};
  try {
    if (!files.fileExists(cachePath)) return data;
    const saved = JSON.parse(files.readString(cachePath));
    for (const key of fields) {
      if (validMetric(key, saved[key]) && Number.isFinite(Date.parse(saved[key].updatedAt))) data[key] = saved[key];
    }
    data.pendingLogin = saved.pendingLogin === true;
    data.complete = !data.pendingLogin && saved.complete === true && fields.every(k => data[k]);
    if (Number.isFinite(Date.parse(saved.checkedAt))) {
      data.checkedAt = saved.checkedAt;
      data.missing = fields.filter(k => Array.isArray(saved.missing) && saved.missing.includes(k));
    }
    data.session = Number.isSafeInteger(saved.session) ? saved.session : 0;
  } catch (_) { /* A missing or damaged cache is treated as a first run. */ }
  return data;
}

async function loadUsage(action) {
  const cached = readCache();
  const started = Date.now();
  const tap = config.runsInApp && args.queryParameters?.action === "refresh";
  if (config.runsInWidget && !cached.session && !fields.some(k => cached[k])) {
    return { data: cached, status: "点此打开 Scriptable 查询" };
  }
  if (config.runsInWidget && !cached.pendingLogin && (cached.complete || cached.checkedAt)) {
    const last = cached.checkedAt ? Date.parse(cached.checkedAt) : Math.min(...fields.map(key => Date.parse(cached[key].updatedAt)));
    const nextRefresh = last + refreshMinutes() * 60000;
    if (last <= Date.now() && nextRefresh > Date.now()) return { data: cached, status: missingStatus(cached.missing || []), nextRefresh };
  }
  let interactive = action === "login";
  let fresh;
  // Keep old readings for a failed login, but never merge them into a later number's results.
  async function loginAndQuery(view) {
    const previous = readCache();
    previous.session = (previous.session || 0) + 1;
    previous.pendingLogin = true;
    previous.complete = false;
    files.writeString(cachePath, JSON.stringify(previous));
    return query(true, view);
  }
  try {
    fresh = interactive ? await loginAndQuery() : await query(false);
    if (tap && fresh.login && !interactive) { interactive = true; fresh = await loginAndQuery(fresh.view); }
  } catch (_) { return { data: cached, status: "移动网厅暂不可用" }; }
  if (fresh.login) return { data: cached, status: config.runsInApp ? "请在移动网厅登录" : "后台会话不可用 · 点此刷新" };
  const missing = fields.filter(k => !validMetric(k, fresh[k]));
  if (missing.length === fields.length) {
    const status = fresh.unavailable === "timeout" ? "网厅加载超时 · 点此重试" :
      fresh.unavailable ? "网厅连接失败 · 点此重试" : "网厅未返回可识别读数";
    return { data: cached, status };
  }
  const latest = readCache();
  if (!interactive && ((latest.session || 0) !== (cached.session || 0) ||
      fields.some(key => Date.parse(latest[key]?.updatedAt) > started))) {
    return { data: latest, status: missingStatus(latest.missing || fields.filter(key => !latest[key])) };
  }
  // A login window can switch numbers. Start its successful result in a fresh cache.
  const data = interactive || fresh.recovered || latest.pendingLogin ? { session: latest.session } : latest;
  const updatedAt = new Date().toISOString();
  for (const key of fields) if (validMetric(key, fresh[key])) data[key] = { ...fresh[key], updatedAt };
  data.complete = missing.length === 0;
  data.checkedAt = updatedAt;
  data.missing = missing;
  try { files.writeString(cachePath, JSON.stringify(data)); }
  catch (_) { return { data, status: "本机缓存写入失败" }; }
  return { data, status: missingStatus(missing) };
}

function missingStatus(missing) {
  const labels = [];
  if (missing.includes("balanceFen")) labels.push("余额");
  if (missing.includes("voice")) labels.push("通话");
  return labels.length ? labels.join("、") + "未更新" : "";
}

async function configure() {
  const menu = new Alert();
  menu.title = "中国移动";
  menu.message = lastWebReports();
  menu.addAction("立即查询");
  menu.addAction("登录中国移动");
  menu.addAction("设置刷新间隔");
  menu.addCancelAction("取消");
  const choice = await menu.presentAlert();
  if (choice < 0) return null;
  if (choice < 2) return choice === 1 ? "login" : "query";
  const form = new Alert();
  form.title = "自动刷新间隔";
  form.message = "输入正整数分钟，实际刷新时间由 iOS 决定。";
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

async function main() {
  const manual = config.runsInApp && args.queryParameters?.action !== "refresh";
  const action = manual ? await configure() : "query";
  if (!action) return;
  const result = await loadUsage(action);
  saveWebReport();
  const widget = draw(result.data, result.status, result.nextRefresh);
  Script.setWidget(widget);
  if (config.runsInApp) await widget.presentSmall();
}

await main();
Script.complete();
