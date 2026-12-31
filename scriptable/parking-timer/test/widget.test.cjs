const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const code = fs.readFileSync(path.join(__dirname, "../ParkingTimer.js"), "utf8");

function phone() {
  const db = new Map();
  const options = { now: Date.UTC(2026, 10, 30, 8), gps: () => ({ latitude: 31, longitude: 121 }),
    address: () => [{ name: "停车场" }], maps: [] };
  let id = 0;
  options.run = async (param, choices, note = "", family = "small") => {
    let output, widget;
    const labels = [], counters = [], rows = [], images = [], imageViews = [];
    class Stack {
      items = [];
      setAction(title, { id }) { this.action = { title, id }; }
      addStack() { const s = new Stack(); rows.push(s); this.items.push(s); return s; }
      addText(s) { this.items.push(s); labels.push(s); return {}; }
      addDate(date) { this.items.push("timer"); return { applyTimerStyle() { counters.push(date.getTime()); }, centerAlignText() {} }; }
      addImage(image) {
        this.items.push(image);
        const view = { applyFittingContentMode() {}, centerAlignImage() {} };
        images.push(image);
        imageViews.push(view);
        return view;
      }
      layoutVertically() {}
      setPadding() {} centerAlignContent() {} addSpacer(width) { this.items.push(width ?? "flex"); }
      async presentSmall() {}
    }
    if (options.legacyWidget) delete Stack.prototype.setAction;
    class Alert {
      actions = [];
      addAction(s) { this.actions.push(s); }
      addDestructiveAction(s) { this.addAction(s); }
      addCancelAction(s) { this.cancel = s; } addTextField() {}
      textFieldValue(i) { return Array.isArray(note) ? note[i] : i === 0 ? note : ""; }
      async presentSheet() {
        options.actions = this.actions.slice();
        const name = choices.shift();
        if (name === this.cancel && name !== undefined) return -1;
        assert.ok(this.actions.includes(name), "missing action " + name);
        return this.actions.indexOf(name);
      }
      async presentAlert() { return this.presentSheet(); }
    }
    class Clock extends Date { static now() { return options.now; } }
    await vm.runInNewContext("(async () => {" + code + "})()", {
      args: { shortcutParameter: param, queryParameters: options.query, widgetAction: options.widgetAction, ...options.shared }, config: { runsInWidget: param == null && !choices, runsInApp: !!choices && !options.shared, runsInActionExtension: !!options.shared, widgetFamily: family },
      Request: options.Request,
      Image: { fromData: data => data }, Data: { fromBase64String: value => value },
      Device: { systemVersion: () => options.ios || "26.0" },
      Date: Clock, UUID: { string: () => String(++id) },
      FileManager: { local: () => ({ joinPath: (a,b) => a + "/" + b, libraryDirectory: () => "local", fileExists: k => db.has(k),
        readString: k => db.get(k), writeString: (k,v) => { db.set(k,v); options.onSave?.(JSON.parse(v)); }, readImage: k => db.get(k),
        writeImage: (k,v) => db.set(k,v), remove: k => db.delete(k) }) },
      Timer: { schedule(ms, repeats, callback) { const h = setTimeout(callback, options.timeout ?? ms); return { invalidate: () => clearTimeout(h) }; } },
      Location: { setAccuracyToBest() {}, current: () => options.gps(), reverseGeocode: () => options.address() },
      Safari: { open: url => options.maps.push(url) }, Alert,
      DateFormatter: class { string(d) { return d.toISOString(); } },
      ListWidget: Stack, Size: class { constructor(width, height) { Object.assign(this, {width, height}); } },
      Rect: class {}, DrawContext: class { drawImageInRect(img) { this.image = img; } getImage() { return this.image; } },
      Color: class { constructor(hex) { this.hex = hex; } },
      SFSymbol: { named: name => ({ image: name }) }, Font: { systemFont() {}, semiboldSystemFont() {} },
      URLScheme: { forRunningScript: () => "scriptable:///run?scriptName=ParkingTimer" },
      Script: { setWidget(w) { widget = w; }, setShortcutOutput(o) { output = o; }, complete() {} }
    });
    return { output, widget, labels, counters, rows, images, imageViews };
  };
  options.state = () => JSON.parse(db.get("local/parking-timer-v1.json"));
  options.seedLegacyNote = note => {
    const state = options.state();
    state.active.note = note;
    options.seed(state);
  };
  options.seed = state => db.set("local/parking-timer-v1.json", JSON.stringify(state));
  return options;
}

test("automations start, query and finish a session, repeated events are idempotent", async () => {
  const p = phone(), time = p.now;
  assert.ok((await p.run()).labels.includes("暂无记录"));
  await p.run("start");
  p.now += 90000;
  await p.run("start");
  assert.equal(p.state().active.start, time);
  const w = await p.run(null, null, "", "medium");
  assert.deepEqual(w.counters, [time]);
  assert.ok(w.rows.some(row => row.url?.includes("daddr=")));
  assert.match((await p.run("status")).output, /已停 0:01:30/);
  await p.run("stop");
  await p.run("stop");
  assert.equal(p.state().last.start, time);
  assert.ok((await p.run()).labels.includes("0:01:30"));
});

test("short automatic disconnect keeps previous result; exactly 60s or a short manual stop is recorded", async () => {
  const p = phone();
  await p.run("manual-start"); p.now += 3000; await p.run("stop");
  const previous = p.state().last;
  await p.run("start"); p.now += 59999; await p.run("stop");
  assert.deepEqual(p.state().last, previous);
  await p.run("start"); p.now += 60000; await p.run("stop");
  assert.equal(p.state().last.end - p.state().last.start, 60000);
  await p.run("start"); p.now += 1000; await p.run("manual-stop");
  assert.equal(p.state().last.end - p.state().last.start, 1000);
});

test("short and extended CarPlay visits keep overnight parking, navigation, note and the preceding history", async () => {
  const p = phone();
  const previous = { id: "previous", start: p.now - 3 * 86400000, end: p.now - 2 * 86400000 };
  p.seed({ active: null, last: previous });
  const date = new Date(p.now - 86400000).toISOString();
  await p.run(["start", "maps://?ll=40,-75", date]);
  await p.run(null, ["把这个车位存为常用地点", "包月停车"], "家里");
  p.seedLegacyNote("B2-106");
  const parked = p.state().active;
  for (const [elapsed, disconnect] of [
    [60000, "start"], [15 * 60000, "start"], [2 * 3600000, ["start", "maps://?ll=40,-75", date]]
  ]) {
    await p.run("stop");
    p.now += elapsed;
    await p.run("stop");
    p.gps = () => ({ latitude: 40.0001, longitude: -75, horizontalAccuracy: 6 });
    await p.run(disconnect);
    assert.deepEqual(p.state().active, parked);
    assert.deepEqual(p.state().last, previous);
    await p.run(null, ["找车"]);
    assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "40,-75");
  }
});

test("a different place or uncertain GPS records a new parking session regardless of duration", async () => {
  for (const [elapsed, latitude, accuracy] of [
    [3600000, 40.001, 5], [30000, 40.001, 5], [900000, 40, 60], [30000, 40, undefined],
    [30000, 40.00039, 5] // ~43 m apart plus the two 5 m error estimates.
  ]) {
    const p = phone();
    p.gps = () => ({ latitude: 40, longitude: -75, horizontalAccuracy: 5 });
    await p.run("start");
    const parked = p.state().active;
    p.now += 7200000;
    const end = p.now;
    await p.run("stop");
    p.now += elapsed;
    p.gps = () => ({ latitude, longitude: -75, horizontalAccuracy: accuracy });
    if (accuracy === 60) p.timeout = 1;
    await p.run("start");
    assert.equal(p.state().last.id, parked.id);
    assert.equal(p.state().last.end, end);
    assert.equal(p.state().active.start, p.now);
    assert.equal(p.state().active.place.lat, latitude);
  }
});

test("a round trip back to the garage can be split once using the actual connection and disconnection times", async () => {
  const p = phone();
  await p.run(["start", "maps://?ll=40,-75"]);
  p.seedLegacyNote("B2-106");
  const original = p.state().active;
  p.now += 86400000;
  const departure = p.now;
  await p.run("stop");
  p.now += 3600000;
  const arrival = p.now;
  await p.run(["start", "maps://?ll=40.0001,-75"]);
  assert.deepEqual(p.state().active, original);
  p.now += 60000;
  const split = "实际开走又返回，分开计时";
  await p.run(null, [split]);
  assert.deepEqual(p.state().last, { ...original, end: departure });
  assert.equal(p.state().active.start, arrival);
  assert.equal(p.state().active.place.lat, 40.0001);
  await p.run(null, ["关闭"]);
  assert.ok(!p.actions.includes(split));
});

test("manual parking takes precedence over a recent CarPlay connection", async () => {
  const p = phone();
  p.gps = () => ({ latitude: 40, longitude: -75, horizontalAccuracy: 5 });
  await p.run("start");
  p.now += 7200000;
  await p.run("stop");
  p.now += 10000;
  await p.run("manual-start");
  assert.equal(p.state().active.start, p.now);
  await p.run("manual-stop");
  p.now += 10000;
  await p.run("start");
  assert.equal(p.state().active.start, p.now);
});

test("a late fix from a possible visit cannot restore the old parking over the next stop", async () => {
  const p = phone();
  await p.run(["start", "maps://?ll=40,-75"]);
  p.now += 7200000;
  await p.run("stop");
  const overnight = p.state().last;
  p.now += 30000;
  let release;
  p.gps = () => new Promise(resolve => { release = resolve; });
  const disconnect = p.run("start");
  p.now += 10000;
  await p.run("stop");
  await p.run(["start", "maps://?ll=41,-75"]);
  const next = p.state().active;
  release({ latitude: 40, longitude: -75, horizontalAccuracy: 5 });
  await disconnect;
  assert.equal(next.place.lat, 41);
  assert.deepEqual(p.state().active, next);
  assert.deepEqual(p.state().last, overnight);
});

test("a late GPS fix cannot change the next parking location", async () => {
  const p = phone();
  let release;
  p.gps = () => new Promise(resolve => { release = resolve; });
  const first = p.run("start");
  assert.ok(p.state().active);
  await p.run("stop");
  p.gps = () => ({ latitude: 30, longitude: 120 });
  await p.run("start");
  release({ latitude: 31, longitude: 121 });
  await first;
  assert.equal(p.state().active.place.lat, 30);
});

