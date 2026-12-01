// Variables used by Scriptable.
// icon-color: teal; icon-glyph: parking;
// share-sheet-inputs: url, plain-text;

const fm = FileManager.local();
const file = fm.joinPath(fm.libraryDirectory(), "parking-timer-v1.json");
const shortDisconnect = 60000;
const day = 86400000;
const zoneRadius = 100; // metres
const timedOut = Symbol("timedOut");

function readGarage() {
  if (!fm.fileExists(file)) return { active: null, last: null };
  return JSON.parse(fm.readString(file));
}

// The first car stays in the original fields so upgrades keep its sessions and places.
function ownedCars(garage) {
  return [{ id: "primary", name: garage.name || "自家车", records: garage },
    ...(garage.cars || []).map(car => ({ id: car.id, name: car.name, records: car }))];
}

function selectedCar(garage) {
  return ownedCars(garage).find(car => car.id === (garage.ownedId || "primary"));
}

function readState() {
  const garage = readGarage();
  const rentalMode = garage.rentalMode === true;
  const own = selectedCar(garage);
  const records = rentalMode ? garage.rental || { active: null, last: null } : own.records;
  const vehicleName = rentalMode ? "临时用车" : (garage.cars?.length || garage.name ? own.name : "");
  const state = { active: records.active, last: records.last, zones: records.zones, rentalMode, ownedId: own.id, vehicleName };
  for (const key of ["active", "last"]) {
    const s = state[key];
    if (s === null) continue;
    if (!s || typeof s.id !== "string" || !Number.isSafeInteger(s.start) ||
        (key === "last" && (!Number.isSafeInteger(s.end) || s.end < s.start))) {
      throw Error("无法读取停车记录");
    }
  }
  return state;
}

function save(state) {
  const garage = readGarage();
  const own = selectedCar(garage);
  if ((garage.rentalMode === true) !== state.rentalMode || own.id !== state.ownedId) return;
  const records = { active: state.active, last: state.last, zones: state.zones };
  if (state.rentalMode) garage.rental = records;
  else Object.assign(own.records, records);
  fm.writeString(file, JSON.stringify(garage));
}

function switchVehicle(garage, toRental, ownedId = garage.ownedId || "primary") {
  const previous = selectedCar(garage);
  if ((garage.rentalMode === true) === toRental && previous.id === ownedId) return;
  if (garage.rentalMode && garage.rental?.active) {
    const s = garage.rental.active;
    garage.rental.last = { ...s, end: Math.max(s.start, Date.now()) };
    garage.rental.active = null;
  }
  garage.rentalMode = toRental;
  garage.ownedId = ownedId;
  fm.writeString(file, JSON.stringify(garage));
}

async function chooseOwnedCar() {
  let garage = readGarage();
  const cars = ownedCars(garage);
  const current = selectedCar(garage);
  const menu = new Alert();
  menu.title = "我的车辆";
  for (const car of cars) menu.addAction(car.name + (!garage.rentalMode && car.id === current.id ? " · 当前" : ""));
  menu.addAction("添加并切换车辆");
  if (!garage.rentalMode) menu.addAction("修改当前车名");
  menu.addCancelAction("返回");
  const choice = await menu.presentSheet();
  if (choice < 0) return;
  if (choice < cars.length) return switchVehicle(readGarage(), false, cars[choice].id);
  const add = choice === cars.length;
  const form = new Alert();
  form.title = add ? "添加自家车" : "修改车名";
  form.addTextField("例如 白色轿车", add ? "" : current.name);
  form.addAction(add ? "添加并切换" : "保存");
  form.addCancelAction("取消");
  if (await form.presentAlert() < 0) return;
  const name = form.textFieldValue(0).trim().slice(0, 30);
  garage = readGarage();
  const vehicles = ownedCars(garage);
  if (!name || name === "临时用车" || vehicles.some(car => (add || car.id !== current.id) && car.name === name)) {
    const warning = new Alert();
    warning.title = "请使用可区分的车辆名称";
    warning.addAction("好");
    await warning.presentAlert();
    return;
  }
  if (add) {
    const car = { id: UUID.string(), name, active: null, last: null };
    garage.cars = [...(garage.cars || []), car];
    switchVehicle(garage, false, car.id);
  } else {
    vehicles.find(car => car.id === current.id).records.name = name;
    fm.writeString(file, JSON.stringify(garage));
  }
}

