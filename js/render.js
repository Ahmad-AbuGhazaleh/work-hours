// Drawing each screen from the state S. Nothing here changes S except the editor's handlers.
"use strict";

// The "Sun–Thu | Saturday" pill switch. Rebuilt only when its selection changes.
// With onMove, the pills can be dragged into a new order (or moved with Alt + ← / →).
let planDrag = null;
function planSwitch(el, current, onPick, locked, onMove) {
    const sig = JSON.stringify([current, !!locked, S.planNames, planIds()]); if (el.dataset.sig === sig) return; el.dataset.sig = sig;
    el.innerHTML = ""; el.classList.toggle("locked", !!locked);
    planIds().forEach((k, i) => {
        const b = document.createElement("button"); b.textContent = planName(k); if (k === current) b.className = "on"; b.onclick = () => onPick(k);
        if (onMove) {
            b.draggable = true; b.title = "Drag to reorder";
            b.ondragstart = e => {planDrag = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", k);};
            b.ondragend = () => {planDrag = null; el.querySelectorAll(".drop").forEach(x => x.classList.remove("drop"));};
            b.ondragover = e => {if (planDrag === null || planDrag === i) return; e.preventDefault(); b.classList.add("drop");};
            b.ondragleave = () => b.classList.remove("drop");
            b.ondrop = e => {e.preventDefault(); const from = planDrag; planDrag = null; if (from !== null) onMove(from, i);};
            b.onkeydown = e => {
                const to = e.altKey && e.key === "ArrowLeft" ? i - 1 : e.altKey && e.key === "ArrowRight" ? i + 1 : null;
                if (to === null) return; e.preventDefault();
                if (onMove(i, to)) el.children[to].focus();
            };
        }
        el.appendChild(b);
    });
}

// ---------- today ----------
function projected(now, segs) {
    const s = S.session, out = [];
    if (s) {
        let t = now;
        segs.forEach((g, i) => {
            if (i < s.idx) {out.push({state: "done"}); return;}
            if (i === s.idx) {const end = now + remainingIn(s, now); out.push({start: s.segStart + s.pausedMs, end, state: "now"}); t = end; return;}
            out.push({start: t, end: t + segMs(g), state: "todo"}); t += segMs(g);
        });
    } else {let t = now; segs.forEach(g => {out.push({start: t, end: t + segMs(g), state: "todo"}); t += segMs(g);});}
    return out;
}
let tlSig = "";
function renderTimeline(now, force) {
    const s = S.session; const segs = s ? upcomingSegs(s, now) : todayPlan(now);
    const pr = projected(now, segs);
    // rebuild only when something visible changed (minute resolution)
    const sig = JSON.stringify([segs, s && s.idx, s && !!s.pausedAt, pr.map(p => p.end && Math.floor(p.end / 60000))]);
    if (sig === tlSig && !force) return; tlSig = sig;
    const ul = $("timeline"); ul.innerHTML = "";
    segs.forEach((g, i) => {
        const p = pr[i], w = g.type === "work"; const li = document.createElement("li");
        li.className = (w ? "work" : "brk") + (p.state === "done" ? " done" : "") + (p.state === "now" ? " now" : "");
        const time = p.state === "done" ? "Done" : (p.state === "now" && s.pausedAt ? "Paused · ends after resume" : `${fmtClock(p.start)} – ${fmtClock(p.end)}`);
        li.innerHTML = `<span class="ico">${icon(p.state === "done" ? "i-check" : (w ? "i-code" : "i-coffee"))}</span><span class="mid"><div class="lab"></div><div class="tm"></div></span><span class="mn"></span>`;
        li.querySelector(".lab").textContent = g.label; if (p.state === "now") li.querySelector(".lab").insertAdjacentHTML("beforeend", '<span class="tag">Now</span>');
        li.querySelector(".tm").textContent = time; li.querySelector(".mn").textContent = g.min + " min";
        ul.appendChild(li);
    });
    $("tlHint").textContent = `${segs.length} intervals · ${fmtDur(sumAll(segs))}`;
}
// What you should be doing now, for its color: sitting / standing (work), break, paused; idle = no session.
function statusKey() {
    const s = S.session; if (!s) return "idle";
    if (s.pausedAt) return "pause";
    if (s.segs[s.idx].type !== "work") return "brk";
    return S.posture.on && S.pose.now === "stand" ? "stand" : "sit";
}
const statusColor = () => S.colors[statusKey() === "idle" ? "sit" : statusKey()];
function setRing(frac, isWork) {
    $("ring").classList.toggle("brk", !isWork);
    $("arc").setAttribute("stroke-dashoffset", String(RING * (1 - Math.min(1, Math.max(0, frac)))));
}
function setPill(kind) { // kind: work|brk|ready|done|rest
    const map = {work: ["i-code", "Work", "work"], brk: ["i-coffee", "Break", "brk"], ready: ["i-play", "Ready", "work"], done: ["i-check", "Done", "brk"], rest: ["i-moon", "Rest day", "brk"]};
    const [ic, txt, cls] = map[kind]; $("kindPill").className = "pill " + cls; $("kindPill").querySelector("svg").innerHTML = `<use href="#${ic}"/>`; $("kindTxt").textContent = txt;
}
// The floating bar + the tray tooltip (desktop app only).
let statusSig = "", taskbarSig = "", tabInfoSig = "";
function renderMini(now) {
    if (!window.desktop) return;
    const s = S.session, g = s && s.segs[s.idx];
    let count, label, dot, end = "";
    if (s) {
        const over = overMs(s, now), nx = upcomingSegs(s, now)[s.idx + 1];
        count = over ? "+" + fmtCount(over) : fmtCount(remainingIn(s, now));
        label = isWaiting(s) ? `Over time · ⏭ ${nx ? nx.label : "finish"}` : (s.pausedAt ? "Paused · " : "") + `${g.label} ${s.idx + 1}/${s.segs.length}`;
        // when this interval ends (not while paused or over time: then there's no fixed end)
        if (!s.pausedAt && !over) end = fmtClock(now + remainingIn(s, now));
        dot = s.pausedAt ? "idle" : g.type === "work" ? "" : "brk";
    } else if (S.lastDone) {
        count = fmtDur(worked(dayKey(now))); label = "Day done — nice work"; dot = "idle";
    } else {
        count = "Ready"; label = planName(viewPlan); end = `ends ${fmtClock(now + sumAll(todayPlan(now)) * 60000)}`; dot = "idle";
    }
    $("mbCount").textContent = count; $("mbLabel").textContent = label; $("mbEnd").textContent = end;
    $("etCount").textContent = count; $("etDot").className = "mb-dot " + dot; // edge tab: just the countdown
    const tabDot = dot === "idle" ? "idle" : statusColor(); // the overlay gets the color itself
    const ti = count + "|" + tabDot; if (ti !== tabInfoSig && window.desktop.tabInfo) {tabInfoSig = ti; window.desktop.tabInfo(count, tabDot);} // for the tab overlay
    $("mbDot").className = "mb-dot " + dot;
    $("mbPlayIco").innerHTML = `<use href="#${s && !s.pausedAt ? "i-pause" : "i-play"}"/>`;
    $("mbNext").disabled = !s; $("mbNext").style.opacity = s ? 1 : .35;
    // tray tooltip, minute resolution (no need to message the shell every second)
    const status = (S.task ? S.task.slice(0, 50) + "\n" : "") + (s ? `${g.label} · ${s.pausedAt ? "paused" : fmtDur(Math.ceil(remainingIn(s, now) / 60000)) + " left"}` : label);
    if (status !== statusSig) {statusSig = status; window.desktop.status(status);}
    // taskbar badge + progress bar: working / on a break / paused / idle
    const kind = !s ? "idle" : s.pausedAt ? "paused" : g.type === "work" ? "work" : "break";
    const frac = s ? 1 - remainingIn(s, now) / segMs(g) : 0;
    const tb = kind + Math.round(frac * 200) + statusColor();
    if (tb !== taskbarSig && window.desktop.taskbar) {taskbarSig = tb; window.desktop.taskbar(kind, frac, statusColor());}
}

function renderToday(now) {
    // the day's plan from the work week: at start, on a new day (when nothing's running), or if the plan was deleted
    const day = dayKey(now);
    // Automatic: no picking — always the plan the goal chooses (kept as is while a session runs)
    if (!S.plans[viewPlan] || (!S.session && (viewDay !== day || S.autoPlans))) {viewPlan = defaultPlanFor(new Date(now)); viewDay = day;}
    renderMini(now);
    const s = S.session;
    document.documentElement.style.setProperty("--st", statusColor()); // ring, label and dots follow the status
    renderMonthHint(now, s);
    renderPose(s);
    if (S.autoPlans) autoTab(now); else planSwitch($("planSeg"), s ? s.planKey : viewPlan, k => {viewPlan = k; if (S.lastDone) {S.lastDone = null; save();} render();}, !!s);
    $("controls").classList.toggle("hide", !s);
    // +5 min only matters when intervals move on by themselves; "Ask me first" already waits for you
    $("plusBtn").classList.toggle("hide", !S.autoAdvance);
    if (!s) $("askBar").classList.add("hide");
    $("startBtn").classList.toggle("hide", !!s);
    $("count").classList.remove("sm");
    if (s) {
        const g = s.segs[s.idx], w = g.type === "work", rem = remainingIn(s, now);
        setPill(w ? "work" : "brk"); setRing(1 - rem / segMs(g), w);
        const over = overMs(s, now);
        $("count").textContent = over ? "+" + fmtCount(over) : fmtCount(rem);
        $("under").textContent = s.pausedAt ? "Paused" : over ? "over time" : `until ${fmtClock(now + rem)}`;
        renderAsk(s, g, w, over, now);
        $("segLabel").textContent = `${g.label}  ·  ${s.idx + 1} of ${s.segs.length}`;
        const up = upcomingSegs(s, now);
        let left = Math.max(0, rem); for (let i = s.idx + 1; i < up.length; i++) left += segMs(up[i]);
        const cur = unsaved(s, now);
        const nx = up[s.idx + 1];
        $("s1k").textContent = "Day ends"; $("s1v").textContent = fmtClock(now + left);
        $("s2k").textContent = "Worked today"; $("s2v").textContent = fmtDur(worked(dayKey(now), splitByDay(cur, s.pausedAt || now)[dayKey(now)] || 0)); // only the part after midnight is today's
        $("s3k").textContent = "Next"; $("s3v").textContent = nx ? `${nx.type === "work" ? "Work" : "Break"} ${nx.min}m` : "Finish 🎉";
        $("pauseTxt").textContent = s.pausedAt ? "Resume" : "Pause";
        $("pauseIco").innerHTML = `<use href="#${s.pausedAt ? "i-play" : "i-pause"}"/>`;
        return;
    }
    const plan = todayPlan(now), total = sumAll(plan); // Automatic: already cut to what today needs
    $("s2k").textContent = "Work"; $("s2v").textContent = fmtDur(sumWork(plan));
    $("s3k").textContent = "Breaks"; $("s3v").textContent = fmtDur(sumBreak(plan));
    $("s1k").textContent = "Day length"; $("s1v").textContent = fmtDur(total);
    if (S.lastDone) {
        setPill("done"); setRing(1, false);
        $("count").textContent = fmtDur(worked(dayKey(now))); $("count").classList.add("sm");
        $("under").textContent = "worked today";
        $("segLabel").textContent = `Finished at ${fmtClock(S.lastDone.at)} — nice work!`;
        $("startTxt").textContent = "Start another session";
    } else {
        const off = isOffDay(now);
        setPill(off ? "rest" : "ready"); setRing(0, true);
        $("count").textContent = fmtClock(now + total * 60000); $("count").classList.add("sm");
        $("under").textContent = "finish time if you start now";
        $("segLabel").textContent = off ? `Day off · or start ${planName(viewPlan)} anyway` : `${planName(viewPlan)}` + (S.autoPlans ? "" : ` · ${plan.length} intervals`);
        $("startTxt").textContent = "Start my day";
    }
}

// Automatic mode on Today: what today needs for the goal and which plan covers it (or which plan to create).
function renderMonthHint(now, s) {
    const el = $("monthHint"), on = S.autoPlans;
    el.classList.toggle("hide", !on); if (!on) return;
    // the tab above shows what's left today; this line only warns when no plan is long enough
    const mp = goalPlan(now, liveToday(now));
    const html = mp.left > 0 && !isOffDay(now) && mp.short ? `<span class="bad">Create a plan with at least ${fmtDur(mp.perDay)} of work</span>` : "";
    el.classList.toggle("hide", !html);
    if (el.dataset.html === html) return; // only touch the page when the text changes
    el.dataset.html = html; el.innerHTML = html;
}
// Stand / sit line on Today while working; click it to switch early.
function renderPose(s) {
    const el = $("poseBtn"), on = S.posture.on && s && s.segs[s.idx].type === "work";
    el.classList.toggle("hide", !on); if (!on) return;
    const sit = S.pose.now === "sit", txt = `${sit ? "Sitting" : "Standing"} · ${sit ? "stand" : "sit"} in ${fmtDur(Math.max(1, Math.ceil(S.pose.left / 60000)))}`;
    if (el.textContent !== txt) el.textContent = txt;
}
// Automatic: one tab with what's still left to work today ("1h 46m"), counting down live as you work.
function autoTab(now) {
    const el = $("planSeg"), mp = goalPlan(now, liveToday(now));
    const rest = mp.perDay - worked(dayKey(now), liveToday(now));
    const lab = mp.left <= 0 ? "Goal reached ✅" : isOffDay(now) ? "Day off" : rest > 0.5 ? fmtDur(rest) : "Done ✓";
    const sig = "auto:" + lab; if (el.dataset.sig === sig) return; el.dataset.sig = sig;
    el.classList.remove("locked"); el.innerHTML = `<button class="on" tabindex="-1">${lab}</button>`;
}
// Minutes of the running work interval not saved yet, today's part only (it's split at midnight like saved time).
function liveToday(now) {
    const s = S.session; if (!s || s.segs[s.idx].type !== "work") return 0;
    return splitByDay(unsaved(s, now), s.pausedAt || now)[dayKey(now)] || 0;
}

// ---------- week (start day and day plans come from the Schedule tab) ----------
// One day's bar. A button: click any day up to today to add or remove time (future days can't be clicked).
// outside: a day of another month in the month view (an empty cell keeps the columns lined up).
function dayCell(d, now, m, target, maxT, outside) {
    const el = document.createElement("button"), k = dayKey(d.getTime()), wd = d.getDay();
    if (outside) {el.className = "day out"; el.disabled = true; return el;}
    const editable = k <= dayKey(now);
    el.className = "day" + (k === dayKey(now) ? " today" : "") + (target === 0 ? " off" : "") + (target > 0 && m >= target - 0.5 ? " met" : "") + (editable ? " can-edit" : "");
    el.innerHTML = `<div class="col"><i style="height:${Math.min(100, m / Math.max(maxT, m) * 100)}%"></i></div><span>${DAY_NAMES[wd].slice(0, 3)}</span><b>${m ? fmtDur(m) : (target ? "—" : "off")}</b>`;
    el.disabled = !editable;
    el.title = editable ? `Add or remove time on ${DAY_NAMES[wd]} ${d.getDate()}` : "";
    if (editable) el.onclick = () => editDay(k, d);
    return el;
}
// The running work interval's minutes per day, split at midnight like saved time.
function liveByDay(now) {
    const s = S.session; if (!s || s.segs[s.idx].type !== "work") return {};
    return splitByDay(unsaved(s, now), s.pausedAt || now);
}
// A day's target on the bars: Automatic = what the goal needs per working day (also a yardstick for
// past days); Manual = the work in that day's plan.
const barTarget = (d, gp) => !S.week[d.getDay()] ? 0 : S.autoPlans ? gp.perDay : dayTarget(d.getDay());
// Automatic: "150h left · 26 working days to go → 5h 55m a day. 6 Hours covers it."
function autoNote(gp) {
    const name = planName(gp.plan), per = `this ${gp.period}`;
    return gp.left <= 0 ? `${gp.period === "month" ? "Monthly" : "Weekly"} goal reached ✅ Enjoy your time off.`
        : !gp.daysLeft ? `${fmtDur(gp.left)} left, and no working days left ${per}.`
        : `${fmtDur(gp.left)} left · ${gp.daysLeft} working day${gp.daysLeft === 1 ? "" : "s"} to go → ${fmtDur(gp.perDay)} a day. ` +
          (gp.short ? `No plan is that long (longest: ${name}) — create one with at least ${fmtDur(gp.perDay)} of work.` : `${name} covers it.`);
}
// The seven day bars of the week starting at ws. month: days outside it stay empty. Returns the week's total.
function weekBars(grid, ws, now, gp, liveBy, month) {
    const days = [...Array(7)].map((_, i) => {const d = new Date(ws); d.setDate(ws.getDate() + i); return d;});
    const maxT = Math.max(1, ...days.map(d => barTarget(d, gp)));
    let sum = 0;
    for (const d of days) {
        const outside = month != null && d.getMonth() !== month, k = dayKey(d.getTime()), m = outside ? 0 : worked(k, liveBy[k] || 0);
        sum += m; grid.appendChild(dayCell(d, now, m, barTarget(d, gp), maxT, outside));
    }
    return sum;
}
function renderWeek(now) {
    if (isMonthGoal()) return renderMonth(now);
    $("monthWeeks").innerHTML = "";
    $("weekTitle").textContent = "This week";
    const ws = weekStart(now), g = $("weekGrid"); g.innerHTML = "";
    const grid = document.createElement("div"); grid.className = "days"; g.appendChild(grid);
    const liveBy = liveByDay(now), gp = goalPlan(now, liveToday(now)), today0 = new Date(now).setHours(0, 0, 0, 0);
    const total = weekBars(grid, ws, now, gp, liveBy);
    const goal = S.goalMin;
    $("weekBar").style.width = Math.min(100, total / goal * 100) + "%";
    $("weekDone").textContent = fmtDur(total); $("weekGoal").textContent = `of ${fmtDur(goal)} · week starts ${DAY_NAMES[S.weekStart]}`;
    if (S.autoPlans) {$("weekNote").textContent = autoNote(gp); return;}
    // Manual: does the rest of this week's plan cover what's left?
    let remPlanned = 0;
    for (let i = 0; i < 7; i++) {const d = new Date(ws); d.setDate(ws.getDate() + i); if (d.getTime() > today0) remPlanned += dayTarget(d.getDay());}
    const left = Math.max(0, goal - total);
    const todayLeft = Math.max(0, dayTarget(new Date(now).getDay()) - worked(dayKey(now), liveBy[dayKey(now)] || 0)), cover = todayLeft + remPlanned;
    $("weekNote").textContent = left <= 0 ? "Weekly goal reached ✅ Enjoy your time off." :
        `${fmtDur(left)} left this week. Your remaining plan covers ${fmtDur(cover)}` + (cover + 0.5 < left ? " — add some time to catch up." : " — you're on track 👌");
}

// Monthly goal: a summary card for the month, then one card per week (like the weekly view);
// days of the neighbouring months stay empty so the columns line up.
function renderMonth(now) {
    const d0 = new Date(now), y = d0.getFullYear(), mo = d0.getMonth(), first = new Date(y, mo, 1), last = new Date(y, mo + 1, 0);
    const gp = goalPlan(now, liveToday(now)), liveBy = liveByDay(now), today0 = new Date(now).setHours(0, 0, 0, 0);
    $("weekTitle").textContent = first.toLocaleDateString("en-US", {month: "long", year: "numeric"});
    $("weekGrid").innerHTML = "";
    const box = $("monthWeeks"); box.innerHTML = "";
    const md = x => x.toLocaleDateString("en-US", {month: "short", day: "numeric"});
    let total = 0;
    for (let ws = weekStart(first.getTime()); ws <= last; ws.setDate(ws.getDate() + 7)) {
        const end = new Date(ws); end.setDate(ws.getDate() + 6);
        const from = ws < first ? first : ws, to = end > last ? last : end, isNow = today0 >= from.getTime() && today0 <= to.getTime();
        // a card you can fold: the header keeps the dates and the week's total; this week starts open, others closed
        const card = document.createElement("details"); card.className = "card fold weekcard" + (isNow ? " thisweek" : "");
        const key = "fold-week-" + dayKey(ws.getTime());
        let saved = null; try {saved = localStorage.getItem(key);} catch (e) { }
        card.open = saved ? saved === "open" : isNow;
        card.addEventListener("toggle", () => {try {localStorage.setItem(key, card.open ? "open" : "closed");} catch (e) { } });
        card.innerHTML = `<summary><h2 class="title">${md(from)} – ${md(to)}${isNow ? " · this week" : ""}</h2><b class="wk-total"></b><svg class="i chev"><use href="#i-down" /></svg></summary>`;
        const grid = document.createElement("div"); grid.className = "days"; card.appendChild(grid);
        const sum = weekBars(grid, new Date(ws), now, gp, liveBy, mo); total += sum;
        card.querySelector(".wk-total").textContent = fmtDur(sum);
        box.appendChild(card);
    }
    $("weekBar").style.width = Math.min(100, total / gp.goal * 100) + "%";
    $("weekDone").textContent = fmtDur(total);
    $("weekGoal").textContent = `of ${fmtDur(gp.goal)} · ${gp.workDays} working days`;
    $("weekNote").textContent = S.autoPlans ? autoNote(gp)
        : gp.left <= 0 ? "Monthly goal reached ✅ Enjoy your time off." : `${fmtDur(gp.left)} left this month · about ${fmtDur(gp.perDay)} a day on your ${gp.daysLeft} working days left.`;
}

// ---------- schedule editor ----------
function renderEditor() {
    renderWorkWeek();
    if (!S.plans[editKey]) editKey = viewPlan && S.plans[viewPlan] ? viewPlan : planIds()[0];
    planSwitch($("editSeg"), editKey, k => {editKey = k; renderEditor();}, false, movePlan);
    if (document.activeElement !== $("planName")) $("planName").value = planName(editKey);
    $("delPlan").disabled = planIds().length <= 1;
    $("newPlan").disabled = $("dupPlan").disabled = planIds().length >= MAX_PLANS;
    const plan = S.plans[editKey], ul = $("editor"); ul.innerHTML = "";
    plan.forEach((g, i) => {
        const w = g.type === "work"; const li = document.createElement("li");
        li.innerHTML = `<button class="grip" title="Drag to reorder (or ↑ ↓ keys)">${icon("i-grip")}</button>
<button class="tbtn ${w ? "work" : "brk"}" title="Switch work/break">${icon(w ? "i-code" : "i-coffee")}</button>
<input type="text" maxlength="40">
<div class="step"><button class="sb" title="5 min less">${icon("i-min")}</button><label class="sv"><input type="number" min="1" max="600" inputmode="numeric" title="Minutes"><span>min</span></label><button class="sb" title="5 min more">${icon("i-plus")}</button></div>
<button class="mini del" title="Remove">${icon("i-x")}</button>`;
        const tb = li.querySelector(".tbtn"), lab = li.querySelector("input[type=text]"), num = li.querySelector(".step input");
        const [minus, plus] = li.querySelectorAll(".step button"), del = li.querySelector(".del");
        makeDraggable(li, li.querySelector(".grip"), plan, i);
        lab.value = g.label; num.value = g.min;
        tb.onclick = () => {g.type = w ? "break" : "work"; changed();};
        lab.oninput = () => {g.label = lab.value || "Interval"; changedSoft();};
        num.onchange = () => {const v = Math.round(Number(num.value)); if (v >= 1 && v <= 600) {g.min = v; changed();} else num.value = g.min;};
        minus.onclick = () => {g.min = Math.max(1, g.min - 5); changed();};
        plus.onclick = () => {g.min = Math.min(600, g.min + 5); changed();};
        del.disabled = plan.length <= 1;
        del.onclick = () => {if (plan.length > 1) {plan.splice(i, 1); changed();} };
        ul.appendChild(li);
    });
    const w = sumWork(plan), b = sumBreak(plan);
    const used = S.week.filter(x => x === editKey).length;
    $("editTotals").innerHTML = `${fmtDur(w)} work + ${fmtDur(b)} breaks = <b>${fmtDur(w + b)}</b>` +
        `<br><span class="muted">${S.autoPlans ? "Automatic: picked on days it fits what your goal needs"
            : used ? `Used on ${used} day${used > 1 ? "s" : ""} a week` : "Not on any day yet — pick it in Work week, or start it from Today"}</span>`;
}

// "Ask me first": the question bar under the timer when an interval has run out.
function renderAsk(s, g, w, over, now) {
    const show = isWaiting(s) && now >= (s.hideUntil || 0);
    $("askBar").classList.toggle("hide", !show);
    if (!show) return;
    const nx = upcomingSegs(s, now)[s.idx + 1]; // after overtime is taken off (may end the day)
    $("askTitle").textContent = w ? `${g.label} is done` : "Break's over";
    $("askSub").textContent = `Over by ${fmtDur(Math.max(1, over / 60000))}` + (w ? " · still counting as work" : "");
    $("askGo").textContent = nx ? (w ? `Start ${nx.label}` : `Back to ${nx.label}`) : "End my day";
    $("askKeep").textContent = w ? "Keep working" : "Still on break";
}

// Reorder intervals by dragging the ⠿ handle (native drag and drop). Only the handle starts a drag,
// so selecting text in the inputs still works. ↑ / ↓ on the focused handle does the same by keyboard.
let dragFrom = null;
// Plan order is the key order of S.plans (kept as-is when saved), so reordering rebuilds that object.
function movePlan(from, to) {
    const ids = planIds(); if (to < 0 || to >= ids.length || to === from) return false;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    S.plans = Object.fromEntries(ids.map(k => [k, S.plans[k]])); changed(); return true;
}
function moveSeg(plan, from, to) {
    if (to < 0 || to >= plan.length || to === from) return false;
    plan.splice(to, 0, plan.splice(from, 1)[0]); changed(); return true;
}
function makeDraggable(li, grip, plan, i) {
    const clear = () => $("editor").querySelectorAll(".drop-before,.drop-after,.dragging").forEach(x => x.classList.remove("drop-before", "drop-after", "dragging"));
    grip.onmousedown = () => {li.draggable = true;};
    grip.onmouseup = () => {li.draggable = false;};
    li.ondragstart = e => {dragFrom = i; e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", String(i)); li.classList.add("dragging");};
    li.ondragend = () => {li.draggable = false; dragFrom = null; clear();};
    li.ondragover = e => {
        if (dragFrom === null) return;
        e.preventDefault(); e.dataTransfer.dropEffect = "move";
        const r = li.getBoundingClientRect(), after = e.clientY > r.top + r.height / 2;
        if (!li.classList.contains(after ? "drop-after" : "drop-before")) {clear(); li.classList.add(after ? "drop-after" : "drop-before"); $("editor").children[dragFrom].classList.add("dragging");}
    };
    li.ondrop = e => {
        e.preventDefault(); if (dragFrom === null) return;
        let to = i + (li.classList.contains("drop-after") ? 1 : 0);
        if (to > dragFrom) to--; // removing the dragged item shifts everything after it up by one
        const from = dragFrom; dragFrom = null; clear(); moveSeg(plan, from, to);
    };
    grip.onkeydown = e => {
        const to = e.key === "ArrowUp" ? i - 1 : e.key === "ArrowDown" ? i + 1 : null;
        if (to === null) return;
        e.preventDefault();
        if (moveSeg(plan, i, to)) $("editor").children[to].querySelector(".grip").focus();
    };
}

// Work week, in the order the week starts. Manual: a plan (or Off) for each day.
// Automatic: just Work or Off; each working day gets the plan that fits the goal (weekly or monthly).
function renderWorkWeek() {
    const g = $("weekPlan"), today = new Date().getDay(), auto = S.autoPlans;
    const sig = JSON.stringify([S.week, S.weekStart, S.autoAdvance, S.goalMode, S.autoPlans, S.planNames, planIds().map(k => sumWork(S.plans[k])), today]);
    if (g.dataset.sig !== sig) {
        g.dataset.sig = sig; g.innerHTML = "";
        for (const b of $("modeSeg").querySelectorAll("button")) b.classList.toggle("on", (b.dataset.auto === "1") === auto);
        $("modeNote").textContent = auto
            ? "Set the days you work below; each day's plan is chosen to fit your goal."
            : "Pick a plan for each day below.";
        $("goalModeSel").value = S.goalMode; enhanceSelect($("goalModeSel"));
        for (let i = 0; i < 7; i++) {
            const wd = (S.weekStart + i) % 7;
            const name = document.createElement("span"); name.className = "wd" + (wd === today ? " today" : ""); name.textContent = DAY_NAMES[wd];
            const pick = v => { // Automatic still stores a plan for a working day (the first one): used only if you switch back to Manual
                S.week[wd] = !v ? "" : auto ? (S.week[wd] || planIds()[0]) : v;
                if (wd === today && !S.session) viewPlan = defaultPlanFor(new Date());
                changed();
            };
            if (auto) { // just work / off: a switch
                if (!S.week[wd]) name.classList.add("off");
                const sw = document.createElement("label"); sw.className = "switch"; sw.title = `Work on ${DAY_NAMES[wd]}s`;
                sw.innerHTML = `<input type="checkbox"${S.week[wd] ? " checked" : ""}><i></i>`;
                sw.firstChild.onchange = e => pick(e.target.checked);
                g.append(name, sw);
            } else { // the plan, with its work hours
                const sel = document.createElement("select");
                sel.innerHTML = `<option value="">Off</option>` + planIds().map(k => `<option value="${k}"></option>`).join("");
                planIds().forEach((k, j) => sel.options[j + 1].textContent = `${planName(k)} · ${fmtDur(sumWork(S.plans[k]))}`);
                sel.value = S.week[wd] || "";
                sel.onchange = () => pick(sel.value);
                g.append(name, sel); enhanceSelect(sel);
            }
        }
        const ws = $("weekStartSel");
        if (!ws.options.length) {DAY_NAMES.forEach((n, i) => ws.add(new Option(n, i)));}
        ws.value = S.weekStart; enhanceSelect(ws);
        $("advanceSel").value = S.autoAdvance ? "auto" : "ask"; enhanceSelect($("advanceSel"));
    }
    const now = Date.now(), gp = goalPlan(now), period = isMonthGoal() ? new Date(now).toLocaleDateString("en-US", {month: "long"}) : "This week";
    if (!gp.workDays) $("weekTotals").innerHTML = `<span class="bad">Every day is Off — set the days you work.</span>`;
    else if (S.autoPlans) // the plans are picked day by day, so show what a working day needs on average
        $("weekTotals").innerHTML = `${period}: <b>${gp.workDays} working days</b> → about <b>${fmtDur(Math.ceil(gp.goal / gp.workDays))}</b> a day`;
    else { // manual: what the chosen plans add up to over the period, against the goal
        const planned = goalDays(now).reduce((a, d) => a + dayTarget(d.getDay()), 0), diff = planned - gp.goal;
        $("weekTotals").innerHTML = `${period}: <b>${fmtDur(planned)}</b> planned over ${gp.workDays} day${gp.workDays === 1 ? "" : "s"} ` +
            (Math.abs(diff) < 1 ? `<span class="ok">✓ matches goal</span>` : `<span class="bad">${diff > 0 ? "+" : "−"}${fmtDur(Math.abs(diff))} vs goal</span>`);
    }
    // status colors: theme list (+ Custom once a color was changed by hand) and the four swatches
    const ct = $("colorTheme"), th = themeOf(S.colors);
    const opts = Object.keys(COLOR_THEMES).concat(th === "custom" ? ["custom"] : []);
    if (ct.dataset.opts !== opts.join()) {ct.dataset.opts = opts.join(); ct.innerHTML = opts.map(n => `<option value="${n}">${n === "custom" ? "Custom" : n}</option>`).join("");}
    ct.value = th; enhanceSelect(ct);
    document.querySelectorAll(".sw input").forEach(i => {if (document.activeElement !== i) i.value = S.colors[i.dataset.k];});
    $("poseOn").checked = S.posture.on; $("poseRow").classList.toggle("hide", !S.posture.on);
    for (const k of ["sit", "stand"]) if (document.activeElement !== $("pose_" + k)) $("pose_" + k).value = S.posture[k];
    if (document.activeElement !== $("goalH")) $("goalH").value = Math.round(goalMin() / 60 * 10) / 10;
}
// Label typing: save after a pause without rebuilding the editor (keeps the cursor in place).
let softT = null;
function changedSoft() {clearTimeout(softT); softT = setTimeout(() => {const now = Date.now(); save(); renderTimeline(now); renderToday(now);}, 500);}
function changed() {save(); render();}

// ---------- data ----------
function renderData() {
    const days = Object.keys(S.log).length;
    const total = Object.values(S.log).reduce((a, v) => a + v, 0);
    const first = Object.keys(S.log).sort()[0];
    $("dSaved").textContent = S.updatedAt ? new Date(S.updatedAt).toLocaleString("en-US", {dateStyle: "medium", timeStyle: "short"}) : "Nothing yet";
    $("dDays").textContent = days ? `${days} · ${fmtDur(total)} total` : "None yet";
    $("dSince").textContent = first || "—";
    const skipped = Object.keys(S.skipAsk || {}).filter(k => S.skipAsk[k]).map(k => ({next: "Next", endDay: "End day", close: "Close"}[k]));
    $("dSkipRow").classList.toggle("hide", !skipped.length); $("dSkip").textContent = skipped.join(", ");
    const sc = window.SCRIN, today = dayKey(Date.now());
    let wk = 0; const ws = weekStart(Date.now()); for (let i = 0; i < 7; i++) {const d = new Date(ws); d.setDate(ws.getDate() + i); wk += scrinMin(dayKey(d.getTime()));}
    $("scStatus").textContent = sc ? `Synced ${fmtClock(sc.syncedAt)}` : "Not connected";
    $("scStatus").className = sc && Date.now() - sc.syncedAt < 3 * 60000 ? "ok" : "bad";
    $("scToday").textContent = sc ? fmtDur(scrinMin(today)) : "—";
    $("scWeek").textContent = sc ? fmtDur(wk) : "—";
    $("scHelp").classList.toggle("hide", canControl && !!sc && Date.now() - sc.syncedAt < 3 * 60000);
    $("scAuto").checked = S.scrinAuto; $("scAuto").disabled = $("scCheck").disabled = !canControl;
    $("scLast").textContent = canControl ? scrinLast : "Only in the desktop app";
}

// ---------- tasks ----------
let tasksSig = "";
function renderTasks() {
    // Both task boxes show the current task, unless you're typing in one.
    for (const id of ["taskInput", "mbTask"]) if (document.activeElement !== $(id)) $(id).value = S.task;
    const days = scrinTaskDays(5);
    const sig = JSON.stringify([days, S.task]); if (sig === tasksSig) return; tasksSig = sig;
    $("tasksCard").classList.toggle("hide", !days.length);
    const box = $("taskDays"); box.innerHTML = "";
    for (const d of days) {
        const sec = document.createElement("div"); sec.className = "taskday";
        const label = new Date(d.day + "T12:00").toLocaleDateString("en-US", {weekday: "short", month: "short", day: "numeric"});
        sec.innerHTML = `<div class="dh"><span></span><span>${fmtDur(d.total)}</span></div>`;
        sec.querySelector(".dh span").textContent = label;
        for (const [name, min] of d.tasks) {
            const b = document.createElement("button"); b.className = "taskrow" + (name === S.task ? " on" : "");
            b.innerHTML = `<span class="tn"></span><span class="tm">${fmtDur(min)}</span>`;
            b.querySelector(".tn").textContent = name; b.title = name;
            b.onclick = () => setTask(name === "No note" ? "" : name);
            sec.appendChild(b);
        }
        box.appendChild(sec);
    }
}

function renderDate(now) {$("dateLine").textContent = new Date(now).toLocaleDateString("en-US", {weekday: "long", month: "long", day: "numeric"});}

function render() {
    const now = Date.now();
    renderDate(now); renderToday(now); renderTimeline(now, true); renderWeek(now); renderEditor(); renderData(); renderTasks();
}
