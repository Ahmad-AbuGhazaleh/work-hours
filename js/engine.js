// The timer: a session walks through the plan's intervals. Time is stored as timestamps,
// so closing the app and reopening it later catches up correctly.
"use strict";

const segMs = seg => seg.min * 60000;
function elapsedIn(s, now) {const p = s.pausedAt ? now - s.pausedAt : 0; return now - s.segStart - s.pausedMs - p;}
function remainingIn(s, now) {return segMs(s.segs[s.idx]) - elapsedIn(s, now);}
// Work that ended at `at` is split at midnight: each calendar day gets the part done on it
// (10 PM–2 AM = 2h on the first day, 2h on the next).
// Pausing saves the work done so far right away (bank), so the stretch is never split by a pause.
function splitByDay(min, at) {
    const out = {}; let end = at, left = min * 60000;
    while (left > 0) {
        const dayStart = new Date(end - 1).setHours(0, 0, 0, 0), part = Math.min(left, end - dayStart);
        out[dayKey(end - 1)] = part / 60000; left -= part; end -= part;
    }
    return out;
}
// Save the running work interval's time so far, on the day(s) it was done; s.credited remembers it
// so it isn't counted again when the interval ends (pause tonight, finish tomorrow: each day gets its part).
const unsaved = (s, at) => s.segs[s.idx].type !== "work" ? 0 : Math.max(0, Math.min(s.segs[s.idx].min + OVERTIME_CAP, elapsedIn(s, at) / 60000) - (s.credited || 0));
function bank(s, at) {const m = unsaved(s, at); if (m > 0) {credit(m, at); s.credited = (s.credited || 0) + m;}}
function credit(min, at) {
    if (min <= 0) return;
    for (const [k, m] of Object.entries(splitByDay(min, at))) S.log[k] = Math.round(((S.log[k] || 0) + m) * 10) / 10;
}
// "Ask me first" mode: an interval that ran out keeps counting (overtime) until you choose.
// ponytail: at most 3h of overtime is credited, in case the app was forgotten overnight; raise if real days need more.
const OVERTIME_CAP = 180;
const REMIND_MS = 10 * 60000; // ask again every 10 min while you keep going
const overMs = (s, now) => Math.max(0, -remainingIn(s, now));
const isWaiting = s => !!(s && s.waiting);

// Overtime on a work block comes off the next work block(s), so the day still ends on time and
// total work stays as planned. Breaks keep their length. A block used up completely is dropped.
function takeOvertime(segs, from, min) {
    let left = Math.floor(min + 1e-9); // whole minutes only: a few seconds over must not eat a 1-min block
    const out = segs.map(g => ({...g}));
    for (let i = from; i < out.length && left > 0; i++) if (out[i].type === "work") {const t = Math.min(left, out[i].min); out[i].min -= t; left -= t;}
    const done = out.slice(0, from), rest = [];
    for (const g of out.slice(from)) {
        if (g.min <= 0) continue;                                    // used-up work block
        const prev = rest[rest.length - 1];
        if (g.type !== "work" && prev && prev.type !== "work") {prev.min += g.min; continue;} // two breaks in a row → one
        rest.push(g);
    }
    while (rest.length && rest[rest.length - 1].type !== "work") rest.pop(); // no break with no work after it
    return done.concat(rest);
}
// The rest of today's plan as it will be: while a work block runs over, with the overtime already taken off.
function upcomingSegs(s, now) {
    const over = overMs(s, now);
    return over && s.segs[s.idx].type === "work" ? takeOvertime(s.segs, s.idx + 1, over / 60000) : s.segs;
}
function finishSession(at) {const s = S.session; S.lastDone = {at, planKey: s.planKey, worked: Math.round((s.worked || 0) * 10) / 10}; S.session = null;}

// Advance past every interval that ended while we weren't looking.
function catchUp(live) {
    const s = S.session; if (!s || s.pausedAt) return;
    const now = Date.now(); let changed = false, ev = null;
    while (S.session && remainingIn(s, now) <= 0) {
        if (!S.autoAdvance) { // ask first: stay on this interval, ask now and every 10 min
            if (!s.waiting) {s.waiting = true; s.remindAt = 0; changed = true;}
            if (live && now >= (s.remindAt || 0)) {s.remindAt = now + REMIND_MS; changed = true; ev = {ask: true, seg: s.segs[s.idx], next: upcomingSegs(s, now)[s.idx + 1]};}
            break;
        }
        const seg = s.segs[s.idx];
        const endAt = s.segStart + s.pausedMs + segMs(seg);
        if (seg.type === "work") {credit(seg.min - (s.credited || 0), endAt); s.worked = (s.worked || 0) + seg.min;}
        s.idx++; s.credited = 0; changed = true;
        if (s.idx >= s.segs.length) {finishSession(endAt); ev = {done: true}; break;}
        s.segStart = endAt; s.pausedMs = 0; s.waiting = false; ev = {seg: s.segs[s.idx], endAt: endAt + segMs(s.segs[s.idx])};
    }
    if (changed) {save(); render(); if (live && ev) announce(ev);}
}