test("timeout or denied location preserves timer; failed geocoding preserves coordinates", async () => {
  const p = phone();
  p.timeout = 4;
  p.gps = () => new Promise(() => {});
  assert.match((await p.run("start")).output, /定位超时/);
  assert.ok((await p.run()).counters.length);
  await p.run("manual-stop");
  p.gps = () => { throw Error("denied"); };
  assert.match((await p.run("start")).output, /定位权限被拒绝/);
  await p.run("manual-stop");
  p.gps = () => ({ latitude: 0, longitude: 0 });
  p.address = () => { throw Error("offline"); };
  await p.run("start");
  await p.run("manual-stop");
  await p.run(null, ["查看上次停车位置"]);
  assert.equal(new URL(p.maps[0]).searchParams.get("ll"), "0,0");
});

test("parking note and original start survive an undo", async () => {
  const p = phone(), start = p.now;
  await p.run(null, ["用手机当前位置开始停车"]);
  p.seedLegacyNote("B2 · 106");
  p.now += 3600000;
  await p.run(null, ["结束本次停车"]);
  await p.run(null, ["恢复上次停车计时"]);
  assert.equal(p.state().active.start, start);
  assert.equal(p.state().active.note, "B2 · 106");
  assert.equal(p.state().last, null);
  assert.deepEqual((await p.run()).counters, [start]);
});

test("foreground recovery fills the missing location without moving the parking start", async () => {
  const p = phone(), time = p.now;
  p.gps = () => ({ latitude: null, longitude: null });
  await p.run(null, ["用手机当前位置开始停车"]);
  assert.ok((await p.run()).labels.includes("未取得有效坐标"));
  const id = p.state().active.id;
  p.now += 90000;
  p.gps = () => ({ latitude: 31, longitude: 121 });
  await p.run(null, ["我在车旁，重新定位", "好"]);
  assert.equal(p.state().active.id, id);
  assert.equal(p.state().active.start, time);
  assert.equal(p.state().active.locationIssue, undefined);
  assert.match((await p.run("status")).output, /停车场/);
});

test("an address arriving after a note edit keeps the note and saved coordinates", async () => {
  const p = phone();
  let deliver, ready;
  const started = new Promise(resolve => { ready = resolve; });
  p.address = () => new Promise(resolve => { deliver = resolve; ready(); });
  const pending = p.run("start");
  await started;
  assert.equal(p.state().active.place.lat, 31);
  p.seedLegacyNote("C-207");
  deliver([{ thoroughfare: "测试路", subThoroughfare: "8号" }]);
  await pending;
  assert.equal(p.state().active.place.name, "测试路8号");
  assert.equal(p.state().active.note, "C-207");
});

test("poor fixes are resampled and the pin and route share the most accurate coordinates", async () => {
  const p = phone();
  p.timeout = 4;
  const samples = [[31, 340], [31.001, 28], [31.002, 80]];
  p.gps = () => {
    const [latitude, horizontalAccuracy] = samples.shift();
    return { latitude, longitude: 121, horizontalAccuracy };
  };
  await p.run("start");
  assert.equal(p.state().active.place.lat, 31.001);
  assert.match((await p.run("status")).output, /约 28 米/);
  await p.run("manual-stop");
  await p.run(null, ["查看上次停车位置"]);
  const row = (await p.run(null, null, "", "medium")).rows.find(row => row.url);
  assert.equal(new URL(p.maps[0]).searchParams.get("ll"), new URL(row.url).searchParams.get("daddr"));
});

test("mainland navigation is automatic for current and old records, including offline fixes", async () => {
  const p = phone();
  for (const region of ["CN", undefined, "KR", "HK", "TW", "MO"]) {
    const s = { id: "legacy", start: p.now, place: { lat: 39.915, lon: 116.404, region } };
    p.seed({ active: null, last: { ...s, end: p.now }, mainlandCorrection: false });
    await p.run(null, ["查看上次停车位置"]);
    const route = (await p.run(null, null, "", "medium")).rows.find(row => row.url).url;
    const pair = new URL(route).searchParams.get("daddr");
    assert.equal(new URL(p.maps.at(-1)).searchParams.get("ll"), pair);
    assert.ok((await p.run(null, null, "", "medium")).rows.some(row => row.url === route));
    if (!region || region === "CN") {
      const [lat, lon] = pair.split(",").map(Number);
      assert.ok(Math.abs(lat - 39.91640428) < 1e-7);
      assert.ok(Math.abs(lon - 116.41024450) < 1e-7);
    } else assert.equal(pair, "39.915,116.404");
    assert.deepEqual(p.state().last.place, JSON.parse(JSON.stringify(s.place)));
  }
});

test("legacy Apple Maps pins still open without changing the recorded parking session", async () => {
  const p = phone();
  const pinURL = "https://maps.apple/p/examplePin";
  p.seed({ active: { start: p.now, id: "old", place: { pinURL } }, last: null });
  await p.run(null, ["找车"]);
  assert.deepEqual(p.maps, [pinURL]);
  assert.equal(p.state().active.start, p.now);
});

test("a saved home garage fixes the active office destination once, without sampling the phone", async () => {
  const p = phone();
  const home = { id: "home", name: "家里车库", type: "包月", lat: 31.17, lon: 121.39, coordinateSource: "shortcut" };
  const office = { lat: 31.23, lon: 121.47, name: "公司", source: "shared-pin", coordinateSource: "shortcut" };
  const session = { id: "parked", start: p.now - 3600000, note: "B2-106", place: office };
  p.seed({ active: session, last: null, zones: [home] });
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: office.lat, longitude: office.lon }; };
  await p.run(null, ["常用停车地点", "家里车库 · 包月", "在地图上查看"]);
  await p.run(null, ["更正停车位置", "家里车库"]);
  await p.run("start");
  await p.run(null, ["找车"]);
  await p.run(null, ["找车"]);
  assert.equal(new URL(p.maps[0]).searchParams.get("ll"), new URL(p.maps[1]).searchParams.get("daddr"));
  assert.equal(new URL(p.maps[2]).searchParams.get("daddr"), "31.17,121.39");
  const widget = await p.run(null, null, "", "medium");
  assert.ok(widget.rows.some(row => row.url === p.maps[2]));
  assert.equal(p.state().active.start, session.start);
  assert.equal(p.state().active.note, session.note);
  assert.equal(fixes, 0);
  // Old sessions may contain an outdated copy even when the linked garage is correct.
  p.seed({ active: { ...session, zone: { ...home, ...office } }, last: null, zones: [home] });
  await p.run(null, ["找车"]);
  assert.equal(p.maps.at(-1), p.maps[1]);
});

test("recording a parked car from a known garage preserves the last trip and starts without GPS", async () => {
  const p = phone();
  const zone = { id: "home", name: "家里车库", type: "包月", lat: 40, lon: -75 };
  const last = { id: "office", start: p.now - 20000, end: p.now - 10000, place: { lat: 45, lon: -70 } };
  p.seed({ active: null, last, zones: [zone] });
  await p.run(null, ["关闭"]);
  assert.deepEqual(p.actions, ["选择停车地点", "查看上次停车位置", "把上次车位存为常用地点", "常用停车地点", "用手机当前位置开始停车", "恢复上次停车计时", "管理自家车辆", "切换到临时用车"]);
  await p.run(null, ["选择停车地点", "取消"]);
  assert.equal(p.state().active, null);
  await p.run(null, ["选择停车地点", "家里车库"]);
  assert.equal(p.state().active.start, p.now);
  assert.deepEqual(p.state().last, last);
  assert.equal(p.state().active.zone.id, zone.id);
});

test("a fixed Maps URL skips GPS and a dynamic parked-car link falls back to the disconnect fix", async () => {
  const p = phone();
  const home = { id: "home", name: "家里车库", type: "免费", lat: 40, lon: -75, coordinateSource: "shortcut" };
  p.seed({ active: null, last: null, zones: [home] });
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: 45, longitude: -70 }; };
  assert.match((await p.run(["start", "maps://?ll=40,-75"])).output, /家里车库/);
  assert.equal(p.state().active.zone.id, home.id);
  await p.run(null, ["找车"]);
  assert.equal(new URL(p.maps[0]).searchParams.get("daddr"), "40,-75");
  assert.equal(fixes, 0);
  await p.run("manual-stop");
  await p.run(["start", "https://maps.apple.com/place?place-id=parked-car"]);
  assert.equal(p.state().active.place.lat, 45);
  assert.equal(p.state().active.place.source, "disconnect-gps");
  assert.equal(fixes, 1);
});

test("multiple Maps pins use distance at disconnect and either pin stays selectable after walking away", async () => {
  const p = phone();
  const garage = { id: "garage", name: "车库", lat: 40.0002, lon: -75 };
  p.seed({ active: null, last: null, zones: [garage] });
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: 40, longitude: -75, horizontalAccuracy: 5 }; };
  const near = { latitude: "40", longitude: -75, name: "北门" };
  const far = { latitude: 40.0005, longitude: -75, name: "南门" };
  const output = await p.run({ command: "start", locations: [far, "maps://?place-id=parked-car", near, near] });
  assert.match(output.output, /2 个地图车位/);
  assert.deepEqual(p.state().active.mapCandidates.map(pin => pin.name), ["北门", "南门"]);
  assert.equal(new URL((await p.run()).widget.url).searchParams.get("daddr"), "40,-75");
  const start = p.state().active.start;
  p.seedLegacyNote("B2");
  await p.run(null, ["更正停车位置", "取消"]);
  assert.equal(p.state().active.place.name, "北门");
  await p.run(null, ["更正停车位置", "地图车位 · 南门 · 56 米"]);
  assert.equal(new URL((await p.run()).widget.url).searchParams.get("daddr"), "40.0005,-75");
  assert.equal(p.state().active.note, "B2");
  assert.equal(p.state().active.start, start);
  assert.equal(fixes, 1);
});

test("offline GPS leaves several candidates for selection and old empty records can receive a single fix", async () => {
  const p = phone();
  p.gps = () => { throw Error("denied"); };
  await p.run(["start", "maps://?ll=40,-75", "maps://?ll=41,-75"]);
  assert.equal(p.state().active.place, null);
  await p.run(null, ["更正停车位置", "地图车位 · 41.00000, -75.00000"]);
  assert.equal(p.state().active.place.lat, 41);
  const old = { id: "old", start: p.now - 86400000, note: "B2", place: null, locationIssue: "地图没有返回固定车位，可更正停车位置" };
  p.seed({ active: old, last: null });
  await p.run(["start", { latitude: "31.2", longitude: "121.4" }]);
  assert.equal(p.state().active.start, old.start);
  assert.equal(p.state().active.note, old.note);
  assert.equal(p.state().active.place.coordinateSource, "gps");
  assert.equal(p.state().active.locationIssue, undefined);
});

