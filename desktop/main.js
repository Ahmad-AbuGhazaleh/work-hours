// Desktop shell: one frameless window with two sizes (full app / small floating bar),
// a tray icon to show/hide it, and the bridge that presses Scrin.io's buttons.
"use strict";
const {app, BrowserWindow, Tray, Menu, ipcMain, globalShortcut, nativeImage, screen, shell, nativeTheme} = require("electron");
const path = require("path"), fs = require("fs"), {execFile} = require("child_process");

const ROOT = path.join(__dirname, "..");
const PACKAGED = app.isPackaged; // installed with the Setup.exe (vs. run from the project folder)
const ICON = path.join(__dirname, process.platform === "win32" ? "app-icon.ico" : "icon.png"); // .ico has every size the taskbar needs
// PowerShell can't read files inside app.asar, so the installer keeps this one unpacked next to it.
const CONTROL = path.join(ROOT, "tools", "scrin-control.ps1").replace("app.asar" + path.sep, "app.asar.unpacked" + path.sep);
const SHORTCUT = "Control+Alt+W";
// = build.appId in package.json for the installed app; the dev copy (run from this folder) gets its own id,
// so the two never share a taskbar button or a cached icon.
const APP_ID = PACKAGED ? "com.workhours.timer" : "com.workhours.timer.dev"; // dev id changed once to drop a taskbar icon Windows had cached
const RELAUNCH_ARGS = PACKAGED ? [] : [ROOT]; // from the project folder, electron.exe needs to be told where the app is
const SIZE = {full: {width: 400, height: 760}, mini: {width: 430, height: 64}, tab: {width: 104, height: 32}}; // tab: Windows won't go below ~31 visible px (39 incl. its invisible frame)
const MIN = {full: [340, 480], mini: [260, 56], tab: [60, 24]};
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// One data folder (%APPDATA%\work-hours) for the installed app and the copy run from this folder, so
// installing keeps your plans and history. Also makes the two count as one app: only one runs at a time.
app.setPath("userData", path.join(app.getPath("appData"), "work-hours"));
if (!app.requestSingleInstanceLock()) app.exit(0); // already running: that copy shows itself
app.setAppUserModelId(APP_ID); // lets Windows show this app's notifications

// Window size/position and mode survive restarts.
const PREFS = path.join(app.getPath("userData"), "window.json");
let prefs = {mode: "full", onTop: true}; // on top of other apps unless turned off in the tray menu
try {prefs = {...prefs, ...JSON.parse(fs.readFileSync(PREFS, "utf8"))};} catch (e) { }
const savePrefs = () => {try {fs.writeFileSync(PREFS, JSON.stringify(prefs));} catch (e) { } };

let win, tray, quitting = false, status = "";

// A saved position can be off-screen after unplugging a monitor; fall back to a default spot.
function boundsFor(mode) {
    if (mode === "tab") return tabBounds();
    const b = prefs[mode], area = screen.getPrimaryDisplay().workArea;
    const visible = b && screen.getAllDisplays().some(d => {const a = d.workArea; return b.x >= a.x - 20 && b.y >= a.y - 20 && b.x < a.x + a.width - 40 && b.y < a.y + a.height - 40;});
    if (visible) return {...SIZE[mode], ...b, ...(mode === "mini" ? SIZE.mini : {})};
    return mode === "mini"
        ? {...SIZE.mini, x: area.x + area.width - SIZE.mini.width - 16, y: area.y + area.height - SIZE.mini.height - 16}
        : {...SIZE.full, x: area.x + Math.round((area.width - SIZE.full.width) / 2), y: area.y + Math.round((area.height - SIZE.full.height) / 2)};
}

