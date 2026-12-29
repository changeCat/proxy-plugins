// 发布前运行一次，按北京时间写入版本并同步 Scriptable 安装包。
const fs = require("node:fs");
const path = require("node:path");
const file = path.join(__dirname, "LoonPulse.js");
const bundle = path.join(__dirname, "LoonPulse.scriptable");
const source = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");
const pkg = JSON.parse(fs.readFileSync(bundle, "utf8"));
const marker = /^const releaseVersion = "\d{14}";/m;
if (!marker.test(source)) throw new Error("找不到 LoonPulse.js 版本号");
const version = new Date(Date.now() + 8 * 3600000).toISOString().slice(0, 19).replace(/\D/g, "");
pkg.script = source.replace(marker, 'const releaseVersion = "' + version + '";');
fs.writeFileSync(file, pkg.script);
fs.writeFileSync(bundle, JSON.stringify(pkg) + "\n");
console.log(version);