test("a missing fix opens the system marker without a helper, including taps on a cached old widget", async () => {
  const p = phone(), start = p.now - 3 * 86400000;
  const active = { id: "old", start, place: null, note: "B2", locationIssue: "地图没有返回固定车位，可更正停车位置" };
  const zone = { id: "monthly", name: "包月车库", type: "包月", lat: 40, lon: -75 };
  p.seed({ active, last: null, zones: [{ ...zone, id: "other", lat: 40.0008 }, zone] });
  let gps = 0;
  p.gps = () => { gps++; throw Error("away"); };
  const marker = "https://maps.apple.com/place?place-id=parked-car";
  for (const size of ["small", "medium", "accessoryRectangular"]) {
    const result = await p.run(null, null, "", size);
    assert.equal(result.widget.url, marker);
    if (size === "medium") assert.ok(result.rows.some(row => row.url === marker));
  }
  p.query = { syncParking: "old" };
  await p.run(null, []);
  assert.deepEqual(p.maps, [marker]);
  assert.deepEqual(p.state().active, active);
  await p.run("sync\n40.0001\n-75");
  assert.deepEqual(p.state().active.zone, zone);
  assert.equal(p.state().active.start, start);
  // Even an old tap now opens the corrected route.
  await p.run(null, []);
  assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "40,-75");
  p.query = { syncParking: "previous-session" };
  await p.run(null, []);
  assert.equal(p.maps.length, 2);
  assert.equal(gps, 0);
});

test("a missing or distant Maps fix cannot assign the only saved garage", async () => {
  const p = phone();
  const active = { id: "old", start: p.now - 86400000, place: null };
  p.seed({ active, last: null, zones: [{ id: "monthly", lat: 40, lon: -75, type: "包月" }] });
  for (const value of ["maps://?place-id=parked-car", "\n-75", "91\n-75", ""]) {
    await p.run("sync\n" + value);
    assert.deepEqual(p.state().active, active);
  }
  await p.run("sync\n41\n-75");
  assert.equal(p.state().active.place.lat, 41);
  assert.equal(p.state().active.zone, null);
});

test("leaving a monthly garage with no fix at the next stop opens Maps until the new pin arrives", async () => {
  const p = phone();
  const home = { id: "home", name: "小区地库", type: "包月", lat: 40, lon: -75 };
  p.seed({ active: null, last: null, zones: [home] });
  await p.run(["start", "maps://?ll=40,-75"]);
  p.now += 3600000;
  await p.run("stop");
  p.now += 900000;
  p.gps = () => { throw Error("unavailable"); };
  const marker = "https://maps.apple.com/place?place-id=parked-car";
  const { output } = await p.run(["start", marker]);
  assert.doesNotMatch(output, /小区地库|推定/);
  const arrival = p.now;
  assert.equal(p.state().last.zone.id, home.id);
  assert.equal(p.state().active.place, null);
  p.now += 300000;
  const w = await p.run(null, null, "", "medium");
  assert.deepEqual(w.counters, [arrival]);
  assert.ok(w.labels.includes("查看地图停车标记"));
  assert.ok(!w.labels.includes(home.name));
  assert.equal(w.widget.url, marker);
  assert.ok(w.rows.some(row => row.url === marker));
  await p.run(null, ["查看地图停车标记"]);
  assert.deepEqual(p.maps, [marker]);
  assert.ok(!p.actions.includes("找车"));
  assert.ok(p.actions.includes("确认停在「小区地库」"));

  await p.run({ command: "start", locations: [{ latitude: 41, longitude: -75, name: "商场" }] });
  const away = await p.run();
  assert.deepEqual(away.counters, [arrival]);
  assert.ok(away.labels.includes("商场"));
  assert.equal(new URL(away.widget.url).searchParams.get("daddr"), "41,-75");
  await p.run("stop");
  p.now += 900000;
  p.gps = () => ({ latitude: 40.0001, longitude: -75, horizontalAccuracy: 6 });
  await p.run("start");
  const back = await p.run();
  assert.deepEqual(back.counters, [p.now]);
  assert.ok(back.labels.includes(home.name));
  assert.equal(new URL(back.widget.url).searchParams.get("daddr"), "40,-75");
});

test("a Maps pin dated before departure cannot restore the previous garage or fill a new stop", async () => {
  for (const twoSteps of [false, true]) {
    const p = phone();
    const home = { id: "home", name: "车库", type: "包月", lat: 40, lon: -75 };
    p.seed({ active: null, last: null, zones: [home] });
    const oldPin = ["start", "maps://?ll=40,-75", new Date(p.now).toISOString()];
    await p.run(oldPin);
    const previous = p.state().active;
    p.now += 3600000;
    await p.run("stop");
    p.now += 900000;
    p.gps = () => twoSteps ? null : { latitude: 41, longitude: -75, horizontalAccuracy: 6 };
    if (twoSteps) await p.run("start");
    await p.run(oldPin);
    assert.equal(p.state().active.start, p.now);
    assert.equal(p.state().last.id, previous.id);
    if (twoSteps) {
      assert.equal(p.state().active.place, null);
      assert.equal((await p.run()).widget.url, "https://maps.apple.com/place?place-id=parked-car");
      await p.run(["start", "maps://?ll=41,-75", new Date(p.now).toISOString()]);
    }
    assert.equal(new URL((await p.run()).widget.url).searchParams.get("daddr"), "41,-75");
    assert.equal(p.state().active.start, p.now);
  }
});

test("a return without a fix offers confirmation without guessing the monthly garage or changing navigation", async () => {
  const p = phone();
  const home = { id: "home", name: "小区车库", type: "包月", lat: 40, lon: -75 };
  p.seed({ active: null, last: null, zones: [home] });
  await p.run(["start", "maps://?ll=41,-75"]);
  p.now += 3600000;
  await p.run("stop");
  p.now += 900000;
  p.gps = () => null;
  await p.run("start");
  const arrival = p.now;
  const original = p.state();
  for (const size of ["small", "medium", "large"]) {
    const w = await p.run(null, null, "", size);
    assert.ok(w.labels.includes("确认停在「小区车库」"));
    assert.ok(w.labels.includes("停入 " + new Date(arrival).toISOString()));
    assert.doesNotMatch(w.labels.join(" "), /推定|包月停车/);
    assert.deepEqual(w.counters, [arrival]);
    assert.equal(w.widget.url, "https://maps.apple.com/place?place-id=parked-car");
    assert.ok(w.rows.some(row => row.action?.title === "确认停在「小区车库」"));
  }
  p.now += 26 * 3600000;
  assert.ok((await p.run()).labels.includes("1 天 2 小时"));
  assert.deepEqual(p.state(), original);
  await p.run(null, ["确认停在「小区车库」"]);
  const confirmed = await p.run();
  assert.ok(confirmed.labels.includes(home.name));
  assert.ok(confirmed.labels.includes("1 天 2 小时"));
  assert.ok(!confirmed.labels.some(label => label.includes("推定")));
  assert.equal(new URL(confirmed.widget.url).searchParams.get("daddr"), "40,-75");
  assert.equal(p.state().active.start, arrival);
});

test("a previous garage fix without a zone label still suppresses the departure point", async () => {
  const p = phone();
  const home = { id: "home", name: "小区车库", type: "包月", lat: 40, lon: -75 };
  const last = { id: "old", start: p.now - 3600000, end: p.now - 900000,
    place: { lat: 40.0001, lon: -75, accuracy: 5 } };
  p.seed({ active: { id: "new", start: p.now, auto: true, place: null }, last, zones: [home] });
  const w = await p.run();
  assert.ok(!w.labels.includes(home.name));
  assert.ok(w.labels.includes("查看地图停车标记"));
  assert.equal(w.widget.url, "https://maps.apple.com/place?place-id=parked-car");
});

test("older Scriptable widgets keep the system marker and never label an unresolved session as monthly", async () => {
  const p = phone();
  p.legacyWidget = true;
  const active = { id: "parked", start: p.now - 3600000, place: null, locationIssue: "地图没有返回固定车位" };
  const monthly = { id: "monthly", name: "小区月租地库", type: "包月", lat: 40, lon: -75 };
  const free = { id: "free", name: "公司", type: "免费", lat: 41, lon: -75 };
  p.seed({ active, last: null, zones: [free, monthly] });
  const w = await p.run(null, null, "", "medium");
  assert.ok(w.labels.includes("查看地图停车标记"));
  assert.doesNotMatch(w.labels.join(" "), /小区月租地库|推定|包月停车/);
  assert.deepEqual(w.counters, [active.start]);
  assert.equal(w.widget.url, "https://maps.apple.com/place?place-id=parked-car");
  assert.ok(w.rows.some(row => row.url === w.widget.url));
  p.query = { syncParking: active.id };
  await p.run(null, []);
  assert.deepEqual(p.maps, [w.widget.url]);
  p.query = undefined;
  await p.run(null, ["关闭"]);
  assert.ok(!p.actions.includes("填写楼层或车位号"));
  assert.doesNotMatch((await p.run("status")).output, /小区月租地库|推定/);
  assert.deepEqual(p.state().active, active);
  await p.run("sync\n41\n-75");
  const confirmed = await p.run();
  assert.ok(confirmed.labels.includes("公司"));
  assert.ok(!confirmed.labels.some(t => t.includes("推定")));
  assert.equal(p.state().active.zone.id, free.id);
  assert.equal(p.state().active.start, active.start);
});

test("a transient disconnect failure retries within the same session and matches the garage", async () => {
  const p = phone();
  const home = { id: "home", name: "小区车库", type: "包月", lat: 40, lon: -75 };
  p.seed({ active: null, last: null, zones: [home] });
  p.timeout = 5;
  let calls = 0;
  p.gps = () => {
    if (++calls === 1) throw Error("unavailable");
    if (calls === 2) return null;
    return { latitude: 40.0001, longitude: -75, horizontalAccuracy: 8 };
  };
  await p.run("start");
  const result = await p.run();
  assert.equal(calls, 3);
  assert.equal(p.state().active.zone.id, home.id);
  assert.ok(result.labels.some(label => label.startsWith("包月停车 · ")));
  assert.ok(result.labels.includes(home.name));
  assert.doesNotMatch(result.labels.join(" "), /推定|确认停在/);
  assert.equal(p.state().active.start, p.now);
});

test("a delayed parked location resolves the existing garage instead of offering confirmation", async () => {
  for (const input of ["start\n40.0001\n-75", { command: "start", latitude: "40.0001", longitude: "-75" }]) {
    const p = phone();
    const home = { id: "home", name: "小区车库", type: "包月", lat: 40, lon: -75 };
    const active = { id: "current", start: p.now - 360000, auto: true, note: "B2", place: null };
    p.seed({ active, last: null, zones: [home] });
    let fixes = 0;
    p.gps = () => { fixes++; };
    p.widgetAction = (await p.run()).rows.find(row => row.action).action;
    assert.match((await p.run(input)).output, /包月停车 · 小区车库/);
    const result = await p.run();
    assert.equal(fixes, 0);
    assert.equal(p.state().active.place.lat, 40.0001);
    assert.equal(p.state().active.zone.id, home.id);
    assert.deepEqual(result.counters, [active.start]);
    assert.ok(result.labels.includes("小区车库 · B2"));
    assert.doesNotMatch(result.labels.join(" "), /推定|确认停在/);
    assert.equal(new URL(result.widget.url).searchParams.get("daddr"), "40,-75");
  }
});