function dateText(time) {
  const format = new DateFormatter();
  format.dateFormat = "MM-dd HH:mm";
  return format.string(new Date(time));
}

function duration(start, end) {
  const seconds = Math.max(0, Math.floor((end - start) / 1000));
  if (end - start >= day) return Math.floor(seconds / 86400) + " 天 " + (Math.floor(seconds / 3600) % 24) + " 小时";
  const pad = n => String(n).padStart(2, "0");
  return Math.floor(seconds / 3600) + ":" + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

function summary(state) {
  const s = state.active || state.last;
  if (!s) return [state.vehicleName, "暂无停车记录"].filter(Boolean).join(" · ");
  const title = state.active ? "已停 " : "上次停车 ";
  return [state.vehicleName, s.zone ? s.zone.type + "停车 · " + s.zone.name : title + duration(s.start, s.end ?? Date.now()), "停入 " + dateText(s.start),
    s.end != null ? "结束 " + dateText(s.end) : "", s.note,
    s.place?.name || (s.place ? "已保存停车坐标" : s.locationIssue || "未取得停车位置"),
    Number.isFinite(s.place?.accuracy) ? "系统估计定位精度约 " + Math.ceil(s.place.accuracy) + " 米" : ""].filter(Boolean).join("\n");
}

function canMarkPlace(place) {
  return Number.isFinite(place?.lat) && Number.isFinite(place.lon) &&
    (place.accuracy == null || (place.accuracy >= 0 && place.accuracy <= zoneRadius));
}

function matchZone(zones, place) {
  if (!Number.isFinite(place?.accuracy) || place.accuracy < 0 || place.accuracy > zoneRadius) return null;
  const rad = Math.PI / 180;
  let match = null;
  for (const zone of zones || []) {
    // Local tangent-plane distance is sufficient at parking-lot scale.
    const point = gpsPoint(zone);
    const north = (place.lat - point.lat) * rad;
    const east = ((place.lon - point.lon + 540) % 360 - 180) * rad * Math.cos(place.lat * rad);
    const metres = Math.hypot(north, east) * 6371000;
    if (metres + place.accuracy > zoneRadius) continue;
    if (match) return null;
    match = zone;
  }
  return match;
}

async function bounded(ms, task) {
  let timer;
  try {
    const expired = new Promise(resolve => { timer = Timer.schedule(ms, false, () => resolve(timedOut)); });
    return await Promise.race([expired, task()]);
  } finally { timer?.invalidate(); }
}

// Re-read after every async step. A late fix belongs only to the original stop.
function updatePlace(id, place, issue) {
  const state = readState();
  if (state.active?.id !== id || (!place && state.active.place)) return false;
  const previous = state.active.place;
  if (previous?.source === "shared-pin") return false;
  state.active.place = place;
  // Adding an address to an existing fix must preserve a manual classification.
  if (place && (!previous || place.lat !== previous.lat || place.lon !== previous.lon || place.accuracy !== previous.accuracy)) {
    state.active.zone = matchZone(state.zones, place);
  }
  if (issue) state.active.locationIssue = issue;
  else delete state.active.locationIssue;
  save(state);
  return true;
}

async function samplePlace() {
  const deadline = Date.now() + (config.runsInApp ? 30000 : 7000);
  let best, issue;
  try {
    Location.setAccuracyToBest();
    for (let i = 0; i < 3; i++) {
      const remaining = deadline - Date.now();
      if (remaining <= 0) { issue = "定位超时"; break; }
      const fix = await bounded(remaining, () => Location.current());
      if (fix === timedOut) { issue = "定位超时"; break; }
      if (!fix || !Number.isFinite(fix.latitude) || Math.abs(fix.latitude) > 90 ||
          !Number.isFinite(fix.longitude) || Math.abs(fix.longitude) > 180 ||
          fix.horizontalAccuracy < 0) { issue = "未取得有效坐标"; break; }
      const accuracy = Number.isFinite(fix.horizontalAccuracy) ? fix.horizontalAccuracy : null;
      if (!best || (accuracy ?? Infinity) < (best.accuracy ?? Infinity)) {
        best = { lat: fix.latitude, lon: fix.longitude, accuracy };
      }
      if (accuracy == null || accuracy <= 15 || i === 2 || Date.now() + 800 >= deadline) break;
      await new Promise(resolve => Timer.schedule(800, false, resolve));
    }
  } catch (e) {
    issue = /denied|not authorized|未授权|拒绝/i.test(String(e)) ? "定位权限被拒绝" : "系统定位暂不可用";
  }
  return { place: best, issue };
}

async function locate(id) {
  const { place, issue } = await samplePlace();
  if (!place) { updatePlace(id, null, issue); return issue; }
  if (!updatePlace(id, place)) return;
  let addresses;
  try { addresses = await bounded(2000, () => Location.reverseGeocode(place.lat, place.lon, "zh_CN")); }
  catch (_) { return; }
  const a = addresses?.[0];
  const name = a?.name || [a?.thoroughfare, a?.subThoroughfare].filter(Boolean).join("") || a?.subLocality || a?.locality;
  const region = String(a?.isoCountryCode || a?.ISOCountryCode || a?.postalAddress?.isoCountryCode ||
    a?.postalAddress?.ISOCountryCode || a?.countryCode || "").toUpperCase();
  const saved = readState().active;
  if ((name || region) && saved?.id === id && saved.place?.lat === place.lat && saved.place?.lon === place.lon) {
    updatePlace(id, { ...saved.place, name, region });
  }
}

async function start(auto, parkedLink) {
  const state = readState();
  if (state.active) return summary(state);
  const s = { id: UUID.string(), start: Date.now(), auto, note: "", place: null };
  state.active = s;
  save(state);
  if (parkedLink === undefined) {
    await locate(s.id);
  } else {
    const place = await sharedPin(parkedLink, "shortcut");
    const latest = readState();
    if (latest.active?.id === s.id && !latest.active.place) {
      if (place) {
        latest.active.place = place;
        latest.active.zone = latest.zones?.find(zone => samePoint(gpsPoint(zone), gpsPoint(place))) ||
          matchZone(latest.zones, { ...gpsPoint(place), accuracy: 0 });
      } else latest.active.locationIssue = "地图没有返回固定车位，可更正停车位置";
      save(latest);
    }
  }
  return summary(readState());
}

function stop(auto) {
  const state = readState();
  if (!state.active) return summary(state);
  const s = state.active;
  const end = Math.max(s.start, Date.now());
  const brief = auto && s.auto && end - s.start < shortDisconnect;
  if (!brief) state.last = { ...s, end };
  state.active = null;
  save(state);
  return brief ? "已忽略不足 60 秒的 CarPlay 断连" : summary(state);
}

// Approximate WGS-84 -> GCJ-02 for mainland map links and legacy pin recovery.
function mainlandPoint(p) {
  const { PI, sin, cos, sqrt } = Math;
  const x = p.lon - 105, y = p.lat - 35;
  const wave = (v, a, b) => (a * sin(v) + b * sin(v / 3)) * 2 / 3;
  const common = (20 * sin(6 * x * PI) + 20 * sin(2 * x * PI)) * 2 / 3;
  const north = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * sqrt(Math.abs(x)) +
    common + wave(y * PI, 20, 40) + (160 * sin(y * PI / 12) + 320 * sin(y * PI / 30)) * 2 / 3;
  const east = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * sqrt(Math.abs(x)) +
    common + wave(x * PI, 20, 40) + (150 * sin(x * PI / 12) + 300 * sin(x * PI / 30)) * 2 / 3;
  const radius = 6378245, eccentricitySquared = 0.006693421622965943;
  const rad = p.lat * PI / 180;
  const m = 1 - eccentricitySquared * sin(rad) ** 2;
  return {
    lat: p.lat + north * 180 * m * sqrt(m) / (radius * (1 - eccentricitySquared) * PI),
    lon: p.lon + east * 180 * sqrt(m) / (radius * cos(rad) * PI)
  };
}

function mainlandRange(p) {
  return p.lon >= 72 && p.lon <= 138 && p.lat >= 0.8 && p.lat <= 56;
}

// Store imported pins in the same coordinate space as CarPlay location fixes.
function fromMapPoint(point) {
  if (!mainlandRange(point)) return point;
  let raw = point;
  for (let i = 0; i < 4; i++) {
    const projected = mainlandPoint(raw);
    raw = { lat: raw.lat + point.lat - projected.lat, lon: raw.lon + point.lon - projected.lon };
  }
  return raw;
}

function samePoint(a, b) {
  // Allow rounding from a legacy forward/inverse round trip (about a millimetre).
  return a && b && Math.abs(a.lat - b.lat) < 1e-8 && Math.abs(a.lon - b.lon) < 1e-8;
}

// Shortcut records, including those repaired by the previous version, store the URL coordinates verbatim.
function gpsPoint(place) {
  return place.coordinateSource === "shortcut" && (!place.region || place.region === "CN")
    ? fromMapPoint(place) : place;
}

function mapURL(s, pin = false, travelMode = "w", pinLabel = "停车位置") {
  const p = s?.place?.source === "shared-pin" || s?.place?.pinURL ? s.place : s?.zone || s?.place;
  if (p?.pinURL && !Number.isFinite(p.lat)) return pin ? p.pinURL : null;
  if (!Number.isFinite(p?.lat) || Math.abs(p.lat) > 90 || !Number.isFinite(p.lon) || Math.abs(p.lon) > 180) return null;
  // Offline/legacy records in the mainland coordinate range use the mainland default.
  const coords = p.coordinateSource !== "shortcut" && mainlandRange(p) && (!p.region || p.region === "CN")
    ? mainlandPoint(p) : p;
  const pair = coords.lat + "," + coords.lon;
  return pin ? "https://maps.apple.com/?ll=" + pair + "&q=" + encodeURIComponent(pinLabel) :
    "https://maps.apple.com/?daddr=" + pair + "&dirflg=" + travelMode;
}

function savedParkingZone(state) {
  const session = state.active || state.last;
  return session?.zone?.id && state.zones?.find(zone => zone.id === session.zone.id);
}

function parkingLinks(state) {
  const session = state.active || state.last;
  const saved = savedParkingZone(state);
  if (saved) return { pin: mapURL({ place: saved }, true, "w", saved.name), walk: mapURL({ place: saved }) };
  return { pin: mapURL(session, true), walk: mapURL(session) };
}

function widget(state, error) {
  const w = new ListWidget();
  w.setPadding(14, 16, 13, 16);
  const bg = new LinearGradient();
  bg.colors = [new Color("#143B43"), new Color("#10292F")];
  bg.locations = [0, 1];
  w.backgroundGradient = bg;
  const ink = new Color("#F2FAF6");
  const muted = new Color("#BFCECB");
  const accent = new Color("#8EE4C1");
  function label(stack, value, size, color, bold = false) {
    const t = stack.addText(value);
    t.textColor = color;
    t.font = bold ? Font.semiboldSystemFont(size) : Font.systemFont(size);
    t.lineLimit = 1;
    t.minimumScaleFactor = 0.75;
    return t;
  }
  const active = state.active;
  const s = active || state.last;
  const head = w.addStack();
  head.centerAlignContent();
  const icon = SFSymbol.named("parkingsign.circle.fill");
  if (icon) {
    const img = head.addImage(icon.image);
    img.imageSize = new Size(19, 19);
    img.tintColor = accent;
    head.addSpacer(6);
  }
  label(head, [state.vehicleName, active ? "停车中" : s ? "上次停车" : "停车计时"].filter(Boolean).join(" · "), 13, accent, true);
  w.addSpacer();
  if (s?.zone) {
    label(w, s.zone.type + "停车", 25, ink, true);
  } else if (active && Date.now() - s.start < day) {
    const counter = w.addDate(new Date(s.start));
    counter.applyTimerStyle();
    counter.font = Font.semiboldSystemFont(31);
    counter.textColor = ink;
    counter.lineLimit = 1;
    counter.minimumScaleFactor = 0.65;
  } else {
    label(w, s ? duration(s.start, s.end ?? Date.now()) : error ? "读取失败" : "暂无记录", s ? 27 : 22, ink, true);
  }
  w.addSpacer(5);
  label(w, s ? "停入 " + dateText(s.start) : error ? "点此重新查看" : "等待 CarPlay 断开", 11, muted);
  w.addSpacer();
  if (s) {
    const place = w.addStack();
    place.centerAlignContent();
    label(place, [savedParkingZone(state)?.name || s.zone?.name, s.note].filter(Boolean).join(" · ") || s.place?.name || (s.place ? "查看停车位置" : s.locationIssue || "未取得位置"), 12, ink);
    if (config.widgetFamily === "medium") {
      const links = parkingLinks(state);
      if (links.walk || links.pin) place.url = links.walk || links.pin;
    }
  }
  w.url = URLScheme.forRunningScript();
  w.refreshAfterDate = new Date(Date.now() + 5 * 60000);
  return w;
}

async function savedZones() {
  const { zones = [], active } = readState();
  const list = new Alert();
  list.title = "已保存的停车地点";
  if (!zones.length) {
    list.message = "暂无已保存地点。可以标记一次停车的落点，也可以从苹果地图导入车位。";
    list.addAction("好");
    await list.presentAlert();
    return;
  }
  for (const zone of zones) {
    list.addAction(zone.name + " · " + zone.type + (active?.zone?.id === zone.id ? " · 当前停车" : ""));
  }
  list.addCancelAction("返回");
  const i = await list.presentSheet();
  if (i < 0) return;
  const zone = zones[i];
  const detail = new Alert();
  detail.title = zone.name;
  detail.message = zone.type + "停车";
  detail.addAction("查看地图落点");
  detail.addAction("驾车前往");
  detail.addAction("步行前往");
  detail.addAction("修改名称或类型");
  detail.addDestructiveAction("取消地点标记");
  if (!zone.coordinateSource && mainlandRange(zone) && (!zone.region || zone.region === "CN")) {
    detail.addAction("使用地图 URL 原坐标");
  }
  detail.addCancelAction("关闭");
  const action = await detail.presentSheet();
  if (action < 0) return;
  if (action < 3) return Safari.open(mapURL({ place: zone }, action === 0, action === 1 ? "d" : "w", zone.name));
  if (action === 5) return repairShortcutZone(zone);

  const remove = action === 4;
  const form = new Alert();
  form.title = remove ? "取消「" + zone.name + "」的标记？" : "修改停车地点";
  if (remove) {
    form.message = "以后在这里停车将恢复普通计时。";
    form.addDestructiveAction("确认取消标记");
  } else {
    form.addTextField("地点名称", zone.name);
    form.addAction("保存为免费");
    form.addAction("保存为包月");
  }
  form.addCancelAction("返回");
  const choice = await form.presentAlert();
  if (choice < 0) return;
  const state = readState();
  const saved = state.zones?.find(z => z.id === zone.id);
  if (!saved) return;
  if (remove) {
    state.zones = state.zones.filter(z => z.id !== zone.id);
  } else {
    saved.name = form.textFieldValue(0).trim().slice(0, 40) || saved.name;
    saved.type = choice === 0 ? "免费" : "包月";
  }
  if (state.active?.zone?.id === zone.id) {
    state.active.zone = remove ? null : saved;
    if (!remove && state.active.place?.source === "shared-pin") state.active.place.name = saved.name;
  }
  save(state);
}

async function repairShortcutZone(zone) {
  const confirm = new Alert();
  confirm.title = "核对「" + zone.name + "」";
  confirm.message = "这个旧地点没有记录来源。如果是从快捷指令导入，先预览原坐标，与苹果地图里的停车位置对照，吻合后再保存。";
  confirm.addAction("预览原坐标");
  confirm.addAction("保存原坐标");
  confirm.addCancelAction("返回");
  const choice = await confirm.presentAlert();
  if (choice < 0) return;
  const original = { ...zone, coordinateSource: "shortcut" };
  if (choice === 0) return Safari.open(mapURL({ place: original }, true, "w", zone.name));
  const state = readState();
  const current = state.zones?.find(z => z.id === zone.id);
  if (!current || current.coordinateSource || !samePoint(current, zone)) return;
  current.coordinateSource = "shortcut";
  for (const session of [state.active, state.last]) {
    if (session?.zone?.id !== zone.id) continue;
    session.zone.coordinateSource = "shortcut";
    const place = session.place;
    if (place?.source === "shared-pin" && !place.coordinateSource && samePoint(place, zone)) {
      place.coordinateSource = "shortcut";
    }
  }
  save(state);
}

async function parkingZones(state) {
  const s = state.active || state.last;
  const form = new Alert();
  form.title = "标记停车地点";
  form.message = "标记这个车位后，约 100 米内且定位可靠时，只记录位置和停入时间。";
  form.addTextField("地点名称", s.zone?.name || s.place.name || "常用车库");
  form.addAction("标为免费");
  form.addAction("标为包月");
  form.addCancelAction("返回");
  const i = await form.presentAlert();
  if (i < 0) return;
  const latest = readState();
  const session = latest.active || latest.last;
  if (session?.id !== s.id || session.place?.lat !== s.place.lat || session.place?.lon !== s.place.lon) return;
  session.zone = putZone(latest, session.place, session.zone, form.textFieldValue(0), i);
  save(latest);
}

function putZone(state, place, previous, name, choice) {
  const entries = state.zones || [];
  const point = gpsPoint(place);
  const existing = entries.find(z => z.id === previous?.id || samePoint(gpsPoint(z), point));
  const zone = {
    id: existing?.id || UUID.string(),
    lat: existing?.lat ?? place.lat, lon: existing?.lon ?? place.lon,
    region: existing?.region || place.region,
    coordinateSource: existing ? existing.coordinateSource : place.coordinateSource ||
      (place.source === "shared-pin" ? undefined : "gps"),
    name: name.trim().slice(0, 40) || place.name || "常用车库",
    type: choice === 0 ? "免费" : "包月"
  };
  state.zones = [...entries.filter(z => z.id !== zone.id), zone];
  return zone;
}

function mapLink(input) {
  const link = input.match(/(?:https?:\/\/(?:maps\.apple\.com(?:\.cn)?|(?:[a-z0-9-]+\.)*maps\.apple)(?=[/?])|maps:\/\/)[^\s<>"，。]*/i)?.[0];
  if (!link) return "";
  return link.replace(/^maps:\/\/(?:maps\.apple\.com(?:\.cn)?)?\/?(?=\?|place[/?])/i, "https://maps.apple.com/")
    .replace(/^(https?:\/\/maps\.apple\.com(?:\.cn)?)\?/i, "$1/?");
}

async function sharedPin(input, coordinateSource) {
  let url = mapLink(input);
  if (/^https:\/\/(?:[a-z0-9-]+\.)*maps\.apple\//i.test(url)) {
    const request = new Request(url);
    request.timeoutInterval = 6;
    let target;
    request.onRedirect = next => { target = next.url; return null; };
    try { await request.load(); } catch (_) { /* A stopped redirect can cancel the request. */ }
    url = target || request.response?.headers?.Location || request.response?.headers?.location || "";
  }
  // Accept place links only. A map viewport, route or dynamic parked-car ID is not a fixed pin.
  const query = url.match(/^https?:\/\/maps\.apple\.com(?:\.cn)?\/(?:place\/?)?\?([^#\s]+)/i)?.[1];
  if (!query) return null;
  const params = new Map();
  for (const field of query.split("&")) {
    const index = field.indexOf("=");
    if (index < 0) continue;
    try { params.set(field.slice(0, index), decodeURIComponent(field.slice(index + 1).replace(/\+/g, " "))); }
    catch (_) { return null; }
  }
  if (params.has("saddr") || params.has("daddr")) return null;
  const coordinates = /^\s*(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)\s*$/;
  // When q specifies coordinates, ll may only describe the map's viewport.
  const value = params.get("coordinate") || (coordinates.test(params.get("q")) ? params.get("q") : params.get("ll"));
  const pair = (value || "").match(coordinates);
  if (!pair || Math.abs(Number(pair[1])) > 90 || Math.abs(Number(pair[2])) > 180) return null;
  const point = { lat: Number(pair[1]), lon: Number(pair[2]) };
  const raw = coordinateSource === "shortcut" ? point : fromMapPoint(point);
  return { ...raw, source: "shared-pin", coordinateSource };
}

async function importPin(input, coordinateSource) {
  const target = readState();
  const place = await sharedPin(input, coordinateSource);
  const form = new Alert();
  if (!place) {
    form.title = "分享内容里没有固定落点";
    form.message = "在苹果地图放大停车位置，长按同一点放置大头针，再分享新标记。短链接需要联网展开。";
    form.addAction("好");
    await form.presentAlert();
    return;
  }
  const active = target.active;
  form.title = "保存分享的车位";
  if (target.vehicleName) form.message = target.vehicleName;
  form.addTextField("地点名称", "小区地库");
  form.addAction("标为免费");
  form.addAction("标为包月");
  form.addCancelAction("取消");
  const choice = await form.presentAlert();
  if (choice < 0) return;
  const name = form.textFieldValue(0);
  let apply = false;
  if (active) {
    const scope = new Alert();
    scope.title = "这是当前停放的车位吗？";
    scope.message = "本次停入 " + dateText(active.start);
    scope.addAction("用于本次停车");
    scope.addAction("只保存常用地点");
    scope.addCancelAction("取消");
    const selected = await scope.presentAlert();
    if (selected < 0) return;
    apply = selected === 0;
  }
  const state = readState();
  if (state.ownedId !== target.ownedId || state.rentalMode !== target.rentalMode) {
    const notice = new Alert();
    notice.title = "当前车辆已切换，请重新导入车位";
    notice.addAction("好");
    await notice.presentAlert();
    return;
  }
  const zone = putZone(state, place, null, name, choice);
  if (apply && state.active?.id === active.id) {
    state.active.place = { ...place, name: zone.name };
    state.active.zone = zone;
    delete state.active.locationIssue;
  }
  save(state);
  const done = new Alert();
  done.title = "已保存" + zone.type + "地点";
  done.message = zone.name;
  done.addAction("好");
  await done.presentAlert();
}

async function correctParking(target) {
  const form = new Alert();
  form.title = "车停在哪里？";
  form.message = target.active ? "选择实际停车地点，保留原停入时间。" : "选择实际停车地点，从现在开始记录本次停车。";
  const zones = (target.zones || []).filter(zone => mapURL({ place: zone }, true));
  for (const zone of zones) form.addAction(zone.name);
  form.addAction("粘贴苹果地图地点链接");
  form.addCancelAction("取消");
  const index = await form.presentSheet();
  if (index < 0) return;
  const selected = zones[index];
  let place;
  if (!selected) {
    const input = new Alert();
    input.title = "粘贴实际车位";
    input.message = "在苹果地图分享车库或大头针，复制链接后粘贴到这里。";
    input.addTextField("苹果地图链接");
    input.addAction("保存车位");
    input.addCancelAction("取消");
    if (await input.presentAlert() < 0) return;
    place = await sharedPin(input.textFieldValue(0), "maps-share");
    if (!place) {
      const error = new Alert();
      error.title = "链接中没有固定车位";
      error.message = "请在车位上长按放置大头针，复制该标记的分享链接。";
      error.addAction("好");
      await error.presentAlert();
      return;
    }
  }
  const state = readState();
  if (state.ownedId !== target.ownedId || state.rentalMode !== target.rentalMode ||
      state.active?.id !== target.active?.id || state.last?.id !== target.last?.id) return;
  const zone = selected ? state.zones?.find(z => z.id === selected.id) : null;
  if (selected && !zone) return;
  const s = state.active || { id: UUID.string(), start: Date.now(), auto: false, note: "" };
  s.place = zone ? { ...zone, source: "shared-pin" } : place;
  s.zone = zone || null;
  delete s.locationIssue;
  state.active = s;
  save(state);
}

async function menu(state, more = false) {
  const s = state.active || state.last;
  const actions = [];
  const alert = new Alert();
  alert.title = (more ? "更多设置 · " : "停车计时 · ") + (state.vehicleName || "自家车");
  alert.message = summary(state);
  function option(name, run) { alert.addAction(name); actions.push(run); }
  if (!more) {
    const where = savedParkingZone(state)?.name || s?.zone?.name || s?.place?.name;
    alert.message = state.active ? [where ? "停车地点：" + where : s.place ? "已记录车位坐标" : "还没有本次车位",
      "停入 " + dateText(s.start), s.note].filter(Boolean).join("\n") : "当前没有进行中的停车";
    const links = parkingLinks(state);
    if (state.active && links.walk) option("步行找车", () => Safari.open(links.walk));
    if (state.active && links.pin) option("查看停车落点", () => Safari.open(links.pin));
    option(state.active ? "更正停车位置" : "记录停车位置", () => correctParking(state));
    option("更多设置", () => menu(readState(), true));
    alert.addCancelAction("关闭");
    const choice = await alert.presentSheet();
    if (choice >= 0) await actions[choice]();
    return;
  }
  if (!state.active && s) {
    const links = parkingLinks(state);
    if (links.pin) option("查看上次停车位置", () => Safari.open(links.pin));
    if (links.walk) option("步行前往上次车位", () => Safari.open(links.walk));
  }
  if (canMarkPlace(s?.place)) option(state.active ? "标记当前停车地点" : "标记上次停车地点", () => parkingZones(state));
  option("已保存的停车地点", savedZones);
  if (state.active) {
    if (!s.place || (Number.isFinite(s.place.accuracy) && s.place.accuracy > zoneRadius)) option("在车旁补定位", async () => {
      if (readState().active?.id !== s.id) return;
      const issue = await locate(s.id);
      const current = readState().active;
      if (current?.id !== s.id) return;
      const result = new Alert();
      result.title = issue || (current.place ? "已保存停车位置" : "未取得位置");
      result.message = issue && current.place ? "已保留原停车坐标和时间。" : current.place ? summary(readState()) :
        "请确认 Scriptable 已获定位权限，在车旁信号较好的位置重试。停车计时仍在继续。";
      result.addAction("好");
      await result.presentAlert();
    });
    option("车位备注", async () => {
      const form = new Alert();
      form.title = "车位备注";
      form.addTextField("例如 B2 · D区 · 106", s.note || "");
      form.addAction("保存");
      form.addCancelAction("取消");
      if (await form.presentAlert() < 0) return;
      const current = readState();
      if (current.active?.id !== s.id) return;
      current.active.note = form.textFieldValue(0).trim().slice(0, 80);
      save(current);
    });
    option("手动结束停车", () => {
      if (readState().active?.id === s.id) stop(false);
    });
  } else {
    option("手动开始停车", () => start(false));
    if (s) option("撤销上次结束", () => {
      const current = readState();
      if (current.active || current.last?.id !== s.id || current.last.end !== s.end) return;
      const restored = { ...current.last };
      delete restored.end;
      if (restored.zone) restored.zone = current.zones?.find(z => z.id === restored.zone.id) || null;
      current.active = restored;
      current.last = null;
      save(current);
    });
  }
  const parked = ownedCars(readGarage()).filter(car =>
    (state.rentalMode || car.id !== state.ownedId) && car.records.active && parkingLinks(car.records).pin);
  if (parked.length) option(state.rentalMode ? "找自家车" : "找其他自家车", async () => {
    let index = 0;
    if (parked.length > 1) {
      const picker = new Alert();
      picker.title = "要找哪辆车？";
      for (const car of parked) picker.addAction(car.name);
      picker.addCancelAction("返回");
      index = await picker.presentSheet();
    }
    if (index >= 0) {
      const links = parkingLinks(parked[index].records);
      Safari.open(links.walk || links.pin);
    }
  });
  option("我的车辆", chooseOwnedCar);
  option(state.rentalMode ? "切回自家车" : "切换到临时用车", () => switchVehicle(readGarage(), !state.rentalMode));
  option("预览小组件", () => widget(readState(), false).presentSmall());
  alert.addCancelAction("关闭");
  const choice = await alert.presentSheet();
  if (choice >= 0) await actions[choice]();
}

async function main() {
  const param = args.shortcutParameter;
  if (!config.runsInWidget) {
    const typed = [...(args.urls || []), ...(args.plainTexts || [])];
    const values = Array.isArray(param) ? param : param == null ? [] : [param];
    const texts = [...values, ...typed].map(v => typeof v === "string" ? v : v?.url || v?.URL)
      .filter(v => typeof v === "string");
    const link = texts.map(mapLink).find(Boolean);
    const first = texts[0]?.trim() || "";
    if ((/^start$/i.test(first) && (values.length > 1 || texts.length > 1)) ||
        (/^start\s+/i.test(first) && link)) {
      Script.setShortcutOutput(await start(true, link || ""));
      return;
    }
    if (link || (config.runsInActionExtension && param == null)) {
      const fromShareSheet = config.runsInActionExtension && param == null && !config.runsWithSiri;
      await importPin(link || "", fromShareSheet ? "maps-share" : "shortcut");
      return;
    }
    if (param != null || typed.length) {
      const command = (values.length ? values : typed)[0];
      Script.setShortcutOutput(await runCommand(String(command).trim().toLowerCase()));
      return;
    }
  }
  if (config.runsInApp) await menu(readState());
  Script.setWidget(widget(readState(), false));
}

async function runCommand(command) {
  switch (command) {
    case "start": return start(true);
    case "stop": return stop(true);
    case "status": return summary(readState());
    case "manual-start": return start(false);
    case "manual-stop": return stop(false);
    default: return "未识别快捷指令输入。保存车位时，请把「获取地图 URL」的输出传给 ParkingTimer。";
  }
}

try { await main(); }
catch (_) {
  if (config.runsInWidget) Script.setWidget(widget({}, true));
  else if (args.shortcutParameter != null) Script.setShortcutOutput("停车记录读写失败，请在 Scriptable 中检查");
  else {
    const alert = new Alert();
    alert.title = "停车记录读写失败";
    alert.addAction("好");
    await alert.presentAlert();
  }
}
Script.complete();
