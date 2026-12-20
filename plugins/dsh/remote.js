import { constants } from 'node:fs'
import { copyFile, lstat, mkdir, mkdtemp, readdir, realpath, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { cleanTree, commands, commit, dedicated, destination, localPath, remoteProtocol } from './sync.js'
import { validateLibrary, withLibraryWrite } from './guard.js'

export class RemoteError extends Error {}
const invalidUrl = '请填写不含密码、令牌或参数的 HTTPS、SSH 仓库地址，或本机 Git 裸仓库的绝对路径。'
const badRemote = '无法连接仓库，请核对 Git 地址、网络、SSH 主机信任及系统 Git 的访问权限。'
const badLibrary = '请使用完整的雾杉专用记忆库，核对 .meta/registry.yaml、正文和文件范围。'
const notEmpty = '远端已有内容。请改用空的私有仓库，或将远端记忆恢复到另一个空目录。'
const existing = '恢复目录必须为空。请新建目录，原有记忆不会被覆盖。'
const gitExists = '本地已有 Git 配置，请检查已有远端。为保护提交历史，不会替换原仓库。'

// Never echo Git output. It may include a URL, an account name or server-controlled text.
export function connectionTip(error, fallback) {
  const reason = typeof error.stderr === 'string' ? error.stderr : ''
  if (/host key verification failed|remote host identification has changed/i.test(reason)) {
    return 'SSH 主机身份未确认或已改变。请在运行 DSH 的电脑上核对服务器指纹后再试。'
  }
  if (/permission denied \(publickey|no supported authentication methods/i.test(reason)) {
    return 'SSH 未通过验证。请检查 DSH 所在电脑的 SSH 密钥和仓库访问权限。'
  }
  if (/could not resolve (host|hostname)|failed to connect|connection refused|network is unreachable|timed out/i.test(reason)) {
    return '无法连接仓库服务器。请检查主机地址、网络和代理后重试。'
  }
  if (/certificate (problem|verify failed)|SSL peer certificate/i.test(reason)) {
    return '无法验证服务器证书。请检查仓库域名、系统时间和证书信任设置。'
  }
  if (/repository .*not found|repository not found|returned error: 404/i.test(reason)) {
    return '找不到仓库或没有读取权限。请核对仓库地址和当前 Git 账号。'
  }
  if (/write access .*not granted|permission to .* denied|returned error: 403/i.test(reason)) {
    return '仓库拒绝访问。请检查当前账号的仓库权限，上传还需要写入权限。'
  }
  if (/authentication failed|could not read (username|password)|returned error: 401|terminal prompts disabled/i.test(reason)) {
    return 'Git 验证未通过。请在运行 DSH 的电脑上登录正确的账号，再测试连接。'
  }
  return fallback
}

// Git 诊断可能附带网址、凭据、目录或服务器响应，不直接传给设置页。
async function protect(work, fallback) {
  try { return await work() }
  catch (error) {
    if (error instanceof RemoteError) throw error
    if (error.code === 'ENOENT' && error.path === 'git') throw new RemoteError('未找到 Git，请先安装 Git 并重启 DSH。')
    if (error.name === 'AbortError' || error.killed) throw new RemoteError('操作已取消或超时，请核对连接和仓库状态后重试。')
    throw new RemoteError(connectionTip(error, fallback))
  }
}

async function stat(path) {
  try { return await lstat(path) }
  catch (error) { if (error.code !== 'ENOENT') throw error }
}

function protocolOf(url) {
  const protocol = remoteProtocol(url)
  if (!protocol) throw new RemoteError(invalidUrl)
  return protocol
}

async function isolated(parent, work) {
  const base = await realpath(parent)
  const dir = await mkdtemp(join(base, '.mistcedar-'))
  try { return await work(dir) }
  finally {
    if (dirname(dir) === base && await realpath(dir) === dir && (await lstat(dir)).isDirectory()) {
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  }
}

async function inspect(git, url) {
  if (await git('ls-remote', '--get-url', '--', url) !== url) {
    throw new RemoteError('Git 会自动改写该地址。请指定实际的远程仓库地址。')
  }
  const refs = await git('ls-remote', '--symref', '--', url)
  if (!refs) return { empty: true }
  const branches = [...refs.matchAll(/^[a-f0-9]+\trefs\/heads\/(.+)$/gm)].map(m => m[1])
  const head = /^ref: refs\/heads\/(.+)\tHEAD$/m.exec(refs)?.[1]
  const branch = branches.includes(head) ? head : branches.length === 1 ? branches[0] : null
  return branch ? { empty: false, branch } : { empty: false }
}

export async function probeRemote(url, signal = new AbortController().signal) {
  return protect(async () => {
    const protocol = protocolOf(url)
    if (protocol === 'file') {
      if (!(await stat(url))?.isDirectory() || !(await stat(join(url, 'HEAD')))?.isFile() ||
          !(await stat(join(url, 'config')))?.isFile() ||
          await commands(url, signal, protocol)('rev-parse', '--is-bare-repository') !== 'true') {
        throw new RemoteError('本机远端必须是独立的 Git 裸仓库，请勿选择工作区、普通目录或 .git 子目录。')
      }
    }
    return isolated(tmpdir(), dir => inspect(commands(dir, signal, protocol), url))
  }, badRemote)
}

export async function remoteInfo(dir) {
  try {
    const metadata = await stat(join(dir, '.git'))
    if (!metadata) return { remote: null }
    if (metadata.isDirectory() && (await stat(join(dir, '.git/config')))?.isFile()) {
      const current = await destination(commands(dir), dir)
      if (current) return { remote: current.url }
    }
  } catch { /* 隐藏带凭据、存在歧义或无法读取的地址。 */ }
  return { remote: null, blocked: true }
}

function checkDirectory(dir, url) {
  if (!localPath(dir)) throw new RemoteError('请选择本机的独立记忆目录，使用绝对路径。')
  if (protocolOf(url) === 'file') {
    const inside = relative(url, dir)
    if (!isAbsolute(inside) && inside !== '..' && !inside.startsWith('..' + sep)) {
      throw new RemoteError('记忆目录不能放在远端裸仓库内。')
    }
  }
}

async function prepare(stage, branch, url, signal) {
  const git = commands(stage, signal, protocolOf(url))
  await git('init', '--template=', '-b', branch)
  await git('remote', 'add', 'origin', url)
  const target = await destination(git, stage)
  if (!target || target.url !== url || target.remote !== 'origin' || target.branch !== branch) {
    throw new RemoteError('Git 远端地址或分支不一致，已停止接入。')
  }
  return git
}

async function requireLibrary(dir) {
  if (!(await stat(join(dir, '.meta/registry.yaml')))?.isFile() || !await dedicated(dir, true)) {
    throw new RemoteError(badLibrary)
  }
  await protect(() => validateLibrary(dir), badLibrary)
}

// 数据先在同一卷的临时目录验收。只复制专用库范围内的普通文件，绝不覆盖目标文件。
async function copyLibrary(from, to) {
  for (const entry of await readdir(from, { withFileTypes: true })) {
    if (entry.name === '.git') continue
    const path = join(from, entry.name)
    const target = join(to, entry.name)
    if (entry.isFile()) await copyFile(path, target, constants.COPYFILE_EXCL)
    else if (entry.isDirectory()) {
      await mkdir(target)
      for (const child of await readdir(path, { withFileTypes: true })) {
        if (!child.isFile()) throw new RemoteError(badLibrary)
        if (entry.name === '.meta' && /^candidates-queue/.test(child.name)) continue
        await copyFile(join(path, child.name), join(target, child.name), constants.COPYFILE_EXCL)
      }
    } else throw new RemoteError(badLibrary)
  }
}

export async function restoreRemote(url, dir, signal = new AbortController().signal) {
  return protect(async () => {
    checkDirectory(dir, url)
    if (await stat(dir) && (!(await lstat(dir)).isDirectory() || (await readdir(dir)).length)) throw new RemoteError(existing)
    const { empty, branch } = await probeRemote(url, signal)
    if (empty) throw new RemoteError('远端是空仓库。请先创建本地记忆库，再连接此远端。')
    if (!branch || branch.startsWith('-')) throw new RemoteError('找不到默认分支，请先在远端设置记忆库的默认分支。')
    await withLibraryWrite(dir, signal, async () => {
      if ((await readdir(dir)).length) throw new RemoteError(existing)
      await isolated(dirname(resolve(dir)), async stage => {
        const git = await prepare(stage, branch, url, signal)
        const ref = 'refs/remotes/origin/' + branch
        await protect(() => git('fetch', '--no-tags', '--no-recurse-submodules', 'origin',
          'refs/heads/' + branch + ':' + ref), badRemote)
        if (!await cleanTree(git, ref)) throw new RemoteError(badLibrary)
        await git('checkout', '--track', '-B', branch, 'origin/' + branch)
        await requireLibrary(stage)
        if ((await readdir(dir)).length) throw new RemoteError(existing)
        signal.throwIfAborted()
        await copyLibrary(stage, dir)
        await rename(join(stage, '.git'), join(dir, '.git'))
      })
    })
  }, '恢复失败，请检查记忆库完整性、目录写入权限及剩余空间。')
}

const markers = {
  '.gitignore': '.meta/candidates-queue*.yaml\n*.tmp-*\n',
  '.gitattributes': 'MEMORY.md merge=union\n.meta/registry.yaml merge=union\n.meta/pending-conflicts.yaml merge=union\n'
}

export async function connectRemote(url, dir, signal = new AbortController().signal) {
  return protect(async () => {
    checkDirectory(dir, url)
    if (await stat(join(dir, '.git'))) throw new RemoteError(gitExists)
    if (!(await stat(dir))?.isDirectory()) throw new RemoteError(badLibrary)
    if (!(await probeRemote(url, signal)).empty) throw new RemoteError(notEmpty)
    await withLibraryWrite(dir, signal, async () => {
      if (await stat(join(dir, '.git'))) throw new RemoteError(gitExists)
      await requireLibrary(dir)
      await isolated(dirname(resolve(dir)), async stage => {
        await copyLibrary(dir, stage)
        const additions = []
        for (const [file, contents] of Object.entries(markers)) {
          if (await stat(join(stage, file))) continue
          await writeFile(join(stage, file), '# --- mistcedar sync ---\n' + contents, { flag: 'wx' })
          additions.push(file)
        }
        await requireLibrary(stage)
        // 新建的本地裸仓库可能以 master 等作为初始分支，优先保留其 HEAD。
        const branch = protocolOf(url) === 'file'
          ? await commands(url, signal, 'file')('symbolic-ref', '--short', 'HEAD') : 'main'
        if (!branch || branch.startsWith('-')) throw new RemoteError('请核对裸仓库的默认分支。')
        const git = await prepare(stage, branch, url, signal)
        if (await git('ls-files', '-z', '--others', '--ignored', '--exclude-standard')) {
          throw new RemoteError('存在被 Git 忽略的记忆文件，请核对忽略规则后重试。')
        }
        await commit(git)
        if (!await cleanTree(git, 'HEAD')) throw new RemoteError(badLibrary)
        // 仅允许从无到有建立初始分支，不覆盖测试连接后其他客户端创建的分支。
        if (!(await inspect(git, url)).empty) throw new RemoteError(notEmpty)
        const ref = 'refs/heads/' + branch
        await protect(() => git('push', '--no-follow-tags', '--no-recurse-submodules', '-u',
          '--force-with-lease=' + ref + ':', 'origin', 'HEAD:' + ref),
          '首次推送未确认，请核对远端内容及写入权限后重试。')
        await protect(async () => {
          for (const file of additions) {
            await copyFile(join(stage, file), join(dir, file), constants.COPYFILE_EXCL)
          }
          await rename(join(stage, '.git'), join(dir, '.git'))
        }, '首次推送成功，本地关联未完成。请将远端记忆恢复到新的空目录。')
      })
    })
  }, '接入失败，请检查目录权限、记忆库完整性和 Git 配置。')
}