test("a parkedAt dictionary commits the matched mainland garage on the first write for GPS or map coordinates", async () => {
  for (const [latitude, longitude] of [
    ["39.915", "116.404"], ["39.91640428", "116.41024450"], ["39,915", "116,404"], [["39.915"], ["116.404"]],
  ]) {
    const p = phone();
    await p.run(null, ["常用停车地点", "包月停车"], ["家", "39.91640428,116.41024450"]);
    const parkedAt = new Date(p.now - 120000).toISOString();
    const writes = [];
    p.onSave = state => writes.push(state.active);
    p.gps = () => { throw Error("denied"); };
    const input = { command: "start", locations: [{ latitude, longitude }], parkedAt };
    const { output } = await p.run(JSON.stringify(input));
    assert.match(output, /包月停车 · 家/);
    assert.deepEqual(writes.map(s => s.zone?.name), ["家"]);
    assert.equal(p.state().active.start, Date.parse(parkedAt));
    const w = await p.run();
    assert.doesNotMatch(w.labels.join(" "), /确认停在|推定/);
    assert.ok(w.labels.includes("包月停车 · " + parkedAt));
    const destination = new URL(w.widget.url).searchParams.get("daddr").split(",").map(Number);
    assert.ok(Math.abs(destination[0] - 39.91640428) < 1e-7);
    assert.ok(Math.abs(destination[1] - 116.41024450) < 1e-7);
  }
});

test("different stalls near a manually saved garage match within the correct coordinate radius", async () => {
  for (const [latitude, longitude, expected] of [
    [39.9158, 116.404, true],         // GPS, about 89 m
    [39.916, 116.404, false],         // GPS, about 111 m
    [39.91684, 116.4102445, true],    // Maps, about 48 m
    [39.91688, 116.4102445, false],   // Maps, about 53 m
  ]) {
    const p = phone();
    await p.run(null, ["常用停车地点", "包月停车"], ["家", "39.91640428,116.41024450"]);
    await p.run({ command: "start", locations: [{ latitude, longitude }], parkedAt: new Date(p.now).toISOString() });
    const { active } = p.state();
    assert.equal(active.zone?.name, expected ? "家" : undefined, String(latitude));
    assert.equal(active.place.lat, latitude);
    assert.equal(active.place.lon, longitude);
    assert.equal((await p.run()).labels.some(t => t.startsWith("包月停车")), expected);
  }
});

test("nearby map pins choose the nearest garage and cannot override a normal GPS match", async () => {
  const p = phone();
  await p.run(null, ["常用停车地点", "包月停车"], ["北区", "39.91640428,116.41024450"]);
  await p.run(null, ["常用停车地点", "添加常用停车地点", "免费停车"], ["南区", "39.91600,116.41024450"]);
  const input = { command: "start", locations: [{ latitude: 39.9161, longitude: 116.41024450 }] };
  await p.run(input);
  assert.equal(p.state().active.zone.name, "南区");
  const { zones } = p.state();
  zones.push({ id: "gps", type: "包月", name: "GPS 车库", lat: 39.9162, lon: 116.41024450, coordinateSource: "gps" });
  p.seed({ active: null, last: null, zones });
  await p.run(input);
  assert.equal(p.state().active.zone.id, "gps");
  assert.equal(p.state().active.place.coordinateSource, "gps");
});

test("missing Shortcuts variables can be filled later without re-parking or accepting the old marker", async () => {
  const p = phone();
  const home = { id: "home", name: "家", type: "包月", lat: 40, lon: -75 };
  const last = { id: "before", start: p.now - 900000, end: p.now - 600000 };
  p.seed({ active: null, last, zones: [home] });
  p.gps = () => { throw Error("denied"); };
  const request = (latitude, longitude, time) => p.run({
    command: "start", locations: [{ latitude, longitude }], parkedAt: new Date(time).toISOString(),
  });
  assert.match((await request("", "", p.now)).output, /未读到有效的停车经纬度/);
  const first = p.state().active;
  assert.equal(first.place, null);
  assert.match((await request("40", "-75", last.end)).output, /上次停车结束/);
  assert.equal(p.state().active.place, null);
  assert.match((await request("40", "-75", p.now)).output, /包月停车 · 家/);
  assert.equal(p.state().active.id, first.id);
  assert.equal(p.state().active.locationIssue, undefined);
  assert.ok(!(await p.run()).rows.some(row => row.action));
});

test("Shortcuts coordinate lists automatically match a saved garage with no GPS or confirmation", async () => {
  const home = { id: "home", name: "小区车库", type: "包月", lat: 40, lon: -75 };
  for (const input of [
    ["start", 40, -75], ["start", "40.0001", "-75"], '["start",40,-75]',
    ["sync", 40, -75], "  sync  \r\n 40.0001 \r\n -75 ", "start\n40.0001,-75",
    { command: "start", locations: [40, -75] }, { command: "sync", latitude: 40, longitude: -75 },
  ]) {
    const p = phone();
    const active = { id: "current", start: p.now - 3600000, note: "B2", auto: true, place: null };
    p.seed({ active, last: null, zones: [home] });
    let fixes = 0;
    p.gps = () => { fixes++; throw Error("denied"); };
    const { output } = await p.run(input);
    assert.equal(p.state().active.zone?.id, home.id, JSON.stringify(input) + ": " + output);
    assert.equal(p.state().active.start, active.start);
    assert.equal(p.state().active.note, "B2");
    assert.equal(fixes, 0);
    const w = await p.run();
    assert.ok(w.labels.includes("小区车库 · B2"));
    assert.ok(w.labels.some(label => label.startsWith("包月停车 · ")));
    assert.ok(!w.rows.some(row => row.action));
    assert.equal(new URL(w.widget.url).searchParams.get("daddr"), "40,-75");
  }
});

test("a widget confirmation is bound to the rendered session and respects a later parking fix", async () => {
  const p = phone();
  const home = { id: "home", name: "家", type: "包月", lat: 40, lon: -75 };
  const active = { id: "a", start: p.now - 60000, auto: true, place: null, note: "B1" };
  const state = { active, last: null, zones: [home] };
  p.seed(state);
  p.widgetAction = (await p.run()).rows.find(row => row.action).action;
  for (const changed of [
    { ...state, active: { ...active, id: "b" } },
    { ...state, zones: [{ ...home, lat: 42 }] },
    { ...state, active: { ...active, place: { lat: 41, lon: -75, accuracy: 8 } } },
  ]) {
    p.seed(changed);
    await p.run();
    assert.deepEqual(p.state(), changed);
  }
  p.seed(state);
  const result = await p.run();
  assert.ok(result.labels.includes("家 · B1"));
  assert.ok(result.labels.some(label => label.startsWith("包月停车 · ")));
  assert.equal(p.state().active.start, active.start);
  assert.equal(p.state().active.zone.id, home.id);
  assert.equal(new URL(result.widget.url).searchParams.get("daddr"), "40,-75");
});

test("the system-wide marker is never offered for history, a different car, or unsupported iOS", async () => {
  const p = phone();
  const active = { id: "old", start: p.now - 60000, place: null, auto: true };
  for (const [ios, garage] of [
    ["18.3", { active, last: null }],
    ["26.0", { active: null, last: { ...active, end: p.now } }],
    ["26.0", { active, last: null, cars: [{ id: "other", name: "白车", active: null, last: null }] }],
    ["26.0", { active, last: null, rentalMode: true, rental: { active, last: null } }],
    ["26.0", { active, last: null, rental: { active: null, last: { ...active, end: p.now } } }]
  ]) {
    p.ios = ios;
    p.seed({ ...garage, zones: [{ id: "home", type: "包月", name: "家", lat: 40, lon: -75 }] });
    assert.match((await p.run()).widget.url, /^scriptable:/);
    await p.run(null, ["关闭"]);
    assert.ok(!p.actions.includes("关联地图停车标记") && !p.actions.includes("查看地图停车标记"));
  }
});

test("ambiguous map pins can suggest a garage for confirmation but never route to it", async () => {
  const p = phone();
  const a = { id: "a", name: "家", type: "包月", lat: 40, lon: -75 };
  const b = { ...a, id: "b", name: "公司", lat: 41 };
  const pin = lat => ({ lat, lon: -75, source: "shared-pin", coordinateSource: "gps" });
  const session = { id: "current", start: p.now, place: null };
  for (const [lats, expected] of [
    [[40.0001, 42], ["确认停在「家」"]], [[40.0001, 41.0001], []], [[42, 43], []]
  ]) {
    p.seed({ active: { ...session, mapCandidates: lats.map(pin) }, last: null, zones: [a, b] });
    const w = await p.run();
    assert.ok(!w.labels.some(label => label.includes("推定")));
    assert.equal(w.widget.url, "https://maps.apple.com/place?place-id=parked-car");
    await p.run(null, ["关闭"]);
    assert.deepEqual(p.actions.filter(action => action.startsWith("确认停在")), expected);
    assert.equal(p.state().active.place, null);
  }
});

test("a single fixed Maps candidate already on the record automatically recognizes a monthly garage", async () => {
  const p = phone();
  const zone = { id: "home", type: "包月", name: "家里车库", lat: 40, lon: -75 };
  const pin = { lat: 40.0001, lon: -75, source: "shared-pin", coordinateSource: "gps" };
  const start = p.now - 60000;
  p.seed({ active: { id: "old", start, place: null, mapCandidates: [pin] }, last: null, zones: [zone] });
  const result = await p.run();
  assert.ok(result.labels.includes(zone.name));
  assert.deepEqual(result.counters, [start]);
  assert.equal(new URL(result.widget.url).searchParams.get("daddr"), "40.0001,-75");
  await p.run("stop");
  assert.equal(p.state().last.zone.id, "home");
});

test("a Shortcuts automation with the Maps coordinates repairs only an outstanding session", async () => {
  const p = phone();
  const input = "sync\n40,0001\n-75";
  const garage = { id: "monthly", lat: 40, lon: -75, name: "月租车库", type: "包月" };
  p.seed({ active: null, last: null, zones: [garage] });
  assert.match((await p.run(input)).output, /没有需要补车位/);
  assert.equal(p.state().active, null);
  const start = p.now - 2 * 86400000;
  p.seed({ ...p.state(), active: { id: "old", start, place: null, note: "B1" } });
  assert.match((await p.run("sync\n\n")).output, /未读到/);
  assert.match((await p.run(input)).output, /已关联月租车库/);
  const saved = p.state().active;
  assert.equal(saved.zone.type, "包月");
  assert.equal(saved.start, start);
  await p.run("sync\n45\n-73");
  assert.deepEqual(p.state().active, saved);
});

