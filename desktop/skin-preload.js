// The tab overlay only receives what to show (countdown, status dot, which edge).
const {contextBridge, ipcRenderer} = require("electron");
contextBridge.exposeInMainWorld("skin", {on: cb => ipcRenderer.on("skin", (e, s) => cb(s))});
