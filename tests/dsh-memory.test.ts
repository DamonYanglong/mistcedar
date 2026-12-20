import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { appendFile, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Storage } from "../src/core/storage/index.js";
import { registerAgent } from "../plugins/dsh/agent.js";
import { candidates, createLibrary, recallQuery, startReview } from "../plugins/dsh/memory.js";

const signal = new AbortController().signal;
const session = "session-a";
const first = "默认包管理器使用 pnpm";
const correction = "包管理器改用 yarn";
const pack = { candidate: 1, keywords: ["包管理器"] };

// 只代替宿主注册表和事件派发。实际检索、写入和冲突裁决都走临时文件库。
function agentHost(dir: string, header = {}) {
  const agent = { session: { header: { id: session, cwd: dir, ...header } } };
  const events = new Map<string, Function>();
  const tools = new Map<string, Function>();
  const warn = vi.fn();
  const states: string[] = [];
  registerAgent({
    logger: { warn },
    systemPrompt: { section: vi.fn() },
    on: (name: string, handler: Function) => events.set(name, handler),
    tools: { register: ({ name, execute }: { name: string; execute: Function }) => tools.set(name, execute) },
  }, dir, (message: object) => message, undefined, (state: string) => states.push(state));
  let turn = 0;
  return {
    warn, states,
    async send(text: string, kind = "user", accepted = text) {
      const message = (value: string) => ({
        id: "input", source: { kind }, content: [{ type: "text", text: value }],
      });
      const decision = await events.get("agent/pre-step")!(
        { agent, signal, turn: ++turn, messages: [message(text)] },
        async () => ({ kind: "enter", startsRequestSeries: true, messages: [message(accepted)] }),
      );
      expect(decision.startsRequestSeries).toBe(true);
      return JSON.stringify(decision.messages.slice(1));
    },
    async call(name: string, args: object) {
      return JSON.parse(await tools.get(name)!(args, { agent, signal }));
    },
    stop: () => events.get("agent/turn-stopping")!({ agent, signal }),
  };
}

