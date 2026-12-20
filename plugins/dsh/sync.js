import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readFile, readdir, realpath, unlink, writeFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { promisify } from 'node:util'
import { Storage } from '../../src/core/storage/index.ts'
import { validateLibrary, withLibraryWrite } from './guard.js'

const exec = promisify(execFile)
const syncMarker = /^# --- (?:mistcedar|ai-memory(?:-engine)?) sync ---\r?$/m
const folders = new Set(['.meta', 'principles', 'details', 'cases'])
const queue = /^\.meta\/candidates-queue(?:\.[^/\\]+)?\.yaml$/
const shared = /^(?:\.gitignore|\.gitattributes|(?:MEMORY|GUIDE)\.md|\.meta\/(?:registry|pending-conflicts)\.yaml|(?:principles|cases|details)\/[^./\\:\x00-\x1f][^/\\:\x00-\x1f]*\.md)$/

async function stat(path) {
  try { return await lstat(path) }
  catch (error) {
    if (error.code !== 'ENOENT') throw error
  }
}

// 仅允许专用库。即使额外文件被 .gitignore 忽略，也不把项目目录当作记忆库。
export async function dedicated(dir, explicit) {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (entry.name === '.git' && entry.isDirectory()) continue
    if (entry.isFile() && shared.test(entry.name)) continue
    if (!entry.isDirectory() || !folders.has(entry.name)) return false
    for (const file of await readdir(join(dir, entry.name), { withFileTypes: true })) {
      const path = entry.name + '/' + file.name
      if (!file.isFile() || !(shared.test(path) || queue.test(path))) return false
    }
  }
  if (explicit) return true
  for (const file of ['.gitignore', '.gitattributes']) {
    const path = join(dir, file)
    if (!(await stat(path))?.isFile() || !syncMarker.test(await readFile(path, 'utf8'))) return false
  }
  return (await stat(join(dir, '.meta/registry.yaml')))?.isFile() || 'empty'
}

export function commands(dir, signal, protocol) {
  const env = {
    ...process.env, GIT_CEILING_DIRECTORIES: dirname(dir), GIT_TERMINAL_PROMPT: '0',
    GCM_INTERACTIVE: 'Never', SSH_ASKPASS_REQUIRE: 'never', GIT_LITERAL_PATHSPECS: '1',
    GIT_AUTHOR_NAME: 'MistCedar', GIT_AUTHOR_EMAIL: 'mistcedar@localhost',
    GIT_COMMITTER_NAME: 'MistCedar', GIT_COMMITTER_EMAIL: 'mistcedar@localhost'
  }
  for (const key of ['DIR', 'WORK_TREE', 'COMMON_DIR', 'INDEX_FILE', 'OBJECT_DIRECTORY', 'ALTERNATE_OBJECT_DIRECTORIES']) {
    delete env['GIT_' + key]
  }
  // 初次接入时限制传输协议。继承宿主更严格的离线限制，禁止交互式 SSH 阻塞桌面端。
  if (protocol) {
    env.GIT_ALLOW_PROTOCOL = env.GIT_ALLOW_PROTOCOL == null || env.GIT_ALLOW_PROTOCOL.split(':').includes(protocol)
      ? protocol : ''
  }
  if (protocol === 'ssh' && !env.GIT_SSH && !env.GIT_SSH_COMMAND) {
    env.GIT_SSH_COMMAND = 'ssh -o BatchMode=yes -o StrictHostKeyChecking=yes -o ConnectTimeout=7'
  }
  return async (...args) => {
    const { stdout } = await exec('git', ['-C', dir, '-c', 'core.hooksPath=' + join(dir, '.git', 'HEAD'),
      '-c', 'commit.gpgSign=false', '-c', 'submodule.recurse=false', ...args], {
      env, signal, windowsHide: true, timeout: 8000, maxBuffer: 8 * 1024 * 1024
    })
    return stdout.trimEnd()
  }
}

