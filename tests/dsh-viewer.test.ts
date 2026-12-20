import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { access, mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Storage } from "../src/core/storage/index.js";
import { libraryDirectory, registerViewer } from "../plugins/dsh/viewer.js";

type Route = { path: string; methods: string[]; fetch(request: Request): Promise<Response> };

describe("DSH 设置中的共享记忆", () => {
  const routes = new Map<string, Route>();
  let home: string, dir: string;
  beforeEach(async () => {
    home = await mkdtemp(join(tmpdir(), "ame-viewer-"));
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.stubEnv("MEMORY_DIR", undefined);
    dir = join(home, "ai-memory", "memory");
    registerViewer({ connection: { fetch: { register: (r: Route) => routes.set(r.path, r) } } }, dir);
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    routes.clear();
    await rm(home, { recursive: true, force: true });
  });
  const get = (params: Record<string, string> = {}) => {
    const path = "/api/ame/memories";
    return routes.get(path)!.fetch(new Request("http://localhost" + path + "?" + new URLSearchParams(params)));
  };

  it("只信任宿主配置，缺省与既有 MCP 启动器的共享目录一致", () => {
    expect(libraryDirectory()).toBe(dir);
    vi.stubEnv("MEMORY_DIR", join(home, "other"));
    expect(libraryDirectory()).toBe(join(home, "other"));
    expect(libraryDirectory({ memoryDir: dir })).toBe(dir);
    expect(() => libraryDirectory({ memoryDir: "relative" })).toThrow("绝对路径");
  });

  it("只注册 GET，空库查看不创建文件，拒绝无效参数", async () => {
    expect([...routes.values()].map(r => r.methods)).toEqual([["GET"]]);
    for (const params of [{ offset: "-1" }, { type: "private" }, { q: "a".repeat(129) }]) {
      expect((await get(params)).status).toBe(400);
    }
    const response = await get();
    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({ total: 0, results: [] });
    await expect(access(dir)).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("只在设置页的独立请求返回宿主选择的目录和同步状态，不泄漏到搜索或文件详情", async () => {
    const info = { version: "1.0.3", sync: "pending", source: "default" };
    registerViewer({ connection: { fetch: { register: (r: Route) => routes.set(r.path, r) } } },
      dir, () => info);
    const response = await get({ info: "1", dir: "C:\\", memoryDir: "untrusted" });
    expect(await response.json()).toEqual({ ...info, directory: dir, sync: "local" });
    expect(response.headers.get("cache-control")).toContain("no-store");
    await expect(access(dir)).rejects.toMatchObject({ code: "ENOENT" });
    await mkdir(join(dir, ".git"), { recursive: true });
    expect(await (await get({ info: "1" })).json()).toEqual({ ...info, directory: dir });
    info.sync = "error";
    expect((await (await get({ info: "1" })).json()).sync).toBe("error");
    expect(await (await get({ q: "memory" })).json()).not.toHaveProperty("directory");
    expect((await get({ info: "1", file: "missing.md" })).status).toBe(404);
  });

  it("只读全库，兼容未分类、历史和其他客户端的新写入，详情只能按登记路径读取", async () => {
    const storage = new Storage(dir);
    await storage.initialize();
    const entry = { filePath: "cases/旧版.md", summary: "旧版经验", type: "cases", keywords: ["经验"] };
    await writeFile(join(dir, entry.filePath), "旧版正文");
    await writeFile(join(dir, ".meta/registry.yaml"), JSON.stringify({ entries: [entry] }));
    expect((await (await get()).json()).total).toBe(1);
    for (const scope of ["personal", "project", "history"] as const) {
      await storage.store({ scope, type: "principles", trigger: "preference", keywords: [scope],
        summary: scope + " 记忆", detail: "正文", confidence: 1 });
    }
    const data = await (await get({ type: "cases", dir: "C:\\", project: "ignored" })).json();
    expect(data).toMatchObject({ total: 1, counts: { principles: 3, cases: 1, details: 0 }, results: [entry] });
    expect((await (await get({ q: "记忆", offset: "1" })).json()).results).toHaveLength(2);
    expect((await (await get({ file: entry.filePath })).json()).markdown).toBe("旧版正文");
    for (const file of ["../README.md", "MEMORY.md", "principles/no.md", ".meta/registry.yaml"]) {
      expect((await get({ file })).status).toBe(404);
    }
  });

  it("注册表损坏时不会把私人片段返回给页面", async () => {
    await mkdir(join(dir, ".meta"), { recursive: true });
    await writeFile(join(dir, ".meta/registry.yaml"), "[private-data");
    const response = await get();
    expect(response.status).toBe(500);
    expect(await response.text()).not.toContain("private-data");
  });
});
