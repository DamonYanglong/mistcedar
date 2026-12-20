import { afterEach, expect, it, vi } from "vitest";
import { githubLogin } from "../plugins/dsh/auth.js";
import { connectionTip } from "../plugins/dsh/remote.js";
import { librarySettings } from "../plugins/dsh/settings.js";
import { tmpdir } from "node:os";
import { join } from "node:path";

const remote = "https://github.com/example/private-notes.git";
const inspect = async () => ({ git: true, file: "test-helper" });
const signal = new AbortController().signal;
afterEach(() => vi.useRealTimers());

it("只检测本机能力，未点击登录时不发起认证，Web 与桌面隔离", async () => {
  const start = vi.fn();
  const desktop = githubLogin(true, inspect, start);
  const web = githubLogin(false, inspect, start);
  expect(await desktop.access(remote, signal)).toEqual({
    github: true, protocol: "https", git: true, desktop: true, manager: true, browser: true
  });
  expect(await web.access(remote, signal)).toMatchObject({ desktop: false, browser: false });
  await expect(web.start(remote, signal)).rejects.toThrow("桌面端");
  for (const url of ["https://github.com.bad.example/u/repo", "https://github.com/org/../repo", "https://gitlab.com/user/repo",
    "https://github.com:443/u/r", "git@github.com:org/repo.git", "https://github.com/a/b/issues"]) {
    expect((await desktop.access(url, signal)).browser).toBe(false);
    await expect(desktop.start(url, signal)).rejects.toThrow();
  }
  for (const url of ["https://token@github.com/u/r", "https://github.com/u/r?token=secret", "http://github.com/u/r",
    "https://github.com/org/..", "https://github.com/u/ghp_example"]) {
    await expect(desktop.access(url, signal)).rejects.toThrow();
    await expect(desktop.start(url, signal)).rejects.toThrow();
  }
  expect(start).not.toHaveBeenCalled();
});

it("无 Git 或缺少 Git Credential Manager 时禁止拉起浏览器", async () => {
  for (const git of [false, true]) {
    const start = vi.fn();
    const helper = githubLogin(true, async () => ({ git }), start);
    expect(await helper.access(remote, signal)).toMatchObject({ git, manager: false, browser: false });
    await expect(helper.start(remote, signal)).rejects.toThrow("Credential Manager");
    expect(start).not.toHaveBeenCalled();
  }
});

it("登录只启动一次，状态按单次请求管理，取消后晚到的成功不能改变结果", async () => {
  let complete!: () => void;
  const launch = vi.fn(() => new Promise<void>(ok => { complete = ok; }));
  const auth = githubLogin(true, inspect, launch);
  const attempt = auth.start(remote, signal);
  await expect(auth.start(remote, signal)).rejects.toThrow("已有登录");
  const job = await attempt;
  expect(auth.status(job.id).status).toBe("waiting");
  expect(launch).toHaveBeenCalledWith("test-helper", expect.any(AbortSignal));
  expect(launch).toHaveBeenCalledTimes(1);
  expect(() => auth.status("elsewhere", true)).toThrow("已过期");
  expect(auth.status(job.id, true).status).toBe("cancelled");
  expect(launch.mock.calls[0][1].aborted).toBe(true);
  complete();
  await new Promise(ok => setImmediate(ok));
  expect(auth.status(job.id).status).toBe("cancelled");
  const next = await auth.start(remote, signal);
  expect(() => auth.status(job.id)).toThrow("已过期");
  complete();
  await new Promise(ok => setImmediate(ok));
  expect(auth.status(next.id).status).toBe("success");
});

it("超时和插件卸载均终止登录，凭证工具的输出不返回给界面", async () => {
  vi.useFakeTimers();
  const launch = vi.fn(() => new Promise(() => {}));
  const auth = githubLogin(true, inspect, launch);
  const first = await auth.start(remote, signal);
  await vi.advanceTimersByTimeAsync(180001);
  expect(auth.status(first.id)).toMatchObject({ status: "failed", message: expect.stringContaining("超时") });
  expect(launch.mock.calls[0][1].aborted).toBe(true);
  const second = await auth.start(remote, signal);
  auth.dispose();
  expect(auth.status(second.id).status).toBe("cancelled");
  expect(launch.mock.calls[1][1].aborted).toBe(true);
  const failed = githubLogin(true, inspect, async () => { throw new Error("account-secret"); });
  const third = await failed.start(remote, signal);
  await vi.advanceTimersByTimeAsync(1);
  expect(failed.status(third.id).status).toBe("failed");
  expect(JSON.stringify(failed.status(third.id))).not.toContain("account-secret");
});

it("Git 失败按类型引导，不回显私有地址、服务器输出或凭据", () => {
  for (const [reason, tip] of [
    ["Host key verification failed", "指纹"], ["Permission denied (publickey)", "密钥"],
    ["Could not resolve host", "网络"], ["SSL certificate problem", "证书"],
    ["Repository not found", "读取权限"], ["returned error: 403", "写入权限"],
    ["Authentication failed", "账号"], ["unknown", "兜底"]
  ]) {
    const result = connectionTip({ stderr: reason + " https://secret@host.example/private" }, "兜底");
    expect(result).toContain(tip);
    expect(result).not.toContain("secret");
  }
});

it("登录也必须通过设置页令牌和版本校验，客户端不能伪造 desktop", async () => {
  const host = librarySettings(undefined, { memoryDir: join(tmpdir(), "not-created") }, "test", { warn() {} });
  const { token, revision } = await host.info();
  async function send(t: string, r: string) {
    return host.handle(new Request("http://localhost/api/ame/settings", {
      method: "POST", headers: { "content-type": "application/json", "x-mistcedar-token": t },
      body: JSON.stringify({ action: "login", remote, desktop: true, revision: r })
    }));
  }
  expect((await send("", revision)).status).toBe(403);
  expect((await send(token, "expired")).status).toBe(409);
  expect((await send(token, revision)).status).toBe(400);
});
