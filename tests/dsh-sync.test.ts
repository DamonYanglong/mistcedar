import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import { Storage } from "../src/core/storage/index.js";
import { GitSync } from "../src/core/sync/git-sync.js";
import { registerAgent } from "../plugins/dsh/agent.js";
import { gitCommandTimeout } from "../plugins/dsh/sync.js";

let root: string, dir: string, remote: string;
const summary = "我偏好用表格比较差异";
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe", encoding: "utf8" }).trim();
const head = (path: string) => git("-C", path, "rev-parse", "HEAD");

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "dsh-memory-sync-"));
  dir = join(root, "desktop");
  remote = join(root, "remote.git");
  vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(root, "empty.gitconfig"));
  vi.stubEnv("GIT_CEILING_DIRECTORIES", root);
  for (const role of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv("GIT_" + role + "_NAME", "test");
    vi.stubEnv("GIT_" + role + "_EMAIL", "test@example.invalid");
  }
  git("init", "--bare", "-b", "main", remote);
});
afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function library(path = dir, url: string | undefined = remote) {
  const db = new Storage(path);
  const sync = new GitSync(path);
  await db.store({ summary: "提交说明用中文", detail: "提交说明用中文", keywords: ["提交说明"],
    confidence: 1, type: "principles", trigger: "preference" });
  expect((await sync.init(url || undefined)).action).toBe("init");
  return { db, sync };
}

function desktop(setting?: boolean) {
  const signal = new AbortController().signal;
  const agent = { session: { header: { id: "desktop-session", cwd: dir } } };
  const events = new Map<string, Function>();
  const tools = new Map<string, Function>();
  const warn = vi.fn();
  const states: string[] = [];
  registerAgent({
    logger: { warn },
    systemPrompt: { section: vi.fn() },
    on: (name: string, handler: Function) => events.set(name, handler),
    tools: { register: ({ name, execute }: { name: string; execute: Function }) => tools.set(name, execute) },
  }, dir, (message: object) => message, setting, (state: string) => states.push(state));
  let turn = 0;
  return {
    warn, states,
    async send(text = summary) {
      const messages = [{ id: "m", source: { kind: "user" }, content: [{ type: "text", text }] }];
      const response = await events.get("agent/pre-step")!({ agent, messages, turn: ++turn, signal },
        async () => ({ kind: "enter", messages }));
      return JSON.stringify(response.messages);
    },
    async save() {
      const result = await tools.get("ame_save")!({ candidate: 1, keywords: ["表格"] }, { agent, signal });
      expect(JSON.parse(result).status).toBe("success");
    },
    stop: () => events.get("agent/turn-stopping")!({ agent, signal }),
  };
}

it("默认首轮拉取既有库，只读不推送，保存后另一台机器能拉取新偏好", async () => {
  const { db, sync } = await library(join(root, "first"));
  git("clone", remote, dir);
  await db.store({ summary: "默认包管理器用 pnpm", detail: "默认包管理器用 pnpm", keywords: ["包管理器"],
    confidence: 1, type: "principles", trigger: "preference" });
  expect((await sync.push()).action).toBe("pushed");
  const before = head(remote);
  const host = desktop();
  expect(await host.send("包管理器是什么？")).toContain("pnpm");
  await host.stop();
  expect(host.states).toEqual(["pulling", "synced"]);
  expect(head(remote)).toBe(before);
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual(["pulling", "synced", "pushing", "synced"]);
  expect(host.warn).not.toHaveBeenCalled();
  expect((await sync.pull()).action).toBe("pulled");
  expect((await db.search(["表格"]))[0]?.summary).toBe(summary);
  expect((await db.getStats()).total).toBe(3);
}, 30000);

it("明确关闭时不拉取、不提交、不推送，仍可保存本地记忆", async () => {
  const original = join(root, "first");
  await library(original);
  git("clone", remote, dir);
  const local = head(dir);
  git("-C", original, "commit", "--allow-empty", "-m", "remote update");
  git("-C", original, "push");
  const before = head(remote);
  expect(local).not.toBe(before);
  const host = desktop(false);
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual([]);
  expect(host.warn).not.toHaveBeenCalled();
  expect(head(dir)).toBe(local);
  expect(head(remote)).toBe(before);
  expect(git("-C", dir, "rev-parse", "origin/main")).toBe(local);
  expect((await new Storage(dir).getStats()).total).toBe(2);
}, 20000);

