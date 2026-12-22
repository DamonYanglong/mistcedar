import yaml from 'js-yaml'

const oldName = 'ai-memory-engine'
const newName = 'mistcedar'
const conflict = new Error('同一配置中存在冲突的 MCP 标识，请先手动核对。')

// 只记录要替换的文本区间。配置中可能含有密钥、精度超出 JS 的数字和用户注释，
// 不把整份文件重新序列化，也不向上层传递带原文片段的解析器错误。
function structured(kind, source, edit) {
  const dsh = kind === 'dsh'
  if (!dsh) JSON.parse(source)
  const stack = []
  const children = new WeakMap()
  let anchored = false
  const root = yaml.load(source, {
    schema: yaml.JSON_SCHEMA,
    listener(event, state) {
      if (event === 'open') return stack.push({ start: state.position, nodes: [] })
      const { start, nodes } = stack.pop()
      const value = state.result
      if (state.anchor) anchored = true
      if (value && typeof value === 'object' && !children.has(value)) children.set(value, nodes)
      stack.at(-1)?.nodes.push({ start, end: state.position, value })
    }
  })

  function rename(parent, key, isKey = false) {
    const nodes = children.get(parent)
    const pos = Array.isArray(parent) ? key : nodes.findIndex((n, i) => i % 2 === 0 && n.value === key)
    if (pos < 0) throw new Error()
    const node = nodes[pos + (Array.isArray(parent) || isKey ? 0 : 1)]
    const raw = source.slice(node.start, node.end)
    const value = isKey ? key : parent[key]
    if (node.value !== value) throw new Error()
    if (dsh) {
      // 锚点、别名等不能保证只影响一个标量，留给用户核对。
      if (![value, '"' + value + '"', "'" + value + "'"].includes(raw.trim())) throw new Error()
    } else if (JSON.parse(raw) !== value) throw new Error()
    let replacement = raw.replace(oldName, newName)
    if (!dsh && JSON.parse(replacement) !== value.replace(oldName, newName)) {
      replacement = JSON.stringify(value.replace(oldName, newName))
    }
    edit(node.start, node.end, replacement)
  }

  if (dsh) {
    if (!root) return
    const entries = root.flatMap(op => Object.values(op ?? {}).flat()).filter(Boolean)
    const client = item => item.name === '@deepseek-ai/dsh-mcp-client'
    const targets = entries.filter(item => client(item) &&
      (item.id === 'mcp-' + oldName || item.config?.serverName === oldName))
    if (!targets.length) return
    if (anchored) throw new Error()
    const [target] = targets
    if (targets.length > 1 || entries.some(item => item !== target &&
      (item.id === 'mcp-' + newName || (client(item) && item.config?.serverName === newName)))) throw conflict
    if (target.id === 'mcp-' + oldName) rename(target, 'id')
    if (target.config?.serverName === oldName) rename(target.config, 'serverName')
    if (target.config?.command === oldName) {
      rename(target.config, 'command')
      return true
    }
    return
  }

  if (kind === 'permissions') {
    const lists = ['allow', 'deny', 'ask'].map(k => root.permissions?.[k]).filter(Array.isArray)
    const matches = (rule, name) => typeof rule === 'string' &&
      (rule === 'mcp__' + name || rule.startsWith('mcp__' + name + '__'))
    const rules = lists.flat()
    if (rules.some(r => matches(r, oldName)) && rules.some(r => matches(r, newName))) throw conflict
    for (const list of lists) list.forEach((rule, i) => {
      if (matches(rule, oldName)) rename(list, i)
    })
    return
  }

  let command = false
  const configs = kind === 'claude' ? [root, ...Object.values(root.projects ?? {})] : [root]
  for (const config of configs) {
    const servers = kind === 'zcode' ? config?.mcp?.servers : config?.mcpServers
    if (!servers || !Object.hasOwn(servers, oldName)) continue
    if (Object.hasOwn(servers, newName)) throw conflict
    rename(servers, oldName, true)
    if (servers[oldName]?.command === oldName) {
      command = true
      rename(servers[oldName], 'command')
    }
  }
  return command
}

function codex(source, edit) {
  // 屏蔽注释及多行字符串中的示例表头，保留原始行号和字符位置。
  const visible = source.replace(/"""(?:\\[\s\S]|(?!""")[^\\])*"""|'''[\s\S]*?'''|"(?:\\.|[^"\\])*"|'[^']*'|#.*/g,
    s => /^(?:#|"""|''')/.test(s) ? s.replace(/./g, ' ') : s)
  const header = /^\s*\[\s*(?:"mcp_servers"|'mcp_servers'|mcp_servers)\s*\.\s*(["']?)(ai-memory-engine|mistcedar)\1\s*(\..+?)?\]\s*$/d
  const direct = /^\s*(?:command|"command"|'command')\s*=\s*(["'])(ai-memory-engine)\1\s*$/d
  const names = new Set()
  let inServer = false
  let command = false
  for (const { 0: line, index } of visible.matchAll(/^.+$/gm)) {
    if (/^\s*\[/.test(line)) {
      const table = header.exec(line)
      inServer = table?.[2] === oldName && !table[3]
      if (table) names.add(table[2])
      if (table?.[2] === oldName) edit(index + table.indices[2][0])
    } else if (inServer) {
      const match = direct.exec(line)
      if (match) {
        command = true
        edit(index + match.indices[2][0])
      }
    }
  }
  if (names.size > 1) throw conflict
  return command
}

function instructions(source, edit) {
  const markers = [...source.matchAll(/^[ \t]*<!-- (ai-memory-engine|mistcedar) -->[ \t]*$/gmd)]
  if (!markers.some(m => m[1] === oldName)) return
  if (markers.length > 1) throw conflict
  const [marker] = markers
  edit(marker.indices[1][0])
  const section = source.slice(marker.index).split(/(?<=\n)/, 12)
  const intro = '记忆通过 ai-memory-engine MCP Server 管理，使用 store_memory / get_memory_stats 等工具操作。'
  const guidedPrefix = '- 客户端提供 `ai-memory-engine` 的 '
  let offset = marker.index
  for (const raw of section) {
    const line = raw.trimEnd()
    if (/^#/.test(line) && line !== '## AI 记忆库') break
    if (line === intro) {
      edit(offset + intro.indexOf(oldName))
      break
    }
    if (line.startsWith(guidedPrefix)) {
      edit(offset + guidedPrefix.indexOf(oldName))
      break
    }
    offset += raw.length
  }
}

export function migrateConfigWithInfo(kind, source) {
  const bom = source.startsWith('\uFEFF') ? '\uFEFF' : ''
  source = source.slice(bom.length)
  const edits = []
  const edit = (start, end = start + oldName.length, value = newName) => edits.push({ start, end, value })
  let command
  try {
    if (kind === 'codex') command = codex(source, edit)
    else if (kind === 'instructions') instructions(source, edit)
    else if (['mcp', 'claude', 'zcode', 'permissions', 'dsh'].includes(kind)) command = structured(kind, source, edit)
    else throw new Error()
  } catch (error) {
    if (error === conflict) throw conflict
    throw new Error('配置格式异常或不支持，已停止迁移。')
  }
  for (const { start, end, value } of edits.sort((a, b) => b.start - a.start)) {
    source = source.slice(0, start) + value + source.slice(end)
  }
  return { text: bom + source, requiresNewCommand: !!command }
}

export function migrateConfig(kind, source) {
  return migrateConfigWithInfo(kind, source).text
}
