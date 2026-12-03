import type { InvoiceRead } from "./invoice.js";
import type { Settings, Store } from "./schema.js";

export type Result<T = object> = ({ ok: true } & T) | { ok: false; error: string };

/** What the preload script gives the page as window.api. */
export interface Api {
  load(): Promise<Result<{ store: Store; warning?: string; dataDir: string }>>;
  /** merged: the saved data when records added from outside were kept; show it instead. */
  save(store: Store): Promise<Result<{ warning?: string; merged?: Store }>>;
  saveCsv(year: string, text: string): Promise<Result<{ canceled?: boolean; path?: string }>>;
  exportJson(store: Store): Promise<Result<{ canceled?: boolean; path?: string }>>;
  importJson(): Promise<Result<{ canceled?: boolean; store?: Store; path?: string }>>;
  chooseFolder(): Promise<string | null>;
  showDataFolder(): Promise<void>;
  openLink(url: string): Promise<boolean>;
  setTheme(theme: Settings["theme"]): Promise<void>;
  /** The data file as changed outside the app (by the Claude connection), or null if unchanged. */
  checkExternal(): Promise<Store | null>;
  /** Invoice PDFs: read them, then keep a copy of the ones saved as money entries. */
  readInvoices(files: { name: string; data: Uint8Array }[]): Promise<InvoiceRead[]>;
  /** A PDF copied in Windows Explorer, for when the paste event carries no file. */
  clipboardInvoices(): Promise<InvoiceRead[]>;
  chooseInvoices(): Promise<InvoiceRead[]>;
  forgetInvoice(token: string): Promise<void>;
  keepReceipt(token: string, date: string, who: string): Promise<Result<{ path: string; warning?: string }>>;
  openReceipt(file: string): Promise<boolean>;
  chooseClientFolder(): Promise<string | null>;
  openClientFolder(dir: string): Promise<boolean>;
  /** Called when a newer build of the app is ready in the project folder (running from source). */
  onUpdateReady(fn: () => void): void;
  restart(): Promise<void>;
}