test("an existing Maps URL automation can use explicit parked-car coordinates to repair an old record", async () => {
  const p = phone(), start = p.now - 86400000;
  const zone = { id: "monthly", name: "地库", type: "包月", lat: 40, lon: -75 };
  p.seed({ active: { id: "old", start, place: null }, last: null, zones: [zone] });
  const marker = "https://maps.apple.com/place?place-id=parked-car&ll=35,-70";
  await p.run(["start", marker]);
  assert.equal(p.state().active.place, null);
  for (const key of ["coordinate", "q"]) {
    p.seed({ active: { id: "old", start, place: null }, last: null, zones: [zone] });
    await p.run(["start", marker + "&" + key + "=40.0001%2C-75"]);
    assert.deepEqual(p.state().active.zone, zone);
    assert.equal(p.state().active.start, start);
    const w = await p.run();
    assert.ok(w.labels.some(t => t.startsWith("包月停车 · ")));
    assert.ok(w.labels.includes(zone.name));
    assert.doesNotMatch(w.labels.join(" "), /推定|确认停在/);
  }
});

test("a widget refresh recognizes a garage saved after the original fix without locating the phone", async () => {
  const p = phone(), start = p.now - 86400000;
  const garage = { id: "monthly", lat: 40, lon: -75, type: "包月", name: "小区地库" };
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: 50, longitude: -75, horizontalAccuracy: 5 }; };
  p.seed({ active: { id: "old", start, place: { lat: 40.0001, lon: -75, accuracy: 10 } }, last: null, zones: [garage] });
  const w = await p.run();
  assert.ok(w.labels.includes(garage.name));
  assert.equal(new URL(w.widget.url).searchParams.get("daddr"), "40,-75");
  assert.ok(w.labels.includes("1 天 0 小时"));
  await p.run("stop");
  assert.equal(p.state().last.zone.id, garage.id);
  assert.equal(p.state().last.start, start);
  assert.equal(fixes, 0);
});

test("reconnecting at a missing parking spot repairs history and a stationary visit resumes the overnight timer", async () => {
  const p = phone(), end = p.now, start = end - 2 * 86400000;
  const garage = { id: "monthly", lat: 40, lon: -75, type: "包月", name: "车库" };
  const previous = { id: "prev", start: start - 60000, end: start - 1000 };
  p.seed({ active: { id: "old", start, auto: true, note: "B2", place: null, locationIssue: "地图没有返回固定车位" }, last: previous, zones: [garage] });
  let release;
  p.gps = () => new Promise(resolve => { release = resolve; });
  const stop = p.run("stop");
  assert.equal(p.state().active, null);
  assert.equal(p.state().last.end, end);
  p.now += 1000;
  release({ latitude: 40.0001, longitude: -75, horizontalAccuracy: 5 });
  await stop;
  assert.equal(p.state().last.place.source, "connection-gps");
  assert.equal(p.state().last.zone.id, garage.id);
  assert.equal(p.state().last.locationIssue, undefined);
  p.now += 300000;
  p.gps = () => ({ latitude: 40.0001, longitude: -75, horizontalAccuracy: 5 });
  await p.run("start");
  assert.equal(p.state().active.start, start);
  assert.equal(p.state().active.note, "B2");
  assert.deepEqual(p.state().last, previous);
});

test("a late connection fix cannot alter a new parking session", async () => {
  const p = phone();
  p.seed({ active: { id: "old", start: p.now - 3600000, place: null }, last: null });
  let release;
  p.gps = () => new Promise(resolve => { release = resolve; });
  const stop = p.run("stop");
  await p.run(["start", "maps://?ll=41,-75"]);
  const saved = p.state();
  release({ latitude: 40, longitude: -75, horizontalAccuracy: 5 });
  await stop;
  assert.deepEqual(p.state(), saved);
});

test("a household with multiple cars only backfills on a vehicle-specific connection", async () => {
  const p = phone(), start = p.now - 86400000;
  const active = { id: "home", start, place: null };
  const second = { id: "two", name: "白车", active: { ...active, id: "away" }, last: null };
  p.seed({ active, last: null, cars: [second] });
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: 40, longitude: -75, horizontalAccuracy: 5 }; };
  await p.run("stop");
  assert.equal(fixes, 0);
  assert.equal(p.state().last.place, null);
  await p.run({ command: "stop", vehicle: "白车" });
  assert.equal(fixes, 1);
  assert.equal(p.state().cars[0].last.place.source, "connection-gps");
  assert.equal(p.state().last.place, null);
});

test("automatic Maps sync can resolve poor fixes and pending choices while rejecting the previous parking date", async () => {
  for (const pending of [{ place: { lat: 40.5, lon: -75, accuracy: 300, source: "disconnect-gps" } },
    { place: null, mapCandidates: [{ lat: 40, lon: -75 }, { lat: 41, lon: -75 }] }]) {
    const p = phone(), start = p.now - 3600000;
    const last = { id: "old", start: start - 3600000, end: start - 1000 };
    const zone = { id: "monthly", lat: 40, lon: -75, type: "包月", name: "月租" };
    p.seed({ active: { id: "current", start, note: "B2", ...pending }, last, zones: [zone] });
    await p.run("sync\n41\n-75\n" + new Date(last.start).toISOString());
    assert.deepEqual(p.state().active.place, pending.place);
    await p.run("sync\n40.0001\n-75\n" + new Date(start).toISOString());
    assert.equal(p.state().active.zone.id, zone.id);
    assert.equal(p.state().active.start, start);
    assert.equal(p.state().active.note, "B2");
  }
});

test("distant Maps candidates cannot displace a credible disconnect fix", async () => {
  const p = phone();
  p.gps = () => ({ latitude: 40, longitude: -75, horizontalAccuracy: 8 });
  await p.run(["start", ["maps://?ll=41,-75", "maps://?ll=42,-75"]]);
  assert.equal(p.state().active.place.source, "disconnect-gps");
  await p.run(["start", "maps://?ll=41,-75"]);
  assert.equal(p.state().active.place.lat, 40);
  assert.equal(p.state().active.mapCandidates[0].lat, 41);
});

test("a second Maps step uses the original disconnect fix and repeated lists preserve the chosen destination", async () => {
  const p = phone();
  const near = { id: "near", lat: 40, lon: -75, name: "近车库" };
  const far = { id: "far", lat: 40.0006, lon: -75, name: "远车库" };
  p.seed({ active: null, last: null, zones: [far, near] });
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: 40, longitude: -75, horizontalAccuracy: 8 }; };
  await p.run("start");
  assert.equal(p.state().active.zone.id, "near");
  const input = ["start", ["maps://?ll=40.0006,-75", "maps://?ll=40,-75"]];
  await p.run(input);
  const candidates = p.state().active.mapCandidates;
  assert.equal(candidates[0].lat, 40);
  await p.run(null, ["更正停车位置", "地图车位 · 40.00060, -75.00000 · 67 米"]);
  await p.run(input);
  assert.equal(p.state().active.place.lat, 40.0006);
  assert.deepEqual(p.state().active.mapCandidates, candidates);
  assert.equal(fixes, 1);
});

test("vehicle-specific connection closes the named car and the disconnect prefers pins labelled for it", async () => {
  const p = phone();
  const active = { id: "home", start: p.now - 86400000, place: null };
  p.seed({ active, last: null, cars: [{ id: "two", name: "白车", active: { ...active, id: "away" }, last: null }] });
  await p.run(JSON.stringify({ command: "stop", vehicle: "白车" }));
  assert.deepEqual(p.state().active, active);
  assert.equal(p.state().ownedId, "two");
  assert.equal(p.state().cars[0].last.id, "away");
  await p.run({ command: "start", locations: [
    { latitude: 31, longitude: 121, vehicle: "自家车" }, "maps://?ll=32,121",
    { latitude: 40, longitude: -75, vehicle: "白车" }
  ] });
  assert.equal(p.state().cars[0].active.place.lat, 40);
  const saved = p.state();
  assert.match((await p.run({ command: "stop", vehicle: "白" })).output, /没有找到/);
  assert.deepEqual(p.state(), saved);
});

test("the active parking menu offers relevant actions directly and omits GPS retry for a known location", async () => {
  const p = phone();
  await p.run("start");
  await p.run(null, ["找车"]);
  assert.deepEqual(p.actions, ["找车", "更正停车位置", "把这个车位存为常用地点", "常用停车地点", "结束本次停车", "管理自家车辆", "切换到临时用车"]);
});

test("another car's CarPlay events and navigation leave the owner's garage and timer intact", async () => {
  const p = phone();
  p.gps = () => ({ latitude: 40, longitude: -75, horizontalAccuracy: 5 });
  await p.run("start");
  await p.run(null, ["把这个车位存为常用地点", "包月停车"], "自家车库");
  p.seedLegacyNote("B2-106");
  const own = p.state().active;
  await p.run(null, ["切换到临时用车"]);
  assert.match((await p.run("status")).output, /临时用车 · 暂无停车记录/);
  await p.run("stop");
  p.gps = () => ({ latitude: 45, longitude: -80, horizontalAccuracy: 6 });
  await p.run("start");
  const firstRental = p.state().rental.active;
  await p.run(null, ["把这个车位存为常用地点", "免费停车"], "公司停车场");
  await p.run(null, ["找自家车"]);
  assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "40,-75");
  await p.run(null, ["找车"]);
  assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "45,-80");
  assert.ok((await p.run()).labels.includes("临时用车 · 停车中"));
  p.now += 90000;
  await p.run("stop");
  assert.equal(p.state().rental.last.id, firstRental.id);
  await p.run("start");
  const rentalID = p.state().rental.active.id;
  await p.run(null, ["切回自家车"]);
  assert.deepEqual(p.state().active, own);
  assert.deepEqual(p.state().zones.map(z => z.name), ["自家车库"]);
  assert.deepEqual(p.state().rental.zones.map(z => z.name), ["公司停车场"]);
  assert.equal(p.state().rental.last.id, rentalID);
  assert.equal(p.state().rental.active, null);
  await p.run(null, ["找车"]);
  assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "40,-75");
  assert.ok((await p.run(null, null, "", "medium")).rows.some(row => row.url === p.maps.at(-1)));
  await p.run("stop");
  assert.equal(p.state().last.id, own.id);
  assert.equal(p.state().last.start, own.start);
});

