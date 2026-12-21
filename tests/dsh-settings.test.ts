import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { registerAgent } from "../plugins/dsh/agent.js";
import { librarySettings } from "../plugins/dsh/settings.js";
import { Storage } from "../src/core/storage/index.js";

let root: string, dir: string, profile: string;
const logger = { warn: vi.fn() };
const launch = () => librarySettings(profile, { memoryDir: join(root, "first") }, "test", logger);
let host: ReturnType<typeof launch>;
const signal = new AbortController().signal;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, encoding: "utf8", stdio: "pipe" }).trim();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mistcedar-profile-"));
  vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(root, "empty.gitconfig"));
  profile = join(root, "profile");
  dir = join(root, "中文 记忆");
  await mkdir(profile);
  host = launch();
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { force: true, recursive: true });
});

async function post(action: string, data = {}, overrides = {}) {
  const { token, revision } = await host.info();
  return host.handle(new Request("http://localhost/api/ame/settings", {
    method: "POST", headers: { "content-type": "application/json", "x-mistcedar-token": token, ...overrides },
    body: JSON.stringify({ action, revision, auto: false, ...data })
  }));
}

it("设置请求需要页面令牌、JSON、同站来源和最新版本。目录浏览无副作用", async () => {
  const { revision } = await host.info();
  for (const headers of [{ "x-mistcedar-token": "" }, { "content-type": "text/plain" }, { "sec-fetch-site": "cross-site" }]) {
    expect((await post("create", { directory: dir }, headers)).status).toBe(403);
  }
  expect((await (await post("folders", { directory: root })).json()).folders).toContain("profile");
  expect(existsSync(dir)).toBe(false);
  for (const path of ["relative-path", root, join(root, ".git", "child")]) {
    expect((await post("create", { directory: path })).ok).toBe(false);
  }
  expect((await post("create", { directory: dir })).ok).toBe(true);
  expect((await post("open", { revision, directory: dir })).status).toBe(409);
  expect(await launch().info()).toMatchObject({ directory: dir, source: "settings", auto: false, initialized: true, provider: null });
  const unrelated = librarySettings(root, { memoryDir: root }, "test", logger);
  expect((await unrelated.info()).source).toBe("config");
});

it("切换记忆库使未执行的候选失效，新一轮实际写入新目录，失联时不会重建空库", async () => {
  const tools = new Map(), events = new Map();
  const agent = { session: { header: { id: "desktop", cwd: root } } };
  registerAgent({ logger, systemPrompt: { section() {} },
    tools: { register: (item: any) => tools.set(item.name, item.execute) },
    on: (name: string, fn: Function) => events.set(name, fn)
  }, host.current().dir, (msg: object) => msg, undefined, undefined, host);
  async function send(turn: number) {
    const messages = [{ id: "a", source: { kind: "user" }, content: [{ type: "text", text: "记住：提交说明默认用中文" }] }];
    return events.get("agent/pre-step")({ agent, messages, turn, signal }, async () => ({ kind: "enter", messages }));
  }
  const save = async () => JSON.parse(await tools.get("ame_save")({ candidate: 1, keywords: ["提交说明"] }, { agent, signal }));
  await send(1);
  expect((await post("create", { directory: dir })).ok).toBe(true);
  expect((await save()).status).toBe("skipped");
  expect((await new Storage(dir).getStats()).total).toBe(0);
  await send(2);
  expect((await save()).status).toBe("success");
  expect((await new Storage(dir).getStats()).total).toBe(1);
  expect(existsSync(join(root, "first"))).toBe(false);
  const moved = join(root, "moved");
  await rename(dir, moved);
  expect((await host.info()).unavailable).toBe(true);
  await send(3);
  expect((await save()).status).toBe("skipped");
  expect(existsSync(dir)).toBe(false);
  expect((await post("open", { directory: moved })).ok).toBe(true);
  expect((await launch().info()).directory).toBe(moved);
});

it("不覆盖已有目录，不采用损坏的库、嵌套目录或正在写入的配置", async () => {
  const other = join(root, "project");
  await mkdir(other);
  await writeFile(join(other, "keep"), "intact");
  await post("create", { directory: dir });
  expect((await post("create", { directory: other })).ok).toBe(false);
  expect((await post("open", { directory: other })).ok).toBe(false);
  expect(await readFile(join(other, "keep"), "utf8")).toBe("intact");
  expect((await post("create", { directory: join(dir, "nested") })).ok).toBe(false);
  await host.use(async () => {
    expect((await post("create", { directory: join(root, "new") })).status).toBe(409);
  });
  expect((await launch().info()).directory).toBe(dir);
  await writeFile(join(profile, "mistcedar.settings.json"), "{bad");
  expect(launch().busy()).toBe(true);
});

it("连接需要确认，开关、上次成功时间和远端指纹重启后保留。改地址后暂停，手动同步校验目标", async () => {
  const remote = join(root, "private.git"), other = join(root, "change.git");
  git("init", "--bare", "-b", "main", remote);
  expect((await post("create", { directory: dir })).ok).toBe(true);
  expect((await post("connect", { remote, auto: true })).ok).toBe(false);
  expect(git("-C", remote, "for-each-ref")).toBe("");
  expect((await post("connect", { remote, auto: true, confirm: true })).ok).toBe(true);
  host = launch();
  expect(await host.info()).toMatchObject({ remote, auto: true, lastSync: expect.any(String) });
  expect(await readFile(join(profile, "mistcedar.settings.json"), "utf8")).not.toContain("private.git");
  git("-C", dir, "remote", "set-url", "origin", other);
  expect(await host.info()).toMatchObject({ changed: true, auto: false, sync: "skipped" });
  expect((await post("sync", { remote })).ok).toBe(false);
  git("-C", dir, "remote", "set-url", "origin", remote);
  expect((await post("toggle", { remote, auto: false })).ok).toBe(true);
  expect((await post("sync", { remote })).ok).toBe(true);
  expect(await launch().info()).toMatchObject({ auto: false, sync: "off", lastSync: expect.any(String) });
  const restored = join(root, "restored");
  expect((await post("restore", { remote, directory: restored, auto: true })).ok).toBe(true);
  expect(await launch().info()).toMatchObject({ directory: restored, remote, auto: true });
}, 45000);
