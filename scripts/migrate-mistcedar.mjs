#!/usr/bin/env node
import { constants } from 'node:fs'
import { access, lstat, mkdir, mkdtemp, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import { homedir } from 'node:os'
import { basename, delimiter, join, resolve } from 'node:path'
import { migrateConfigWithInfo } from './migrate-mcp-config.mjs'

const home = homedir()
const usage = 'node scripts/migrate-mistcedar.mjs [--apply] [--mcp-file <path>]'
const defaults = [
  ['claude', join(home, '.claude.json')],
  ['permissions', join(home, '.claude', 'settings.json')],
  ['instructions', join(home, '.claude', 'CLAUDE.md')],
  ['reflect', join(home, '.claude', 'commands', 'mem-reflect.md')],
  ['codex', join(process.env.CODEX_HOME || join(home, '.codex'), 'config.toml')],
  ['zcode', join(home, '.zcode', 'cli', 'config.json')],
  ['dsh', join(process.env.DSH_HOME || join(home, '.dsh'), 'profiles', 'desktop', 'cordis.patch.yml')]
]

// Never execute a binary just to check that a direct command can be renamed.
async function hasCommand() {
  const extensions = process.platform === 'win32' ? ['.cmd', '.exe', '.bat'] : ['']
  for (const dir of (process.env.PATH || '').split(delimiter).filter(Boolean)) {
    for (const ext of extensions) {
      const file = join(dir, 'mistcedar' + ext)
      try {
        await access(file, constants.X_OK)
        if ((await stat(file)).isFile()) return true
      } catch { /* try next directory */ }
    }
  }
  return false
}

function transform(kind, text) {
  if (kind === 'reflect') {
    // Limit this edit to the shipped command's explicit server references.
    return {
      text: text
        .replace('使用 `ai-memory-engine` 的 `get_extract_prompt`',
          '使用 `mistcedar` 的 `get_extract_prompt`')
        .replaceAll('**ai-memory-engine** MCP Server', '**mistcedar** MCP Server')
        .replaceAll('调用 **ai-memory-engine** 的', '调用 **mistcedar** 的')
    }
  }
  return migrateConfigWithInfo(kind, text)
}

async function inspect(kind, file) {
  let info
  try { info = await lstat(file) } catch (error) {
    if (error.code === 'ENOENT' && kind !== 'mcp') return
    throw error
  }
  let target = file
  if (info.isSymbolicLink()) {
    try {
      target = await realpath(file)
      info = await lstat(target)
    } catch (error) {
      if (error.code === 'ENOENT' && kind !== 'mcp') return
      throw new Error('软链目标不存在或无法访问，请手动检查 ' + file)
    }
  }
  if (!info.isFile() || info.nlink !== 1) throw new Error('跳过链接或特殊文件，请手动检查 ' + file)
  const raw = await readFile(target)
  const before = raw.toString('utf8')
  if (!before.includes('ai-memory-engine') && !before.includes('\\u')) return
  if (!raw.equals(Buffer.from(before))) throw new Error('配置不是 UTF-8 文件 ' + target)
  const { text, requiresNewCommand } = transform(kind, before)
  if (text === before) return
  if (transform(kind, text).text !== text) throw new Error('复查配置时发现未完成的更改 ' + target)
  return { file: target, before, text, requiresNewCommand, mode: info.mode & 0o777 }
}

async function replace({ file, mode }, expected, next) {
  const tmp = file + '.mistcedar-' + randomUUID()
  try {
    await writeFile(tmp, next, { flag: 'wx', mode })
    if ((await readFile(file, 'utf8')) !== expected) throw new Error('配置已变化，请重试 ' + file)
    await rename(tmp, file)
  } finally {
    await unlink(tmp).catch(() => {})
  }
}

async function migrate(args) {
  if (args.includes('--help')) return console.log(usage + '\n默认仅预览。加 --apply 备份并更新 MCP 配置。')
  const files = [...defaults]
  const apply = args.includes('--apply')
  while (args.length) {
    const arg = args.shift()
    if (arg === '--apply') continue
    if (arg !== '--mcp-file' || !args[0] || args[0].startsWith('--')) throw new Error(usage)
    const file = resolve(args.shift())
    if (!files.some(([, name]) => name === file)) files.push(['mcp', file])
  }
  const changes = []
  const seenTargets = new Set()
  for (const [kind, file] of files) {
    let change
    try { change = await inspect(kind, file) } catch (error) {
      throw new Error(file + ' — ' + error.message)
    }
    if (change && !seenTargets.has(change.file)) {
      seenTargets.add(change.file)
      changes.push(change)
    }
  }
  if (!changes.length) return console.log('未发现需要更新的配置。')
  changes.forEach(c => console.log('待更新 ' + c.file))
  if (changes.some(c => c.requiresNewCommand) && !(await hasCommand())) {
    throw new Error('找不到 mistcedar 命令。请先安装本地编译的命令，或在配置中改用 node 和服务入口的绝对路径。')
  }
  if (!apply) return console.log('仅预览，未写入文件。加 --apply 执行。')

  const base = join(home, '.mistcedar', 'backups')
  await mkdir(base, { recursive: true, mode: 0o700 })
  const backup = await mkdtemp(join(base, 'mcp-'))
  console.log('配置备份目录 ' + backup)
  for (const [i, change] of changes.entries()) {
    const name = i + '-' + basename(change.file)
    await writeFile(join(backup, name), change.before, { flag: 'wx', mode: 0o600 })
    console.log(name + ' ← ' + change.file)
  }
  const done = []
  try {
    for (const change of changes) {
      await replace(change, change.before, change.text)
      done.push(change)
    }
  } catch (error) {
    for (const change of done.reverse()) {
      try { await replace(change, change.text, change.before) }
      catch { console.error('请用备份核对 ' + change.file) }
    }
    throw error
  }
  console.log('已更新 MCP 配置，请重新加载对应客户端。记忆目录和启动路径保持原样。')
}

migrate(process.argv.slice(2)).catch(error => {
  console.error(error.message)
  process.exitCode = 1
})
