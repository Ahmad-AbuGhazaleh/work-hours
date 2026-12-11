// Wiring: buttons, tabs, the 1-second tick, startup. Loaded last.
"use strict";

const TABS = ["today", "week", "plan", "data"];
document.querySelectorAll(".nav button").forEach(b => b.onclick = () => {
    document.querySelectorAll(".nav button").forEach(x => x.classList.toggle("on", x === b));
    TABS.forEach(t => $("tab-" + t).classList.toggle("hide", t !== b.dataset.tab));
    window.scrollTo({top: 0, behavior: "smooth"});
    if (b.dataset.tab === "week") renderWeek(Date.now());
    if (b.dataset.tab === "data") renderData();
});

$("startBtn").onclick = start;
$("pauseBtn").onclick = togglePause;
$("plusBtn").onclick = plus5;
$("resetBtn").onclick = async () => {
    if (await ask("Reset today?", "Stops the timer and clears today's worked time in this app. Scrin.io keeps the time it already tracked — reset can't change that.")) resetDay();
};
$("skipBtn").onclick = async () => {
    const s = S.session; if (!s) return; const g = s.segs[s.idx];
    const mins = Math.max(0, Math.round(elapsedIn(s, Date.now()) / 60000));
    if (await ask(g.type === "work" ? `Finish "${g.label}" now?` : "End this break?", g.type === "work" ? `The ${fmtDur(mins)} you worked on it count. The next interval starts now.` : "The next interval starts now.", "Yes", "next")) skip();
};
$("stopBtn").onclick = async () => {if (await ask("End your day now?", "Work done so far is saved to today's total. The remaining intervals are dropped.", "Yes", "endDay")) endDay();};
$("addWork").onclick = () => {S.plans[editKey].push({type: "work", min: 60, label: "Work"}); changed();};
$("addBreak").onclick = () => {S.plans[editKey].push({type: "break", min: 10, label: "Break"}); changed();};
// The hours box edits the weekly or the monthly goal, whichever is chosen.
const goalKey = () => isMonthGoal() ? "monthGoalMin" : "goalMin";
$("goalH").onchange = () => {
    const v = Number($("goalH").value);
    if (v > 0 && v <= (S.goalMode === "month" ? 744 : 168)) {S[goalKey()] = Math.round(v * 60); if (!S.session) viewPlan = defaultPlanFor(new Date()); changed();}
    else $("goalH").value = Math.round(S[goalKey()] / 60 * 10) / 10;
};
// Manual (a plan per day) or Automatic (pick the days; each day gets the plan that fits the goal)
for (const b of $("modeSeg").querySelectorAll("button")) b.onclick = () => {
    const auto = b.dataset.auto === "1"; if (S.autoPlans === auto) return;
    S.autoPlans = auto;
    if (!S.session) viewPlan = defaultPlanFor(new Date());
    changed();
};
// Weekly or monthly goal (for both modes)
$("goalModeSel").onchange = () => {
    S.goalMode = $("goalModeSel").value === "month" ? "month" : "week";
    if (!S.session) viewPlan = defaultPlanFor(new Date());
    changed();
};
$("weekStartSel").onchange = () => {S.weekStart = Number($("weekStartSel").value); changed();};
$("advanceSel").onchange = () => {
    S.autoAdvance = $("advanceSel").value === "auto"; changed();
    toast(S.autoAdvance ? "Intervals move on by themselves" : "I'll ask before moving to the next interval", "i-check");
};
$("poseOn").onchange = () => {S.posture.on = $("poseOn").checked; changed();};
for (const k of ["sit", "stand"]) $("pose_" + k).onchange = () => {
    const v = Math.round(Number($("pose_" + k).value)), max = 1440; // any length; 24h only catches typos
    if (v >= 1 && v <= max) {S.posture[k] = v; if (S.pose.now === k) S.pose.left = Math.min(S.pose.left, v * 60000); changed();} else renderWorkWeek();
};
$("colorTheme").onchange = () => {const t = COLOR_THEMES[$("colorTheme").value]; if (t) {S.colors = {...t}; changed();}};
document.querySelectorAll(".sw input").forEach(i => {
    i.oninput = () => {S.colors[i.dataset.k] = i.value.toLowerCase(); render();}; // live while picking
    i.onchange = () => changed();
});
$("poseBtn").onclick = () => switchPose(false); // switched early by hand
$("askGo").onclick = () => skip();      // start the break / back to work / end the day (overtime counts)
$("askKeep").onclick = () => keepGoing();