function createWindow() {
    win = new BrowserWindow({
        ...boundsFor(prefs.mode), frame: false, show: false, backgroundColor: themeBg(), icon: ICON, title: "Work Hours",
        webPreferences: {preload: path.join(__dirname, "preload.js"), backgroundThrottling: false} // timer must tick while hidden
    });
    win.removeMenu();
    // Taskbar button icon + "pin" target: without this Windows shows electron.exe's icon.
    if (process.platform === "win32") win.setAppDetails({
        // installed: the icon is built into Work Hours.exe; Windows can't read files inside app.asar
        appId: APP_ID, appIconPath: PACKAGED ? process.execPath : path.join(__dirname, "app-icon.ico"), appIconIndex: 0,
        relaunchCommand: [process.execPath, ...RELAUNCH_ARGS].map(a => `"${a}"`).join(" "), relaunchDisplayName: "Work Hours"
    });
    win.loadFile(path.join(ROOT, "index.html"));
    win.webContents.on("did-finish-load", () => applyMode(prefs.mode, false));
    win.once("ready-to-show", () => win.show());
    win.on("close", e => {if (!quitting) {e.preventDefault(); win.hide();} }); // close = hide to tray
    win.on("closed", () => {win = null;}); // timers still running check `if (win)`, so they stop touching it
    const remember = () => {if (!win.isMinimized() && !collapsed) {prefs[prefs.mode] = win.getBounds(); savePrefs();} };
    win.on("moved", remember); win.on("resized", remember);
    // Links (if any) open in the normal browser, never inside the app.
    win.webContents.setWindowOpenHandler(({url}) => {shell.openExternal(url); return {action: "deny"};});
}

// Floating bar: grow while the task list is open (downward, or upward near the screen bottom).
let collapsed = null; // while grown: {width, height, up, extra} of the bar's normal size
function dropdown(h) {
    if (prefs.mode !== "mini" && !peeking) return "none";
    if (h > 0) {
        const b = win.getBounds();
        if (collapsed) return collapsed.up ? "up" : "down";
        const area = screen.getDisplayMatching(b).workArea;
        const up = b.y + b.height + h > area.y + area.height;
        collapsed = {width: b.width, height: b.height, up, extra: h};
        win.setBounds({...b, height: b.height + h, y: up ? b.y - h : b.y});
        return up ? "up" : "down";
    }
    shrink();
    return "none";
}
// Back to the bar's normal size *where the window is now* (you may have dragged it while the list was open).
function shrink() {
    if (!collapsed) return;
    const cur = win.getBounds(), c = collapsed; collapsed = null;
    const b = {x: cur.x, y: c.up ? cur.y + c.extra : cur.y, width: c.width, height: c.height};
    win.setBounds(b);
    if (prefs.mode === "mini" && !peeking) {prefs.mini = b; savePrefs();}
}

// ---------- edge tab: the floating bar tucked against a screen edge (left/right/top; not the bottom) ----------
// prefs.tab = {side, x, y}: which edge, and where along it (the tab's top-left corner).
function tabBounds(t = prefs.tab || {side: "right"}) {
    const {width: w, height: h} = SIZE.tab;
    const area = (t.x != null ? screen.getDisplayNearestPoint({x: t.x, y: t.y}) : screen.getPrimaryDisplay()).workArea;
    const side = ["left", "right", "top"].includes(t.side) ? t.side : "right"; // an old "bottom" tab moves to the right
    let x, y;
    if (side === "left" || side === "right") {
        x = side === "left" ? area.x : area.x + area.width - w;
        y = clamp(t.y != null ? t.y : area.y + (area.height - h) / 2, area.y, area.y + area.height - h);
    } else {
        y = side === "top" ? area.y : area.y + area.height - h;
        x = clamp(t.x != null ? t.x : area.x + (area.width - w) / 2, area.x, area.x + area.width - w);
    }
    return {x: Math.round(x), y: Math.round(y), width: w, height: h};
}
// The tab a floating bar at bounds b would become on a side: same height (left/right) or spot (top).
const tabFor = (side, b) => ({side, x: Math.round(b.x + (b.width - SIZE.tab.width) / 2), y: Math.round(b.y + (b.height - SIZE.tab.height) / 2)});
// Which edge the bar touches while being dragged (null = none). "Touching" = within 6 px of it, or past it.
function touchedEdge(b) {
    const d = screen.getDisplayMatching(b), a = d.workArea;
    // no docking on the bottom edge (the taskbar is there), nor on an edge another screen continues past
    const gaps = {left: b.x - a.x, right: a.x + a.width - (b.x + b.width), top: b.y - a.y};
    const side = Object.keys(gaps).sort((p, q) => gaps[p] - gaps[q])[0];
    return gaps[side] <= 6 && isOuterEdge(d, side) ? side : null;
}
// True when no other screen sits beyond this side of display d.
function isOuterEdge(d, side) {
    const r = d.bounds;
    return !screen.getAllDisplays().some(o => {
        if (o.id === d.id) return false;
        const q = o.bounds, overlapY = q.y < r.y + r.height && q.y + q.height > r.y, overlapX = q.x < r.x + r.width && q.x + q.width > r.x;
        if (side === "left") return overlapY && Math.abs(q.x + q.width - r.x) <= 2;
        if (side === "right") return overlapY && Math.abs(q.x - (r.x + r.width)) <= 2;
        return overlapX && Math.abs(q.y + q.height - r.y) <= 2; // top
    });
}