test("every family displays the selected car, with dedicated space in home screen widgets", async () => {
  const p = phone();
  const car = (await p.run()).images.at(-1);
  await p.run("start");
  for (const [family, minWidth] of Object.entries({ small: 125, medium: 180, large: 275, extraLarge: 400,
    accessoryInline: 16, accessoryCircular: 50, accessoryRectangular: 90 })) {
    const { images, imageViews, widget } = await p.run(null, null, "", family);
    const index = images.indexOf(car);
    assert.ok(index >= 0 && imageViews[index].imageSize.width >= minWidth, family);
    assert.ok(new URL(widget.url).searchParams.has("daddr"), family);
  }
});

test("home screen backgrounds are pure white and lock screen accessories keep the system background", async () => {
  const p = phone();
  for (const family of ["small", "medium", "large", "extraLarge", "accessoryInline", "accessoryCircular", "accessoryRectangular"]) {
    const { widget } = await p.run(null, null, "", family);
    assert.equal(widget.backgroundGradient, undefined);
    assert.equal(widget.backgroundColor?.hex, family.startsWith("accessory") ? undefined : "#FFFFFF");
  }
});

test("the bottom-right release version stays fixed across parking events and widget refreshes", async () => {
  const p = phone();
  const version = (await p.run()).labels.at(-1);
  assert.match(version, /^ver: \d{14}$/);
  function checkFooter({ widget, labels }) {
    assert.deepEqual(widget.items.at(-1).items, ["flex", version]);
    assert.equal(labels.filter(label => label === version).length, 1);
  }
  checkFooter(await p.run());
  await p.run("start");
  for (const family of ["small", "medium", "large", "extraLarge"]) {
    p.now += 60000;
    const result = await p.run(null, null, "", family);
    checkFooter(result);
    assert.equal(result.counters.length, 1);
    assert.ok(new URL(result.widget.url).searchParams.has("daddr"));
  }
  for (const family of ["accessoryInline", "accessoryCircular", "accessoryRectangular"]) {
    assert.ok(!(await p.run(null, null, "", family)).labels.includes(version));
  }
  await p.run("stop");
  checkFooter(await p.run());
});

test("the heading, timer and pinned location have flexible space on both sides", async () => {
  const p = phone();
  await p.run("start");
  for (const family of ["small", "medium", "large"]) {
    const { rows, widget, images } = await p.run(null, null, "", family);
    const car = images.find(image => typeof image === "string" && image.startsWith("iVBOR"));
    const body = family === "medium" ? rows.find(row => row.items.includes(car)) : widget;
    const timerBlock = body.items.find(item => item?.items?.includes("timer") ||
      item?.items?.some(child => child?.items?.includes("timer")));
    assert.ok(timerBlock && body.items.indexOf(timerBlock) < body.items.indexOf(car), family);
    for (const item of ["parkingsign.circle.fill", "timer", "mappin.circle.fill"]) {
      const row = rows.find(row => row.items.includes(item));
      assert.equal(row.items[0], "flex");
      assert.equal(row.items.at(-1), "flex");
    }
  }
});

test("vehicle art is bundled offline, custom art is local to its car and clearing restores its default", async () => {
  const p = phone();
  const edit = ["管理自家车辆", "编辑车名和车图", "保存"];
  const builtIn = (await p.run()).images.at(-1);
  assert.match(builtIn.slice(0, 8), /^iVBORw0K$/);
  const custom = { size: { width: 650, height: 350 } };
  let requests = 0;
  p.Request = class { async loadImage() { requests++; return custom; } };
  await p.run(null, [...edit], ["黑车", "https://example.org/black.png"]);
  assert.equal((await p.run(null, null, "", "medium")).images.at(-1), custom);
  await p.run(null, ["管理自家车辆", "添加并切换车辆", "添加并切换"], ["蓝车", ""]);
  const generic = (await p.run()).images.at(-1);
  assert.notEqual(generic, builtIn);
  await p.run(null, ["切换到临时用车"]);
  assert.equal((await p.run()).images.at(-1), generic);
  await p.run(null, ["管理自家车辆", "黑车"]);
  await p.run(null, [...edit, "好"], ["黑车", "not a URL"]);
  assert.equal((await p.run()).images.at(-1), custom);
  await p.run(null, [...edit], ["黑车", ""]);
  assert.equal((await p.run()).images.at(-1), builtIn);
  assert.equal(requests, 1);
});

test("named household cars keep separate parking and navigation through CarPlay and temporary use", async () => {
  const p = phone();
  const legacy = { id: "legacy", start: p.now - 86400000, note: "B2", place: { lat: 40, lon: -75 } };
  p.seed({ active: legacy, last: null, zones: [{ id: "home", name: "老车库" }] });
  const manage = (...choices) => ["管理自家车辆", ...choices];
  await p.run(null, manage("编辑车名和车图", "保存"), "白车");
  await p.run(null, manage("添加并切换车辆", "添加并切换"), "蓝车");
  assert.equal((await p.run("status")).output, "蓝车 · 暂无停车记录");
  await p.run("stop");
  p.gps = () => ({ latitude: 45, longitude: -80, horizontalAccuracy: 5 });
  await p.run("start");
  await p.run(null, ["把这个车位存为常用地点", "免费停车"], "商场");
  assert.deepEqual(p.state().active, legacy);
  assert.equal(p.state().zones[0].name, "老车库");
  assert.deepEqual(p.state().cars[0].zones.map(z => z.name), ["商场"]);
  const blue = p.state().cars[0].active;
  assert.ok((await p.run()).labels.includes("蓝车 · 停车中"));
  await p.run(null, ["找其他自家车"]);
  assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "40,-75");
  await p.run(null, ["切换到临时用车"]);
  await p.run(null, ["找自家车", "蓝车"]);
  assert.equal(new URL(p.maps.at(-1)).searchParams.get("daddr"), "45,-80");
  await p.run(null, ["切回自家车"]);
  assert.match((await p.run("status")).output, /^蓝车/);
  await p.run(null, manage("白车"));
  await p.run("stop");
  assert.equal(p.state().last.start, legacy.start);
  assert.equal(p.state().cars[0].active.start, blue.start);
  await p.run(null, manage("添加并切换车辆", "添加并切换", "好"), "蓝车");
  assert.equal(p.state().cars.length, 1);
  assert.equal(p.state().ownedId, "primary");
  await p.run(null, manage("添加并切换车辆", "添加并切换"), "绿车");
  assert.equal(p.state().cars.length, 2);
  assert.equal((await p.run("status")).output, "绿车 · 暂无停车记录");
});

test("menu and widget open the same fixed pin or the live system marker after walking away", async () => {
  for (const place of [null, { lat: 40, lon: -75 }]) {
    const p = phone();
    p.ios = "18.4.1";
    p.seed({ active: { start: p.now, id: "current", place }, last: null });
    let requests = 0;
    p.gps = () => { requests++; return { latitude: 50, longitude: -70 }; };
    if (place) {
      const widget = (await p.run()).widget;
      assert.equal(new URL(widget.url).searchParams.get("daddr"), "40,-75");
      await p.run(null, ["找车"]);
      assert.equal(new URL(p.maps[0]).searchParams.get("daddr"), "40,-75");
      assert.equal(new URL(p.maps[0]).searchParams.get("dirflg"), "w");
      assert.ok((await p.run(null, null, "", "medium")).rows.some(row => row.url === p.maps[0]));
    } else {
      await p.run(null, ["查看地图停车标记"]);
      assert.equal(p.maps[0], "https://maps.apple.com/place?place-id=parked-car");
      assert.ok((await p.run(null, null, "", "medium")).rows.some(row => row.url === p.maps[0]));
    }
    assert.equal(requests, 0);
    assert.deepEqual(p.state().active.place, place);
  }
});

test("mark, revisit, reclassify and remove a parking zone without changing the parking start", async () => {
  const p = phone();
  p.gps = () => ({ latitude: 31, longitude: 121, horizontalAccuracy: 8 });
  await p.run("start");
  await p.run(null, ["把这个车位存为常用地点", "包月停车"], "小区地库");
  await p.run(null, ["关闭"]);
  assert.ok(!p.actions.includes("把这个车位存为常用地点"));
  assert.ok(p.actions.includes("常用停车地点"));
  const w = await p.run();
  assert.ok(w.labels.some(text => text.startsWith("包月停车 · ")));
  assert.ok(w.labels.includes("小区地库"));
  assert.deepEqual(w.counters, [p.state().active.start]);
  await p.run("manual-stop");
  p.gps = () => ({ latitude: 31.00035, longitude: 121, horizontalAccuracy: 12 });
  await p.run("start");
  assert.match((await p.run("status")).output, /包月停车 · 小区地库/);
  p.now += 60000;
  const finished = await p.run("stop");
  assert.match(finished.output, /包月停车 · 小区地库/);
  assert.doesNotMatch(finished.output, /上次停车 \d+:/);
  assert.deepEqual((await p.run()).counters, []);
  assert.ok((await p.run()).labels.includes("0:01:00"));
  await p.run("start");
  const since = p.state().active.start;
  await p.run(null, ["常用停车地点", "小区地库 · 包月 · 当前停车", "编辑名称和停车方式", "保存为免费"], "公司车库");
  assert.equal(p.state().zones.length, 1);
  assert.ok((await p.run()).labels.some(text => text.startsWith("免费停车 · ")));
  assert.ok((await p.run()).labels.includes("公司车库"));
  await p.run(null, ["常用停车地点", "公司车库 · 免费 · 当前停车", "从常用地点移除", "确认移除"]);
  assert.deepEqual((await p.run()).counters, [since]);
  assert.equal(p.state().zones.length, 0);
});

test("saved places open independently of a parking session and route to the selected garage", async () => {
  const p = phone();
  await p.run(null, ["常用停车地点", "取消"]);
  assert.deepEqual(p.actions, ["免费停车", "包月停车"]);
  const home = { id: "house", name: "家", lat: 31, lon: 121, type: "包月" };
  const office = { id: "work", name: "办公室", lat: 40, lon: -75, type: "免费" };
  p.seed({ active: null, last: null, zones: [home, office] });
  const path = ["常用停车地点", "办公室 · 免费"];
  await p.run(null, ["常用停车地点", "返回"]);
  assert.deepEqual(p.actions, ["添加常用停车地点", "家 · 包月", "办公室 · 免费"]);
  await p.run(null, [...path, "关闭"]);
  assert.deepEqual(p.actions, ["在地图上查看", "编辑名称和停车方式", "从常用地点移除"]);
  assert.deepEqual(p.maps, []);
  await p.run(null, [...path, "在地图上查看"]);
  assert.deepEqual(p.maps, ["https://maps.apple.com/?ll=40,-75&q=" + encodeURIComponent("办公室")]);
  await p.run(null, [...path, "从常用地点移除", "返回"]);
  assert.deepEqual(p.state().zones, [home, office]);
  await p.run(null, [...path, "编辑名称和停车方式", "保存为包月"], "公司地库");
  assert.deepEqual(p.state().zones, [home, { ...office, name: "公司地库", type: "包月" }]);
  await p.run(null, ["常用停车地点", "公司地库 · 包月", "从常用地点移除", "确认移除"]);
  assert.deepEqual(p.state(), { active: null, last: null, zones: [home] });
});