it.each(["无远端", "父级仓库", "无标记", "多远端"])("%s 时只在本地保存，仓库不变且不告警", async kind => {
  const repo = dir;
  await library(repo, kind === "无远端" ? "" : remote);
  if (kind === "父级仓库") dir = join(repo, "child");
  if (kind === "无标记") await writeFile(join(dir, ".gitignore"), "*.tmp-*\n");
  if (kind === "多远端") git("-C", repo, "remote", "add", "second", remote);
  const local = head(repo);
  const refs = git("-C", remote, "for-each-ref");
  const host = desktop(kind === "父级仓库" ? true : undefined);
  await host.send();
  await host.save();
  await host.stop();
  expect(host.warn).not.toHaveBeenCalled();
  expect(host.states).toEqual([["父级仓库", "无远端"].includes(kind) ? "local" : "skipped"]);
  expect(head(repo)).toBe(local);
  expect(git("-C", repo, "diff", "--cached", "--name-only")).toBe("");
  expect(git("-C", remote, "for-each-ref")).toBe(refs);
  if (kind === "父级仓库") expect(await readdir(dir)).not.toContain(".git");
}, 20000);

it.each(["历史标记", "显式开启"])("%s 可同步已有记忆库，不上传本机候选队列", async kind => {
  await library();
  for (const file of [".gitignore", ".gitattributes"]) {
    const path = join(dir, file);
    const old = await readFile(path, "utf8");
    await writeFile(path, old.replace("mistcedar", kind === "历史标记" ? "ai-memory-engine" : "custom"));
  }
  await writeFile(join(dir, ".meta/candidates-queue.private.yaml"), "private");
  const host = desktop(kind === "显式开启" ? true : undefined);
  const before = head(remote);
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual(["pulling", "synced", "pushing", "synced"]);
  expect(head(remote)).not.toBe(before);
  expect(git("-C", remote, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("candidates-queue");
}, 20000);

it("记忆库里有规则、文档等其他文件时整库同步：不拒绝，其他文件一并提交推送", async () => {
  const first = join(root, "first");
  const { sync } = await library(first);
  // 另一台机器上的仓库本来就混有记忆之外的内容，含一层子目录和系统垃圾文件。
  await mkdir(join(first, "rules"));
  await mkdir(join(first, "doc", "design"), { recursive: true });
  await writeFile(join(first, "CLAUDE.md"), "# rules v1");
  await writeFile(join(first, "rules", "git.md"), "flow");
  await writeFile(join(first, "doc", "design", "index.md"), "draft");
  await writeFile(join(first, ".DS_Store"), "finder");
  git("-C", first, "add", "-A");
  git("-C", first, "commit", "-m", "project rules");
  expect((await sync.push()).action).toBe("pushed");
  git("clone", remote, dir);
  const host = desktop();
  expect((await new Storage(dir).getStats()).total).toBe(1);
  await host.send();
  await host.stop();
  expect(host.states).toEqual(["pulling", "synced"]);
  // 本机改了规则文件，又保存了一条记忆：两者一起提交推送。
  await writeFile(join(dir, "CLAUDE.md"), "# rules v2");
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual(["pulling", "synced", "pushing", "synced"]);
  expect(host.warn).not.toHaveBeenCalled();
  const tree = git("-C", remote, "ls-tree", "-r", "--name-only", "HEAD");
  // .DS_Store 没被库里的 .gitignore 排除，所以照常提交：插件不替用户决定，忽略规则由用户的 .gitignore 负责。
  for (const path of ["CLAUDE.md", "rules/git.md", "doc/design/index.md", ".DS_Store"]) expect(tree).toContain(path);
  expect(git("-C", remote, "show", "HEAD:CLAUDE.md")).toBe("# rules v2");
  expect(git("-C", remote, "show", "HEAD:.meta/registry.yaml")).toContain(summary);
  expect(tree).not.toContain("candidates-queue");
}, 30000);

it.each(["忽略正文", "切换远端"])("每次推送前重新检查，%s 时不提交", async kind => {
  await library();
  const before = head(remote);
  const host = desktop();
  await host.send();
  await host.save();
  if (kind === "忽略正文") await writeFile(join(dir, ".git/info/exclude"), "principles/*.md\n");
  if (kind === "切换远端") git("-C", dir, "remote", "set-url", "origin", join(root, "other.git"));
  await host.stop();
  expect(host.states.at(-1)).toBe("skipped");
  expect(head(remote)).toBe(before);
  expect(head(dir)).toBe(before);
}, 20000);

it("先初始化同步再保存首条记忆时，重新检查登记并推送", async () => {
  expect((await new GitSync(dir).init(remote)).action).toBe("init");
  const host = desktop();
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual(["skipped", "pulling", "synced", "pushing", "synced"]);
  expect(git("-C", remote, "show", "HEAD:.meta/registry.yaml")).toContain(summary);
}, 20000);

it("远端无同名分支时不回退到其他分支，也不创建远端分支", async () => {
  await library();
  git("-C", dir, "switch", "-c", "private-local");
  const before = git("-C", remote, "for-each-ref");
  const host = desktop();
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual(["pulling", "error"]);
  expect(git("-C", remote, "for-each-ref")).toBe(before);
}, 20000);

it("离线推送失败后保留本机内容，重启后重试并保留另一台设备的新增记忆", async () => {
  const { db, sync } = await library(join(root, "first"));
  git("clone", remote, dir);
  const host = desktop();
  await host.send();
  await host.save();
  const offline = join(root, "offline.git");
  await rename(remote, offline);
  await host.stop();
  expect(host.states.at(-1)).toBe("error");
  expect(host.warn).toHaveBeenCalledTimes(1);
  expect(JSON.stringify(host.warn.mock.calls)).not.toContain(root);
  expect((await new Storage(dir).search(["表格"]))[0]?.summary).toBe(summary);
  await rename(offline, remote);
  await db.store({ summary: "我偏好海蓝色", detail: "我偏好海蓝色", keywords: ["海蓝色"],
    confidence: 1, type: "principles", trigger: "preference" });
  expect((await sync.push()).action).toBe("pushed");
  const restarted = desktop();
  expect(await restarted.send("配色是否为海蓝色？")).toContain("我偏好海蓝色");
  await restarted.stop();
  expect(restarted.states).toEqual(["pulling", "pushing", "synced"]);
  expect((await sync.pull()).action).toBe("pulled");
  expect((await db.getStats()).total).toBe(3);
  expect((await db.search(["表格"]))[0]?.summary).toBe(summary);
}, 30000);

it("首轮离线后仍可保存，下轮恢复网络时补推，并清除待推状态", async () => {
  await library();
  const before = head(dir);
  const offline = join(root, "offline.git");
  await rename(remote, offline);
  const host = desktop();
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states).toEqual(["pulling", "error"]);
  await rename(offline, remote);
  await host.send("我喜欢什么格式？");
  await host.stop();
  expect(head(remote)).not.toBe(before);
  expect(host.states.slice(-3)).toEqual(["pulling", "pushing", "synced"]);
  const next = desktop();
  await next.send("我喜欢什么格式？");
  await next.stop();
  expect(next.states).toEqual(["pulling", "synced"]);
}, 20000);

it("远端快进提交损坏时撤销试合并，保留原分支、注册表、正文和读取能力", async () => {
  const original = join(root, "first");
  await library(original);
  git("clone", remote, dir);
  const before = head(dir);
  const registry = ".meta/registry.yaml";
  const raw = await readFile(join(dir, registry), "utf8");
  const file = (await new Storage(dir).fileManager.loadRegistry()).entries[0].filePath;
  const markdown = await readFile(join(dir, file), "utf8");
  await writeFile(join(original, registry), "[broken");
  await writeFile(join(original, file), "incorrect");
  git("-C", original, "commit", "-am", "bad update");
  git("-C", original, "push");
  const host = desktop();
  expect(await host.send("提交说明")).toContain("提交说明用中文");
  expect(host.states).toEqual(["pulling", "error"]);
  expect(head(dir)).toBe(before);
  expect(await readFile(join(dir, registry), "utf8")).toBe(raw);
  expect(await readFile(join(dir, file), "utf8")).toBe(markdown);
  expect(await readdir(join(dir, ".git"))).not.toContain("MERGE_HEAD");
  expect(git("-C", dir, "status", "--porcelain")).toBe("");
}, 20000);

it("待推历史里含有其他文件的提交时照常推送整个仓库", async () => {
  await library();
  const before = head(remote);
  await writeFile(join(dir, "draft.txt"), "private");
  git("-C", dir, "add", "draft.txt");
  git("-C", dir, "commit", "-m", "unrelated");
  git("-C", dir, "rm", "draft.txt");
  git("-C", dir, "commit", "-m", "remove unrelated");
  const host = desktop();
  await host.send();
  await host.save();
  await host.stop();
  expect(host.states.at(-1)).toBe("synced");
  expect(head(remote)).toBe(head(dir));
  expect(git("-C", remote, "log", "--oneline", before + ".." + head(remote))).toContain("unrelated");
}, 20000);

it("网络类 Git 子命令使用 30 秒超时，本地子命令保持 8 秒超时", () => {
  for (const cmd of ["fetch", "push", "ls-remote", "clone"]) {
    expect(gitCommandTimeout([cmd, "origin"])).toBe(30000);
    expect(gitCommandTimeout(["-c", "http.lowSpeedTime=10", cmd, "origin"])).toBe(30000);
  }
  for (const cmd of ["status", "rev-parse", "commit", "merge", "ls-files"]) {
    expect(gitCommandTimeout([cmd])).toBe(8000);
  }
});
