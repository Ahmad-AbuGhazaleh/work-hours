// Reads Scrin.io desktop app logs and writes minutes-per-day to data/scrin.js for the app.
//   node tools/scrin-sync.js           sync once
//   node tools/scrin-sync.js --watch   sync every minute
//   node tools/scrin-sync.js --test    self-check
// Only per-day totals leave this script. Activity ids stay in data/scrin-history.json (local only).
"use strict";
const fs = require("fs"), path = require("path");

const LOG_DIR = process.env.SCRIN_LOG_DIR || path.join(process.env.APPDATA || "", "Scrinio", "logs");
const OUT_DIR = path.join(__dirname, "..", "data");
const HISTORY = path.join(OUT_DIR, "scrin-history.json");
const OUT = path.join(OUT_DIR, "scrin.js");

// ponytail: parses Scrin.io's log text, not a documented format; if they change log wording this breaks
// (the app then just shows no Scrin.io data). Reading their IndexedDB would be sturdier but far more code.
function parseLog(text) {
    const acts = {}; // id -> {from, min}
    const get = id => acts[id] || (acts[id] = {from: 0, min: 0});
    // "[2026-11-12 15:18:51.308] [info]  UpdateActivityMinutes <id>, 40, false"
    for (const m of text.matchAll(/^\[([\d-]+ [\d:.]+)\][^\n]*?UpdateActivityMinutes (\S+), (\d+)/gm)) {
        const a = get(m[2]), n = Number(m[3]);
        if (n > a.min) a.min = n;
        if (!a.seen) a.seen = new Date(m[1].replace(" ", "T")).getTime() - n * 60000; // fallback start
    }
    // Object dumps: "{ activityId: '<id>', ... fromTime: 1794483420000, durationMinutes: 3, ... }"
    for (const m of text.matchAll(/\{[^{}]*\}/g)) {
        const id = /activityId: '([^']+)'/.exec(m[0]), from = /fromTime: (\d+)/.exec(m[0]), dur = /durationMinutes: (\d+)/.exec(m[0]);
        if (!id || !from) continue;
        const a = get(id[1]); a.from = Number(from[1]);
        if (dur && Number(dur[1]) > a.min) a.min = Number(dur[1]);
        // note: 'text' or "text" (Node prints double quotes when the text contains a ')
        const note = /note: (?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/.exec(m[0]);
        if (note) a.note = (note[1] !== undefined ? note[1] : note[2]).replace(/\\(.)/g, "$1");
    }
    for (const id in acts) {const a = acts[id]; if (!a.from) a.from = a.seen || 0; delete a.seen; if (!a.from || !a.min) delete acts[id];}
    return acts;
}

// Merge new findings into history: minutes only grow, the first known start time wins.
function merge(hist, found) {
    for (const id in found) {
        const h = hist[id], f = found[id];
        hist[id] = h ? {from: h.from || f.from, min: Math.max(h.min, f.min), note: h.note || f.note} : f;
    }
    return hist;
}

const pad = n => String(n).padStart(2, "0");
const dayKey = ms => {const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;};

// ponytail: an activity running past midnight is counted on the day it started.
function perDay(hist) {
    const days = {};
    for (const id in hist) {const k = dayKey(hist[id].from); days[k] = (days[k] || 0) + hist[id].min;}
    return days;
}

// Task name -> minutes, per day, for the last 14 days (what Scrin.io lists under each day).
function tasksPerDay(hist) {
    const out = {}, since = Date.now() - 14 * 86400000;
    for (const id in hist) {
        const a = hist[id]; if (a.from < since) continue;
        const k = dayKey(a.from), n = a.note || "No note";
        (out[k] || (out[k] = {}))[n] = (out[k][n] || 0) + a.min;
    }
    return out;
}

// dir given (the desktop app: its profile folder): history kept there, data returned.
// No dir (command line): history in data/, and data/scrin.js written for the page opened as a file.
function syncOnce(dir) {
    const history = dir ? path.join(dir, "scrin-history.json") : HISTORY;
    let hist = {};
    try {hist = JSON.parse(fs.readFileSync(history, "utf8"));} catch (e) { }
    let files;
    try {files = fs.readdirSync(LOG_DIR).filter(f => /^main.*\.log$/.test(f));}
    catch (e) {if (!dir) console.error("Scrin.io logs not found at " + LOG_DIR); return null;}
    for (const f of files) merge(hist, parseLog(fs.readFileSync(path.join(LOG_DIR, f), "utf8")));
    fs.mkdirSync(path.dirname(history), {recursive: true});
    // Write to temp then rename, so nothing ever reads a half-written file.
    fs.writeFileSync(history + ".tmp", JSON.stringify(hist)); fs.renameSync(history + ".tmp", history);
    const data = {syncedAt: Date.now(), days: perDay(hist), tasks: tasksPerDay(hist)};
    if (!dir) {
        fs.writeFileSync(OUT + ".tmp", `window.SCRIN = ${JSON.stringify(data)};\n`); fs.renameSync(OUT + ".tmp", OUT);
        console.log(`[${new Date().toLocaleTimeString()}] Scrin.io: ${Object.keys(hist).length} activities, today ${data.days[dayKey(Date.now())] || 0} min`);
    }
    return data;
}

function test() {
    const assert = require("assert");
    const log = `[2026-11-12 14:39:59.532] [info]  UpdateActivityMinutes abc, 2, true
[2026-11-12 14:39:59.669] [info]  Unsynced activities [
  {
    activityId: 'abc',
    note: 'Fix \\'quotes\\' bug',
    fromTime: 1794483420000,
    durationMinutes: 2,
    rowId: 1
  }
]
[2026-11-12 15:18:51.308] [info]  UpdateActivityMinutes abc, 40, false
[2026-11-12 16:00:00.000] [info]  UpdateActivityMinutes onlyMinutes, 10, true
[2026-11-12 16:00:01.000] [info]  UpdateActivityMinutes zero, 0, false`;
    const a = parseLog(log);
    assert.strictEqual(a.abc.min, 40); assert.strictEqual(a.abc.note, "Fix 'quotes' bug"); assert.strictEqual(a.abc.from, 1794483420000);
    assert.strictEqual(a.onlyMinutes.min, 10); assert.ok(a.onlyMinutes.from > 0);
    assert.ok(!a.zero, "zero-minute activity dropped");
    const h = merge({abc: {from: 1794483420000, min: 55}}, a);
    assert.strictEqual(h.abc.min, 55, "minutes never shrink after log rotation");
    assert.strictEqual(perDay(h)[dayKey(1794483420000)], 55 + (dayKey(a.onlyMinutes.from) === dayKey(1794483420000) ? 10 : 0));
    console.log("scrin-sync self-check passed");
}

module.exports = {syncOnce};
if (require.main !== module) { /* used by server.js */ }
else if (process.argv.includes("--test")) test();
else {
    syncOnce();
    if (process.argv.includes("--watch")) setInterval(syncOnce, 60000);
}