test("uncertain, absent, ambiguous and distant fixes keep normal timing", async () => {
  const p = phone();
  p.timeout = 1;
  const zone = { id: "home", lat: 31, lon: 121, type: "免费", name: "家" };
  for (const [lat, accuracy, overlap] of [[31.0007, 35, false], [31, null, false], [31.003, 5, false],
    [31, 5, true], [null, 5, false]]) {
    p.seed({ active: null, last: null, zones: overlap ? [zone, { ...zone, id: "other", lon: 121.0002 }] : [zone] });
    p.gps = () => ({ latitude: lat, longitude: 121, horizontalAccuracy: accuracy });
    await p.run("start");
    assert.deepEqual((await p.run()).counters, [p.now]);
  }
});

test("improving a poor fix at the same coordinates recognizes the garage", async () => {
  const p = phone();
  p.timeout = 1;
  p.seed({ active: null, last: null, zones: [{ id: "home", lat: 31, lon: 121, name: "车库", type: "包月" }] });
  p.gps = () => ({ latitude: 31, longitude: 121, horizontalAccuracy: 160 });
  await p.run("start");
  assert.deepEqual((await p.run()).counters, [p.now]);
  p.gps = () => ({ latitude: 31, longitude: 121, horizontalAccuracy: 8 });
  await p.run(null, ["我在车旁，重新定位", "好"]);
  assert.ok((await p.run()).labels.some(text => text.startsWith("包月停车 · ")));
});

test("a Maps parking date drives the widget, while old, future and invalid dates fall back to the automation time", async () => {
  const pin = "maps://?ll=40,-75";
  const p = phone();
  const zone = { id: "home", name: "家里车库", type: "包月", lat: 40, lon: -75 };
  const parked = p.now - 26 * 3600000;
  p.seed({ active: null, last: null, zones: [zone] });
  await p.run(["start", pin, new Date(parked).toISOString()]);
  for (const size of ["small", "medium"]) {
    const w = await p.run(null, null, "", size);
    assert.ok(w.labels.includes("1 天 2 小时"));
    assert.ok(w.labels.includes("家里车库"));
  }
  await p.run(["start", pin, new Date(p.now).toISOString()]);
  assert.equal(p.state().active.start, parked);
  await p.run("manual-stop");
  const end = p.now;
  p.now += 3600000;
  assert.ok((await p.run()).labels.includes("1 天 2 小时"));
  for (const date of [new Date(end - 1000).toISOString(), new Date(p.now + 10000).toISOString(), "bad date"]) {
    await p.run(["start", pin, date]);
    assert.deepEqual((await p.run()).counters, [p.now]);
    await p.run("stop");
  }
});

test("a Shortcut backfills a running manual timer once for the same garage", async () => {
  const p = phone();
  p.gps = () => ({ latitude: 40, longitude: -75, horizontalAccuracy: 8 });
  await p.run("manual-start");
  const manual = p.state().active;
  const home = "maps://?ll=40.0001,-75";
  const parked = p.now - 3 * 3600000;
  const date = new Date(parked).toISOString();
  await p.run(["start", home, ""]);
  await p.run(["start", "maps://?ll=41,-75", date]);
  assert.deepEqual(p.state().active, { ...manual, pendingMapTime: { time: parked } });
  await p.run(JSON.stringify(["start", home, date]));
  assert.deepEqual(p.state().active, { ...manual, start: parked, timeFromMaps: true });
  await p.run(["start", home, new Date(parked - 3600000).toISOString()]);
  assert.deepEqual((await p.run()).counters, [parked]);
});

test("a typed start alone still gets a GPS fix", async () => {
  const p = phone();
  p.shared = { plainTexts: ["start"] };
  await p.run(null, []);
  assert.equal(p.state().active.place.lat, 31);
});

test("Shortcuts receives the specific date rejection or uses the supplied parking minute", async () => {
  const p = phone();
  const pin = "maps://?ll=40,-75";
  const last = { id: "previous", start: p.now - 86400000, end: p.now - 6 * 3600000 };
  p.seed({ active: null, last });
  const start = date => p.run(["start", pin, date]);
  assert.match((await start("2026-11-30")).output, /2026-11-30.*包括时间/);
  for (const [date, reason] of [
    ["", /没有收到地图停车日期/], ["2026-02-30T15:00Z", /日期.*无效/],
    [new Date(last.end).toISOString(), /早于或等于上次停车结束时间/],
    [new Date(p.now + 60000).toISOString(), /晚于手机当前时间/]
  ]) {
    assert.match((await start(date)).output, reason);
    assert.equal(p.state().active.start, p.now);
  }
  await start("2026-11-30T15:15+0800");
  assert.equal(p.state().active.start, Date.UTC(2026, 10, 30, 7, 15));
});

test("an overlapping Maps time at the same garage can be applied once without changing the test record", async () => {
  const p = phone();
  const time = p.now - 2 * 86400000;
  const date = new Date(time).toISOString();
  const action = "仅校准停入时间 · " + date;
  const last = { id: "test", start: p.now - 70000, end: p.now - 60000 };
  const active = { id: "current", auto: false, start: p.now, place: { lat: 40, lon: -75 }, note: "B2" };
  p.seed({ active, last });
  await p.run(["start", "maps://?ll=41,-75", date]);
  assert.deepEqual(p.state(), { active: { ...active, pendingMapTime: { time } }, last });
  const shortcut = ["start", "maps://?ll=40,-75", date];
  assert.match((await p.run(shortcut)).output, /仅校准停入时间/);
  assert.equal(p.state().active.start, active.start);
  await p.run(null, ["关闭"]);
  assert.equal(p.state().active.start, active.start);
  await p.run(null, [action]);
  assert.deepEqual(p.state().active, { ...active, start: time, timeFromMaps: true });
  assert.deepEqual(p.state().last, last);
  await p.run(shortcut);
  await p.run(null, ["关闭"]);
  assert.ok(!p.actions.includes(action));
  assert.ok((await p.run()).labels.includes("2 天 0 小时"));
});

test("manual time correction works with a distant or missing Maps pin and preserves the current garage", async () => {
  for (const url of ["maps://?ll=41,-75", "maps://?place-id=parked-car"]) {
    const p = phone();
    const time = p.now - 2 * 86400000;
    const date = new Date(time).toISOString();
    const place = { lat: 40, lon: -75, name: "家里车库" };
    const zone = { ...place, id: "home" };
    const active = { id: "today", start: p.now, auto: false, place, zone, note: "B2" };
    const last = { id: "test", start: p.now - 120000, end: p.now - 60000 };
    p.seed({ active, last, zones: [zone] });
    const result = await p.run(["start", url, date]);
    assert.match(result.output, /仅校准停入时间/);
    await p.run(null, ["关闭"]);
    assert.equal(p.state().active.start, p.now);
    await p.run(null, ["仅校准停入时间 · " + date]);
    assert.deepEqual(p.state(), { active: { ...active, start: time, timeFromMaps: true }, last, zones: [zone] });
    assert.ok((await p.run()).labels.includes("2 天 0 小时"));
  }
});

test("importing a Maps date only changes the current timer when applying the car location", async () => {
  const p = phone();
  const pin = "maps://?ll=40,-75";
  await p.run("start");
  const date = new Date(p.now - 7200000).toISOString();
  await p.run([pin, date], ["只保存地点"], "家");
  assert.equal(p.state().active.start, p.now);
  await p.run([pin, date], ["车停在这里"], "家");
  assert.deepEqual((await p.run()).counters, [Date.parse(date)]);
});

test("ordinary sessions switch to days and hours from 24 hours including after checkout", async () => {
  const p = phone();
  await p.run("start");
  p.now += 86400000 - 1000;
  assert.equal((await p.run()).counters.length, 1);
  p.now += 1000;
  assert.ok((await p.run()).labels.includes("1 天 0 小时"));
  p.now += 54 * 3600000;
  assert.match((await p.run("stop")).output, /3 天 6 小时/);
  assert.ok((await p.run()).labels.includes("3 天 6 小时"));
});

test("saving garages away from the car works after deleting the last one and matches the next CarPlay fix", async () => {
  const p = phone();
  let fixes = 0;
  p.gps = () => { fixes++; return { latitude: 39.915, longitude: 116.404, horizontalAccuracy: 7 }; };
  await p.run(null, ["常用停车地点", "免费停车"], ["旧车库", "40,-75"]);
  await p.run(null, ["常用停车地点", "旧车库 · 免费", "从常用地点移除", "确认移除"]);
  assert.deepEqual(p.state().zones, []);
  await p.run(null, ["常用停车地点", "包月停车"], ["家", "39.91640428， 116.41024450"]);
  await p.run(null, ["常用停车地点", "返回"]);
  assert.deepEqual(p.actions, ["添加常用停车地点", "家 · 包月"]);
  assert.deepEqual(p.maps, []);
  await p.run(null, ["常用停车地点", "添加常用停车地点", "免费停车"], ["公司", "https://maps.apple.com/place?coordinate=40%2C-75"]);
  assert.equal(p.state().active, null);
  assert.deepEqual(p.state().zones.map(z => [z.name, z.type]), [["家", "包月"], ["公司", "免费"]]);
  assert.equal(fixes, 0);
  await p.run("start");
  assert.equal(p.state().active.zone.id, p.state().zones[0].id);
  assert.match((await p.run("status")).output, /包月停车 · 家/);
  assert.equal(fixes, 1);
});

test("saving a nearby garage links the original reliable fix immediately without moving the car or timer", async () => {
  for (const viaShare of [true, false]) {
    const p = phone();
    const active = { id: "old", note: "B2", start: p.now - 60000, place: { lat: 40.0001, lon: -75, accuracy: 8 } };
    p.seed({ active, last: null });
    const url = "https://maps.apple.com/?ll=40,-75";
    if (viaShare) {
      p.shared = { urls: [url] };
      await p.run(null, ["只保存地点"], "公司");
    } else {
      await p.run(null, ["常用停车地点", "免费停车"], ["公司", url]);
    }
    const state = p.state();
    assert.deepEqual(state.active, { ...active, zone: state.zones[0] });
    assert.ok((await p.run()).labels.includes("公司 · B2"));
  }
});

