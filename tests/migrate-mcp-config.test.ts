import { describe, expect, it } from "vitest";
import { migrateConfig, migrateConfigWithInfo } from "../scripts/migrate-mcp-config.mjs";

const old = "ai-memory-engine";
const name = "mistcedar";
const direct = '{"command":"ai-memory-engine","args":["/ai-memory-engine/run"]}';
const server = '{"command":"node","env":{"MEMORY_DIR":"/ai-memory-engine"}}';
const intro = "记忆通过 ai-memory-engine MCP Server 管理，使用 store_memory / get_memory_stats 等工具操作。";
const client = [
  "- insert:",
  "    - id: mcp-ai-memory-engine # mcp-ai-memory-engine",
  '      name: "@deepseek-ai/dsh-mcp-client"',
  "      config:",
  "        serverName: 'ai-memory-engine'",
  "        command: node",
  "        args: [ '/ai-memory-engine/launcher.mjs' ]",
  "        env: { KEY: ai-memory-engine }",
].join("\r\n");

function check(kind: string, before: string, after: string, requiresNewCommand = false) {
  expect(migrateConfigWithInfo(kind, before)).toEqual({ text: after, requiresNewCommand });
  expect(migrateConfigWithInfo(kind, after)).toEqual({ text: after, requiresNewCommand: false });
  expect(migrateConfig(kind, before)).toBe(after);
}

