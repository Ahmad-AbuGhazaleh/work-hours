// System notifications, title flashing, toast and the confirm dialog.
"use strict";

// No sound of our own: the Windows notification already plays one (two would overlap).
function askNotify() {try {if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => { });} catch (e) { } }
function sysNotify(title, body) {try {if ("Notification" in window && Notification.permission === "granted") new Notification(title, {body});} catch (e) { } }

let flashT = null;
function flashTitle(msg) {clearInterval(flashT); let on = false, n = 0; flashT = setInterval(() => {document.title = (on = !on) ? msg : APP_TITLE; if (++n > 12) {clearInterval(flashT); document.title = APP_TITLE;} }, 900);}

function announce(ev) {
    if (ev.ask) { // "Ask me first": the interval ran out, waiting for you
        const w = ev.seg.type === "work";
        const msg = w ? `${ev.seg.label} is done — ${ev.next ? `start ${ev.next.label}?` : "end your day?"}` : `Break's over — back to ${ev.next ? ev.next.label : "work"}?`;
        toast(msg, "i-bell", 6500); sysNotify(w ? "Interval done" : "Break's over", msg + " (still counting until you choose)"); flashTitle(w ? "⏰ Done?" : "⏰ Back?");
        try {navigator.vibrate && navigator.vibrate([200, 100, 200]);} catch (e) { }
        return;
    }
    if (ev.done) {
        const msg = "All intervals done — your day is complete! 🎉"; toast(msg, "i-check", 7000); sysNotify("Day complete", msg); flashTitle("🎉 Day done");
    } else {
        const w = ev.seg.type === "work";
        const msg = `${w ? "Back to work" : "Break time"} · ${ev.seg.label} · ${fmtDur(ev.seg.min)} (until ${fmtClock(ev.endAt)})`;
        toast(msg, w ? "i-code" : "i-coffee", 6500); sysNotify(w ? "Work interval" : "Break", msg); flashTitle(w ? "💻 Work" : "☕ Break");
    }
    try {navigator.vibrate && navigator.vibrate([200, 100, 200]);} catch (e) { }
}

let toastT = null;
function toast(msg, ico, ms) {$("toastTxt").textContent = msg; $("toastIco").innerHTML = `<use href="#${ico || "i-bell"}"/>`; $("toast").classList.add("show"); clearTimeout(toastT); toastT = setTimeout(() => $("toast").classList.remove("show"), ms || 2800);}

// Promise-based yes/no dialog. With a `key`, it offers "Don't ask me again" (remembered in
// S.skipAsk[key]; turned back on from the Data tab) and resolves to true right away once skipped.
function ask(title, body, yesText, key) {
    if (key && S.skipAsk && S.skipAsk[key]) return Promise.resolve(true);
    return new Promise(res => {
        $("mTitle").textContent = title; $("mBody").textContent = body; $("mYes").textContent = yesText || "Yes"; $("mExtra").classList.add("hide");
        $("mSkip").checked = false; $("mSkipRow").classList.toggle("hide", !key);
        $("modal").classList.add("show");
        const done = v => {
            $("modal").classList.remove("show"); $("mYes").onclick = $("mNo").onclick = null;
            if (v && key && $("mSkip").checked) {S.skipAsk = {...S.skipAsk, [key]: true}; save(); renderData();}
            res(v);
        };
        $("mYes").onclick = () => done(true); $("mNo").onclick = () => done(false);
    });
}

// Dialog to change a day's time: Add or Remove, and how many minutes. own = minutes logged now.
// Resolves to the change in minutes (+ added, − removed), or null on Cancel.
const DAY_MAX = 24 * 60;
function askMinutes(title, body, own) {
    return new Promise(res => {
        let add = true; // adding is the usual reason to open this; Remove is one click away (when there's time logged)
        const x = $("mExtra");
        x.innerHTML = `<div class="seg mins-mode"><button data-add="1">Add</button><button data-add="0">Remove</button></div>` +
            `<div class="mins-row"><div class="step"><button class="sb" title="5 min less">${icon("i-min")}</button><label class="sv"><input type="number" min="1" inputmode="numeric"><span>min</span></label><button class="sb" title="5 min more">${icon("i-plus")}</button></div><button class="btn" id="mAll">All</button></div><div class="mins-left"></div>`;
        const inp = x.querySelector("input"), [less, more] = x.querySelectorAll(".step .sb"), modeBtns = x.querySelectorAll(".mins-mode button");
        const top = () => add ? Math.max(1, Math.floor(DAY_MAX - own)) : Math.max(1, Math.round(own)); // a day holds at most 24h
        const clamp = v => Math.max(1, Math.min(top(), Math.round(Number(v) || 0)));
        const show = () => {
            const v = clamp(inp.value), after = add ? own + v : own - v;
            x.querySelector(".mins-left").textContent = add ? `Becomes ${fmtDur(after)}` : after > 0.5 ? `Leaves ${fmtDur(after)}` : "Removes all of it";
            modeBtns.forEach(b => b.classList.toggle("on", (b.dataset.add === "1") === add));
            modeBtns[1].disabled = !(own > 0);
            x.querySelector("#mAll").classList.toggle("hide", add);
            inp.max = top(); $("mYes").textContent = add ? "Add" : "Remove";
        };
        modeBtns.forEach(b => b.onclick = () => {add = b.dataset.add === "1"; inp.value = clamp(inp.value); show(); inp.select();});
        inp.value = 60; show();
        inp.oninput = show; inp.onchange = () => {inp.value = clamp(inp.value); show();};
        less.onclick = () => {inp.value = clamp(clamp(inp.value) - 5); show();};
        more.onclick = () => {inp.value = clamp(clamp(inp.value) + 5); show();};
        x.querySelector("#mAll").onclick = () => {inp.value = top(); show();};
        $("mTitle").textContent = title; $("mBody").textContent = body;
        x.classList.remove("hide"); $("mSkipRow").classList.add("hide"); $("modal").classList.add("show"); inp.select();
        const result = () => (add ? 1 : -1) * clamp(inp.value);
        const done = v => {$("modal").classList.remove("show"); x.classList.add("hide"); x.innerHTML = ""; $("mYes").onclick = $("mNo").onclick = inp.onkeydown = null; res(v);};
        inp.onkeydown = e => {if (e.key === "Enter") done(result()); if (e.key === "Escape") done(null);};
        $("mYes").onclick = () => done(result()); $("mNo").onclick = () => done(null);
    });
}
