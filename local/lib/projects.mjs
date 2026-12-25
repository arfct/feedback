// Projects: folders on this computer, what their checkout says, and which one a page or app belongs to.
import { execFile } from "node:child_process";
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import path from "node:path";
import { isLoopbackOrigin } from "../../scripts/loopback-guard.mjs";
import { failure } from "./failure.mjs";
import { readJSON, writeJSON } from "./files.mjs";

const MAX = 200;
const read = (...at) => { try { return readFileSync(path.join(...at), "utf8").trim(); } catch { return ""; } };
const strings = (value) => (Array.isArray(value) ? value.filter((v) => typeof v === "string" && v.length <= 300).slice(0, 50) : []);
const origins = (value) => strings(value).filter((v) => isLoopbackOrigin(v, { names: true }));
const slug = (text) => text.toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^[-_]+/, "").slice(0, 64);

/** Runs a program without a shell. Empty when it fails: these are hints. */
const run = (file, ...args) => new Promise((resolve) => {
  execFile(file, args, { timeout: 5000 }, (_, stdout) => resolve(stdout ?? ""));
});
const lsof = async (...args) => (await run("/usr/sbin/lsof", "-nP", ...args)).split("\n").filter(Boolean);

/** The origin remote as owner/name, and the branch. Follows a worktree's .git file. */
export function readGit(root) {
  let dir = path.join(root, ".git");
  const link = /^gitdir: (.+)$/m.exec(read(dir))?.[1];
  if (link) dir = path.resolve(root, link);
  const common = path.resolve(dir, read(dir, "commondir") || ".");
  const remote = /^\[remote "origin"\]\s*$([^[]*)/m.exec(read(common, "config"))?.[1] ?? "";
  const url = /^\s*url\s*=\s*(.+?)\s*$/m.exec(remote)?.[1] ?? "";
  return {
    repo: /[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/.exec(url)?.[1],
    branch: /^ref: refs\/heads\/(.+)$/.exec(read(dir, "HEAD"))?.[1],
  };
}

/** .revision/project.json. Only the keys the protocol names, and only loopback origins. */
function readConfig(root) {
  let config;
  try { config = JSON.parse(read(root, ".revision", "project.json")); } catch { /* none, or not JSON */ }
  return {
    product: typeof config?.product === "string" && /^[a-z0-9][a-z0-9_-]{0,63}$/.test(config.product) ? config.product : undefined,
    origins: origins(config?.origins), bundleIds: strings(config?.bundleIds), packages: strings(config?.packages),
  };
}

/** Who listens on a port where a loopback address reaches it. Other addresses are other servers. */
export const portHolders = async (port) => holdersIn(await lsof(`-iTCP:${port}`, "-sTCP:LISTEN", "-Fpcn"));

export function holdersIn(lines) {
  const holders = new Map();
  let pid, command;
  for (const line of lines) {
    const value = line.slice(1);
    if (line[0] === "p") pid = Number(value);
    else if (line[0] === "c") command = value;
    else if (line[0] === "n" && /^(127\.0\.0\.1|\[::1\]|\*):/.test(value) && !holders.has(pid)) holders.set(pid, { pid, command, address: value });
  }
  return [...holders.values()];
}

export function openProjects(file, listening) {
  let stored = readJSON(file, []);
  const save = () => writeJSON(file, stored);
  const present = () => stored.filter((p) => existsSync(p.root));

  function describe(p) {
    const config = readConfig(p.root);
    const { repo, branch } = readGit(p.root);
    const both = (key) => [...new Set([...config[key], ...p[key]])];
    return {
      id: p.id, root: p.root, repo, branch, product: config.product,
      origins: both("origins"), bundleIds: both("bundleIds"), packages: both("packages"),
      listening: listening(p.id), registeredAt: p.registeredAt,
    };
  }

  function idFor(root) {
    const folder = slug(path.basename(root)) || "project";
    const base = readConfig(root).product ?? (slug(readGit(root).repo?.split("/")[1] ?? "") || folder);
    const free = (id) => !stored.some((p) => p.id === id);
    if (free(base)) return base;
    const named = `${base.slice(0, 63 - Math.min(folder.length, 30))}-${folder.slice(0, 30)}`;
    let id = named;
    for (let n = 2; !free(id); n++) id = `${named.slice(0, 60)}-${n}`;
    return id;
  }

  function register(input) {
    let root;
    try {
      root = realpathSync(input.root);
      const { uid } = statSync(root);
      if (!path.isAbsolute(input.root) || !statSync(root).isDirectory() || uid !== process.getuid()) root = undefined;
    } catch { /* not there */ }
    if (!root) throw failure(400, "bad_project", "root must be the full path of a folder you own.");
    let project = stored.find((p) => p.root === root);
    const known = Boolean(project);
    if (!project) {
      stored = present(); // A folder that is gone gives up its place.
      if (stored.length >= MAX) throw failure(400, "bad_project", `At most ${MAX} projects. Remove one first.`);
      project = { id: idFor(root), root, origins: [], bundleIds: [], packages: [], registeredAt: new Date().toISOString() };
      stored.push(project);
    }
    if (input.origins) project.origins = origins(input.origins);
    if (input.bundleIds) project.bundleIds = strings(input.bundleIds);
    if (input.packages) project.packages = strings(input.packages);
    save();
    return { known, project: describe(project) };
  }

  /** The nearest registered folder around a path, else the nearest with a .git entry. */
  function around(place) {
    const parents = [];
    try { place = realpathSync(place); } catch { return; }
    for (let at = place; at !== path.dirname(at); at = path.dirname(at)) parents.push(at);
    return parents.find((at) => stored.some((p) => p.root === at)) ?? parents.find((at) => existsSync(path.join(at, ".git")));
  }

  /** The workspace a build came from, else the build's own place. */
  async function builtFrom(app) {
    for (let at = app; at !== path.dirname(at); at = path.dirname(at)) {
      if (!existsSync(path.join(at, "info.plist"))) continue;
      const workspace = (await run("/usr/bin/plutil", "-extract", "WorkspacePath", "raw", path.join(at, "info.plist"))).trim();
      if (path.isAbsolute(workspace) && existsSync(workspace)) return workspace;
    }
    return app;
  }

  /** Candidates with their evidence, strongest first. Writes nothing. */
  async function resolve({ origin, bundleId, package: name, path: app, product, repo }) {
    const found = new Map();
    const add = (root, signal, detail) => {
      if (!root) return;
      if (!found.has(root)) found.set(root, []);
      found.get(root).push({ signal, detail });
    };
    if (origin && isLoopbackOrigin(origin, { names: true })) {
      const url = new URL(origin);
      for (const { pid, command, address } of await portHolders(url.port || (url.protocol === "https:" ? 443 : 80))) {
        const folder = (await lsof("-a", "-p", String(pid), "-d", "cwd", "-Fn")).find((line) => line[0] === "n")?.slice(1);
        if (folder) add(around(folder), "port", `pid ${pid} (${command}) listens on ${address}, working folder ${folder}`);
      }
    }
    if (app && path.isAbsolute(app)) {
      const place = await builtFrom(app);
      add(around(place), "build-path", `built from ${place}`);
    }
    const projects = present().map(describe);
    const listed = (key, value, signal) => {
      for (const p of value ? projects : []) {
        if (p[key].includes(value)) add(p.root, signal, `${readConfig(p.root)[key].includes(value) ? ".revision/project.json" : "the registration"} lists ${value}`);
      }
    };
    listed("origins", origin, "origin");
    listed("bundleIds", bundleId, "bundle");
    listed("packages", name, "package");
    for (const p of projects) {
      if (repo && p.repo?.toLowerCase() === repo.toLowerCase()) add(p.root, "repo", `the git remote is ${p.repo}`);
      if (product && p.product === product) add(p.root, "product", `.revision/project.json names ${product}`);
    }
    const order = ["port", "build-path", "origin", "bundle", "package", "repo", "product"];
    const rank = ([, evidence]) => Math.min(...evidence.map((e) => order.indexOf(e.signal)));
    return [...found].sort((a, b) => rank(a) - rank(b)).map(([root, evidence]) => {
      const project = projects.find((p) => p.root === root);
      return { ...summary(project ?? { id: idFor(root), root, repo: readGit(root).repo, listening: 0 }), registered: Boolean(project), evidence };
    });
  }

  /** The hosted relay's shape. `product` is the name a report to this folder carries. */
  const summary = (p) => ({ product: p.id, repo: p.repo, canPush: true, destinations: ["agent"], root: p.root, registered: true, listening: p.listening });

  return {
    register, resolve,
    list: () => present().map(describe),
    summaries: () => present().map(describe).map(summary),
    get: (id) => present().find((p) => p.id === id),
    /** The next report number. Kept with the project, so a deleted report's number is not used again. */
    number(id, used) {
      const project = stored.find((p) => p.id === id);
      project.last = Math.max(project.last ?? 0, used) + 1;
      save();
      return project.last;
    },
    remove(id) {
      const rest = stored.filter((p) => p.id !== id);
      if (rest.length === stored.length) return false;
      stored = rest;
      save();
      return true;
    },
  };
}
