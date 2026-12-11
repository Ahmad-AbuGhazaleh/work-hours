// Constants, shared state and pure helpers. Loaded first; everything below is global
// (plain <script> tags, not ES modules, so the app still works when opened as a local file).
"use strict";

const DEFAULT_PLANS = {
    weekday: [
        {type: "work", min: 110, label: "Deep work"},
        {type: "break", min: 10, label: "Short break"},
        {type: "work", min: 90, label: "Deep work"},
        {type: "break", min: 15, label: "Break + Duha"},
        {type: "work", min: 80, label: "Work"},
        {type: "break", min: 45, label: "Dhuhr + lunch"},
        {type: "work", min: 140, label: "Work"}
    ],
    saturday: [
        {type: "work", min: 110, label: "Deep work"},
        {type: "break", min: 10, label: "Short break"},
        {type: "work", min: 90, label: "Deep work"},
        {type: "break", min: 15, label: "Break + Duha"},
        {type: "work", min: 100, label: "Work"}
    ],
    deep: [
        {type: "work", min: 120, label: "Deep work"},
        {type: "break", min: 15, label: "Break"},
        {type: "work", min: 120, label: "Deep work"},
        {type: "break", min: 45, label: "Dhuhr + lunch"},
        {type: "work", min: 120, label: "Deep work"},
        {type: "break", min: 15, label: "Break"},
        {type: "work", min: 90, label: "Work"}
    ]
};
const DEFAULT_NAMES = {weekday: "Full day", saturday: "Short day", deep: "Deep day"};
// Which plan each weekday uses ("" = day off), indexed like Date.getDay(): Sun=0 … Sat=6.
const DEFAULT_WEEK = ["weekday", "weekday", "weekday", "weekday", "weekday", "", "saturday"];
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MAX_PLANS = 12;
const APP_TITLE = "Work Hours";
const LS_KEY = "work-hours-system-v1";
const RING = 653.5; // circumference of the progress ring (2π·104)

// Status colors: the timer ring, the label and the docked tab show what to do right now.
const COLOR_KEYS = ["sit", "stand", "brk", "pause"];
const COLOR_THEMES = {
    Default: {sit: "#3ecf8e", stand: "#4c9dff", brk: "#f5a524", pause: "#8b8f97"},
    Ocean: {sit: "#22b8cf", stand: "#748ffc", brk: "#ffa94d", pause: "#868e96"},
    Sunset: {sit: "#ff6b6b", stand: "#f783ac", brk: "#fcc419", pause: "#868e96"},
    Forest: {sit: "#40c057", stand: "#a9e34b", brk: "#fd7e14", pause: "#868e96"},
    Violet: {sit: "#9775fa", stand: "#4dabf7", brk: "#ffa94d", pause: "#868e96"}
};
const themeOf = c => Object.keys(COLOR_THEMES).find(n => COLOR_KEYS.every(k => COLOR_THEMES[n][k] === c[k])) || "custom";
const clone = o => JSON.parse(JSON.stringify(o));
const freshState = () => ({plans: clone(DEFAULT_PLANS), planNames: clone(DEFAULT_NAMES), week: DEFAULT_WEEK.slice(), weekStart: 6, goalMin: 2400, goalMode: "week", monthGoalMin: 9600, autoPlans: false, posture: {on: true, sit: 45, stand: 15}, colors: {...COLOR_THEMES.Default}, pose: {now: "sit", left: 45 * 60000}, session: null, log: {}, lastDone: null, scrinAuto: true, autoAdvance: true, skipAsk: {}, task: "", updatedAt: 0});

let S = freshState();             // the whole saved state
let viewPlan = null, viewDay = null, editKey = null; // UI-only, not saved

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, "0");
const fmtClock = ms => new Date(ms).toLocaleTimeString("en-US", {hour: "numeric", minute: "2-digit", hour12: true});
function fmtDur(min) {min = Math.round(min); const h = Math.floor(min / 60), m = min % 60; return h ? (m ? `${h}h ${m}m` : `${h}h`) : `${m}m`;}
function fmtCount(ms) {ms = Math.max(0, ms); const t = Math.ceil(ms / 1000), h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = t % 60; return h ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;}
function dayKey(ms) {const d = new Date(ms); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;}
const sumWork = segs => segs.filter(s => s.type === "work").reduce((a, s) => a + s.min, 0);
const sumBreak = segs => segs.filter(s => s.type !== "work").reduce((a, s) => a + s.min, 0);
const sumAll = segs => segs.reduce((a, s) => a + s.min, 0);
const planIds = () => Object.keys(S.plans);
const planName = id => (S.planNames && S.planNames[id]) || "Plan";
const escHtml = s => String(s).replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
const isOffDay = ms => !S.week[new Date(ms).getDay()];
// Plan to show for a day: in Automatic, the plan that covers what the goal still needs;
// else the Work week's plan; on a day off, the plan used most in the week (so you can still start).
function defaultPlanFor(d) {
    const p = S.week[d.getDay()];
    if (p && S.autoPlans) return goalPlan(d.getTime()).plan;
    if (p) return p;
    const n = {}; S.week.forEach(x => {if (x) n[x] = (n[x] || 0) + 1;});
    return Object.keys(n).sort((a, b) => n[b] - n[a])[0] || planIds()[0];
}
const dayTarget = wd => S.week[wd] ? sumWork(S.plans[S.week[wd]]) : 0;   // planned work minutes
const weeklyTarget = () => [0, 1, 2, 3, 4, 5, 6].reduce((a, wd) => a + dayTarget(wd), 0);

