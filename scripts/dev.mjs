// npm run dev: compile the Electron side, start Vite, then start Electron pointed at it.
import { spawn, execSync } from "node:child_process";
import { createServer } from "vite";
import electron from "electron";

execSync("npx tsc -p tsconfig.node.json", { stdio: "inherit" });
const server = await createServer();
await server.listen();
const url = server.resolvedUrls.local[0];
const child = spawn(electron, ["."], { stdio: "inherit", env: { ...process.env, VITE_DEV_SERVER_URL: url } });
child.on("close", async (code) => { await server.close(); process.exit(code ?? 0); });
