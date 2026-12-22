import { spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";

let home: string;
const original = '{"mcp":{"servers":{"ai-memory-engine":{"command":"node","args":["/ai-memory-engine/launcher.js"]}}}}';
const read = (file: string) => readFileSync(join(home, file), "utf8");
const config = ".zcode/cli/config.json";
const backups = ".mistcedar/backups";
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "mistcedar-migrate-"));
  mkdirSync(join(home, ".zcode/cli"), { recursive: true });
  writeFileSync(join(home, config), original);
});
afterEach(() => rmSync(home, { recursive: true, force: true }));

function run(...args: string[]) {
  return spawnSync(process.execPath, ["scripts/migrate-mistcedar.mjs", ...args], {
    env: { ...process.env, HOME: home, USERPROFILE: home, CODEX_HOME: join(home, ".codex"), DSH_HOME: join(home, ".dsh") },
    encoding: "utf8",
  });
}

it("默认仅预览，应用时备份原文件并保持路径不变，重复执行不再写入", () => {
  const cmd = ".claude/commands/mem-reflect.md";
  mkdirSync(join(home, ".claude/commands"), { recursive: true });
  const instruction = "使用 `ai-memory-engine` 的 `get_extract_prompt`，保留 /ai-memory-engine/";
  writeFileSync(join(home, cmd), instruction);
  expect(run().status).toBe(0);
  expect(read(config)).toBe(original);
  expect(existsSync(join(home, backups))).toBe(false);
  expect(run("--apply").status).toBe(0);
  expect(read(config)).toBe(original.replace("ai-memory-engine", "mistcedar"));
  expect(read(cmd)).toBe(instruction.replace("ai-memory-engine", "mistcedar"));
  const [backup] = readdirSync(join(home, backups));
  expect(read(join(backups, backup, "1-config.json"))).toBe(original);
  expect(read(join(backups, backup, "0-mem-reflect.md"))).toBe(instruction);
  expect(run("--apply").status).toBe(0);
  expect(readdirSync(join(home, backups))).toEqual([backup]);
});

it("额外指定的项目存在冲突时，其他文件也不写入，错误不输出配置正文", () => {
  const other = join(home, ".mcp.json");
  writeFileSync(other, '{"mcpServers":{"mistcedar":{},"ai-memory-engine":{"token":"sample-secret"}}}');
  const result = run("--apply", "--mcp-file", other);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("冲突");
  expect(result.stderr + result.stdout).not.toContain("sample-secret");
  expect(read(config)).toBe(original);
  expect(existsSync(join(home, backups))).toBe(false);
});

it("软链 CLAUDE.md 原地更新目标文件并保留软链，兼容旧版加粗 mem-reflect 命令", () => {
  mkdirSync(join(home, ".claude/commands"), { recursive: true });
  mkdirSync(join(home, "shared-memory"), { recursive: true });
  const target = join(home, "shared-memory/CLAUDE.md");
  const link = join(home, ".claude/CLAUDE.md");
  const md = [
    "<!-- ai-memory-engine -->",
    "## AI 记忆库",
    "",
    "- 客户端提供 `ai-memory-engine` 的 `search_memory`、`read_memory` 时，可用它们查找和读取条目。",
  ].join("\n");
  writeFileSync(target, md);
  symlinkSync(target, link);

  const legacyReflect = [
    "1. 调用 **ai-memory-engine** MCP Server 的 `get_extract_prompt` 工具",
    "2. 对每条有效记忆调用 **ai-memory-engine** 的 `store_memory` 工具（路径 /ai-memory-engine/ 不改）",
  ].join("\n");
  writeFileSync(join(home, ".claude/commands/mem-reflect.md"), legacyReflect);

  expect(run().status).toBe(0);
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(readFileSync(target, "utf8")).toBe(md);

  expect(run("--apply").status).toBe(0);
  expect(lstatSync(link).isSymbolicLink()).toBe(true);
  expect(readFileSync(target, "utf8")).toBe(md.replaceAll("ai-memory-engine", "mistcedar"));
  expect(read(".claude/commands/mem-reflect.md")).toBe(
    legacyReflect.replaceAll("**ai-memory-engine**", "**mistcedar**"),
  );
});
