#!/usr/bin/env node

/**
 * 正则预筛选 CLI — UserPromptSubmit Hook 调用
 * @author longfei5
 * @date 2026/3/12
 *
 * 读取用户消息（优先 $USER_PROMPT 环境变量，--zcode 下回退读取 stdin JSON），执行正则扫描。
 * 命中时输出提示文本（--zcode 下输出 { additionalContext } JSON）。
 * 未命中时静默退出（--zcode 下输出 {}）。
 */

import { parseArgs } from "node:util";
import { Extractor } from "../core/extractor/index.js";

async function readStdinJsonPrompt(timeoutMs = 2000): Promise<string> {
  if (process.stdin.isTTY) return "";
  const raw = await new Promise<string>((resolve) => {
    let buf = "";
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      process.stdin.removeAllListeners();
      process.stdin.pause();
      resolve(buf);
    };
    const timer = setTimeout(finish, timeoutMs);
    process.stdin.setEncoding("utf8");
    process.stdin.on("data", (chunk: string) => {
      buf += chunk;
    });
    process.stdin.on("end", finish);
    process.stdin.on("error", finish);
  });
  if (!raw.trim()) return "";
  try {
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    const candidate = parsed?.prompt ?? parsed?.user_prompt ?? parsed?.input;
    if (typeof candidate === "string") return candidate;
  } catch {
    // 非 JSON 负载，安全忽略
  }
  return "";
}

async function main() {
  const { values } = parseArgs({
    options: {
      zcode: { type: "boolean" },
    },
  });
  const zcode = Boolean(values.zcode);
  const emitEmpty = () => {
    if (zcode) process.stdout.write("{}");
  };

  let userPrompt = process.env.USER_PROMPT ?? "";
  if (!userPrompt && zcode) {
    userPrompt = await readStdinJsonPrompt();
  }

  if (!userPrompt) {
    emitEmpty();
    return;
  }

  const matches = new Extractor().scan(userPrompt);
  if (matches.length === 0) {
    emitEmpty();
    return;
  }

  // 输出提示，让宿主模型调用 scan_message MCP 工具入队
  const types = matches.map((m) => m.patternType).join(", ");
  const hint = `[ai-memory] 检测到记忆信号（${types}），仅在明确、可跨项目复用且不含敏感信息时，使用可用的 scan_message 工具处理相关原句。`;
  if (zcode) {
    process.stdout.write(JSON.stringify({ additionalContext: hint }));
  } else {
    console.log(hint);
  }
}

main().catch(() => {
  if (process.argv.includes("--zcode")) {
    process.stdout.write("{}");
  }
  process.exit(0);
});