// The week containing `now`, starting on the chosen first day (Schedule tab).
function weekStart(now) {const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() - S.weekStart + 7) % 7)); return d;}
const isMonthGoal = () => S.goalMode === "month";
const goalMin = () => isMonthGoal() ? S.monthGoalMin : S.goalMin;
// The days of the goal's period (this week or this month) that `now` falls in.
function goalDays(now) {
    const d = new Date(now), out = [];
    if (isMonthGoal()) {const y = d.getFullYear(), m = d.getMonth(), last = new Date(y, m + 1, 0).getDate(); for (let i = 1; i <= last; i++) out.push(new Date(y, m, i));}
    else {const ws = weekStart(now); for (let i = 0; i < 7; i++) {const x = new Date(ws); x.setDate(ws.getDate() + i); out.push(x);}}
    return out;
}

// ---------- the goal, day by day (weekly or monthly) ----------
// Working days are the days the Work week doesn't mark Off (any number a week).
// Each day needs: (goal − worked on earlier days of the period) ÷ working days left, today included.
// So a missed day spreads over the days left, and extra work lowers them.
// liveToday: minutes of the running interval that aren't saved yet.
function goalPlan(now, liveToday) {
    const today = dayKey(now), days = goalDays(now);
    let before = 0, todayMin = 0, daysLeft = 0;
    for (const day of days) {
        const k = dayKey(day.getTime());
        if (k < today) {before += worked(k); continue;}
        if (k === today) todayMin = worked(k, liveToday);
        if (S.week[day.getDay()]) daysLeft++;
    }
    const goal = goalMin(), left = Math.max(0, goal - before);   // still needed, counting from today
    const perDay = Math.ceil(daysLeft ? left / daysLeft : left);  // no working day left: all of it today
    // The shortest plan that covers a day's need; if none is long enough, the longest one below it.
    const byWork = planIds().map(k => ({k, w: sumWork(S.plans[k])})).sort((a, b) => a.w - b.w);
    const fit = byWork.find(p => p.w >= perDay);
    return {
        goal, done: before + todayMin, left: Math.max(0, left - todayMin), daysLeft, perDay,
        plan: (fit || byWork[byWork.length - 1]).k, short: !fit && perDay > 0,
        workDays: days.filter(x => S.week[x.getDay()]).length, period: isMonthGoal() ? "month" : "week"
    };
}
// Automatic: a plan cut down to `need` minutes of work. The extra comes off the end (last work blocks
// first); a block used up is dropped, and so is a break left with no work after it.
function trimPlan(segs, need) {
    const out = segs.map(g => ({...g})); let extra = sumWork(out) - need;
    for (let i = out.length - 1; i >= 0 && extra > 0; i--) if (out[i].type === "work") {const t = Math.min(extra, out[i].min); out[i].min -= t; extra -= t;}
    const res = out.filter(g => g.min > 0);
    while (res.length > 1 && res[res.length - 1].type !== "work") res.pop();
    return res;
}
// Automatic, mid-session: the intervals still to come, made to hold exactly `need` minutes of work
// (cut from the end, or the missing minutes added to the last work block).
function fitPlan(segs, need) {
    const w = sumWork(segs); if (w > need) return trimPlan(segs, need);
    const out = segs.map(g => ({...g})), last = out.map(g => g.type).lastIndexOf("work");
    if (last >= 0) out[last].min = Math.min(600, out[last].min + Math.round(need - w));
    return out;
}
// The intervals today will run if you press Start. Automatic, on a working day: the chosen plan cut to
// exactly what today still needs (so the finish time is when you're really done); otherwise the plan as is.
function todayPlan(now) {
    const segs = S.plans[viewPlan];
    const need = todayNeed(now);
    return need > 0 && sumWork(segs) > need ? trimPlan(segs, need) : segs;
}
// Automatic on a working day: minutes today still needs for the goal (0 = nothing to cut; Manual / day off).
function todayNeed(now) {
    if (!S.autoPlans || isOffDay(now)) return 0;
    return Math.ceil(Math.max(0, goalPlan(now).perDay - worked(dayKey(now))));
}
const icon = (id, cls) => `<svg class="i${cls ? " " + cls : ""}"><use href="#${id}"/></svg>`;

