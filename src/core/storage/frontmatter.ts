import yaml from "js-yaml";

type Fields = Record<string, unknown>;

/** Preserve the original header verbatim when only the Markdown body changes. */
export function splitMarkdown(raw: string) {
  const bom = raw.startsWith("\uFEFF") ? "\uFEFF" : "";
  const text = raw.slice(bom.length);
  const eol = text.match(/\r?\n/)?.[0] ?? "\n";
  const start = /^---(?!-)([^\r\n]*)(?:\r?\n|$)/.exec(text);
  if (!start) return { data: {} as Fields, content: text, prefix: bom, bom, eol };
  if (!/^(?:ya?ml)?$/i.test(start[1].trim())) throw new Error("记忆文件头仅支持 YAML。");
  const rest = text.slice(start[0].length);
  const end = /^---[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (!end) throw new Error("记忆文件头缺少结束分隔线。");
  const content = rest.slice(end.index + end[0].length);
  const prefix = raw.slice(0, raw.length - content.length);
  // CORE_SCHEMA leaves dates as strings and accepts no executable/custom tags.
  // Never select a parser from a language name supplied by a memory file.
  let data: unknown;
  try {
    data = yaml.load(rest.slice(0, end.index), { schema: yaml.CORE_SCHEMA });
  } catch {
    throw new Error("记忆文件头不是有效的 YAML 数据。");
  }
  if (data === undefined) data = {};
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new Error("记忆文件头需要键值对。");
  }
  return { data: data as Fields, content, prefix, bom, eol };
}

export function joinMarkdown(content: string, data: Fields, { bom = "", eol = "\n" } = {}) {
  // The default dumper quotes date-like strings for compatibility with older readers.
  const fields = yaml.dump(data, { lineWidth: -1 }).replace(/\n/g, eol);
  return bom + "---" + eol + fields + "---" + eol + content;
}