describe("跨机器配置迁移", () => {
  it("精确修改 Claude 用户级与项目级键名和裸命令，保留 BOM、缩进、路径及数字精度", () => {
    const config = (id: string) => [
      "\uFEFF{",
      '  "counter": 123456789012345678901, "ai-memory-engine": "mistcedar",',
      '  "mcpServers": { "' + id + '" : ' + server + ', "other": ' + direct + " },",
      '  "projects": {',
      '    "C:\\\\ai-memory-engine": {"mcpServers":{"' + id + '":' + direct.replace(old, id) + "}},",
      '    "/abc": {"mcpServers":{"' + id + '":' + server + "}}",
      '  }, "nested":{"mcpServers":{"ai-memory-engine":' + direct + "}}",
      "}", "",
    ].join("\r\n");
    check("claude", config(old), config(name), true);
  });

  it("标准 MCP 与 ZCode 只处理各自的路径", () => {
    const config = (mcp: string, zcode: string) => JSON.stringify({
      mcpServers: { [mcp]: { command: "/bin/ai-memory-engine", args: [old] } },
      mcp: { servers: { [zcode]: { command: zcode, args: [old] } } },
      projects: { test: { mcpServers: { [old]: { command: old } } } },
      servers: { [old]: { command: old } },
    });
    check("mcp", config(old, old), config(name, old));
    check("zcode", config(old, old), config(old, name), true);
    check("mcp", '{"mcpServers":{"ai-memory-\\u0065ngine":' + direct + "}}",
      '{"mcpServers":{"mistcedar":' + direct.replace(old, name) + "}}", true);
  });

  it("权限仅改三类数组中开头完整的工具前缀", () => {
    const config = (id: string) => JSON.stringify({
      permissions: {
        allow: ["mcp__" + id + "__read_memory", "mcp__" + id, "mcp__ai-memory-engine2__x"],
        deny: ["mcp__" + id + "__*", "Bash(mcp__ai-memory-engine__x)"],
        ask: ["mcp__" + id + "__tool(ai-memory-engine)"],
        notes: ["mcp__ai-memory-engine__x"],
      },
      allow: ["mcp__ai-memory-engine__x"],
    }, null, "\t");
    check("permissions", config(old), config(name));
  });

  it("Codex 处理引号、空白与子表，忽略其他命令和注释、多行字符串中的相似表头", () => {
    const config = (id: string) => [
      "# [mcp_servers.mistcedar]",
      'instructions = """',
      "[mcp_servers.ai-memory-engine]",
      "command = 'ai-memory-engine'",
      '"""',
      '[ "mcp_servers" . \'' + id + "' ]   # ai-memory-engine",
      "command = '" + id + "' # command = 'ai-memory-engine'",
      'args = ["/ai-memory-engine/"]',
      "[mcp_servers." + id + ".env]",
      "command = 'ai-memory-engine'",
      '[mcp_servers."' + id + '".tools."read-memory"]',
      '[mcp_servers.ai-memory-engine2]',
      "command = 'ai-memory-engine'",
    ].join("\r\n");
    check("codex", config(old), config(name), true);
    check("codex", "[mcp_servers.ai-memory-engine]\ncommand = 'node'\n",
      "[mcp_servers.mistcedar]\ncommand = 'node'\n");
  });

  it("只更新 CLAUDE.md 的标记和对应介绍，保留记忆路径及其他说明", () => {
    const config = (id: string) => [
      intro, "<!-- " + id + " -->", "## AI 记忆库", "",
      "跨会话记忆索引：/ai-memory-engine/MEMORY.md", "记忆详情目录：/ai-memory-engine",
      "", "先查看已注入的 GUIDE.md 导览。", intro.replace(old, id), "## 其他", intro,
    ].join("\r\n");
    check("instructions", config(old), config(name));
    const guided = (id: string) => [
      "<!-- " + id + " -->",
      "## AI 记忆库",
      "",
      "- 先用会话已注入的 `GUIDE.md` 导览，缺少时读 `~/ai-memory/ai-memory-engine` 旁的库。",
      "- 客户端提供 `" + id + "` 的 `search_memory`、`read_memory` 时，可用它们查找和读取条目。",
      "## 其他",
      "- 客户端提供 `ai-memory-engine` 的说明示例保留原样。",
    ].join("\n");
    check("instructions", guided(old), guided(name));
    check("instructions", "## 示例 <!-- ai-memory-engine -->\n" + intro, "## 示例 <!-- ai-memory-engine -->\n" + intro);
  });

  it("只改 DSH MCP 客户端 id 和 serverName，保留原生插件和其他参数", () => {
    const other = [
      "", "- insert:", "    - id: ai-memory-engine", "      name: dsh-mistcedar",
      "      config: { serverName: ai-memory-engine }",
      "    - id: other", "      name: other",
      "      config: { id: mcp-ai-memory-engine, serverName: ai-memory-engine }",
    ].join("\r\n");
    check("dsh", client + other, client.replace("id: mcp-" + old, "id: mcp-" + name)
      .replace("serverName: '" + old, "serverName: '" + name) + other);
  });

  it("DSH 直接使用旧命令时也需检查新命令", () => {
    const input = client.replace("command: node", "command: ai-memory-engine");
    check("dsh", input, input.replace("id: mcp-" + old, "id: mcp-" + name)
      .replace("serverName: '" + old, "serverName: '" + name).replace("command: " + old, "command: " + name), true);
  });

  it("DSH 配置指向复用的 YAML 锚点时拒绝连带修改", () => {
    const shared = [
      "- insert:",
      "    - id: other",
      "      config: &defaults { serverName: ai-memory-engine }",
      "    - id: mcp-ai-memory-engine",
      '      name: "@deepseek-ai/dsh-mcp-client"',
      "      config: *defaults",
    ].join("\n");
    expect(() => migrateConfig("dsh", shared)).toThrow(/格式/);
  });

  const both = '{"ai-memory-engine":{},"mistcedar":{}}';
  it.each([
    ["mcp", '{"mcpServers":' + both + "}"],
    ["claude", '{"projects":{"abc":{"mcpServers":' + both + "}}}"],
    ["zcode", '{"mcp":{"servers":' + both + "}}"],
    ["permissions", '{"permissions":{"ask":["mcp__ai-memory-engine__x"],"deny":["mcp__mistcedar__x"]}}'],
    ["codex", "[mcp_servers.'ai-memory-engine'.env]\n[mcp_servers.mistcedar]"],
    ["dsh", client + "\n" + client.replaceAll(old, name)],
    ["instructions", "<!-- ai-memory-engine -->\n<!-- mistcedar -->"],
  ])("%s 发现新旧配置冲突时停止", (kind, source) => {
    expect(() => migrateConfig(kind, source)).toThrow(/冲突/);
  });

  it.each([
    ["mcp", '{"private":"synthetic-secret",'],
    ["mcp", '{"mcpServers":{"ai-memory-engine":{},"ai-memory-engine":{"key":"synthetic-secret"}}}'],
    ["dsh", '- insert: [ "synthetic-secret"'],
  ])("%s 解析失败时不泄露原文", (kind, source) => {
    expect(() => migrateConfig(kind, source)).toThrow(/^配置格式异常或不支持，已停止迁移。$/);
  });
});
