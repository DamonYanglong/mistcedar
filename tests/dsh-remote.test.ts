import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { execFileSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage } from "../src/core/storage/index.js";
import { connectRemote, probeRemote, remoteInfo, RemoteError, restoreRemote } from "../plugins/dsh/remote.js";
import { librarySync } from "../plugins/dsh/sync.js";

let root: string, dir: string, remote: string, second: string;
const signal = new AbortController().signal;
const git = (...args: string[]) => execFileSync("git", args, { cwd: root, stdio: "pipe", encoding: "utf8" }).trim();

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "mistcedar-remote-"));
  vi.stubEnv("GIT_ALLOW_PROTOCOL", "file");
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(root, "empty.gitconfig"));
  vi.stubEnv("GIT_CEILING_DIRECTORIES", root);
  for (const role of ["AUTHOR", "COMMITTER"]) {
    vi.stubEnv("GIT_" + role + "_NAME", "test");
    vi.stubEnv("GIT_" + role + "_EMAIL", "test@example.invalid");
  }
  dir = join(root, "记忆 设备一");
  remote = join(root, "我的私有 记忆.git");
  second = join(root, "恢复 设备二");
  git("init", "--bare", "-b", "main", remote);
  await mkdir(join(dir, ".meta"), { recursive: true });
  await writeFile(join(dir, ".meta/registry.yaml"), "entries: []\n");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  await rm(root, { recursive: true, force: true });
});

async function add(path: string, summary: string) {
  const saved = await new Storage(path).store({ summary, detail: summary, keywords: [summary.slice(-2)],
    confidence: 1, type: "principles", trigger: "preference" });
  expect(saved.status).toBe("success");
}

it("新建空库，连接空远端，另一台恢复，再通过默认同步往返写入", async () => {
  expect(await remoteInfo(dir)).toEqual({ remote: null });
  expect(await probeRemote(remote, signal)).toEqual({ empty: true });
  await writeFile(join(dir, ".meta/candidates-queue.private.yaml"), "local-only");
  await connectRemote(remote, dir, signal);
  expect(await probeRemote(remote, signal)).toEqual({ empty: false, branch: "main" });
  expect(await remoteInfo(dir)).toEqual({ remote });
  expect(git("-C", remote, "ls-tree", "-r", "--name-only", "HEAD")).not.toContain("candidates-queue");
  await mkdir(second);
  await restoreRemote(remote, second, signal);
  expect(await remoteInfo(second)).toEqual({ remote });
  expect(git("-C", second, "status", "--porcelain")).toBe("");
  const firstHost = librarySync(dir, undefined, vi.fn(), { warn: vi.fn() });
  const secondHost = librarySync(second, undefined, vi.fn(), { warn: vi.fn() });
  const a = {}, b = {};
  expect(await firstHost("pull", signal, a)).toBe(true);
  await add(dir, "习惯用中文");
  expect(await firstHost("push", signal, a)).toBe(true);
  expect(await secondHost("pull", signal, b)).toBe(true);
  expect((await new Storage(second).getStats()).total).toBe(1);
  await add(second, "习惯用表格");
  expect(await secondHost("push", signal, b)).toBe(true);
  expect(await firstHost("pull", signal, a)).toBe(true);
  expect((await new Storage(dir).getStats()).total).toBe(2);
  expect((await readdir(root)).some(path => path.startsWith(".mistcedar-"))).toBe(false);
}, 40000);

it("拒绝覆盖实体记忆、已有仓库和非空远端，隐藏敏感地址", async () => {
  await add(dir, "习惯用中文");
  await connectRemote(remote, dir, signal);
  const old = git("-C", remote, "rev-parse", "HEAD");
  await expect(connectRemote(remote, dir, signal)).rejects.toThrow("本地已有 Git 配置");
  await restoreRemote(remote, second, signal);
  await expect(restoreRemote(remote, second, signal)).rejects.toThrow("目录必须为空");
  const third = join(root, "third");
  await add(third, "习惯用列表");
  await expect(connectRemote(remote, third, signal)).rejects.toThrow("远端已有内容");
  expect(git("-C", remote, "rev-parse", "HEAD")).toBe(old);
  git("-C", dir, "remote", "set-url", "origin", "https://git:secret@example.invalid/repo.git");
  expect(await remoteInfo(dir)).toEqual({ remote: null, blocked: true });
  const report = vi.fn();
  await librarySync(dir, true, report, { warn: vi.fn() })("pull", signal, {});
  expect(report.mock.calls).toEqual([["skipped"]]);
  expect((await new Storage(second).getStats()).total).toBe(1);
}, 30000);