// ---------- tab skin: a see-through, click-through window drawn exactly over the docked tab ----------
// Square where it touches the screen edge, rounded on the open side. (Windows won't let a resizable
// window be cut to a custom shape, so the tab look is drawn by this overlay; the app window underneath
// still gets every click and drag.)
let skin = null, skinInfo = {count: "", dot: ""}, skinSide = "right";
// The window's bounds, 1 px bigger on the open sides: covers the app window's own (rounded) Windows 11 border line.
function skinRect() {
    const b = win.getBounds(), s = skinSide;
    return {x: b.x - (s === "left" ? 0 : 1), y: b.y - (s === "top" ? 0 : 1), width: b.width + (s === "top" ? 2 : 1), height: b.height + (s === "top" ? 1 : 2)};
}
function skinWin() {
    if (skin && !skin.isDestroyed()) return skin;
    // parent: Windows always keeps an owned window above its owner (top-most levels alone don't when the app window is clicked)
    // roundedCorners: false: Windows 11 would otherwise clip the overlay's corners too, cutting the border short at the edge
    skin = new BrowserWindow({parent: win, frame: false, roundedCorners: false, transparent: true, resizable: false, focusable: false, skipTaskbar: true, hasShadow: false, show: false, thickFrame: false,
        webPreferences: {preload: path.join(__dirname, "skin-preload.js")}});
    skin.setIgnoreMouseEvents(true);           // clicks go to the app window underneath
    skin.loadFile(path.join(__dirname, "skin.html"));
    skin.webContents.on("did-finish-load", () => syncShape(true));
    return skin;
}
// Show the overlay while the window looks like the tab (docked, or previewing while dragged to an edge).
const tabSide = () => previewSide || (prefs.mode === "tab" && !peeking ? (prefs.tab || {}).side || "right" : null);
function syncShape(force) {
    const side = tabSide();
    if (!side || !win || !win.isVisible() || win.isMinimized()) {if (skin && !skin.isDestroyed()) skin.hide(); return;}
    const s = skinWin(); skinSide = side;
    const r = skinRect(); s.setBounds(r);
    // Windows keeps this window at least ~39 px tall; the page draws the tab at this height, the rest stays see-through
    s.webContents.send("skin", {side, h: r.height, ...skinInfo});
    if (!s.isVisible() || force) s.showInactive();
}

// ---------- while you drag the bar against an edge, the bar itself becomes the tab (live preview) ----------
// bar = where the bar would be (it follows the mouse); side = the edge it touches, or null.
let previewSide = null;
function previewTab(side, bar) {
    placeAt(side ? tabBounds(tabFor(side, bar)) : bar);
    if (side !== previewSide) {previewSide = side; win.webContents.send("preview", side);}
    syncShape();
}
// Tab → floating bar, opened against the same edge, next to where the tab was.
function barFromTab() {
    const t = tabBounds(), a = screen.getDisplayMatching(t).workArea, {width: w, height: h} = SIZE.mini, side = (prefs.tab || {}).side;
    let x = clamp(t.x + (t.width - w) / 2, a.x, a.x + a.width - w), y = clamp(t.y + (t.height - h) / 2, a.y, a.y + a.height - h);
    if (side === "left") x = a.x; if (side === "right") x = a.x + a.width - w;
    if (side === "top") y = a.y;
    return {x: Math.round(x), y: Math.round(y), width: w, height: h};
}