function start() {
    S.lastDone = null;
    const now = Date.now(), segs = clone(todayPlan(now)); // Automatic: cut to what today needs
    S.pose = {now: "sit", left: S.posture.sit * 60000}; // every day starts sitting
    S.session = {planKey: viewPlan, segs, idx: 0, segStart: now, pausedMs: 0, pausedAt: null, startedAt: now, worked: 0};
    askNotify(); save(); render();
    toast(`${segs[0].label} · ${fmtDur(segs[0].min)} — you finish at ${fmtClock(now + sumAll(segs) * 60000)}`, "i-play");
}
// Pause at a given moment (e.g. when the app was closed), so time after it isn't counted. No message.
function pauseAt(at) {
    const s = S.session; if (!s || s.pausedAt) return false;
    s.pausedAt = Math.min(at, Date.now()); bank(s, s.pausedAt);
    scrinPrev = false; // Scrin.io is handled by whoever paused (quit stops it; a crash can't)
    save(); return true;
}
function togglePause() {
    const s = S.session; if (!s) return; const now = Date.now();
    if (s.pausedAt) {s.pausedMs += now - s.pausedAt; s.pausedAt = null; toast("Resumed", "i-play");}
    else {s.pausedAt = now; bank(s, now); toast("Paused — your finish time moves while paused", "i-pause");}
    save(); render();
}
function partialCredit(s, now) {
    const seg = s.segs[s.idx];
    // paused: the work stopped when you paused, not now (End day the next morning still counts the night before)
    if (seg.type === "work") {const m = Math.min(seg.min + OVERTIME_CAP, Math.max(0, elapsedIn(s, now) / 60000)); credit(unsaved(s, now), s.pausedAt || now); s.worked = (s.worked || 0) + m;}
    s.credited = 0;
}
// Next: move on. Only the time that actually passed counts (incl. overtime in "Ask me first").
function skip() {
    const s = S.session; if (!s) return; const now = Date.now();
    const g = s.segs[s.idx], overMin = Math.floor(overMs(s, now) / 60000);
    partialCredit(s, now);
    let note = "";
    if (g.type === "work" && overMin > 0) { // worked over: take it off the next work block(s)
        const nextWork = s.segs.slice(s.idx + 1).find(x => x.type === "work");
        s.segs = takeOvertime(s.segs, s.idx + 1, overMin);
        if (nextWork) note = ` · ${fmtDur(overMin)} over, taken off ${nextWork.label}`;
    }
    s.idx++; s.waiting = false; s.remindAt = 0; s.hideUntil = 0;
    // Automatic: ended a block early (or late)? the rest of the day still adds up to exactly what today needs
    const need = todayNeed(now);
    if (need > 0 && s.idx < s.segs.length) s.segs = s.segs.slice(0, s.idx).concat(fitPlan(s.segs.slice(s.idx), need));
    if (s.idx >= s.segs.length) {finishSession(now); save(); render(); announce({done: true}); return;}
    s.segStart = now; s.pausedMs = 0; s.pausedAt = null; save(); render();
    const n = s.segs[s.idx]; toast(`Now: ${n.label} · ${fmtDur(n.min)}${note}`, n.type === "work" ? "i-code" : "i-coffee", note ? 6000 : 0);
}
// +5 min on the current interval (work or break). Press again for more.
function plus5() {
    const s = S.session; if (!s) return; const g = s.segs[s.idx];
    g.min = Math.min(600, g.min + 5);
    if (remainingIn(s, Date.now()) > 0) s.waiting = false; // extended past now: no longer over time
    save(); render();
    toast(`+5 min · ${g.label} is now ${fmtDur(g.min)}`, "i-plus");
}
// Start today over: drop the session and today's worked minutes.
function resetDay() {
    S.session = null; S.lastDone = null; delete S.log[dayKey(Date.now())];
    save(); render(); toast("Today was reset", "i-reset");
}
// "Keep going": hide the question; it comes back in 10 min (overtime keeps counting).
function keepGoing() {
    const s = S.session; if (!s) return; const now = Date.now();
    s.hideUntil = s.remindAt = now + REMIND_MS; save(); render();
    toast(s.segs[s.idx].type === "work" ? "OK — still working. I'll ask again in 10 min." : "OK — I'll ask again in 10 min.", "i-bell");
}
// Stand / sit reminder: counts only while a work interval runs (not on breaks or while paused).
function tickPose(dt) {
    const s = S.session; if (!S.posture.on || !s || s.pausedAt || s.segs[s.idx].type !== "work") return;
    S.pose.left -= dt; if (S.pose.left <= 0) switchPose(true);
}
function switchPose(remind) {
    const next = S.pose.now === "sit" ? "stand" : "sit";
    S.pose = {now: next, left: S.posture[next] * 60000}; save(); render();
    if (!remind) return;
    const msg = next === "stand" ? `Time to stand up · ${S.posture.stand} min` : `You can sit down · ${S.posture.sit} min`;
    toast(msg, "i-bell", 6500); sysNotify(next === "stand" ? "Stand up" : "Sit down", msg); flashTitle(next === "stand" ? "🧍 Stand" : "🪑 Sit");
}
// Progress tab: add time worked without the timer, or remove some or all of a day's time.
async function editDay(k, d) {
    const own = S.log[k] || 0;
    const label = d.toLocaleDateString("en-US", {weekday: "short", month: "short", day: "numeric"});
    const change = await askMinutes(`${DAY_NAMES[d.getDay()]} · ${d.toLocaleDateString("en-US", {month: "short", day: "numeric"})}`,
        own ? `${fmtDur(own)} logged. Add time you worked without the timer, or remove some.` : "Nothing logged yet. Add the time you worked without the timer.", own);
    if (!change) return;
    const now = Math.round(Math.min(DAY_MAX, Math.max(0, own + change)) * 10) / 10;
    if (now > 0.05) S.log[k] = now; else delete S.log[k];
    save(); render();
    toast(change > 0 ? `${label}: added ${fmtDur(change)}, now ${fmtDur(now)}`
        : now > 0.05 ? `${label}: removed ${fmtDur(-change)}, ${fmtDur(now)} left` : `${label}: all time removed`, "i-check");
}
function endDay() {const s = S.session; if (!s) return; const now = Date.now(); partialCredit(s, now); finishSession(now); save(); render();}
