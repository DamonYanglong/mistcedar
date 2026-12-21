import { afterEach, beforeEach, expect, it } from "vitest";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { syncProvider } from "../plugins/dsh/sync.js";

let home: string;
beforeEach(async () => { home = await mkdtemp(join(tmpdir(), "mistcedar-home-")); });
afterEach(async () => { await rm(home, { recursive: true, force: true }); });

// 在模拟的家目录下建出目标路径；syncProvider 只看路径，不关心目录里有什么。
async function at(...parts: string[]) {
  const dir = join(home, ...parts);
  await mkdir(dir, { recursive: true });
  return dir;
}

it("macOS 文件提供者目录下的库按服务商显示，未知服务商按文件夹名显示", async () => {
  const cloud = (...parts: string[]) => at("Library", "CloudStorage", ...parts);
  expect(await syncProvider(await cloud("OneDrive-Personal", "memory"), home, "darwin")).toBe("OneDrive");
  expect(await syncProvider(await cloud("OneDrive - Contoso", "memory"), home, "darwin")).toBe("OneDrive");
  expect(await syncProvider(await cloud("Dropbox", "ai-memory"), home, "darwin")).toBe("Dropbox");
  expect(await syncProvider(await cloud("GoogleDrive-me@example.com", "memory"), home, "darwin")).toBe("Google Drive");
  expect(await syncProvider(await cloud("坚果云", "memory"), home, "darwin")).toBe("坚果云");
  expect(await syncProvider(await cloud("FooCloud", "memory"), home, "darwin")).toBe("FooCloud");
  // 正好是 CloudStorage 根目录本身：没有具体服务商
  expect(await syncProvider(await at("Library", "CloudStorage"), home, "darwin")).toBeUndefined();
  // macOS 路径不区分大小写
  expect(await syncProvider(await cloud("dropbox", "memory"), home, "darwin")).toBe("Dropbox");
});

it("iCloud 云盘能识别，其他应用的 iCloud 容器不算", async () => {
  const mobile = (...parts: string[]) => at("Library", "Mobile Documents", ...parts);
  expect(await syncProvider(await mobile("com~apple~CloudDocs", "memory"), home, "darwin")).toBe("iCloud 云盘");
  expect(await syncProvider(await mobile("com~apple~CloudDocs"), home, "darwin")).toBe("iCloud 云盘");
  expect(await syncProvider(await mobile("other-provider", "memory"), home, "darwin")).toBeUndefined();
});

it("家目录下的旧式客户端文件夹在各平台都能识别", async () => {
  for (const platform of ["darwin", "win32", "linux"] as const) {
    expect(await syncProvider(await at("OneDrive-Contoso", "memory"), home, platform)).toBe("OneDrive");
    expect(await syncProvider(await at("Dropbox", "memory"), home, platform)).toBe("Dropbox");
    expect(await syncProvider(await at("Nutstore Files", "memory"), home, platform)).toBe("坚果云");
  }
  expect(await syncProvider(await at("iCloudDrive", "memory"), home, "win32")).toBe("iCloud 云盘");
  expect(await syncProvider(await at("Google Drive", "memory"), home, "darwin")).toBe("Google Drive");
  expect(await syncProvider(await at("Nextcloud", "memory"), home, "linux")).toBe("Nextcloud");
});

it("普通目录、名字相近的项目文件夹、不区分大小写之外的平台都不误报", async () => {
  expect(await syncProvider(await at("Documents", "memory"), home, "darwin")).toBeUndefined();
  expect(await syncProvider(await at("Projects", "OneDriveTool", "memory"), home, "darwin")).toBeUndefined();
  expect(await syncProvider(await at("Boxy", "memory"), home, "darwin")).toBeUndefined();
  expect(await syncProvider(await at("DropboxX", "memory"), home, "darwin")).toBeUndefined();
  // Linux 区分大小写：小写的 dropbox 只是普通文件夹
  expect(await syncProvider(await at("dropbox", "memory"), home, "linux")).toBeUndefined();
  expect(await syncProvider(await at("dropbox", "memory"), home, "win32")).toBe("Dropbox");
});

it("相对路径、家目录本身、暂不可达的目录都安静返回 undefined", async () => {
  expect(await syncProvider("relative/memory", home, "darwin")).toBeUndefined();
  expect(await syncProvider(home, home, "darwin")).toBeUndefined();
  expect(await syncProvider(join(home, "not-mounted", "memory"), home, "darwin")).toBeUndefined();
  expect(await syncProvider(join(home, "Library", "CloudStorage", "OneDrive-Personal", "memory"), home, "darwin")).toBe("OneDrive");
});