test("a missing fix can be confirmed on save or later from the monthly suggestion without phone GPS", async () => {
  for (const immediate of [true, false]) {
    const p = phone();
    let fixes = 0;
    p.gps = () => { fixes++; };
    const active = { id: "old", start: p.now - 10000, note: "B1", place: null, locationIssue: "未取得位置" };
    p.seed({ active, last: null });
    await p.run(null, ["常用停车地点", "包月停车", immediate ? "车停在这里" : "只保存地点"], ["家", "40,-75"]);
    if (!immediate) {
      assert.deepEqual(p.state().active, active);
      assert.doesNotMatch((await p.run("status")).output, /推定/);
      await p.run(null, ["确认停在「家」"]);
    }
    const s = p.state().active;
    assert.equal(s.zone.id, p.state().zones[0].id);
    assert.equal(s.note, active.note);
    assert.equal(s.start, active.start);
    assert.equal(s.locationIssue, undefined);
    assert.equal(new URL((await p.run()).widget.url).searchParams.get("daddr"), "40,-75");
    assert.doesNotMatch((await p.run("status")).output, /推定/);
    assert.equal(fixes, 0);
  }
});

test("Maps shares try alternate attachments, deduplicate short links and accept the resolved response URL", async () => {
  const p = phone();
  const short = "https://maps.apple/p/example";
  const url = "https://maps.apple.com/place?address=Apple%20Inc.&coordinate=37.334859,-122.009040&name=Apple%20Park";
  let requests = 0;
  p.Request = class {
    async load() { requests++; this.response = { url }; }
  };
  p.shared = { plainTexts: ["车位 https://maps.apple.com/place?place-id=parked-car"], all: [{ URL: short }] };
  await p.run(null, ["保存地点"]);
  assert.equal(p.state().zones[0].name, "Apple Park");
  assert.equal(p.state().zones[0].lat, 37.334859);
  assert.equal(p.state().active, null);
  p.Request = class { async load() { requests++; throw Error("offline"); } };
  p.shared = { urls: [short], plainTexts: [short + "\n" + url] };
  await p.run(null, ["保存地点"], "车库");
  assert.equal(requests, 2);
  assert.equal(p.state().zones.length, 1);
  assert.equal(p.state().zones[0].name, "车库");
});

test("invalid manual pins and cancelled imports leave the current record intact, even after a failed share", async () => {
  const p = phone();
  const old = { active: { id: "old", start: p.now, place: { lat: 40, lon: -75, accuracy: 5 } }, last: null };
  p.seed(old);
  for (const text of ["91,10", "40，181", "车位", "https://maps.apple.com/?daddr=40,-75"]) {
    await p.run(null, ["常用停车地点", "包月停车", "好"], ["错误", text]);
    assert.deepEqual(p.state(), old);
  }
  p.shared = { urls: ["https://maps.apple.com/place?place-id=parked-car"] };
  await p.run(null, ["手动添加常用地点", "取消"]);
  assert.deepEqual(p.state(), old);
  await p.run(null, ["手动添加常用地点", "免费停车"], ["公司", "41,-75"]);
  assert.deepEqual(p.state().active, old.active);
  assert.equal(p.state().zones[0].name, "公司");
});

test("a shared mainland pin corrects the active location and matches a subsequent GPS fix", async () => {
  const p = phone();
  p.gps = () => ({ latitude: 31, longitude: 121, horizontalAccuracy: 5 });
  await p.run("start");
  await p.run(null, ["找车"]);
  const pair = new URL(p.maps[0]).searchParams.get("daddr");
  const url = "https://maps.apple.com/?ll=" + pair;
  const start = p.state().active.start;
  p.gps = () => { throw Error("should not locate during import"); };
  p.shared = { urls: [url] };
  await p.run(null, ["车停在这里"], "小区地库");
  assert.equal(p.state().active.place.source, "shared-pin");
  assert.equal(p.state().active.start, start);
  assert.ok(Math.abs(p.state().zones[0].lon - 121) < 0.000001);
  delete p.shared;
  await p.run(null, ["找车"]);
  await p.run(null, ["找车"]);
  assert.ok(Math.abs(Number(new URL(p.maps[1]).searchParams.get("daddr").split(",")[0]) -
    Number(new URL(url).searchParams.get("ll").split(",")[0])) < 1e-8);
  const actual = new URL(p.maps[2]).searchParams.get("daddr").split(",").map(Number);
  assert.ok(pair.split(",").every((coordinate, i) => Math.abs(Number(coordinate) - actual[i]) < 1e-8));
  await p.run("manual-stop");
  p.gps = () => ({ latitude: 31.0001, longitude: 121, horizontalAccuracy: 5 });
  await p.run("start");
  assert.equal(p.state().active.zone.name, "小区地库");
});

test("a shortened Maps pin saves without starting a session and repeated shares update the same zone", async () => {
  const p = phone();
  p.Request = class {
    async load() { this.onRedirect({ url: "https://maps.apple.com/place?coordinate=40.1%2C-75.2" }); }
  };
  p.shared = { plainTexts: ["停车位置 https://maps.apple/p/example"] };
  await p.run(null, ["保存地点"], "车库");
  assert.equal(p.state().active, null);
  assert.equal(p.state().zones[0].lat, 40.1);
  await p.run(null, ["保存地点"], "车库");
  assert.equal(p.state().zones.length, 1);
  assert.equal(p.state().zones[0].type, "");
  const existing = p.state();
  existing.zones[0].type = "包月";
  p.seed(existing);
  await p.run(null, ["保存地点"], "原车库");
  assert.equal(p.state().zones[0].type, "包月");
});

test("a mainland Shortcuts URL round-trips unchanged for the garage, the matched session and the widget", async () => {
  const p = phone();
  const location = { latitude: 39.915, longitude: 116.404, horizontalAccuracy: 7 };
  p.gps = () => location;
  const pair = "39.91640428,116.41024450";
  const input = ["maps://?ll=" + pair];
  await p.run(input, ["保存地点"], "车库");
  const zone = p.state().zones[0];
  assert.equal(zone.lat, 39.91640428);
  assert.equal(zone.lon, 116.41024450);
  assert.equal(zone.coordinateSource, "shortcut");
  await p.run(null, ["常用停车地点", "车库", "在地图上查看"]);
  for (const [i, url] of p.maps.entries()) {
    assert.deepEqual(new URL(url).searchParams.get(i ? "daddr" : "ll").split(",").map(Number), pair.split(",").map(Number));
  }
  await p.run("start");
  assert.equal(p.state().active.zone.id, zone.id);
  p.gps = () => ({ latitude: 35, longitude: 109 });
  await p.run(null, ["找车"]);
  await p.run(null, ["找车"]);
  assert.equal(p.maps[2], (await p.run()).widget.url);
  assert.equal(new URL(p.maps[1]).searchParams.get("daddr"), new URL(p.maps[0]).searchParams.get("ll"));
  assert.ok((await p.run(null, null, "", "medium")).rows.some(row => row.url === p.maps[2]));
});

test("legacy shortcut repair previews before saving and only updates the selected garage and linked imported fix", async () => {
  const p = phone();
  const zone = { id: "garage", lat: 39.915, lon: 116.404, type: "包月", name: "家" };
  const other = { ...zone, id: "other", name: "公司", lon: 120 };
  const old = { zones: [zone, other], active: { id: "session", start: p.now, zone, place: { ...zone, source: "shared-pin" } },
    last: { id: "prior", start: p.now - 30000, end: p.now, zone, place: { lat: 40, lon: 116 } } };
  p.seed(old);
  const path = ["常用停车地点", "家 · 包月 · 当前停车"];
  await p.run(null, [...path, "修正旧地点的位置偏移", "在地图上预览"]);
  assert.deepEqual(p.state(), old);
  assert.equal(new URL(p.maps[0]).searchParams.get("ll"), "39.915,116.404");
  await p.run(null, [...path, "修正旧地点的位置偏移", "采用这个位置"]);
  const repaired = p.state();
  assert.equal(repaired.zones[0].id, zone.id);
  assert.equal(repaired.active.place.lat, repaired.zones[0].lat);
  assert.equal(repaired.active.start, old.active.start);
  assert.equal(repaired.zones[0].coordinateSource, "shortcut");
  assert.deepEqual(repaired.zones[1], other);
  assert.deepEqual(repaired.last.place, old.last.place);
  await p.run(null, [...path, "在地图上查看"]);
  assert.equal(p.maps[0], p.maps[1]);
  assert.ok(!p.actions.includes("修正旧地点的位置偏移"));
  await p.run(["maps://?ll=39.915,116.404"], ["只保存地点"], "家");
  assert.equal(p.state().zones.length, 2);
});

test("existing shortcut records from the previous version open their stored URL coordinates without rewriting data", async () => {
  const p = phone();
  const zone = { id: "garage", name: "旧车库", type: "免费", lat: 31.21735, lon: 121.43821, coordinateSource: "shortcut" };
  const previous = { zones: [zone], last: null, active: { id: "previous", start: p.now, zone,
    place: { ...zone, source: "shared-pin" }, useRecordedPlace: false } };
  p.seed(previous);
  await p.run(null, ["常用停车地点", "旧车库 · 免费 · 当前停车", "在地图上查看"]);
  await p.run(null, ["找车"]);
  await p.run(null, ["找车"]);
  assert.deepEqual(p.maps.map((url, i) => new URL(url).searchParams.get(i ? "daddr" : "ll")),
    Array(3).fill("31.21735,121.43821"));
  assert.deepEqual(p.state(), previous);
});

test("Run Script imports Text list items, native Maps links and typed URL inputs", async () => {
  const link = "https://maps.apple.com/?ll=40.1,-75.2";
  for (const [param, typed] of [
    [[link], {}],
    [["停车位置\nmaps://?ll=40.1%2C-75.2"], {}],
    [["maps://?q=40.1%2C-75.2&ll=41,-73"], {}],
    [{ url: link }, {}],
    [[], { urls: [link] }],
    [null, { plainTexts: [link] }]
  ]) {
    const p = phone();
    p.shared = typed;
    await p.run(param, ["保存地点"], "小区地库");
    assert.equal(p.state().zones[0].lat, 40.1);
    assert.equal(p.state().zones[0].type, "");
    assert.equal(p.state().active, null);
  }
});

test("dynamic, malformed and route shares preserve the record; saving a zone alone leaves an active session intact", async () => {
  const p = phone();
  await p.run("start");
  const original = p.state();
  for (const url of ["https://maps.apple.com/place?place-id=parked-car", "https://maps.apple.com/frame?center=31,121",
    "https://maps.apple.com/?ll=91,15", "https://maps.apple.com/?ll=1,2&daddr=x", "https://example.com/?ll=1,2"]) {
    p.shared = { urls: [url] };
    await p.run(null, ["好"]);
    assert.deepEqual(p.state(), original);
  }
  p.shared = { urls: ["https://maps.apple.com/place?coordinate=40.1,-75.2"] };
  await p.run(null, ["只保存地点"], "小区地库");
  assert.deepEqual(p.state().active, original.active);
  assert.equal(p.state().zones.length, 1);
});
