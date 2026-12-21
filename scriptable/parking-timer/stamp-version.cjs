// Run immediately before the release commit. Scriptable uses the embedded value offline.
const fs = require("node:fs");
const path = require("node:path");

const file = path.join(__dirname, "ParkingTimer.js");
const source = fs.readFileSync(file, "utf8");
const marker = /^const releaseVersion = "\d{14}";/m;
if (!marker.test(source)) throw new Error("找不到 ParkingTimer.js 中的版本号");

const beijing = new Date(Date.now() + 8 * 3600000);
const version = beijing.toISOString().slice(0, 19).replace(/\D/g, "");
fs.writeFileSync(file, source.replace(marker, `const releaseVersion = "${version}";`));
console.log(version);
