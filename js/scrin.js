// Scrin.io hours, written to data/scrin.js by tools/scrin-sync.js. Re-read every minute.
// A <script> tag (not fetch) so it also works when the app is opened as a local file.
"use strict";

function loadScrin() {
    if (window.desktop && window.desktop.scrinData) { // desktop app: the shell reads Scrin.io and sends it here
        const use = d => {window.SCRIN = d && d.days ? d : null; render();};
        window.desktop.scrinData().then(use); window.desktop.onScrinData(use);
        return;
    }
    const s = document.createElement("script");
    s.src = "data/scrin.js?t=" + Date.now();
    s.onload = () => {s.remove(); render();};
    s.onerror = () => s.remove(); // no sync script running: app works without it
    document.head.appendChild(s);
}
const scrinMin = k => (window.SCRIN && window.SCRIN.days && Number(window.SCRIN.days[k])) || 0;

// Minutes worked on a day: only this app's own timer (Scrin.io's hours are not counted in).
const worked = (k, extra) => (S.log[k] || 0) + (extra || 0);

// ---------- start/stop Scrin.io together with this timer ----------
// Only available in the desktop app (it presses Scrin.io's button for us).
const canControl = !!window.desktop;
const scrinWanted = () => {const s = S.session; return !!(s && !s.pausedAt && s.segs[s.idx].type === "work");};
let scrinPrev = null, scrinLast = "";

// Called after every save. Acts only when "should Scrin.io track?" flips, so it never fights
// you if you start/stop Scrin.io by hand in between.
function followScrin() {
    const want = scrinWanted();
    if (scrinPrev === null || want === scrinPrev) {scrinPrev = want; return;}
    scrinPrev = want;
    if (canControl && S.scrinAuto) scrinControl(want ? "start" : "stop");
}
async function scrinControl(action) {
    let r;
    try {r = await window.desktop.scrin(action, S.task);} catch (e) {r = {result: "error"};}
    let result = r.result;
    if (result === "ok") result = r.tracking ? "tracking" : "idle";
    if (result === "taskset" || result === "unchanged") return result; // quiet: just pre-filled Scrin.io's task box
    const msg = {
        started: "Scrin.io tracking started" + (S.task ? ": " + S.task : ""), stopped: "Scrin.io tracking stopped",
        tracking: "Scrin.io is tracking", idle: "Scrin.io is not tracking",
        notstarted: "Pressed Start in Scrin.io, but it didn't start",
        nobox: "Couldn't find Scrin.io's task box",
        nowindow: "Couldn't open Scrin.io — open it yourself and press Resume again",
        nobutton: "Couldn't find Scrin.io's Start/Stop button — is it signed in?",
        error: "Couldn't reach Scrin.io"
    }[result] || "Scrin.io: " + result;
    scrinLast = `${fmtClock(Date.now())} · ${msg}`;
    // Problems also go to a system notification: the floating bar has no room for toasts.
    const bad = !/^(started|stopped|tracking|idle)$/.test(result);
    if (action !== "state") toast(msg, bad ? "i-x" : "i-check", 4000);
    if (bad && action !== "state") sysNotify("Scrin.io", msg);
    renderData();
    return result;
}

// ---------- what am I working on ----------
// Typing, picking a suggestion, or tapping a task row all end up here.
function setTask(name) {
    name = String(name || "").trim().slice(0, 200);
    if (name === S.task) return;
    S.task = name; save(); render();
    if (!canControl || !S.scrinAuto || !name) return;
    // In a work interval: switch Scrin.io to this task now. Otherwise just fill in its task box.
    scrinControl(scrinWanted() ? "start" : "task");
}

// Recent Scrin.io tasks, newest day first: [{day, total, tasks: [[name, min], ...]}]
function scrinTaskDays(maxDays) {
    const t = (window.SCRIN && window.SCRIN.tasks) || {};
    return Object.keys(t).sort().reverse().slice(0, maxDays).map(day => {
        const tasks = Object.entries(t[day]).sort((a, b) => b[1] - a[1]);
        return {day, total: tasks.reduce((a, x) => a + x[1], 0), tasks};
    });
}

// ---------- follow Scrin.io back: you stopped/started it by hand ----------
// Setting scrinPrev first means our own save() won't press Scrin.io's button again.
function onScrinChanged(tracking) {
    const s = S.session;
    if (!S.scrinAuto || !s) return;
    const work = s.segs[s.idx].type === "work";
    if (!tracking && work && !s.pausedAt) {
        scrinPrev = false; togglePause();
        toast("Scrin.io was stopped — paused here too", "i-pause", 4000);
    } else if (tracking && work && s.pausedAt) {
        scrinPrev = true; togglePause();
        toast("Scrin.io was started — resumed here too", "i-play", 4000);
    }
}
if (window.desktop && window.desktop.onScrinState) window.desktop.onScrinState(onScrinChanged);

// Task changed in Scrin.io (you started it with a task, or switched task while tracking): use it here too.
// Set directly, not via setTask(), so we don't press Scrin.io's buttons back.
function onScrinTask(note) {
    note = note.trim().slice(0, 200);
    if (!S.scrinAuto || !note || note === S.task) return;
    S.task = note; save(); render();
}
if (window.desktop && window.desktop.onScrinTask) window.desktop.onScrinTask(onScrinTask);
