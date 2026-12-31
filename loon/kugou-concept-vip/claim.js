/* global $httpClient, $persistentStore, $notification, $done, $argument, $request, console, setTimeout */
(function () {
  "use strict";
  var AUTH_KEY = "kgcv.auth.v1";
  var NATIVE_KEY = "kgcv.native.v1";
  var STATE_KEY = "kgcv.claim.v1";
  var REFRESH_KEY = "kgcv.refresh.v1";
  var DAY = 24 * 60 * 60 * 1000;
  var CHECK_INTERVAL = 30 * 60 * 1000;
  var action = typeof $argument === "undefined" ? "" : $argument;
  var manual = action === "manual";
  var queryOnly = action === "query";
  var SALT = "LnT6xpN3khm36zse0QzvmgTZ3waWdRSA";
  var BASE_URL = "https://gateway.kugou.com";
  function read(key) {
    try { return JSON.parse($persistentStore.read(key) || "null"); }
    catch (_) { return null; }
  }
  function write(key, value) {
    if (!$persistentStore.write(JSON.stringify(value), key)) throw new Error("本地状态保存失败");
  }
  function todayLocal(at) {
    var d = at == null ? new Date() : new Date(at);
    return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  }
  function localTime(at) {
    var d = new Date(at);
    return todayLocal(at) + " " + [d.getHours(), d.getMinutes(), d.getSeconds()].map(function (v) {
      return String(v).padStart(2, "0");
    }).join(":");
  }
  function nextTime(state) {
    if (state.status === "confirmed" && Number.isFinite(state.claimedAt)) return state.claimedAt + DAY;
    if (state.status === "cooldown" && Number.isFinite(state.retryAt)) return state.retryAt;
    return 0;
  }
  function nextHint(state) {
    return nextTime(state) ? "下次可领取时间约为 " + localTime(nextTime(state)) + "。" : "";
  }
  function uncertain(state, userid, today) {
    return state && state.userid === userid && state.status === "uncertain" &&
      (state.date === today || state.attemptedAt + DAY > Date.now());
  }
  function blocked(state, userid, today) {
    if (!state || state.userid !== userid || queryOnly) return false;
    if (state.status === "confirmed" && state.date === today) {
      if (manual) notify("今天已确认领取，跳过重复请求。" + nextHint(state));
      return true;
    }
    if (nextTime(state) > Date.now()) {
      if (manual) notify(state.status === "cooldown" ? "领取冷却中，下次检查时间 " + localTime(state.retryAt) + "。" :
        "距离上次领取未满 24 小时。" + nextHint(state));
      return true;
    }
    return !manual && uncertain(state, userid, today) && state.checked;
  }
  function notify(message) {
    console.log("酷狗每日 VIP：" + message);
    $notification.post("酷狗概念版每日 VIP", todayLocal(), message);
  }
  function warn(reason, message) {
    // A broken configuration should not send the same alert every half hour.
    if (!manual && !queryOnly) {
      var key = "kgcv.notice.v1";
      var last = read(key);
      if (last && last.date === todayLocal() && last.reason === reason) return;
      $persistentStore.write(JSON.stringify({ date: todayLocal(), reason: reason }), key);
    }
    notify(message);
  }

  // RFC 1321 MD5 for captured request signing profiles.
  function md5(input) {
    var bytes = [];
    for (var p = 0; p < input.length; p++) {
      var cp = input.charCodeAt(p);
      if (cp >= 0xd800 && cp <= 0xdbff && p + 1 < input.length) {
        var next = input.charCodeAt(p + 1);
        if (next >= 0xdc00 && next <= 0xdfff) { cp = 0x10000 + ((cp - 0xd800) << 10) + next - 0xdc00; p++; }
      }
      if (cp < 0x80) bytes.push(cp);
      else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 63));
      else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
      else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 63), 0x80 | ((cp >> 6) & 63), 0x80 | (cp & 63));
    }
    var bitLength = bytes.length * 8;
    bytes.push(0x80);
    while (bytes.length % 64 !== 56) bytes.push(0);
    for (var n = 0; n < 8; n++) bytes.push(Math.floor(bitLength / Math.pow(2, n * 8)) & 255);
    var shifts = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    var h = [0x67452301, 0xefcdab89, 0x98badcfe, 0x10325476];
    for (var offset = 0; offset < bytes.length; offset += 64) {
      var words = [];
      for (var w = 0; w < 16; w++) {
        var at = offset + w * 4;
        words[w] = bytes[at] | (bytes[at + 1] << 8) | (bytes[at + 2] << 16) | (bytes[at + 3] << 24);
      }
      var a = h[0], b = h[1], c = h[2], d = h[3];
      for (var i = 0; i < 64; i++) {
        var f, g, shift;
        if (i < 16) { f = (b & c) | (~b & d); g = i; shift = shifts[i % 4]; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; shift = shifts[4 + i % 4]; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; shift = shifts[8 + i % 4]; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; shift = shifts[12 + i % 4]; }
        var sum = (a + f + Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) + words[g]) >>> 0;
        var rotated = (sum << shift) | (sum >>> (32 - shift));
        a = d; d = c; c = b; b = (b + rotated) >>> 0;
      }
      h[0] = (h[0] + a) >>> 0;
      h[1] = (h[1] + b) >>> 0;
      h[2] = (h[2] + c) >>> 0;
      h[3] = (h[3] + d) >>> 0;
    }
    return h.map(function (word) {
      var hex = "";
      for (var i = 0; i < 4; i++) hex += ("0" + ((word >>> (i * 8)) & 255).toString(16)).slice(-2);
      return hex;
    }).join("");
  }

  function ok(value) { return value && Number(value.status) === 1 && Number(value.error_code || 0) === 0 && Number(value.errcode || 0) === 0; }
  function code(value) {
    var raw = value && (value.error_code != null ? value.error_code : value.errcode);
    if (raw == null || raw === "") return null;
    var n = Number(raw);
    return Number.isFinite(n) ? n : null;
  }
  function safeMessage(value, auth) {
    if (!value || typeof value !== "object") return "未提供错误说明";
    var raw = value.error_msg || value.errmsg || value.msg || value.message || value.error;
    if (typeof raw !== "string") return "未提供错误说明";
    // Error text can echo request parameters. Never print the raw response or URL.
    Object.keys(auth).forEach(function (key) {
      if (key === "appid" || key === "clientver" || key === "capturedAt") return;
      var secret = String(auth[key] || "");
      if (secret.length < 3) return;
      raw = raw.split(secret).join("[已隐藏]");
      raw = raw.split(encodeURIComponent(secret)).join("[已隐藏]");
    });
    return raw.replace(/https?:\/\/[^\s<>"']+/gi, "[链接已隐藏]")
      .replace(/\b(?:token|clienttoken|userid|kugouid|mid|dfid|cookie|authorization|signature)\b\s*[=:]\s*[^\s,;]+/gi, "[字段已隐藏]")
      .replace(/[A-Za-z0-9_%+./=~-]{24,}/g, "[长字段已隐藏]")
      .replace(/\d{5,}/g, "[数字已隐藏]")
      .replace(/[\x00-\x1f\x7f]/g, " ").slice(0, 180) || "未提供错误说明";
  }
  function failureDetail(value, auth) {
    var status = value && value.status;
    var safeStatus = /^(?:0|1)$/.test(String(status)) ? String(status) : "未知";
    return "status=" + safeStatus + "，错误码=" + String(code(value)) + "，说明：" + safeMessage(value, auth);
  }
  // Only explicit timing rejections are safe to retry. A generic error or timeout is ambiguous.
  function isCooldown(value) {
    if (!value || !(value.status === 0 || value.status === "0")) return false;
    var message = value.error_msg || value.errmsg || value.msg || value.message || value.error;
    if (typeof message !== "string") return false;
    var text = message.replace(/\s/g, "");
    return /(?:未满|不足|不到|未到|未超过|未达|领取间隔不能少于)24小时/.test(text) ||
      /24小时(?:内(?:只|仅)(?:能|可)领取(?:一|1)次|后(?:再来|再|才能|可再次|可)领取)/.test(text) ||
      /领取时间未到|未到领取时间|领取冷却中/.test(text);
  }
  function dateOf(item) {
    if (typeof item === "string") {
      var direct = item.match(/^\d{4}-\d{2}-\d{2}/);
      return direct ? direct[0] : null;
    }
    if (!item || typeof item !== "object") return null;
    var keys = ["receive_day", "receive_date", "claim_date", "day", "date", "receive_time", "claim_time"];
    for (var i = 0; i < keys.length; i++) {
      if (item[keys[i]] != null) {
        var found = String(item[keys[i]]).match(/^\d{4}-\d{2}-\d{2}/);
        if (found) return found[0];
      }
    }
    return null;
  }
  function recordTime(item, date) {
    var values = typeof item === "string" ? [item] : item && [item.receive_time, item.claim_time,
      item.receive_date, item.claim_date, item.receive_day, item.date, item.day];
    if (!values) return 0;
    for (var i = 0; i < values.length; i++) {
      var text = String(values[i] || "");
      if (date && /^\d\d:\d\d(:\d\d)?$/.test(text)) text = date + "T" + text;
      var at;
      if (/^\d{10}(\d{3})?$/.test(text)) at = Number(text) * (text.length === 10 ? 1000 : 1);
      else if (/^\d{4}-\d\d-\d\d[ T]\d\d:\d\d/.test(text)) at = Date.parse(text.replace(" ", "T"));
      else continue; // A calendar day alone is not a midnight claim.
      if (at > 0 && at <= Date.now()) return at;
    }
    return 0;
  }
  function recordState(value, today) {
    if (!ok(value)) return { status: "unknown" };
    var data = value.data;
    if (!data || typeof data !== "object") return { status: "unknown" };
    var arrays = [];
    var stack = [data];
    var examined = 0;
    while (stack.length && examined++ < 40) {
      var current = stack.pop();
      if (Array.isArray(current)) { arrays.push(current); continue; }
      if (!current || typeof current !== "object") continue;
      Object.keys(current).forEach(function (key) {
        if (Array.isArray(current[key])) {
          if (/^(list|lists|items|records|record_list|record_lists|vip_records|receive_days|days|month_records)$/i.test(key)) stack.push(current[key]);
        } else if (current[key] && typeof current[key] === "object") stack.push(current[key]);
      });
    }
    var dates = [], latest = 0;
    arrays.forEach(function (list) { list.forEach(function (item) {
      var date = dateOf(item);
      var at = recordTime(item, date);
      if (at) {
        latest = Math.max(latest, at);
        if (!date || typeof item === "string") date = todayLocal(at);
      }
      if (date) dates.push(date);
    }); });
    if (dates.length) return { status: dates.indexOf(today) >= 0 ? "claimed" : "unclaimed", latest: latest };
    var count = [data.claimed_days, data.total, data.count, data.vip_num].filter(function (v) { return v != null; });
    if (count.length && count.every(function (v) { return Number(v) === 0; })) return { status: "unclaimed" };
    if (arrays.length && arrays.every(function (list) { return list.length === 0; })) return { status: "unclaimed" };
    return { status: "unknown" };
  }

  function nativeRequest(config, kind, identity, today) {
    var path = kind === "record" ? "/youth/v1/activity/get_month_vip_record" : "/youth/v1/recharge/receive_vip_listen_song";
    var method = kind === "record" ? "GET" : "POST";
    var salts = { Web: "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt", "Android Lite": SALT, "Android 标准版": "OIlwieks28dk2k092lksi2UIkp" };
    var salt = config && salts[config.algorithm];
    if (!config || config.path !== path || config.method !== method || !salt || !config.params ||
        !["s", "ms"].includes(config.timeUnit)) throw new Error("配置无效");
    var fields = ["appid", "clientver", "token", "userid", "mid", "dfid", "uuid", "srcappid"];
    if (fields.some(function (k) { return config.params[k] !== identity[k]; })) throw new Error("配置身份不同");
    var allowed = fields.concat(kind === "record" ? ["latest_limit"] : ["source_id", "receive_day"]);
    if (Object.keys(config.params).some(function (k) { return allowed.indexOf(k) < 0; })) throw new Error("配置字段无效");
    var params = Object.assign({}, config.params);
    params.clienttime = String(config.timeUnit === "ms" ? Date.now() : Math.floor(Date.now() / 1000));
    if (params.receive_day != null) params.receive_day = today;
    var body = config.body || "";
    if (kind === "record" && body) throw new Error("GET 请求体无效");
    if (body) {
      var payload = JSON.parse(body);
      if (!payload || typeof payload !== "object" || Array.isArray(payload) ||
          Object.keys(payload).some(function (k) { return ["source_id", "receive_day"].indexOf(k) < 0; })) throw new Error("请求体字段无效");
      // Preserve the captured body byte-for-byte unless the explicit day needs changing.
      if (payload.receive_day != null) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(payload.receive_day)) throw new Error("日期无效");
        body = body.replace(/("receive_day"\s*:\s*")\d{4}-\d{2}-\d{2}("\s*[,}])/, function (_, prefix, suffix) { return prefix + today + suffix; });
      }
    }
    var pairs = Object.keys(params).sort().map(function (k) { return k + "=" + params[k]; });
    if (config.algorithm === "Web") pairs.sort();
    params.signature = md5(salt + pairs.join("") + body + salt);
    var headers = {};
    ["User-Agent", "Content-Type"].forEach(function (k) { if (config.headers && config.headers[k]) headers[k] = config.headers[k]; });
    var options = { url: BASE_URL + path + "?" + Object.keys(params).map(function (k) {
      return encodeURIComponent(k) + "=" + encodeURIComponent(params[k]);
    }).join("&"), headers: headers, timeout: 15000, insecure: false };
    if (method === "POST") options.body = body;
    return new Promise(function (resolve, reject) {
      $httpClient[method.toLowerCase()](options, function (error, response, data) {
        if (error || !response || Number(response.status) !== 200) { reject(new Error("请求失败")); return; }
        try { resolve(JSON.parse(String(data))); } catch (_) { reject(new Error("响应格式无效")); }
      });
    });
  }
  // Listen to ordinary App traffic, then validate a replacement token with a read-only
  // Web query. Keep the proven endpoint/device configuration; never learn it from
  // another app, account, or device, and never submit a claim from an HTTP hook.
  async function refreshFromRequest() {
    if (typeof $request === "undefined" || !$request) return;
    var url = String($request.url || "");
    if (!/^https:\/\/gateway\.kugou\.com\//i.test(url) || url.length > 8192 ||
        /^https:\/\/gateway\.kugou\.com\/youth\/v1\/(?:activity\/get_month_vip_record|recharge\/receive_vip_listen_song)(?:[?#]|$)/i.test(url)) return;
    var native = read(NATIVE_KEY);
    if (!native || native.version !== 1 || !native.identity || !native.record || native.record.algorithm !== "Web") return;
    var headers = $request.headers || {};
    function header(name) {
      var key = Object.keys(headers).filter(function (k) { return k.toLowerCase() === name; })[0];
      return key ? String(headers[key]) : "";
    }
    function pairs(value, form) {
      var result = Object.create(null);
      String(value || "").split(/[;&]/).forEach(function (part) {
        var at = part.indexOf("=");
        if (at < 0) return;
        var key = part.slice(0, at).trim().toLowerCase();
        if (Object.prototype.hasOwnProperty.call(result, key)) throw new Error("duplicate");
        result[key] = decodeURIComponent(form ? part.slice(at + 1).replace(/\+/g, " ") : part.slice(at + 1).trim());
      });
      return result;
    }
    var source;
    try {
      source = Object.assign({}, pairs(header("cookie"), false),
        pairs(header("authorization").replace(/^\s*(?:bearer|token)\s+/i, ""), false),
        pairs(url.indexOf("?") < 0 ? "" : url.slice(url.indexOf("?") + 1).split("#")[0], true));
    } catch (_) { return; }
    var auth = native.identity;
    var token = source.token || source.clienttoken || "";
    var userid = source.userid || source.kugouid || "";
    var appid = source.appid || header("appid");
    var mid = source.mid || source.kugou_api_mid || header("mid");
    if (appid !== "3114" || auth.appid !== appid || userid !== auth.userid || !mid || mid !== auth.mid ||
        !/^[^\s;&]{8,512}$/.test(token) || token === auth.token) return;
    var previous = read(REFRESH_KEY);
    var now = Date.now();
    // A burst of startup requests gets at most one validation per minute, even on failure.
    if (previous && now - Number(previous.at) < 60000) return;
    write(REFRESH_KEY, { at: now, status: "checking" });
    var candidate = JSON.parse(JSON.stringify(native));
    candidate.identity.token = token;
    candidate.record.params.token = token;
    var response;
    try { response = await nativeRequest(candidate.record, "record", candidate.identity, todayLocal()); }
    catch (_) { write(REFRESH_KEY, { at: now, status: "network_failed" }); return; }
    if (!ok(response)) {
      write(REFRESH_KEY, { at: now, status: "rejected", code: code(response) }); return;
    }
    // A different login/capture may have completed while the query was in flight.
    if (JSON.stringify(read(NATIVE_KEY)) !== JSON.stringify(native)) {
      write(REFRESH_KEY, { at: now, status: "changed" }); return;
    }
    if (candidate.claim) {
      if (!candidate.claim.params || candidate.claim.params.token !== auth.token) return;
      candidate.claim.params.token = token;
    }
    candidate.refreshedAt = new Date().toISOString();
    write(NATIVE_KEY, candidate);
    write(REFRESH_KEY, { at: now, status: "updated" });
    $notification.post("酷狗概念版", "登录凭证已更新", "新凭证已通过查询验证，原领取配置已保留。下次定时任务会使用新凭证，无需进入 VIP 页面。");
  }

  async function runNative(native) {
    var auth = native.identity;
    if (!auth || auth.appid !== "3114" || !/^[1-9]\d{0,19}$/.test(auth.userid || "") ||
        !/^[^\s;&]{8,512}$/.test(auth.token || "") || !/^[A-Za-z0-9._~-]{6,128}$/.test(auth.mid || "") ||
        !/^[A-Za-z0-9._~-]{1,128}$/.test(auth.dfid || "") || !/^[A-Za-z0-9._~-]{1,128}$/.test(auth.uuid || "") ||
        !/^\d{1,8}$/.test(auth.srcappid || "") || !/^\d{1,8}$/.test(auth.clientver || "")) {
      warn("invalid", "已保存的配置不完整，请开启“重新捕获配置”并打开 VIP 领取记录页。"); return;
    }
    if (!native.record) { warn("record", "请打开酷狗概念版 VIP 领取记录页，插件会自动保存查询配置。"); return; }
    var current = read(AUTH_KEY);
    if (current && current.appid === "3114" && current.userid && current.userid !== auth.userid) {
      warn("account", "已保存的配置属于不同账号，请开启“重新捕获配置”并打开目标账号的 VIP 领取记录页。"); return;
    }
    var today = todayLocal();
    var state = read(STATE_KEY);
    if (blocked(state, auth.userid, today)) return;
    console.log("使用 App 已验签配置：月度查询=" + native.record.algorithm + "；appid=" + auth.appid + "；clientver=" + auth.clientver +
      "；uuid/srcappid 已保留；领取配置=" + (native.claim ? "已保存" : "尚未保存"));
    var record;
    try { record = await nativeRequest(native.record, "record", auth, today); }
    catch (_) { warn("network", "App 配置的月度记录查询失败，本次未领取。"); return; }
    var before = recordState(record, today);
    if (before.status === "unknown") {
      if (ok(record)) warn("format", "App 配置查询成功，但记录结构尚未识别，本次未领取。");
      else warn("query-" + code(record), "App 配置查询被拒绝：" + failureDetail(record, auth) + "。若登录已失效，请开启后台凭证更新并打开概念版；App 要求登录时先重新登录。");
      return;
    }
    if (queryOnly) { notify("App 配置查询成功：" + (before.status === "claimed" ? "今天已领取" : "今天未领取") + "。本次仅查询。"); return; }
    // An App claim or another run may have completed while the query was in flight.
    state = read(STATE_KEY);
    if (today !== todayLocal() || blocked(state, auth.userid, today)) return;
    var active = read(NATIVE_KEY);
    if (!active || !active.identity || active.identity.userid !== auth.userid) return;
    if (before.status === "claimed" || (before.latest + DAY > Date.now() && !uncertain(state, auth.userid, today))) {
      var confirmed = { userid: auth.userid, date: before.status === "claimed" ? today : todayLocal(before.latest), status: "confirmed" };
      if (before.latest && todayLocal(before.latest) === confirmed.date) confirmed.claimedAt = before.latest;
      write(STATE_KEY, confirmed);
      if (manual || before.status === "claimed") notify((before.status === "claimed" ?
        "远端记录显示今天已领取。" : "距离上次领取未满 24 小时。") + nextHint(confirmed));
      return;
    }
    if (uncertain(state, auth.userid, today)) {
      if (manual) notify("上次领取结果不明确，不重复提交。");
      else if (!state.attemptedAt || Date.now() - state.attemptedAt > 120000) {
        state.checked = true;
        write(STATE_KEY, state);
      }
      return;
    }
    var claimConfig = native.claim;
    var tryingWeb = !claimConfig;
    if (tryingWeb) {
      if (native.record.algorithm !== "Web") {
        warn("template", "请在 App 中领取一次 VIP 以完成配置。"); return;
      }
      // Both claim triggers reuse the verified Web session. Save the template after success.
      claimConfig = {
        method: "POST", path: "/youth/v1/recharge/receive_vip_listen_song", algorithm: "Web",
        params: Object.assign({}, auth, { source_id: "90139", receive_day: today }),
        body: "", timeUnit: native.record.timeUnit,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        source: manual ? "manual" : "cron"
      };
      if (native.record.headers && native.record.headers["User-Agent"]) claimConfig.headers["User-Agent"] = native.record.headers["User-Agent"];
      console.log("今天未领取，使用已保存的 Web 会话首次领取。");
    }
    var pending = { userid: auth.userid, date: today, status: "uncertain", attemptedAt: Date.now() };
    write(STATE_KEY, pending);
    var result;
    try { result = await nativeRequest(claimConfig, "claim", auth, today); }
    catch (_) { notify("领取请求未确认。24 小时内仅复查远端记录，不重复提交。"); return; }
    state = read(STATE_KEY);
    if (!state || state.userid !== auth.userid || state.status !== "uncertain" || state.attemptedAt !== pending.attemptedAt) return;
    if (ok(result)) {
      var success = { userid: auth.userid, date: todayLocal(), status: "confirmed", claimedAt: Date.now() };
      write(STATE_KEY, success);
      var hint = nextHint(success);
      if (tryingWeb) {
        var latest = read(NATIVE_KEY);
        var fields = ["appid", "clientver", "token", "userid", "mid", "dfid", "uuid", "srcappid"];
        if (!latest || latest.version !== 1 || !latest.identity || fields.some(function (k) { return latest.identity[k] !== auth[k]; })) {
          notify("Web 领取请求成功，但本地会话已改变，未保存领取配置。请核对当前账号配置。" + hint); return;
        }
        if (!latest.claim) {
          claimConfig.verifiedAt = new Date().toISOString();
          latest.claim = claimConfig;
          try { write(NATIVE_KEY, latest); }
          catch (_) { notify("当天 VIP 领取成功，领取配置保存失败。下次领取时会重新生成配置。" + hint); return; }
        }
        notify("当天 VIP 领取成功，领取配置已保存。" + hint); return;
      }
      notify("当天 VIP 领取请求成功。" + hint);
    } else if (isCooldown(result)) {
      var retryAt = Date.now() + CHECK_INTERVAL;
      write(STATE_KEY, { userid: auth.userid, date: today, status: "cooldown", retryAt: retryAt });
      if (manual) notify("尚未到领取时间，" + localTime(retryAt) + " 后可再核对。");
    } else notify("领取未确认：" + failureDetail(result, auth) + "。24 小时内不会重复提交。");
  }

  async function run() {
    if (action === "refresh") { await refreshFromRequest(); return; }
    var native = read(NATIVE_KEY);
    if (!manual && !queryOnly && native && native.identity) {
      var state = read(STATE_KEY);
      // Avoid missing the half-hour slot because yesterday's response arrived a few seconds after cron.
      if (state && state.userid === native.identity.userid) {
        var remaining = nextTime(state) - Date.now();
        if (remaining > 0 && remaining <= 45000 && typeof setTimeout === "function") {
          await new Promise(function (resolve) { setTimeout(resolve, remaining + 250); });
          native = read(NATIVE_KEY);
        }
      }
    }
    if (native && native.version === 1) { await runNative(native); return; }
    warn("missing", "尚未保存签到配置。请打开酷狗概念版 VIP 领取记录页，插件会自动保存配置。");
  }

  run().catch(function (_) {
    if (action === "refresh") console.log("后台凭证更新未完成；未输出原始请求数据。");
    else warn("script", "脚本执行异常，请查看 Loon 状态并核对领取记录。");
  }).then(function () { if (typeof $request !== "undefined" && $request) $done({}); else $done(); });
}());