// ---------- peek: hovering the edge tab shows the full bar there; leaving tucks it back ----------
let peeking = false;
// Click the tab to open the bar; it tucks back once the mouse has been off it for ½ s. Decided from the
// real cursor position (polled while open), not page mouse events, which get lost when the window resizes.
let pageBusy = false, dragging = false, outSince = 0;
const CLOSE_MS = 500;
const inside = (p, b, m = 0) => p.x >= b.x - m && p.x < b.x + b.width + m && p.y >= b.y - m && p.y < b.y + b.height + m;
// Sets bounds, then the size again: across screens with different scaling, Windows can resize a window
// as it moves; the second call makes sure it ends up exactly the size we asked for.
function placeAt(b) {
    win.setBounds(b); const c = win.getBounds(); if (c.width !== b.width || c.height !== b.height) win.setSize(b.width, b.height);
    if (skin && !skin.isDestroyed() && skin.isVisible()) skin.setBounds(skinRect());
}
// The size the window should have right now (null = no fixed size: full window, or the task list is open).
function expectedSize() {
    if (prefs.mode === "tab" && !peeking) return SIZE.tab;
    if ((prefs.mode === "mini" || peeking) && !collapsed) return SIZE.mini;
    return null;
}
// Puts the size back if anything (e.g. moving between screens) changed it.
function keepSize() {
    const want = expectedSize(); if (!want || dragging) return;
    const b = win.getBounds();
    if (b.width !== want.width || b.height !== want.height) {
        if (prefs.mode === "tab" && !peeking) placeAt(tabBounds()); else placeAt({...b, width: want.width, height: want.height});
    }
}
function watchHover() {
    // Windows re-shows an owned window when its owner is restored (e.g. from the taskbar), even after we hid it
    if (skin && !skin.isDestroyed() && skin.isVisible() && (!tabSide() || !win || !win.isVisible() || win.isMinimized())) skin.hide();
    if (win && win.isVisible()) keepSize();
    if (!win || !peeking || dragging || !win.isVisible()) {outSince = 0; return;}
    const p = screen.getCursorScreenPoint(), b = win.getBounds(), now = Date.now();
    if (inside(p, b, 6) || pageBusy) {outSince = 0; return;} // still on the bar (or typing / a question open)
    if (!outSince) outSince = now;
    if (now - outSince >= CLOSE_MS) {outSince = 0; peek(false);}
}
function peek(on) {
    if (on === peeking || prefs.mode !== "tab") return;
    peeking = on;
    const side = (prefs.tab || {}).side || "right";
    win.setMinimumSize(...MIN.tab);
    // switch the page first (its content fades in), then resize in one step: the fade hides the switch
    if (on) {win.webContents.send("mode", "mini", side, true); placeAt(barFromTab());}
    else {shrink(); win.webContents.send("mode", "tab", side, false); placeAt(tabBounds());}
    syncShape();
}

// Floating means "the way it was": docked tab if it was docked when you opened the full window, else the bar.
const floatMode = () => (prefs.floatAs === "tab" ? "tab" : "mini");

// Above all other apps (the floating bar always; the full window unless turned off). Windows can drop this
// after a hide / minimize, so it's set again whenever the window comes back or loses focus.
function keepOnTop() {if (win && !win.isDestroyed()) win.setAlwaysOnTop(prefs.mode !== "full" || !!prefs.onTop, "screen-saver");}

function applyMode(mode, move = true) {
    if (mode === "full" && prefs.mode !== "full") prefs.floatAs = prefs.mode === "tab" ? "tab" : "mini";
    if (peeking && mode !== "tab") {peeking = false; win.setMinimumSize(...MIN.tab); win.setBounds(tabBounds());} // so the bar opens next to the tab
    peeking = false;
    shrink();
    // a maximized window stays "maximized" (square corners, no shape) even after resizing: restore it first
    if (mode !== "full" && (win.isMaximized() || win.isFullScreen())) {win.setFullScreen(false); win.unmaximize();}
    if (prefs.mode === "tab" && mode === "mini" && move) prefs.mini = barFromTab();
    prefs.mode = mode; savePrefs();
    const floating = mode !== "full";
    win.setMinimumSize(...(floating ? MIN.tab : MIN[mode]));
    win.setResizable(!floating);
    if (move) placeAt(boundsFor(mode));
    keepOnTop();
    win.webContents.send("mode", mode, (prefs.tab || {}).side || "right");
    syncShape();
    updateTray();
}

