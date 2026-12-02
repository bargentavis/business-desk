// npm run claude:setup — adds Business Desk to the Claude desktop app's config (claude_desktop_config.json).
// Keeps every other setting, backs the old file up first, and prints what it did. Restart Claude afterwards.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const server = path.join(root, "dist-electron", "mcp", "server.js");
if (!fs.existsSync(server)) { console.error("Build first: npm run compile"); process.exit(1); }

// The Microsoft Store version of Claude keeps its settings in its own package folder.
const local = process.env.LOCALAPPDATA ?? "", roaming = process.env.APPDATA ?? "";
const packages = path.join(local, "Packages");
const store = fs.existsSync(packages) ? fs.readdirSync(packages).filter((d) => /^Claude_/.test(d)).map((d) => path.join(packages, d, "LocalCache", "Roaming", "Claude")) : [];
const dirs = [...store, path.join(roaming, "Claude")].filter((d) => fs.existsSync(d));
if (!dirs.length) { console.error("Could not find the Claude desktop app's settings folder. Is Claude installed?"); process.exit(1); }

for (const dir of dirs) {
  const file = path.join(dir, "claude_desktop_config.json");
  let config = {};
  if (fs.existsSync(file)) {
    const text = fs.readFileSync(file, "utf8");
    try { config = JSON.parse(text); } catch { console.error(`${file} is not valid JSON; left it alone.`); continue; }
    fs.writeFileSync(file + ".before-business-desk", text);
  }
  config.mcpServers = { ...(config.mcpServers ?? {}), "business-desk": { command: process.execPath, args: [server] } };
  fs.writeFileSync(file, JSON.stringify(config, null, 2));
  console.log(`Added Business Desk to ${file}`);
}
console.log("Quit Claude completely (also from the tray icon) and open it again.");
