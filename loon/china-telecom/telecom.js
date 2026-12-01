// Each metric has its own key because the app can receive both responses concurrently.
const origin = "https://telecom-widget.invalid";
const account = $argument.account;
const validAccount = typeof account === "string" && /^[a-zA-Z0-9_-]{1,32}$/.test(account);
const prefix = "simbox:v1:cache:china_telecom:" + account + ":";
const credentialKey = "simbox:v1:credentials:china_telecom:" + account;

function provision() {
  const cookie = $argument.session;
  if (!validAccount || typeof cookie !== "string" || !cookie.trim() || /[\r\n]/.test(cookie) ||
      !cookie.split(";").every(part => /^[^\s=;]+=[^;]*$/.test(part.trim()))) {
    return "请核对账号别名和 Cookie 格式";
  }
  const previous = JSON.parse($persistentStore.read(credentialKey) || "null");
  if (previous?.auth.cookie === cookie.trim()) return "已保存相同凭据";
  const record = { appId: "china_telecom", accountId: account, revision: (previous?.revision || 0) + 1,
    capturedAt: new Date().toISOString(), expiresAt: null, source: "manual", status: "available",
    auth: { cookie: cookie.trim() } };
  return $persistentStore.write(JSON.stringify(record), credentialKey) ? "已保存，可以清空输入项" : "本机保存失败";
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

function readMetric(name) {
  const raw = $persistentStore.read(prefix + name);
  if (raw) {
    const metric = JSON.parse(raw);
    if (name === "remainingKB" && metric.value != null && metric.scope !== "general") {
      return { value: null, updatedAt: null, status: "missing" };
    }
    const record = { value: metric.value, updatedAt: metric.updatedAt, status: metric.status };
    if (metric.scope === "general") record.scope = metric.scope;
    if (name === "remainingKB" && Number.isSafeInteger(metric.totalKB) && Number.isSafeInteger(metric.usedKB)) {
      record.totalKB = metric.totalKB;
      record.usedKB = metric.usedKB;
    }
    return record;
  }
  return { value: null, updatedAt: null, status: "missing" };
}

function capture() {
  const headers = $request.headers || {};
  if (Object.keys(headers).some(key => key.toLowerCase() === "x-telecom-widget")) return;
  const match = /^https:\/\/e\.dlife\.cn\/user\/(balance|package_detail)\.do(?:\?|$)/.exec($request.url);
  if (!validAccount || !match) return;
  const metric = match[1] === "balance" ? "balanceFen" : "remainingKB";
  const httpStatus = Number($response.status);
  let status = httpStatus === 401 ? "login_required" : "upstream_error";
  let values = null;
  let voice = null;
  if (httpStatus === 200) {
    status = "unknown_format";
    try {
      const body = JSON.parse($response.body);
      if (metric === "balanceFen") {
        values = { value: asInteger(body.totalBalanceAvailable) };
      } else {
        voice = parseVoice(body);
        values = parseFlow(body);
      }
    } catch (_) { /* Keep the previous successful observation. */ }
  }
  let record;
  if (values === null) {
    record = readMetric(metric);
    record.status = status;
  } else {
    record = { ...values, updatedAt: new Date().toISOString(), status: "ok" };
  }
  $persistentStore.write(JSON.stringify(record), prefix + metric);
  if (metric === "remainingKB") {
    if (!voice) {
      const previous = JSON.parse($persistentStore.read(prefix + "voice") || "null");
      if (previous) voice = { ...previous, cached: true };
    }
    if (voice) $persistentStore.write(JSON.stringify(voice), prefix + "voice");
  }
}

function json(status, data) {
  return { response: { status, headers: {
    "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store"
  }, body: JSON.stringify(data) } };
}

function serve() {
  if ($request.method !== "GET") return json(405, { error: "method" });
  if ($request.url === origin + "/v1/health") return json(200, { version: 1 });
  const credential = $request.url === origin + "/v1/credential/china_telecom/" + account;
  if (!validAccount || (!credential && $request.url !== origin + "/v1/usage/china_telecom/" + account)) {
    return json(404, { error: "path" });
  }
  const code = $argument.pairing;
  if (typeof code !== "string" || !/^[a-zA-Z0-9_-]{20,128}$/.test(code)) return json(503, { error: "unpaired" });
  const headers = $request.headers || {};
  const key = Object.keys(headers).find(name => name.toLowerCase() === "authorization");
  if (headers[key] !== "Bearer " + code) return json(403, { error: "pairing" });
  if (credential) {
    const raw = $persistentStore.read(credentialKey);
    return raw ? json(200, JSON.parse(raw)) : json(404, { error: "missing" });
  }
  return json(200, { appId: "china_telecom", accountId: account,
    balanceFen: readMetric("balanceFen"), remainingKB: readMetric("remainingKB"),
    voice: JSON.parse($persistentStore.read(prefix + "voice") || "null") });
}

if (typeof $request === "undefined") {
  let content;
  try { content = provision(); } catch (_) { content = "本机保存失败"; }
  $done({ title: "电信查询凭据", content });
} else if (typeof $response === "undefined") {
  let reply;
  try { reply = serve(); } catch (_) { reply = json(500, { error: "storage" }); }
  $done(reply);
} else {
  try { capture(); } catch (_) { /* A local store failure must not interrupt the app. */ }
  $done({});
}