// ---------- taskbar status: a coloured dot on the icon + a progress bar for the current interval ----------
// The dot is drawn in code (16×16, anti-aliased, with a dark rim so it reads on any icon).
function dot([r, g, b]) {
    const s = 16, buf = Buffer.alloc(s * s * 4);
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
        const d = Math.hypot(x + .5 - 8, y + .5 - 8), a = Math.max(0, Math.min(1, 7.5 - d));
        const rim = d > 5.5, [cr, cg, cb] = rim ? [14, 15, 17] : [r, g, b], i = (y * s + x) * 4;
        buf[i] = cb * a; buf[i + 1] = cg * a; buf[i + 2] = cr * a; buf[i + 3] = 255 * a; // BGRA, premultiplied
    }
    return nativeImage.createFromBitmap(buf, {width: s, height: s});
}
// the dot takes the page's status color (sitting / standing / break / paused); drawn once per color
const badges = {}, badge = hex => badges[hex] || (badges[hex] = dot([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))));
const BADGE_TEXT = {work: "Working", break: "On a break", paused: "Paused"};
let lastKind = "";
function setTaskbar(kind, frac, color) {
    if (!win) return;
    const on = !!BADGE_TEXT[kind], hex = /^#[0-9a-f]{6}$/i.test(color) ? color : "#3ecf8e";
    if (kind + hex !== lastKind) {lastKind = kind + hex; win.setOverlayIcon(on ? badge(hex) : null, BADGE_TEXT[kind] || "");}
    if (!on) win.setProgressBar(-1); // idle: no bar
    else win.setProgressBar(Math.max(.02, Math.min(1, frac)), {mode: kind === "work" ? "normal" : "paused"}); // green / yellow
}

// Window background behind the page (seen while loading/resizing) follows the theme too.
const themeBg = () => nativeTheme.shouldUseDarkColors ? "#0e0f11" : "#f5f6f8";
nativeTheme.on("updated", () => win && win.setBackgroundColor(themeBg()));

// Ask the page to quit (it pauses the timer and stops Scrin.io first); force-quit if it doesn't within 10 s.
let quitTimer = null;
function requestQuit() {
    if (!win || win.webContents.isCrashed()) {quitting = true; app.quit(); return;}
    show(); // the page may ask "Close Work Hours?" first
    win.webContents.send("quitRequest");
    // the page normally answers quickly; only force-quit if it seems stuck (not while the question is open)
    quitTimer = setTimeout(() => {if (win && !win.webContents.isLoading() && win.webContents.isCrashed()) {quitting = true; app.quit();} }, 10000);
}

const show = () => {if (win.isMinimized()) win.restore(); win.show(); win.focus();};
const toggle = () => (win.isVisible() && !win.isMinimized() ? win.hide() : show());

function updateTray() {
    if (!tray) return;
    tray.setToolTip("Work Hours" + (status ? "\n" + status : ""));
    tray.setContextMenu(Menu.buildFromTemplate([
        {label: "Show / hide   (Ctrl+Alt+W)", click: toggle},
        {label: "Floating bar", type: "checkbox", checked: prefs.mode !== "full", click: m => {applyMode(m.checked ? floatMode() : "full"); show();}},
        {label: "Keep full window on top", type: "checkbox", checked: !!prefs.onTop, click: m => {prefs.onTop = m.checked; applyMode(prefs.mode, false);}},
        {label: "Start with Windows", type: "checkbox", checked: app.getLoginItemSettings().openAtLogin, click: m => app.setLoginItemSettings({openAtLogin: m.checked, args: RELAUNCH_ARGS})},
        {type: "separator"},
        {label: "Quit Work Hours", click: requestQuit}
    ]));
}

