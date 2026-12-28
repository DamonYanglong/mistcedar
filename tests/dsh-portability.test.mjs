import { it, expect } from "vitest";
import { execFile } from "node:child_process";
import { cp, mkdir, mkdtemp, readFile, readdir, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import yaml from "js-yaml";

const exec = promisify(execFile);
const root = fileURLToPath(new URL("../", import.meta.url));
const dshEngineRange = ">=0.3.0-rc.4";
const dshHostVersion = "0.4.0-rc.1";
const name = "dsh-mistcedar";
const read = file => readFile(file, "utf8");

// 只继承查找可执行文件所需的环境。尤其不能继承 MEMORY_DIR、NODE_PATH 或 npm 凭据。
function isolated(home) {
  const { PATH, SystemRoot, ComSpec, PATHEXT } = process.env;
  return {
    PATH, SystemRoot, ComSpec, PATHEXT, HOME: home, USERPROFILE: home,
    DSH_HOME: join(home, ".dsh"), APPDATA: home, LOCALAPPDATA: home,
    TEMP: home, TMP: home, TMPDIR: home, GIT_ALLOW_PROTOCOL: "file",
    npm_config_cache: join(home, "cache"), npm_config_userconfig: join(home, ".npmrc"),
    npm_config_globalconfig: join(home, "global.npmrc"),
  };
}

function npm(cwd, home, ...args) {
  // Windows 的 npm.cmd 需要 shell，直接运行 npm CLI 避免路径空格和引号问题。
  const cli = process.env.npm_execpath?.endsWith("npm-cli.js") ? process.env.npm_execpath :
    process.platform === "win32" ? join(dirname(process.execPath), "node_modules/npm/bin/npm-cli.js") : null;
  const flags = ["--offline", "--ignore-scripts", "--no-audit", "--no-fund"];
  return exec(cli ? process.execPath : "npm", [...(cli ? [cli] : []), ...args, ...flags],
    { cwd, env: isolated(home), windowsHide: true });
}

async function build(home) {
  // 只在构建期使用项目依赖。独立的临时输出不要求先运行 build，也不会覆盖已有发行包。
  const stage = await mkdtemp(join(root, "node_modules", ".mistcedar-build-"));
  try {
    for (const path of ["plugins/dsh", "src", "LICENSE", "package.json"]) {
      await cp(join(root, path), join(stage, path), { recursive: true });
    }
    await exec(process.execPath, ["plugins/dsh/build.mjs"], { cwd: stage, env: isolated(home) });
    await npm(stage, home, "pack", "./dist/" + name, "--pack-destination", home);
    const manifest = JSON.parse(await read(join(stage, "plugins/dsh/package.json")));
    return join(home, name + "-" + manifest.version + ".tgz");
  } finally {
    await rm(stage, { recursive: true, force: true });
  }
}

// 新进程通过已安装包名加载真实产物。只模拟 DSH 提供的宿主接口，不加载仓库源码。
const probe = String.raw`
  import assert from "node:assert/strict";
  import { homedir } from "node:os";
  import { existsSync } from "node:fs";
  import { join } from "node:path";
  assert.equal(homedir(), process.env.HOME);
  const dir = join(homedir(), "ai-memory", "memory");
  const mode = process.argv[2];
  const host = await import("dsh-mistcedar");
  assert.equal(host.name, "ai-memory-engine");
  const events = new Map(), tools = new Map(), warnings = [];
  let route, client;
  host.apply({
    logger: { warn: text => warnings.push(text) },
    systemPrompt: { section() {} },
    on: (name, fn) => events.set(name, fn),
    tools: { register: tool => tools.set(tool.name, tool.execute) },
    inject: (_, fn) => fn({ connection: { fetch: { register: value => route = value } } }),
  });
  globalThis.window = { __ModuleLoader__: { load: value => client = value } };
  await import("dsh-mistcedar/client");
  assert.equal(client.id, "dsh-mistcedar");
  const slots = [];
  client.factory(id => { assert.equal(id, "react"); return {}; }).apply({
    slots: { inject: (_, fn) => fn(), register: item => slots.push(item.name) },
  });
  assert.ok(slots.includes("settings.section"));
  assert.equal(route.path, "/api/ame/memories");
  const list = async () => (await route.fetch(new Request("http://localhost" + route.path))).json();
  assert.equal((await list()).total, mode === "recall" ? 1 : 0);
  if (mode !== "recall") assert.ok(!existsSync(dir));
  const signal = new AbortController().signal;
  const agent = { session: { header: { id: mode, cwd: process.cwd() } } };
  const summary = "我偏好把雾杉笺的落款统一写成松风八号";
  const text = mode === "save" ? summary : "雾杉笺的落款是什么？";
  const messages = [{ id: "m", source: { kind: "user" }, content: [{ type: "text", text }] }];
  const decision = await events.get("agent/pre-step")({ agent, messages, turn: 1, signal },
    async () => ({ kind: "enter", messages }));
  const call = async (tool, args) => JSON.parse(await tools.get(tool)(args, { agent, signal }));
  if (mode === "save") {
    const saved = await call("ame_save", { candidate: 1, keywords: ["雾杉笺"] });
    assert.equal(saved.status, "success");
    assert.ok(existsSync(join(dir, saved.filePath)));
  } else {
    assert.equal(JSON.stringify(decision.messages).includes(summary), mode === "recall");
    if (mode === "recall") {
      const { results } = await list();
      assert.equal(results[0].summary, summary);
      assert.ok((await call("ame_read", { filePath: results[0].filePath })).markdown.includes(summary));
    }
  }
  await events.get("agent/turn-stopping")({ agent, signal });
  assert.deepEqual(warnings, []);
  if (mode === "empty") assert.ok(!existsSync(dir));
`;

async function install(home, archive) {
  const app = join(home, ".dsh");
  await mkdir(app, { recursive: true });
  await writeFile(join(app, "package.json"), '{"private":true}');
  await npm(app, home, "install", archive);
  const modules = join(app, "node_modules");
  const plugin = join(modules, name);
  const manifest = JSON.parse(await read(join(plugin, "package.json")));
  expect(manifest.engines.dsh).toBe(dshEngineRange);
  expect(manifest.peerDependencies["@deepseek-ai/dsh-llm"]).toBe(dshEngineRange);
  const patch = yaml.load(await read(join(plugin, manifest.dsh.bundle.patch)));
  expect(patch[0].insert[0]).toMatchObject({ name, id: "ai-memory-engine" });
  expect((await readdir(modules)).filter(path => !path.startsWith("."))).toEqual([name]);
  const peer = join(modules, "@deepseek-ai/dsh-llm");
  await mkdir(peer, { recursive: true });
  await writeFile(join(peer, "package.json"), JSON.stringify({
    name: "@deepseek-ai/dsh-llm", version: dshHostVersion, type: "module", exports: "./index.js",
  }));
  await writeFile(join(peer, "index.js"), "export const createUserMessage = message => message;");
  const script = join(app, "probe.mjs");
  await writeFile(script, probe);
  return async mode => {
    const cwd = join(home, "工作区 " + mode);
    await mkdir(cwd);
    const permissions = process.allowedNodeEnvironmentFlags.has("--permission")
      ? ["--permission", "--allow-fs-read=" + home, "--allow-fs-write=" + home] : [];
    await exec(process.execPath, [...permissions, "--no-global-search-paths", script, mode],
      { cwd, env: isolated(home), windowsHide: true });
    expect(await readdir(cwd)).toEqual([]);
  };
}

it("发行包离线安装后可在新用户目录独立启动，重启和仅迁移记忆库后均可召回", async () => {
  const temp = await mkdtemp(join(await realpath(tmpdir()), "mistcedar-portability-"));
  try {
    const archive = await build(temp);
    const a = join(temp, "用户 A"), b = join(temp, "用户 B");
    const first = await install(a, archive);
    await first("save");
    const original = join(a, "ai-memory/memory");
    const registry = ".meta/registry.yaml";
    const snapshot = await read(join(original, registry));
    await first("recall");
    const second = await install(b, archive);
    await second("empty");
    const copy = join(b, "ai-memory/memory");
    await cp(original, copy, { recursive: true });
    await second("recall");
    for (const dir of [original, copy]) expect(await read(join(dir, registry))).toBe(snapshot);
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
}, 60000);
