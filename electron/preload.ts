// Runs sandboxed: only "electron" may be required here, so the API shape is typed but not imported.
import { contextBridge, ipcRenderer } from "electron";
import type { Api } from "../src/shared/api.js";

const api: Api = {
  load: () => ipcRenderer.invoke("db:load"),
  save: (store) => ipcRenderer.invoke("db:save", store),
  saveCsv: (year, text) => ipcRenderer.invoke("csv:save", year, text),
  exportJson: (store) => ipcRenderer.invoke("json:export", store),
  importJson: () => ipcRenderer.invoke("json:import"),
  chooseFolder: () => ipcRenderer.invoke("folder:choose"),
  showDataFolder: () => ipcRenderer.invoke("folder:show"),
  openLink: (url) => ipcRenderer.invoke("link:open", url),
  setTheme: (theme) => ipcRenderer.invoke("theme:set", theme),
  checkExternal: () => ipcRenderer.invoke("db:check"),
  readInvoices: (files) => ipcRenderer.invoke("invoice:read", files),
  clipboardInvoices: () => ipcRenderer.invoke("invoice:clipboard"),
  chooseInvoices: () => ipcRenderer.invoke("invoice:choose"),
  forgetInvoice: (token) => ipcRenderer.invoke("invoice:forget", token),
  keepReceipt: (token, date, who) => ipcRenderer.invoke("receipt:keep", token, date, who),
  openReceipt: (file) => ipcRenderer.invoke("receipt:open", file),
  chooseClientFolder: () => ipcRenderer.invoke("client-folder:choose"),
  openClientFolder: (dir) => ipcRenderer.invoke("client-folder:open", dir),
  onUpdateReady: (fn) => { ipcRenderer.on("update:ready", () => fn()); },
  restart: () => ipcRenderer.invoke("app:restart")
};

contextBridge.exposeInMainWorld("api", api);