// Desktop + Start Menu shortcuts when running from the project folder (the installer makes its own).
function ensureShortcuts() {
    if (PACKAGED) return;
    const opts = {target: process.execPath, args: `"${ROOT}"`, icon: path.join(__dirname, "app-icon.ico"), iconIndex: 0, appUserModelId: APP_ID, description: "Work Hours timer"};
    for (const dir of [app.getPath("desktop"), path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs")]) {
        const lnk = path.join(dir, "Work Hours.lnk");
        // the installer's shortcut has the same name: never point it back at this dev copy
        try {if (fs.existsSync(lnk) && path.resolve(shell.readShortcutLink(lnk).target) !== path.resolve(process.execPath)) continue;} catch (e) {continue;}
        // "replace" keeps an existing shortcut up to date (icon, app id) without moving it
        try {shell.writeShortcutLink(lnk, fs.existsSync(lnk) ? "replace" : "create", opts);} catch (e) { }
    }
    // A stray "Electron" shortcut with our app id makes Windows show the atom icon on the taskbar instead of ours.
    const stray = path.join(app.getPath("appData"), "Microsoft", "Windows", "Start Menu", "Programs", "Electron.lnk");
    try {if (shell.readShortcutLink(stray).appUserModelId === APP_ID) fs.unlinkSync(stray);} catch (e) { }
}

// ---------- Scrin.io ----------
let chain = Promise.resolve(); // one PowerShell call at a time, so quick clicks can't race
let busy = 0;                  // PowerShell calls in progress (we're pressing Scrin.io's buttons)
function scrin(action, task) {
    if (!["state", "start", "stop", "task"].includes(action)) return Promise.resolve({result: "error"});
    busy++;
    // ELECTRON_RUN_AS_NODE would make Scrin.io (also Electron) start as plain Node and exit
    const env = {...process.env, SCRIN_TASK: String(task || "").slice(0, 200)};
    delete env.ELECTRON_RUN_AS_NODE;
    const run = () => new Promise(res => execFile("powershell", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", CONTROL, action],
        {timeout: 60000, windowsHide: true, env}, // long timeout: may need to launch Scrin.io first
        (err, out) => {try {res(JSON.parse(String(out).trim().split("\n").pop()));} catch (e) {res({result: "error"});} }));
    const p = chain.then(run, run).finally(() => {busy--;}); chain = p;
    if (action !== "state") p.then(() => setTimeout(sync, 3000));
    return p;
}
// Scrin.io hours + tasks, read from its log files; history kept in this user's profile folder.
const {syncOnce} = require(path.join(ROOT, "tools", "scrin-sync.js"));
const SCRIN_DIR = path.join(process.env.APPDATA || "", "Scrinio");
let scrinData = {installed: false};
function sync() {
    let d = null;
    try {d = syncOnce(app.getPath("userData"));} catch (e) { }
    scrinData = d ? {installed: true, ...d} : {installed: fs.existsSync(SCRIN_DIR)};
    if (win) win.webContents.send("scrinData", scrinData);
}

// Watch Scrin.io's log for "Firing StateChanged 1 2" (started) / "2 1" (stopped) and tell the page
// Scrin.io's state once it has settled. The page compares it with what the timer wants, so our own
// button presses (which end in the wanted state) never trigger anything, and a stop you make by hand
// is noticed however soon after starting. Polls the file size: cheap, and works when Scrin.io
// rotates its log (the file gets smaller, so we read from the top again).
const SCRIN_LOG = path.join(process.env.APPDATA || "", "Scrinio", "logs", "main.log");
let logPos = -1, scrinTracking = null, scrinNote = null, settleT = null;
function watchScrin() {
    let size; try {size = fs.statSync(SCRIN_LOG).size;} catch (e) {return;}
    if (logPos < 0 || size < logPos) {logPos = logPos < 0 ? size : 0; if (logPos === size) return;} // first look: skip history
    if (size === logPos) return;
    const fd = fs.openSync(SCRIN_LOG, "r"), buf = Buffer.alloc(Math.min(size - logPos, 1 << 20));
    fs.readSync(fd, buf, 0, buf.length, logPos); fs.closeSync(fd);
    // only whole lines: a line Scrin.io is still writing is read next time (else it could be cut in half and missed)
    let end = buf.lastIndexOf(10); if (end < 0) return;
    let text = buf.toString("utf8", 0, end + 1);
    // a "Starting activity: { … }" block not finished yet: leave it for next time, so its task isn't missed
    const open = text.lastIndexOf("Starting activity:");
    if (open >= 0 && !/\n\}/.test(text.slice(open))) {
        const lineStart = text.lastIndexOf("\n", open) + 1;
        if (lineStart === 0) return; // nothing complete before it: wait
        text = text.slice(0, lineStart); end = Buffer.byteLength(text) - 1;
    }
    logPos += end + 1;
    const found = scrinStateIn(text), note = scrinNoteIn(text);
    if (found === null && note === null) return;
    if (found !== null) scrinTracking = found;
    if (note !== null) scrinNote = note;
    clearTimeout(settleT); settleT = setTimeout(reportScrin, 1500);
}
// Task of the last "Starting activity: { … note: '…' … }" block (Scrin.io starts a new activity when you
// press Start or switch task while tracking), or null.
function scrinNoteIn(text) {
    let note = null;
    for (const b of text.matchAll(/Starting activity:\s*\{[^}]*\}/g)) {
        const m = /note: (?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)")/.exec(b[0]);
        if (m) note = (m[1] !== undefined ? m[1] : m[2]).replace(/\\(.)/g, "$1");
    }
    return note;
}
// Last "Firing StateChanged a b" in a piece of log: true = tracking, false = stopped, null = none.
function scrinStateIn(text) {
    let found = null;
    for (const m of text.matchAll(/Firing StateChanged (\d) (\d)/g)) found = m[2] === "2";
    return found;
}
// Report once Scrin.io has been quiet for 1.5 s and we're not in the middle of pressing its buttons.
function reportScrin() {
    if (busy) {settleT = setTimeout(reportScrin, 1000); return;}
    if (win && scrinNote !== null) {win.webContents.send("scrinTask", scrinNote); scrinNote = null; setTimeout(sync, 2000);} // + refresh task list
    if (win && scrinTracking !== null) win.webContents.send("scrinState", scrinTracking);
}