export function localPath(path) {
  return typeof path === 'string' && isAbsolute(path) && !/^[\\/]{2}|[\x00-\x1f\x7f]/.test(path) &&
    (process.platform !== 'win32' || /^[A-Za-z]:[\\/]/.test(path)) &&
    !path.split(/[\\/]/).includes('..') && resolve(path) !== dirname(resolve(path))
}

export function remoteProtocol(url) {
  if (typeof url !== 'string' || url.length > 2048 || url !== url.trim() || /[\x00-\x1f\x7f]/.test(url)) {
    return
  }
  if (localPath(url)) return 'file'
  if (/(?:github_pat_|gh[pousr]_|glpat-)[a-zA-Z0-9_-]+|-----BEGIN [^\n]*PRIVATE KEY-----/.test(url)) return
  // SSH 仅接收主机、可选用户名和仓库路径，禁止选项、shell 片段和带凭据的 HTTP URL。
  if (!/[\s\\?#%"'`$|&;<>()[\]{}!]/.test(url)) {
    if (/^(?:https|ssh):\/\//.test(url)) {
      let parsed
      try { parsed = new URL(url) } catch { return }
      if (!parsed.hostname || parsed.hostname.startsWith('-') || parsed.pathname.length < 2 ||
          parsed.password || (parsed.protocol === 'https:' && url.includes('@')) ||
          (parsed.username && !/^[\w.][\w.-]{0,63}$/.test(parsed.username))) return
      return parsed.protocol.slice(0, -1)
    }
    if (/^[\w.][\w.-]{0,63}@[\w][\w.-]*:[\w~/.][\w~/.+-]*$/.test(url)) return 'ssh'
    // ~/.ssh/config 里的别名可自带用户名，例如 nas:/srv/memory.git。
    if (!/^(?:file|http|https|ssh|git|ext):/i.test(url) && /^[\w][\w.-]+:\/[\w~.][\w~/.+-]*$/.test(url)) return 'ssh'
  }
}

// 不依赖父仓库、全局默认推送目标或多个 URL 的顺序。
export async function destination(git, dir) {
  const top = await git('rev-parse', '--show-toplevel')
  if (!top || relative(await realpath(top), await realpath(dir))) return
  const remotes = await git('remote', '-v')
  if (!remotes) return null
  const match = /^([\w.-]+)\t(.+) \(fetch\)\r?\n\1\t\2 \(push\)$/.exec(remotes)
  if (!match || match[1].startsWith('-') || !remoteProtocol(match[2])) return
  const branch = await git('symbolic-ref', '--short', 'HEAD')
  return { remote: match[1], url: match[2], branch, ref: 'refs/remotes/' + match[1] + '/' + branch }
}

const records = output => output.split('\0').filter(Boolean)

export async function cleanTree(git, ref) {
  const files = records(await git('ls-tree', '-rz', ref))
  return files.every(line => /^100(?:644|755) blob [a-f0-9]+\t/.test(line) &&
    shared.test(line.slice(line.indexOf('\t') + 1)))
}

// 不使用 git add -A，也不将其他程序已暂存的内容一起提交。
export async function commit(git, merging = false) {
  const status = records(await git('status', '--porcelain', '-z', '--no-renames', '--untracked-files=all'))
  const paths = []
  for (const row of status) {
    const path = row.slice(3)
    if (row.startsWith('?? ') && queue.test(path)) continue
    if (!shared.test(path) || (!merging && !['??', ' M', ' D'].includes(row.slice(0, 2)))) throw new Error()
    paths.push(path)
  }
  if (paths.length) await git('add', '--', ...paths)
  if (merging || paths.length) await git('commit', '-m', 'memory: sync MistCedar library')
}

async function pull(git, dir, target, explicit) {
  const { remote, ref, branch } = target
  await git('fetch', '--no-tags', '--no-recurse-submodules', '--refmap=', remote, 'refs/heads/' + branch + ':' + ref)
  const incoming = await git('rev-parse', '--verify', ref)
  if (incoming === await git('rev-parse', 'HEAD')) return
  if (!await cleanTree(git, incoming)) throw new Error()
  const base = await git('merge-base', 'HEAD', incoming)
  if (base === incoming) return
  await commit(git)
  const fastForward = base === await git('rev-parse', 'HEAD')
  try {
    // 快进会绕过 --no-commit。先保留可撤销的合并现场，验证通过才移动本地分支。
    await git('merge', '--no-ff', '--no-edit', '--no-commit', incoming)
    if (await dedicated(dir, explicit) !== true) throw new Error()
    if (fastForward) {
      await validateLibrary(dir)
      await git('merge', '--abort')
      await git('merge', '--ff-only', incoming)
    } else {
      // 两台设备各自新增记录后，union 合并的索引需要从独立文件重建。
      await new Storage(dir).rebuild()
      await validateLibrary(dir)
      await commit(git, true)
    }
  } catch (error) {
    if (await stat(join(dir, '.git/MERGE_HEAD'))) await commands(dir)('merge', '--abort')
    throw error
  }
}

async function push(git, target) {
  await commit(git)
  const head = await git('rev-parse', 'HEAD')
  const base = await git('rev-parse', '--verify', target.ref)
  if (base === head) return
  await git('merge-base', '--is-ancestor', base, head)
  // HEAD 干净仍可能有待推送的旧提交含无关文件。检查整段历史并固定已核对的提交。
  const paths = await git('log', '-m', '--format=', '--name-only', '-z', '--no-renames', base + '..' + head)
  if (!records(paths).every(path => shared.test(path)) || !await cleanTree(git, head)) throw new Error()
  // 已验证只允许快进。若拉取后远端分支已更新或删除，拒绝覆盖或重新创建。
  const branch = 'refs/heads/' + target.branch
  await git('push', '--no-follow-tags', '--no-recurse-submodules', '--force-with-lease=' + branch + ':' + base,
    target.remote, head + ':' + branch)
}

export const remoteId = url => createHash('sha256').update(url).digest('hex')

export function librarySync(dir, setting, report, logger, expectedId) {
  const targets = new WeakMap()
  return async (action, signal, agent) => {
    if (setting === false) return
    try {
      if (!(await stat(dir))?.isDirectory() ||
          !(await stat(join(dir, '.git')))?.isDirectory() ||
          !(await stat(join(dir, '.git/config')))?.isFile()) return report('local')
      const eligibility = await dedicated(dir, setting === true)
      if (eligibility !== true) {
        report('skipped')
        return eligibility === 'empty' ? 'empty' : undefined
      }
      const git = commands(dir, signal)
      const result = await withLibraryWrite(dir, signal, async () => {
        if (!(await stat(join(dir, '.git')))?.isDirectory() || await stat(join(dir, '.git/MERGE_HEAD')) ||
            await dedicated(dir, setting === true) !== true) return report('skipped')
        const current = await destination(git, dir)
        if (current === null) return report('local')
        if (!current || (expectedId && remoteId(current.url) !== expectedId)) return report('skipped')
        // 待推标记只放在本机 .git，绑定已核对的远端与分支，不写入网址、凭据或正文。
        const key = createHash('sha256').update(JSON.stringify(current)).digest('hex')
        const pending = join(dir, '.git', 'mistcedar-pending-' + key)
        if ((targets.has(agent) || action !== 'pull') && targets.get(agent) !== key) return report('skipped')
        const ignored = await git('ls-files', '-z', '--others', '--ignored', '--exclude-standard')
        if (records(ignored).some(path => shared.test(path))) return report('skipped')
        if (!await cleanTree(git, 'HEAD')) throw new Error()
        if (action === 'pull') {
          targets.set(agent, key)
          report('pulling')
          await pull(git, dir, current, setting === true)
          return (await stat(pending))?.isFile() ? 'pending' : true
        }
        if (!(await stat(pending))) await writeFile(pending, '', { flag: 'wx', mode: 0o600 })
        if (action === 'pending') return
        report('pushing')
        await push(git, current)
        await unlink(pending)
        return true
      })
      if (result === true) report('synced')
      return result
    } catch {
      report('error')
      if (!signal.aborted) {
        logger.warn('记忆库同步未完成，已保留本地数据。下轮会重试，请检查远端和网络。')
      }
      return false
    }
  }
}