// ---------- day plans ----------
const newPlanId = () => {let i = 1; while (S.plans["plan" + i]) i++; return "plan" + i;};
function addPlan(name, segs) {
    if (planIds().length >= MAX_PLANS) return;
    const id = newPlanId(); S.plans[id] = segs; S.planNames[id] = name.slice(0, 30);
    editKey = id; changed(); $("planName").focus(); $("planName").select();
}
$("newPlan").onclick = () => addPlan("New plan", [{type: "work", min: 60, label: "Work"}]);
$("dupPlan").onclick = () => addPlan(planName(editKey) + " copy", clone(S.plans[editKey]));
$("delPlan").onclick = async () => {
    const days = S.week.filter(x => x === editKey).length;
    if (planIds().length <= 1 || !await ask(`Delete "${planName(editKey)}"?`, days ? `The ${days} day${days > 1 ? "s" : ""} using it become days off.` : "This can't be undone.")) return;
    delete S.plans[editKey]; delete S.planNames[editKey];
    S.week = S.week.map(x => x === editKey ? "" : x);
    if (!S.plans[viewPlan]) viewPlan = defaultPlanFor(new Date());
    editKey = null; changed();
};
$("planName").oninput = () => {S.planNames[editKey] = $("planName").value.trim().slice(0, 30) || "Plan"; changedSoft();};
$("planName").onblur = () => renderEditor();

// ---------- theme: auto (system) → light → dark, remembered on this device ----------
const THEMES = {auto: ["i-auto", "Theme: follows your system"], light: ["i-sun", "Theme: light"], dark: ["i-moon", "Theme: dark"]};
let theme = "auto";
try {theme = THEMES[localStorage.getItem("theme")] ? localStorage.getItem("theme") : "auto";} catch (e) { }
function applyTheme() {
    if (theme === "auto") delete document.documentElement.dataset.theme; else document.documentElement.dataset.theme = theme;
    $("themeBtn").innerHTML = icon(THEMES[theme][0]); $("themeBtn").title = THEMES[theme][1] + " (click to change)";
    if (window.desktop && window.desktop.setTheme) window.desktop.setTheme(theme);
}
$("themeBtn").onclick = () => {
    theme = {auto: "light", light: "dark", dark: "auto"}[theme];
    try {localStorage.setItem("theme", theme);} catch (e) { }
    applyTheme(); toast(THEMES[theme][1], THEMES[theme][0]);
};
applyTheme();

// Collapsible sections remember open/closed (per device, not part of your data).
document.querySelectorAll("details[data-fold]").forEach(d => {
    const key = "fold-" + d.dataset.fold;
    try {if (localStorage.getItem(key) === "closed") d.open = false;} catch (e) { }
    d.addEventListener("toggle", () => {try {localStorage.setItem(key, d.open ? "open" : "closed");} catch (e) { } });
});
$("scAuto").onchange = () => {S.scrinAuto = $("scAuto").checked; save(); renderData();};
$("scCheck").onclick = () => scrinControl("state");
attachPicker($("taskInput"));
attachPicker($("mbTask"));
$("askAgainBtn").onclick = () => {S.skipAsk = {}; save(); renderData(); toast("All confirmations will be asked again", "i-check");};
$("exportBtn").onclick = exportBackup;
$("importBtn").onclick = () => $("importFile").click();
$("importFile").onchange = e => {const f = e.target.files[0]; e.target.value = ""; if (f) importBackup(f);};

document.addEventListener("visibilitychange", () => {if (!document.hidden) {catchUp(false); render();} });

initStore(); loadScrin();
if (!window.desktop) setInterval(loadScrin, 60000); // the desktop app pushes updates itself
// PC slept: this 1-second tick stalls. If it was gone > 90 s, pause at the last tick.
let lastTick = Date.now(), lastAlive = 0;
setInterval(() => {
    const t = Date.now();
    if (t - lastTick > AWAY_MS && pauseAt(lastTick)) render(); // PC was asleep: paused quietly
    if (t - lastTick <= AWAY_MS) tickPose(t - lastTick);
    lastTick = t;
    if (t - lastAlive > 30000) {lastAlive = t; markAlive();}
    catchUp(true);
    const now = Date.now(); renderToday(now); renderTimeline(now);
    if (new Date(now).getSeconds() === 0) {renderWeek(now); renderDate(now);}
}, 1000);