it("首次推送失败不改变本地，可原地重试，并保留裸仓库初始分支", async () => {
  git("-C", remote, "symbolic-ref", "HEAD", "refs/heads/personal");
  // 用裸仓库的 pre-receive 钩子拒绝首次推送：拉取、探测和地址校验都照常。
  // 不用 receive.* 配置：本机 git 2.54 对路径含非 ASCII 字符的裸仓库不读取这些服务端配置。
  const hook = join(remote, "hooks", "pre-receive");
  await writeFile(hook, "#!/bin/sh\nexit 1\n", { mode: 0o755 });
  const failed = await connectRemote(remote, dir, signal).catch(error => error);
  expect(failed).toBeInstanceOf(RemoteError);
  expect(failed.message).toMatch(/首次推送/);
  expect(failed.message).not.toContain(root);
  expect(await readdir(dir)).toEqual([".meta"]);
  expect(await probeRemote(remote, signal)).toEqual({ empty: true });
  await rm(hook);
  await connectRemote(remote, dir, signal);
  expect(await probeRemote(remote, signal)).toEqual({ empty: false, branch: "personal" });
  git("-C", remote, "symbolic-ref", "HEAD", "refs/heads/missing");
  await restoreRemote(remote, second, signal);
  expect(git("-C", second, "symbolic-ref", "--short", "HEAD")).toBe("personal");
}, 30000);

it("空仓库、缺少注册表或注册表损坏的远端不导入本地；库内其他文件照常上传和恢复", async () => {
  await expect(restoreRemote(remote, second, signal)).rejects.toThrow("空仓库");
  // 记忆库之外还混有说明文档和子目录：连接和恢复都照常，整个目录一起走。
  await writeFile(join(dir, "README.md"), "private");
  await mkdir(join(dir, "doc", "design"), { recursive: true });
  await writeFile(join(dir, "doc", "design", "index.md"), "draft");
  await connectRemote(remote, dir, signal);
  const tree = git("-C", remote, "ls-tree", "-r", "--name-only", "HEAD");
  for (const path of ["README.md", "doc/design/index.md", ".meta/registry.yaml"]) expect(tree).toContain(path);
  expect(tree).not.toContain("candidates-queue");
  await restoreRemote(remote, second, signal);
  expect(await readFile(join(second, "doc", "design", "index.md"), "utf8")).toBe("draft");
  expect(await readdir(second)).toEqual(expect.arrayContaining([".git", ".meta", "README.md", "doc"]));
  // 远端没有注册表：不是记忆库，不导入。
  git("-C", dir, "rm", "-q", "--cached", ".meta/registry.yaml");
  git("-C", dir, "commit", "-qm", "drop registry");
  git("-C", dir, "push", "-q");
  const third = join(root, "third");
  await expect(restoreRemote(remote, third, signal)).rejects.toThrow("完整的雾杉记忆库");
  expect(await readdir(third)).toEqual([]);
  // 远端注册表损坏：不导入，本机原样保留。
  await writeFile(join(dir, ".meta/registry.yaml"), "entries: [broken");
  git("-C", dir, "add", ".meta/registry.yaml");
  git("-C", dir, "commit", "-qm", "broken");
  git("-C", dir, "push", "-q");
  const fourth = join(root, "fourth");
  await expect(restoreRemote(remote, fourth, signal)).rejects.toThrow("完整的雾杉记忆库");
  expect(await readdir(fourth)).toEqual([]);
  expect(await readFile(join(dir, ".meta/registry.yaml"), "utf8")).toContain("broken");
}, 30000);

it("拒绝含凭据的 URL、非 Git 协议和非裸仓库，不对外联网", async () => {
  for (const url of ["https://user:token@example.invalid/x", "https://example.invalid/x?token=secret",
    "ssh://git:secret@example.invalid/path", "ext::cmd", "--upload-pack=foo", "git://example.invalid/x",
    "file:///tmp/repo", "http://example.invalid/repo.git", "git@host:x;echo", "git@host:x\nfoo",
    "relative/path", "git@-badhost:x"]) {
    await expect(probeRemote(url, signal)).rejects.toThrow("请填写");
  }
  await expect(probeRemote(dir, signal)).rejects.toThrow("裸仓库");
  for (const url of ["git@github.com:someone/example.git", "https://gitlab.com/group/name.git",
    "ssh://git@git.example.invalid:2222/private/repo.git", "nas:/srv/private/repo.git"]) {
    await expect(probeRemote(url, signal)).rejects.toThrow("无法连接");
  }
  await expect(restoreRemote(remote, join(remote, "bad"), signal)).rejects.toThrow("不能放在远端");
  expect((await readdir(dir))).toEqual([".meta"]);
}, 15000);