// Validate a list of intervals coming from storage, a backup file or Claude.
function validSegs(a) {
    if (!Array.isArray(a) || !a.length || a.length > 30) return null;
    const out = [];
    for (const s of a) {
        if (!s) return null;
        const type = s.type === "break" ? "break" : "work";
        const min = Math.round(Number(s.min));
        if (!isFinite(min) || min < 1 || min > 600) return null;
        out.push({type, min, label: String(s.label || (type === "work" ? "Work" : "Break")).slice(0, 40)});
    }
    return out;
}

// Turn any untrusted object into a valid state, falling back to defaults field by field.
function normalize(raw) {
    const n = freshState();
    if (!raw || typeof raw !== "object") return n;
    if (raw.plans && typeof raw.plans === "object") {
        const plans = {};
        for (const k of Object.keys(raw.plans).slice(0, MAX_PLANS)) {const v = /^[a-z0-9_-]{1,24}$/.test(k) && validSegs(raw.plans[k]); if (v) plans[k] = v;}
        if (Object.keys(plans).length) {
            n.plans = plans; n.planNames = {};
            // Older saves had only "weekday" + "saturday": keep them and add the Deep day plan.
            if (!raw.planNames) n.plans.deep = clone(DEFAULT_PLANS.deep);
            for (const k in n.plans) n.planNames[k] = String((raw.planNames && raw.planNames[k]) || DEFAULT_NAMES[k] || "Plan").slice(0, 30);
        }
    }
    if (Array.isArray(raw.week) && raw.week.length === 7) n.week = raw.week.map(x => (x && n.plans[x]) ? x : "");
    else n.week = DEFAULT_WEEK.map(x => n.plans[x] ? x : "");
    if (Number.isInteger(raw.weekStart) && raw.weekStart >= 0 && raw.weekStart <= 6) n.weekStart = raw.weekStart;
    if (isFinite(raw.goalMin) && raw.goalMin > 0) n.goalMin = Number(raw.goalMin);
    if (raw.goalMode === "month") n.goalMode = "month";
    // Automatic plans; saves from before it was a separate setting had it only with the monthly goal
    n.autoPlans = typeof raw.autoPlans === "boolean" ? raw.autoPlans : raw.goalMode === "month";
    if (isFinite(raw.monthGoalMin) && raw.monthGoalMin > 0 && raw.monthGoalMin <= 744 * 60) n.monthGoalMin = Number(raw.monthGoalMin);
    // stand / sit reminder: any length from 1 min to 24h
    const P = raw.posture || {}, num = (v, max, d) => Number.isInteger(v) && v >= 1 && v <= max ? v : d;
    n.posture = {on: P.on !== false, sit: num(P.sit, 1440, 45), stand: num(P.stand, 1440, 15)};
    if (raw.pose && (raw.pose.now === "sit" || raw.pose.now === "stand") && isFinite(raw.pose.left)) n.pose = {now: raw.pose.now, left: Math.min(Number(raw.pose.left), n.posture[raw.pose.now] * 60000)};
    if (raw.colors) for (const k of COLOR_KEYS) if (/^#[0-9a-f]{6}$/i.test(raw.colors[k])) n.colors[k] = raw.colors[k].toLowerCase();
    if (raw.log && typeof raw.log === "object") for (const k in raw.log) {const v = Number(raw.log[k]); if (isFinite(v) && v > 0) n.log[k] = v;}
    if (raw.session && validSegs(raw.session.segs)) n.session = raw.session;
    if (raw.lastDone) n.lastDone = raw.lastDone;
    if (raw.scrinAuto === false) n.scrinAuto = false;
    if (raw.autoAdvance === false) n.autoAdvance = false;
    if (raw.skipAsk && typeof raw.skipAsk === "object") for (const k of ["next", "endDay", "close"]) if (raw.skipAsk[k] === true) n.skipAsk[k] = true;
    if (typeof raw.task === "string") n.task = raw.task.slice(0, 200);
    n.updatedAt = Number(raw.updatedAt) || 0;
    return n;
}
