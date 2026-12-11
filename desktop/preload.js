// The only doorway between the page and the desktop shell.
const {contextBridge, ipcRenderer} = require("electron");
contextBridge.exposeInMainWorld("desktop", {
    scrin: (action, task) => ipcRenderer.invoke("scrin", action, task),
    setMode: mode => ipcRenderer.send("mode", mode),
    hide: () => ipcRenderer.send("hide"),
    minimize: () => ipcRenderer.send("minimize"),
    dragStart: () => ipcRenderer.send("dragStart"),
    dragMove: (dx, dy) => ipcRenderer.send("dragMove", dx, dy),
    dragEnd: () => ipcRenderer.send("dragEnd"),
    setTheme: theme => ipcRenderer.send("theme", theme),
    taskbar: (kind, frac, color) => ipcRenderer.send("taskbar", kind, frac, color),
    dropdown: height => ipcRenderer.invoke("dropdown", height),
    quit: () => ipcRenderer.send("quit"),
    status: text => ipcRenderer.send("status", text),
    onMode: cb => ipcRenderer.on("mode", (e, mode, side, peek) => cb(mode, side, !!peek)),
    setBusy: busy => ipcRenderer.send("busy", !!busy),
    tabInfo: (count, dot) => ipcRenderer.send("tabInfo", count, dot),
    peekNow: () => ipcRenderer.send("peekNow"),
    onPreview: cb => ipcRenderer.on("preview", (e, side) => cb(side || null)),
    onQuitRequest: cb => ipcRenderer.on("quitRequest", () => cb()),
    onScrinState: cb => ipcRenderer.on("scrinState", (e, tracking) => cb(!!tracking)),
    onScrinTask: cb => ipcRenderer.on("scrinTask", (e, note) => cb(String(note || ""))),
    // Scrin.io's task list (read from its log files by the shell): now, and whenever it changes
    scrinData: () => ipcRenderer.invoke("scrinData"),
    onScrinData: cb => ipcRenderer.on("scrinData", (e, d) => cb(d))
});