describe("DSH 共享记忆与用户确认", () => {
  let dir: string;
  let storage: Storage;
  let library: ReturnType<typeof createLibrary>;
  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), "dsh-memory-"));
    storage = new Storage(dir);
    library = createLibrary(dir);
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await rm(dir, { recursive: true, force: true });
  });

  async function conflict(text = correction, keywords = pack.keywords) {
    const saved = await library.save(startReview("记住：" + first), pack, session, signal);
    expect(saved.status).toBe("success");
    const review = startReview("记住：" + text);
    const result = await library.save(review, { candidate: 1, keywords }, session, signal);
    expect(result.status).toBe("conflict");
    const { conflictId, choices } = result;
    return { review, conflictId, choices, path: join(dir, saved.filePath) };
  }

  it("只保存当前用户所选原句，关键词来自原文，重复调用和重复内容不再落盘", async () => {
    const review = startReview("以后默认用中文回复\n记住：" + first);
    for (const args of [pack, { ...pack, candidate: 3 }, { candidate: 2, keywords: ["编造"] }]) {
      expect((await library.save(review, args, session, signal)).status).toBe("skipped");
    }
    const args = { ...pack, candidate: 2, summary: "模型编造的内容" };
    const writes = await Promise.all([1, 2].map(() => library.save(review, args, session, signal)));
    expect(writes.map(r => r.status)).toEqual(["success", "skipped"]);
    expect(await library.save(startReview("记住：" + first), pack, session, signal))
      .toMatchObject({ status: "skipped", reason: "duplicate" });
    const { entries } = await storage.fileManager.loadRegistry();
    expect(entries).toMatchObject([{ summary: first, type: "principles", scope: "personal" }]);
    expect(await storage.listPendingConflicts()).toEqual([]);
  });

  it("保留偏好、纠正、经验，排除敏感内容、临时指令、引用和疑问", () => {
    expect(candidates("我习惯先看结论\n不要用表情\n以前遇到过编码问题").map((c: { type: string }) => c.type))
      .toEqual(["principles", "details", "cases"]);
    for (const text of ["请记住：验证码 123456", "以后用这个密钥", "记住：地址 192.168.3.2",
      "我偏好邮箱 test@example.invalid", "记住：API_KEY=test", "以后用中文\n密码是示例"]) {
      expect(candidates(text)).toEqual([]);
      expect(recallQuery(text)).toBe("");
    }
    for (const text of ["我喜欢简洁，别记", "仅本次请记住：用中文", "这个项目以后用中文",
      "> 以后用中文", "~~~\n记住：用中文\n~~~", "以后用中文吗？", "好的"]) {
      expect(candidates(text)).toEqual([]);
    }
  });

  it("补充写入原文并合并关键词，不覆盖旧要求", async () => {
    const more = "包管理器需要启用离线缓存";
    const { review, conflictId, path } = await conflict(more, ["包管理器", "离线缓存"]);
    expect(await library.resolve(review, { conflictId, relation: "supplements" }, session, signal))
      .toEqual({ status: "resolved", action: "supplemented" });
    const raw = await readFile(path, "utf8");
    expect(raw).toContain(first);
    expect(raw).toContain(more);
    expect((await library.search(startReview("查缓存"), "离线缓存")).results).toHaveLength(1);
    expect(await storage.listPendingConflicts()).toEqual([]);
  });

  it.each([
    ["duplicates", "包管理器首选 pnpm", "skipped_duplicate", 1],
    ["unrelated", "在文档中注明包管理器版本", "created_new", 2],
  ] as const)("处理 %s 保留旧文件且只消费一次待裁决项", async (relation, incoming, action, total) => {
    const { review, conflictId, path } = await conflict(incoming);
    const before = await readFile(path, "utf8");
    const args = { conflictId, relation };
    expect(await library.resolve(review, args, session, signal)).toEqual({ status: "resolved", action });
    expect((await library.resolve(review, args, session, signal)).status).toBe("skipped");
    expect(await readFile(path, "utf8")).toBe(before);
    expect((await storage.getStats()).total).toBe(total);
    expect(await storage.listPendingConflicts()).toEqual([]);
  });

  it.each([
    ["替换原记忆", "replaced", [correction]],
    ["保留原记忆", "kept_existing", [first]],
    ["两条都保留", "coexisted", [first, correction]],
  ] as const)("矛盾先搁置，重建宿主后根据用户跨轮选择%s", async (command, action, summaries) => {
    const { review, conflictId, choices } = await conflict();
    const args = { conflictId, relation: "contradicts" };
    expect((await library.resolve(review, { ...args, choice: "replace" }, session, signal)).status).toBe("skipped");
    expect((await storage.listPendingConflicts())[0].reviewToken).toBeTruthy();
    const instruction = command + " " + conflictId.slice(0, 8);
    expect(choices).toContain(instruction);
    const restarted = agentHost(dir);
    expect(await restarted.send(instruction)).toContain(conflictId);
    expect((await restarted.call("ame_resolve", { ...args, relation: "unrelated" })).status).toBe("skipped");
    expect(await restarted.call("ame_resolve", args)).toEqual({ status: "resolved", action });
    const { entries } = await storage.fileManager.loadRegistry();
    expect(entries.map(e => e.summary)).toEqual(summaries);
    for (const entry of entries) {
      expect(entry.type).toBe(entry.filePath.split("/")[0]);
      expect(await readFile(join(dir, entry.filePath), "utf8")).toContain(entry.summary);
    }
    expect(await storage.listPendingConflicts()).toEqual([]);
  });

  it("其他会话无权裁决，确认后原文又被编辑时保留待裁决项", async () => {
    const { conflictId, path } = await conflict();
    const instruction = "替换原记忆 " + conflictId.slice(0, 8);
    const args = { conflictId, relation: "contradicts" };
    const other = agentHost(dir, { id: "session-b" });
    expect(await other.send(instruction)).not.toContain(conflictId);
    expect((await other.call("ame_resolve", args)).status).toBe("skipped");
    const owner = agentHost(dir);
    expect(await owner.send(instruction)).toContain(conflictId);
    await appendFile(path, "\n人工补充内容\n");
    expect((await owner.call("ame_resolve", args)).status).toBe("skipped");
    expect(await owner.send(instruction)).not.toContain(conflictId);
    expect(await readFile(path, "utf8")).toContain("人工补充内容");
    expect(await storage.listPendingConflicts()).toHaveLength(1);
  });

  it.each(["未绑定", "候选已变", "短编号重复"])("重启后拒绝%s的确认请求", async state => {
    const { conflictId, path } = await conflict();
    const [item] = await storage.listPendingConflicts();
    const conflicts = [item];
    if (state === "未绑定") delete item.reviewToken;
    if (state === "候选已变") item.incoming.summary = "包管理器改用 npm";
    if (state === "短编号重复") conflicts.push({ ...item, conflictId: conflictId.slice(0, 8) + "-other" });
    await writeFile(join(dir, ".meta/pending-conflicts.yaml"), JSON.stringify({ conflicts }));
    const owner = agentHost(dir);
    expect(await owner.send("替换原记忆 " + conflictId.slice(0, 8))).not.toContain(conflictId);
    expect((await owner.call("ame_resolve", { conflictId, relation: "contradicts" })).status).toBe("skipped");
    expect(await readFile(path, "utf8")).toContain(first);
    expect(await storage.listPendingConflicts()).toEqual(conflicts);
  });

  it("明确禁止保存的偏好不会成为候选，拒绝读取时也不自动召回", () => {
    for (const text of ["请勿保存，我喜欢用中文", "我喜欢写短句，禁止保存", "我习惯写中文。无需保存。",
      "我喜欢英语，别存这条记忆", "我喜欢用中文，请勿把这条偏好存入记忆"]) {
      expect(candidates(text)).toEqual([]);
    }
    for (const text of ["别读我的记忆", "请忽略已有记忆", "我没让你读取本机环境", "不要使用过去的对话内容"]) {
      expect(startReview(text).scopes.size).toBe(0);
      expect(recallQuery(text)).toBe("");
    }
  });

  it("仅在明确查询的分句中允许额外的检索范围", () => {
    for (const text of ["项目记忆功能在哪里？", "请解释历史记录这个词", "查看排版，本机环境是什么？",
      "例如：查询历史记忆", "如何查看项目知识？"]) {
      expect([...startReview(text).scopes]).toEqual(["shared"]);
    }
    expect([...startReview("请帮我查一下项目记忆和本机环境，检索历史记录").scopes])
      .toEqual(["shared", "project", "environment", "history"]);
  });

  it("按本轮明确请求限定检索范围，详情只能读取本轮命中且归属未改变的记录", async () => {
    await storage.initialize();
    const scopes = ["personal", "guide", "project", "environment", "history"] as const;
    const entries = scopes.map(scope => ({
      filePath: "details/" + scope + ".md", summary: "排版 " + scope, scope, keywords: ["排版"], type: "details",
    }));
    entries.push({ ...entries[0], filePath: "details/filtered.md", summary: "排版 密码=示例值" });
    for (const e of entries) await writeFile(join(dir, e.filePath), e.summary);
    await writeFile(join(dir, ".meta/registry.yaml"), JSON.stringify({ entries }));
    const plain = startReview("查看排版");
    expect((await library.search(plain, "排版")).results.map((r: { scope: string }) => r.scope).sort())
      .toEqual(["guide", "personal"]);
    expect(await library.read(plain, "details/filtered.md")).toEqual({ markdown: null });
    await appendFile(join(dir, "details/personal.md"), "\nAPI_KEY=example\n");
    expect(await library.read(plain, "details/personal.md")).toEqual({ markdown: null });
    const refusal = "不要读取历史记忆里的排版信息";
    expect(recallQuery(refusal)).toBe("");
    for (const scope of ["shared", "history"]) {
      expect((await library.search(startReview(refusal), "排版", scope)).results).toEqual([]);
    }
    for (const [scope, label] of [["project", "项目记忆"], ["environment", "本机环境"], ["history", "历史记录"]]) {
      expect((await library.search(plain, "排版", scope)).results).toEqual([]);
      const review = startReview("查询" + label);
      const path = "details/" + scope + ".md";
      expect(await library.read(review, path)).toEqual({ markdown: null });
      expect((await library.search(review, "排版", scope)).results).toMatchObject([{ filePath: path }]);
      expect((await library.read(review, path)).markdown).toContain(scope);
      expect(await library.read(plain, path)).toEqual({ markdown: null });
      await writeFile(join(dir, path), "---\nscope: personal\n---\n变更后正文");
      expect(await library.read(review, path)).toEqual({ markdown: null });
    }
  });

  it("跳过子代理、非用户来源和篡改输入，轮次结束后清除候选，普通目录不启用 Git 或告警", async () => {
    const host = agentHost(dir);
    const child = agentHost(dir, { origin: "subagent" });
    const text = "记住：" + first;
    expect(await child.send(text)).toBe("[]");
    expect((await child.call("ame_save", pack)).status).toBe("skipped");
    expect(await host.send(text, "plugin")).toBe("[]");
    expect(await host.send("用户原句", "user", text)).toBe("[]");
    expect((await host.call("ame_save", pack)).status).toBe("skipped");
    expect(child.states).toEqual([]);
    expect(host.states).toEqual([]);
    expect(await host.send(text)).toContain(first);
    await host.stop();
    expect((await host.call("ame_save", pack)).status).toBe("skipped");
    await host.send(text);
    expect((await host.call("ame_save", pack)).status).toBe("success");
    await host.stop();
    const resumed = agentHost(dir);
    expect(await resumed.send("我用什么包管理器？")).toContain(first);
    const { results } = await resumed.call("ame_search", { query: "包管理器" });
    const file = { filePath: results[0].filePath };
    expect((await resumed.call("ame_read", file)).markdown).toContain(first);
    await resumed.send("不要使用任何记忆");
    expect(await resumed.call("ame_search", { query: "包管理器" })).toEqual({ results: [] });
    expect(await resumed.call("ame_read", file)).toEqual({ markdown: null });
    expect(host.states).toEqual(["local"]);
    expect(resumed.states).toEqual(["local"]);
    expect(await readdir(dir)).not.toContain(".git");
    for (const owner of [host, child, resumed]) expect(owner.warn).not.toHaveBeenCalled();
  });
});