// ---------- desktop app: floating bar + hide ----------
if (window.desktop) {
    document.body.classList.add("desktop");
    // Leaving the window ends editing the task box (what you typed is kept). Without this, Chromium
    // puts focus back in the box when you return, reopening its list. (Clicks on the bar itself: see CSS.)
    const endEditing = () => {const a = document.activeElement; if (a && a.classList.contains("task-input")) a.blur();};
    window.addEventListener("blur", endEditing);
    window.desktop.onMode((m, side, peek) => {
        const docked = m === "tab" && Date.now() - lastDragEnd < 1500; // became a tab because you let go on an edge
        document.body.classList.toggle("floating", m === "mini");
        document.body.classList.toggle("edge", m === "tab");
        document.body.classList.toggle("peek", !!peek); // full bar shown because you're hovering the edge tab
        document.body.classList.remove("preview-tab");
        document.body.dataset.side = ["left", "right", "top"].includes(side) ? side : "right";
        renderMini(Date.now());
        if (docked) { // just docked: show it (green glow)
            const t = $("edgetab"); t.classList.remove("just-docked"); void t.offsetWidth; t.classList.add("just-docked");
        }
    });
    // Edge tab hover is handled by the desktop shell (it watches the real mouse position). The page only
    // says when the bar must stay open: while you type a task or a question is open.
    let busySent = null;
    const reportBusy = () => {
        const busy = !!(document.activeElement && document.activeElement.classList.contains("task-input")) || $("modal").classList.contains("show");
        if (busy !== busySent) {busySent = busy; window.desktop.setBusy(busy);}
    };
    document.addEventListener("focusin", reportBusy); document.addEventListener("focusout", () => setTimeout(reportBusy, 0));
    new MutationObserver(reportBusy).observe($("modal"), {attributes: true, attributeFilter: ["class"]});
    // dragging the bar against an edge: the bar itself shows as the tab (let go = it stays docked there)
    window.desktop.onPreview(side => {
        document.body.classList.toggle("preview-tab", !!side);
        if (side) document.body.dataset.side = side;
    });
    $("tbFloat").onclick = () => window.desktop.setMode("mini");
    $("mbFull").onclick = () => window.desktop.setMode("full");
    $("tbMin").onclick = () => window.desktop.minimize();
    $("tbQuit").onclick = quitApp;
    window.desktop.onQuitRequest(quitApp); // tray menu → Quit
    $("mbHide").onclick = () => window.desktop.minimize();
    // Floating bar: the app moves the window itself (not a Windows drag area), so one press anywhere on
    // the bar both ends editing the task box (closing its list) and drags. Buttons and the box still click.
    let barDragging = false, lastDragEnd = 0;
    const dragWith = (bar, onClick) => bar.addEventListener("pointerdown", e => {
        if (e.button !== 0 || e.target.closest("button, input")) return;
        e.preventDefault();
        const a = document.activeElement; if (a && a.classList.contains("task-input")) a.blur(); // closes the list, shrinks the bar
        const sx = e.screenX, sy = e.screenY;
        const root = document.documentElement; // capture on the page, not the element: the tab may turn into the bar mid-drag
        try {root.setPointerCapture(e.pointerId);} catch (err) { } // keep getting moves when the mouse leaves the window
        barDragging = true;
        window.desktop.dragStart();
        let moved = false;
        const move = ev => {
            if (Math.abs(ev.screenX - sx) + Math.abs(ev.screenY - sy) > 3) moved = true;
            window.desktop.dragMove(ev.screenX - sx, ev.screenY - sy);
        };
        const end = ev => {
            root.removeEventListener("pointermove", move); root.removeEventListener("pointerup", end); root.removeEventListener("pointercancel", end);
            barDragging = false; lastDragEnd = Date.now();
            window.desktop.dragEnd();
            if (!moved && onClick && ev.type === "pointerup") onClick();
        };
        root.addEventListener("pointermove", move); root.addEventListener("pointerup", end); root.addEventListener("pointercancel", end);
    });
    dragWith($("minibar"));
    dragWith($("edgetab"), () => window.desktop.peekNow()); // click the tab = open it (still docked)
    $("mbPlay").onclick = () => (S.session ? togglePause() : start());
    $("mbNext").onclick = () => skip(); // no confirm dialog: no room for it in the bar
}

// Quit = stop working: pause the timer (and Scrin.io), then close. Waits at most 6 s for Scrin.io.
let quittingApp = false;
async function quitApp() {
    if (quittingApp) return;
    const s = S.session;
    if (s && !s.pausedAt) { // timer running: ask first (the dialog needs the full window)
        if (document.body.classList.contains("floating") || document.body.classList.contains("edge")) {window.desktop.setMode("full"); await new Promise(r => setTimeout(r, 250));}
        const scrin = scrinWanted() && canControl && S.scrinAuto ? ", and Scrin.io stopped" : "";
        if (!await ask("Close Work Hours?", `Your timer will be paused${scrin}. Press Resume when you're back.`, "Close", "close")) return;
    }
    quittingApp = true;
    const wasWorking = scrinWanted();
    pauseAt(Date.now()); markAlive();
    if (wasWorking && canControl && S.scrinAuto) await Promise.race([window.desktop.scrin("stop", ""), new Promise(r => setTimeout(r, 6000))]);
    window.desktop.quit();
}
