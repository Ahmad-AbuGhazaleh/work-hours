// Task picker: a styled suggestion list for the "What are you working on?" boxes
// (replaces the browser's plain <datalist>, which can't be styled).
"use strict";

const PICKER_H = 280; // px the floating bar grows by while the list is open

// Recent task names with total minutes and last day used, most used first.
function taskSuggestions() {
    const m = {};
    for (const d of scrinTaskDays(14)) for (const [name, min] of d.tasks) {
        if (name === "No note") continue;
        const t = m[name] || (m[name] = {name, min: 0, last: d.day});
        t.min += min; if (d.day > t.last) t.last = d.day;
    }
    return Object.values(m).sort((a, b) => b.min - a.min);
}

function attachPicker(input) {
    const pop = document.createElement("div");
    pop.className = "picker hide";
    document.body.appendChild(pop);
    let rows = [], active = -1, isOpen = false, cancelled = false, typed = false;

    const esc = s => s.replace(/[&<>"]/g, c => ({"&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;"}[c]));
    const mark = (name, q) => {
        const i = q ? name.toLowerCase().indexOf(q.toLowerCase()) : -1;
        return i < 0 ? esc(name) : esc(name.slice(0, i)) + "<mark>" + esc(name.slice(i, i + q.length)) + "</mark>" + esc(name.slice(i + q.length));
    };
    const dayLabel = k => k === dayKey(Date.now()) ? "today" : new Date(k + "T12:00").toLocaleDateString("en-US", {weekday: "short", month: "short", day: "numeric"});

    function build() {
        // Until you type, show every recent task (not just the one already in the box).
        const q = typed ? input.value.trim() : "", ql = q.toLowerCase();
        const list = taskSuggestions().filter(t => !ql || t.name.toLowerCase().includes(ql)).slice(0, 30);
        rows = list.map(t => t.name);
        const isNew = q && !list.some(t => t.name.toLowerCase() === ql);
        if (isNew) rows.unshift(q);
        active = q ? 0 : -1;
        let html = "";
        if (isNew) html += `<div class="pk-row pk-new" data-i="0">${icon("i-plus")}<div class="pk-mid"><div class="pk-name">Use “${esc(q)}”</div><div class="pk-sub">New task</div></div></div>`;
        if (list.length) html += `<div class="pk-head">${q ? "Matching tasks" : "Recent tasks"}</div>`;
        list.forEach((t, j) => {
            const i = j + (isNew ? 1 : 0);
            html += `<div class="pk-row${t.name === S.task ? " current" : ""}" data-i="${i}">${icon("i-code")}<div class="pk-mid"><div class="pk-name">${mark(t.name, q)}</div><div class="pk-sub">Used ${dayLabel(t.last)}${t.name === S.task ? " · current" : ""}</div></div><span class="pk-time">${fmtDur(t.min)}</span></div>`;
        });
        if (!rows.length) html = `<div class="pk-empty">Type what you're working on, then press Enter</div>`;
        pop.innerHTML = html;
        highlight();
    }
    function highlight() {
        pop.querySelectorAll(".pk-row").forEach(r => r.classList.toggle("active", Number(r.dataset.i) === active));
        const a = pop.querySelector(".pk-row.active"); if (a) a.scrollIntoView({block: "nearest"});
    }
    function place() {
        if (document.body.classList.contains("floating")) {pop.style.cssText = ""; return;} // CSS places it in the floating bar
        const r = (input.closest(".taskbar") || input).getBoundingClientRect();
        pop.style.left = r.left + "px"; pop.style.width = r.width + "px";
        const below = innerHeight - r.bottom - 12;
        if (below >= 200 || below >= r.top) {pop.style.top = r.bottom + 6 + "px"; pop.style.bottom = ""; pop.style.maxHeight = Math.min(320, below) + "px";}
        else {pop.style.top = ""; pop.style.bottom = innerHeight - r.top + 6 + "px"; pop.style.maxHeight = Math.min(320, r.top - 12) + "px";}
    }
    async function open() {
        if (isOpen) return; isOpen = true; cancelled = false; typed = false;
        if (document.body.classList.contains("floating") && window.desktop) {
            const dir = await window.desktop.dropdown(PICKER_H);
            document.body.classList.toggle("drop-up", dir === "up");
            if (!isOpen) return; // closed while the window was resizing
        }
        build(); place(); pop.classList.remove("hide");
    }
    function close() {
        if (!isOpen) return; isOpen = false;
        pop.classList.add("hide");
        if (document.body.classList.contains("floating") && window.desktop) {
            window.desktop.dropdown(0); document.body.classList.remove("drop-up");
        }
    }
    function pick(i) {
        const name = rows[i];
        if (name === undefined) return;
        input.value = name; close(); input.blur();
    }

    input.addEventListener("focus", () => {input.select(); open();}); // select all: typing replaces the old task
    input.addEventListener("input", () => {typed = true; if (!isOpen) open(); else {build(); place();} });
    input.addEventListener("keydown", e => {
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault(); if (!isOpen) {open(); return;}
            if (rows.length) {active = (active + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length; highlight();}
        } else if (e.key === "Enter") {
            e.preventDefault();
            if (isOpen && active >= 0) pick(active); else {close(); input.blur();}
        } else if (e.key === "Escape") {
            cancelled = true; input.value = S.task; close(); input.blur();
        }
    });
    // Leaving the box saves what's typed (unless Esc was pressed).
    input.addEventListener("blur", () => {close(); input.scrollLeft = 0; if (!cancelled) setTask(input.value);});
    // mousedown + preventDefault keeps focus in the box, so blur doesn't fire before the click.
    pop.addEventListener("mousedown", e => {
        e.preventDefault();
        const row = e.target.closest(".pk-row"); if (row) pick(Number(row.dataset.i));
    });
    pop.addEventListener("mousemove", e => {
        const row = e.target.closest(".pk-row"); if (row && Number(row.dataset.i) !== active) {active = Number(row.dataset.i); highlight();}
    });
    window.addEventListener("resize", () => {if (isOpen) place();});
    window.addEventListener("scroll", () => {if (isOpen) place();}, true);
}

// ---------- styled drop-downs ----------
// Replaces how a <select> looks (its popup can't be styled) while keeping the <select> as the
// source of truth: picking an option sets select.value and fires its normal "change" event.
let openSelect = null; // {close} of the drop-down that is open, so only one is open at a time
// one shared listener (not one per drop-down): scrolling or resizing closes the open list
window.addEventListener("scroll", e => {if (openSelect && !(e.target.closest && e.target.closest(".sel-pop"))) openSelect.close();}, true);
window.addEventListener("resize", () => openSelect && openSelect.close());
function enhanceSelect(select) {
    if (select._sel) {select._sel.sync(); return;}
    const btn = document.createElement("button");
    btn.type = "button"; btn.className = "sel";
    btn.innerHTML = `<span class="sel-txt"></span>${icon("i-down", "sel-chev")}`;
    select.classList.add("hide"); select.after(btn);
    let pop = null, active = 0;
    const opts = () => [...select.options];
    const sync = () => {const o = select.options[select.selectedIndex]; btn.querySelector(".sel-txt").textContent = o ? o.textContent : ""; btn.title = btn.querySelector(".sel-txt").textContent;};
    function highlight() {
        pop.querySelectorAll(".pk-row").forEach((r, i) => r.classList.toggle("active", i === active));
        const a = pop.children[active]; if (a) a.scrollIntoView({block: "nearest"});
    }
    function close() {
        if (!pop) return; pop.remove(); pop = null; btn.classList.remove("open"); openSelect = null;
        document.removeEventListener("mousedown", outside, true);
    }
    const outside = e => {if (pop && !pop.contains(e.target) && !btn.contains(e.target)) close();};
    function pick(i) {
        const o = opts()[i]; close(); btn.focus();
        if (!o || o.value === select.value) return;
        select.value = o.value; sync(); select.dispatchEvent(new Event("change"));
    }
    function open() {
        if (openSelect) openSelect.close();
        pop = document.createElement("div"); pop.className = "picker sel-pop";
        active = Math.max(0, select.selectedIndex);
        opts().forEach((o, i) => {
            const row = document.createElement("div");
            row.className = "pk-row" + (i === select.selectedIndex ? " current" : "");
            row.innerHTML = `<div class="pk-mid"><div class="pk-name"></div></div>${i === select.selectedIndex ? icon("i-check") : ""}`;
            row.querySelector(".pk-name").textContent = o.textContent;
            row.onmousedown = e => {e.preventDefault(); pick(i);};
            row.onmousemove = () => {if (active !== i) {active = i; highlight();} };
            pop.appendChild(row);
        });
        document.body.appendChild(pop);
        // below the button, or above it when there's no room
        const r = btn.getBoundingClientRect(), h = Math.min(pop.scrollHeight, 280), below = innerHeight - r.bottom - 8;
        pop.style.left = r.left + "px"; pop.style.minWidth = r.width + "px"; pop.style.maxHeight = h + "px";
        pop.style.top = (below >= h || below >= r.top ? r.bottom + 4 : r.top - h - 4) + "px";
        btn.classList.add("open"); highlight();
        openSelect = {close};
        document.addEventListener("mousedown", outside, true);
    }
    btn.onclick = () => (pop ? close() : open());
    btn.onkeydown = e => {
        const n = opts().length;
        if (!pop && ["ArrowDown", "ArrowUp", "Enter", " "].includes(e.key)) {e.preventDefault(); open(); return;}
        if (!pop) return;
        if (e.key === "ArrowDown" || e.key === "ArrowUp") {e.preventDefault(); active = (active + (e.key === "ArrowDown" ? 1 : -1) + n) % n; highlight();}
        else if (e.key === "Enter" || e.key === " ") {e.preventDefault(); pick(active);}
        else if (e.key === "Escape" || e.key === "Tab") close();
        else if (e.key.length === 1) { // type a letter to jump to it
            const i = opts().findIndex(o => o.textContent.toLowerCase().startsWith(e.key.toLowerCase()));
            if (i >= 0) {active = i; highlight();}
        }
    };
    btn.onblur = () => setTimeout(() => {if (pop && !pop.contains(document.activeElement)) close();}, 0);
    select._sel = {sync, close};
    sync();
}
