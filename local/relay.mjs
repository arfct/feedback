#!/usr/bin/env node
// The local relay's command line: docs/protocols/local-agent.md.
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { call, findRelay, readToken, runShim } from "./lib/client.mjs";
import { homePath, openTokens, PORT } from "./lib/files.mjs";
import { portHolders } from "./lib/projects.mjs";

const USAGE = `Usage: npm run relay:local -- [command]

  start [--port <n>]        Start the relay (the default)
  add <folder>              Register a project
  remove <id>               Remove a project
  approve <code>            Let a browser extension that shows this code connect
  tokens                    List paired clients
  revoke <id>               Remove a paired client
  mcp                       The stdio MCP server for an agent
  pending --project <dir>   Print one line for each waiting report`;

const home = homePath();
// npm runs a script in the repo's folder and says here where the person was.
const here = process.env.npm_lifecycle_event === "relay:local" ? process.env.INIT_CWD : process.cwd();

async function start(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("--port is 1 to 65535.");
  if (!existsSync(new URL("../src/generated/local.mjs", import.meta.url))) throw new Error("Run npm run build first, or start with npm run relay:local.");
  const { openHome } = await import("./lib/files.mjs");
  const { startRelay } = await import("./lib/server.mjs");
  openHome(home);
  const lock = path.join(home, "relay.lock");
  const take = () => writeFileSync(lock, `${process.pid}\n`, { mode: 0o600, flag: "wx" });
  try { take(); } catch (e) {
    if (e.code !== "EEXIST") throw e;
    const running = await Promise.resolve().then(() => findRelay(home, readToken(home, "c"))).catch(() => null);
    if (running) return console.log(`The local relay already runs at ${running}`);
    rmSync(lock); // Left by a relay that stopped without cleaning up.
    take();
  }
  const release = () => { if (existsSync(lock) && readFileSync(lock, "utf8").trim() === String(process.pid)) rmSync(lock); };
  let relay;
  try { relay = await startRelay({ home, port }); } catch (e) {
    release();
    if (e.code !== "EADDRINUSE") throw e;
    const [holder] = await portHolders(port);
    throw new Error(`Port ${port} is taken${holder ? ` by pid ${holder.pid} (${holder.command})` : ""}. Stop that process, or choose a port with --port.`);
  }
  console.log(`Revision local relay at ${relay.url}\nFiles: ${home}`);
  if (port !== PORT) console.log(`The extension needs port ${port} in its options.`);
  const stop = async () => {
    await relay.close();
    rmSync(path.join(home, "relay.json"), { force: true });
    release();
    process.exit(0);
  };
  process.on("SIGINT", stop).on("SIGTERM", stop);
}

async function main() {
  const { values, positionals: [command = "start", value] } = parseArgs({ allowPositionals: true, options: { port: { type: "string" }, project: { type: "string" }, help: { type: "boolean", short: "h" } } });
  const needs = (what) => { if (!value) throw new Error(`${command} needs ${what}.`); return value; };
  if (values.help) return console.log(USAGE);
  switch (command) {
    case "start": return start(Number(values.port ?? PORT));
    case "add": {
      const { project } = await call(home, "c", "POST", "/local/v1/projects", { root: path.resolve(here, needs("a folder")) });
      return console.log(`${project.id}  ${project.root}`);
    }
    case "remove":
      await call(home, "c", "DELETE", `/local/v1/projects/${encodeURIComponent(needs("a project id"))}`);
      return console.log(`Removed ${value}. Its reports stay until they expire.`);
    case "approve": {
      const { client, origin } = await call(home, "c", "POST", "/local/v1/pairings/approve", { code: needs("the code") });
      return console.log(`${client} (${origin}) may now connect.`);
    }
    case "tokens": {
      const paired = existsSync(home) ? openTokens(home).paired() : [];
      return console.log(paired.map((t) => `${t.id}  ${t.name}  ${t.origin}  ${t.pairedAt}`).join("\n") || "No paired clients.");
    }
    case "revoke":
      if (!existsSync(home) || !openTokens(home).revoke(needs("a token id"))) throw new Error("No paired client has this id.");
      return console.log(`Revoked ${value}.`);
    case "mcp": return runShim(home, here);
    case "pending": {
      // For an agent's hook: silent when there is nothing, or no relay.
      const root = path.resolve(here, values.project ?? ".");
      const { projects } = await call(home, "a", "GET", "/local/v1/projects").catch(() => ({ projects: [] }));
      const project = projects.find((p) => root === p.root || root.startsWith(p.root + path.sep));
      if (!project) return;
      const { reports } = await call(home, "a", "GET", `/v2/reports?product=${project.id}&status=new`);
      for (const r of reports) console.log(`Revision report ${r.number} is waiting: ${r.id}`);
      return;
    }
    default: throw new Error(`No command ${command}.\n\n${USAGE}`);
  }
}

main().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
