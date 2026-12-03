# Business Desk

An offline desktop app for running a one-person business: customers, orders, money, equipment, websites and domains in one place.
I built it for my own work (websites, photo and drone jobs, Roblox commissions), and it's what I use day to day.

Electron + Vite + TypeScript, no UI framework, no network access. Tested with Vitest (unit) and Playwright (end-to-end on the real app).

![Overview](docs/overview.png)

## What it does

- **Overview**: income, expenses and result for the year, progress toward the Norwegian 50 000 kr VAT limit, what needs attention next, and which details are missing.
- **Nine sections** (Inbox, Customers, Orders, Mails, Reviews, Money, Equipment, Sites, Domains). Each has a list, a detail panel, and add/edit/delete with Undo.
- **Invoice PDF import**: paste, drop or copy a PDF from Explorer. It reads the date, amount, VAT, seller/buyer and invoice number, guesses a category, keeps the PDF as a receipt and spots duplicates.
- **Customer pages**: click a customer to see what isn't done yet (open to-dos, unpaid orders, sites not live, mails waiting for a follow-up, domains not set up), missing details, what's done, money in and out, a linked folder on this PC and a dated log. The Customers list shows "X of Y done".
- **Updates without reinstalling**: run it straight from the project folder; after `npm run build:app` the open app offers a Restart.
- **Claude connection**: a small local MCP server lets the Claude desktop app read the tracker and add to-dos. The open app merges those to-dos in without losing either side's changes.
- **Safe data**: atomic writes, daily backups (newest 14 kept), recovery from a broken data file, JSON export and import, CSV export for accounting.
- Keyboard first (`N` new, `Esc` close, `Ctrl+K` search everything), light and dark theme, and no sideways scrolling down to 420 px wide.

| Customer with linked records | Invoice PDF import |
|---|---|
| ![Customers](docs/customers.png) | ![Invoice import](docs/invoice.png) |

All names in the screenshots and in `seed.json` are made up.

## Run it

```
npm install
npm run dev
```

| Command | What it does |
|---|---|
| `npm run dev` | Start the app with live reload |
| `npm run build` | Make the Windows installer and portable `.exe` in `release/` |
| `npm test` | Unit tests: money totals, 12-month sales, urgency sort, CSV, import, data file, invoice reading, Claude tools |
| `npm run e2e` | Drive the real app through every section with a throwaway data folder (screenshots in `e2e/shots/`) |
| `npm run typecheck` | TypeScript check |

To use it day to day without an installer, point a shortcut at `node_modules\electron\dist\electron.exe "<this folder>"`. After a change, run `npm run build:app` and the open app shows **Restart**; your data is not touched.

## Where the data is

- `%APPDATA%\Business Desk\data.json`, written atomically (temp file, then rename).
- `%APPDATA%\Business Desk\backups\data-YYYY-MM-DD.json`: one copy per day, newest 14 kept.
- Optional extra backup folder (Settings), for example inside OneDrive, with the same rotation.
- First launch imports `seed.json`. Settings has Export and Import (JSON).
- If `data.json` can't be read, it is kept as `data.broken-<time>.json` and the newest backup is loaded.
- Receipts from invoice import are saved in `receipts/<year>/` next to the data file.

## Layout

- `electron/main.ts`: the window, file dialogs, network block, and links (only `https://`, opened in your normal browser)
- `electron/store.ts`: data file, atomic write, daily backups, merging changes made from outside the app
- `electron/invoices.ts`: PDF text extraction (pdf.js), keeping receipts, finding duplicates
- `src/shared/schema.ts`: every section and field
- `src/shared/logic.ts`: formatting, totals, sorting, CSV, import checks (pure functions, tested)
- `src/shared/invoice.ts`: reads Norwegian and English invoice text into fields
- `src/renderer/`: the interface
- `mcp/server.ts`: the Claude connection

## Claude connection

`mcp/server.ts` is a small local server (no network, no extra packages) that lets the Claude desktop app work with the tracker:

| Tool | Does |
|---|---|
| `business_overview` | Money this year, VAT-limit progress, open inbox, dates coming up, customers and orders |
| `list_section` | All records in one section, optionally filtered |
| `search` | Search every section |
| `add_todo` | Add an item to the inbox (Claude asks you before using it) |

Set it up with `npm run claude:setup`, then quit and reopen Claude. If Business Desk is open, a to-do added by Claude shows up within a second, and the app's next save keeps it.

Everything Claude reads is sent to Anthropic, like anything else in a chat. That includes customer names, emails and phone numbers.

## License

MIT, see [LICENSE](LICENSE).
