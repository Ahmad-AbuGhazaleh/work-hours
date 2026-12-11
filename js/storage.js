// Saving: every change goes to this app's local storage right away.
// Backups: download / restore the whole state as a JSON file.
"use strict";

const ALIVE_KEY = "work-hours-alive"; // last time the app was running (written every 30 s)
const AWAY_MS = 90000;                // gone longer than this = closed or asleep
function markAlive() {try {localStorage.setItem(ALIVE_KEY, String(Date.now()));} catch (e) { } }

function save() {
    S.updatedAt = Date.now();
    try {localStorage.setItem(LS_KEY, JSON.stringify(S));}
    catch (e) {toast("Couldn't save — download a backup from the Data tab", "i-x", 6000);}
    followScrin();
}

function initStore() {
    try {const ls = localStorage.getItem(LS_KEY); if (ls) S = normalize(JSON.parse(ls));} catch (e) { }
    // Not running = not working: if the app was ended without "Quit" (Task Manager, crash, shutdown),
    // pause the timer at the last moment it was alive instead of counting the closed time.
    let alive = 0; try {alive = Number(localStorage.getItem(ALIVE_KEY)) || 0;} catch (e) { }
    if (alive && Date.now() - alive > AWAY_MS) pauseAt(alive);
    // a session paused by an older version: save its work so far on the day it was paused
    const s0 = S.session; if (s0 && s0.pausedAt && s0.credited == null) {bank(s0, s0.pausedAt); s0.credited = s0.credited || 0; save();}
    scrinPrev = scrinWanted(); // state as last saved, so a break that ended while closed still starts Scrin.io
    catchUp(false); render();
    // Ask Chromium to never auto-clear our storage when disk space runs low.
    try {navigator.storage && navigator.storage.persist && navigator.storage.persist();} catch (e) { }
}

// Another tab/window (e.g. the installed app and a browser tab) saved: take its state
// instead of overwriting it with ours on our next save.
window.addEventListener("storage", e => {
    if (e.key !== LS_KEY || !e.newValue) return;
    // The other window already pressed Scrin.io's button for this change.
    try {S = normalize(JSON.parse(e.newValue)); scrinPrev = scrinWanted(); render();} catch (err) { }
});

function exportBackup() {
    const blob = new Blob([JSON.stringify({app: "work-hours", version: 1, exportedAt: new Date().toISOString(), state: S}, null, 2)], {type: "application/json"});
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `work-hours-backup-${dayKey(Date.now())}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast("Backup downloaded", "i-download");
}

async function importBackup(file) {
    let raw;
    try {raw = JSON.parse(await file.text());} catch (e) {toast("That file isn't a valid backup", "i-x"); return;}
    const st = raw && raw.state ? raw.state : raw;
    if (!st || typeof st !== "object" || !(st.plans || st.log)) {toast("That file isn't a Work Hours backup", "i-x"); return;}
    const days = Object.keys((st && st.log) || {}).length;
    if (!await ask("Restore this backup?", `It has ${days} logged day${days === 1 ? "" : "s"}. Everything currently saved here will be replaced.`)) return;
    S = normalize(st);
    catchUp(false); save(); render();
    toast("Backup restored", "i-check");
}