app.on("second-instance", () => show());
app.on("before-quit", () => {quitting = true; if (skin && !skin.isDestroyed()) skin.destroy();});
app.whenReady().then(() => {
    ensureShortcuts(); // before the window: Windows takes the taskbar icon from the matching shortcut
    createWindow();
    tray = new Tray(nativeImage.createFromPath(ICON).resize({width: 16, height: 16}));
    tray.on("click", toggle);
    updateTray();
    globalShortcut.register(SHORTCUT, toggle);
    sync(); setInterval(sync, 60000);
    setInterval(() => {try {watchScrin();} catch (e) { } }, 1000);

    ipcMain.handle("scrin", (e, action, task) => scrin(action, task));
    ipcMain.handle("scrinData", () => scrinData);
    // "mini" from the full window = back to floating the way it was (docked or not)
    ipcMain.on("mode", (e, mode) => {if (mode === "mini" || mode === "full") applyMode(mode === "mini" && prefs.mode === "full" ? floatMode() : mode);});
    ipcMain.on("busy", (e, on) => {pageBusy = !!on;});
    ipcMain.on("tabInfo", (e, count, dot) => {
        skinInfo = {count: String(count).slice(0, 12), dot: String(dot).slice(0, 8)};
        if (skin && !skin.isDestroyed() && skin.isVisible()) skin.webContents.send("skin", {side: previewSide || (prefs.tab || {}).side || "right", ...skinInfo});
    });
    for (const ev of ["hide", "show", "minimize", "restore"]) win.on(ev, () => syncShape());
    for (const ev of ["show", "restore", "blur"]) win.on(ev, keepOnTop);
    ipcMain.on("peekNow", () => {if (prefs.mode === "tab" && !peeking) peek(true);}); // clicked the tab: open it like hovering
    setInterval(watchHover, 80);
    ipcMain.on("hide", () => win.hide());
    ipcMain.on("minimize", () => win.minimize());
    // floating bar dragged by the page: move from where the drag started (after the bar shrank back)
    let dragFrom = null, lastBar = null;
    let dragDist = 0;
    ipcMain.on("dragStart", () => {
        const b = win.getBounds(), s = expectedSize() || b; // measure from the size it should be, not a rescaled one
        dragFrom = {x: b.x, y: b.y, width: s.width, height: s.height}; lastBar = dragFrom; dragging = true; dragDist = 0;
    });
    ipcMain.on("dragMove", (e, dx, dy) => {
        if (!dragFrom) return;
        dx = Math.round(Number(dx) || 0); dy = Math.round(Number(dy) || 0);
        dragDist = Math.max(dragDist, Math.abs(dx) + Math.abs(dy));
        if (dragDist < 4) return; // a click, not a drag (yet)
        if (prefs.mode !== "tab" || peeking) {
            const bar = {x: dragFrom.x + dx, y: dragFrom.y + dy, width: dragFrom.width, height: dragFrom.height};
            if (prefs.mode === "mini" || peeking) {lastBar = bar; previewTab(touchedEdge(bar), bar);}
            else placeAt(bar);
            return;
        }
        // the tab: drag along its edge to slide it; pull it ~40 px away from the edge to undock it
        const side = (prefs.tab || {}).side, a = screen.getDisplayMatching(dragFrom).workArea;
        const away = side === "left" ? dx : side === "right" ? -dx : dy;
        if (away > 40) { // undock: becomes the floating bar, centred under the mouse, and keeps following it
            const p = screen.getCursorScreenPoint(), {width: w, height: h} = SIZE.mini;
            const bar = {x: Math.round(p.x - w / 2), y: Math.round(p.y - h / 2), width: w, height: h};
            dragFrom = {x: bar.x - dx, y: bar.y - dy, width: w, height: h}; lastBar = bar;
            prefs.mode = "mini"; prefs.mini = bar; savePrefs();
            win.setMinimumSize(...MIN.tab); win.webContents.send("mode", "mini", side, false); placeAt(bar); syncShape(); updateTray();
            return;
        }
        const {width: w, height: h} = SIZE.tab;
        if (side === "left" || side === "right") placeAt({x: dragFrom.x, y: clamp(dragFrom.y + dy, a.y, a.y + a.height - h), width: w, height: h});
        else placeAt({x: clamp(dragFrom.x + dx, a.x, a.x + a.width - w), y: dragFrom.y, width: w, height: h});
    });
    ipcMain.on("dragEnd", () => {
        dragFrom = null; dragging = false;
        if (dragDist < 4) return; // it was a click: nothing moves, docked stays docked
        const side = previewSide;
        if (side && (prefs.mode === "mini" || peeking)) { // let go while it looked like a tab: dock there
            previewSide = null; win.webContents.send("preview", null); // applyMode("tab") below shapes it
            shrink(); peeking = false;
            prefs.mini = lastBar; prefs.tab = tabFor(side, lastBar);
            applyMode("tab");
            return;
        }
        if (peeking) {peeking = false; prefs.mini = win.getBounds(); prefs.mode = "mini"; savePrefs(); applyMode("mini", false); return;} // dragged off the edge: normal bar
        const b = win.getBounds();
        if (prefs.mode === "mini" && !collapsed) prefs.mini = {...b, ...SIZE.mini};
        if (prefs.mode === "tab") prefs.tab = {...prefs.tab, x: b.x, y: b.y};
        savePrefs(); keepSize();
    });
    // "auto" = follow Windows; forcing light/dark also flips native bits (form controls, scrollbars)
    ipcMain.on("theme", (e, t) => {nativeTheme.themeSource = t === "light" || t === "dark" ? t : "system";});
    ipcMain.on("taskbar", (e, kind, frac, color) => setTaskbar(String(kind), Number(frac) || 0, String(color || "")));
    ipcMain.handle("dropdown", (e, h) => dropdown(Number(h) || 0));
    ipcMain.on("quit", () => {quitting = true; app.quit();}); // timer state is already saved; reopening resumes it
    ipcMain.on("status", (e, text) => {text = String(text).slice(0, 120); if (text !== status) {status = text; tray.setToolTip("Work Hours\n" + status);} });
});
app.on("will-quit", () => globalShortcut.unregisterAll());
