import { execFile, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, dirname, isAbsolute, join, resolve } from 'node:path'
import { promisify } from 'node:util'
import { RemoteError } from './remote.js'
import { remoteProtocol } from './sync.js'

const exec = promisify(execFile)
const githubURL = /^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[a-z0-9_.-]+\/?$/i
const failure = '未能完成 GitHub 登录。请检查浏览器和 Git Credential Manager，然后重试。'
const fixedArgs = ['github', 'login', '--browser']

function environment() {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_CEILING_DIRECTORIES: dirname(tmpdir()) }
  // Do not run inside a selected repo. GCM owns the login, UI and credential store.
  for (const key of Object.keys(env)) {
    if (/^(GIT_(DIR|EXEC_PATH|WORK_TREE|COMMON_DIR|ASKPASS|TRACE.*)|GCM_TRACE.*)$/i.test(key)) delete env[key]
  }
  return env
}

async function detect(github, signal) {
  const opts = { cwd: tmpdir(), env: environment(), windowsHide: true, signal, timeout: 3500, maxBuffer: 32768 }
  const git = async (...args) => (await exec('git', args, opts)).stdout.trim()
  let execPath
  try { execPath = await git('--exec-path') }
  catch { return { git: false } }
  if (!github) return { git: true }
  try {
    // No credential fill/list. A missing or unrelated credential helper is not a login failure.
    const helper = await git('config', '--get-urlmatch', 'credential.helper', 'https://github.com')
    if (helper !== 'manager') return { git: true }
    const name = process.platform === 'win32' ? 'git-credential-manager.exe' : 'git-credential-manager'
    const dirs = [execPath, resolve(execPath, '../../bin'), ...(process.env.PATH ?? '').split(delimiter)]
    for (const dir of new Set(dirs.filter(isAbsolute))) {
      const file = join(dir, name)
      if (!(await stat(file).catch(() => null))?.isFile()) continue
      const { stdout } = await exec(file, [...fixedArgs.slice(0, 2), '--help'], opts)
      if (stdout.includes('--browser') && stdout.includes('--device')) return { git: true, file }
    }
  } catch { /* Older Git/GCM or an unsupported helper. Keep normal Git access available. */ }
  return { git: true }
}

function openBrowser(file, signal) {
  // Start GCM directly. Cancelling the parent git wrapper could leave the helper waiting.
  // Never pipe an account name, device code, credential, or any other output to DSH.
  return new Promise((resolve, reject) => {
    const child = spawn(file, fixedArgs, {
      cwd: tmpdir(), env: environment(), windowsHide: true, stdio: 'ignore', signal
    })
    child.once('error', reject)
    child.once('exit', code => code === 0 ? resolve() : reject(new Error()))
  })
}

export function githubLogin(desktop, inspect = detect, launch = openBrowser) {
  let job, starting = false, disposed = false
  async function check(remote, signal) {
    const protocol = remoteProtocol(remote)
    if (!protocol) throw new RemoteError('请填写不含密码、令牌或参数的仓库地址。')
    const github = protocol === 'https' && githubURL.test(remote) && !/\/\.{1,2}\/?$/.test(remote)
    const { git, file } = await inspect(github, signal)
    const manager = Boolean(github && file)
    return { file, data: { protocol, github, git, manager, desktop, browser: desktop && manager } }
  }
  function finish(task, status, message) {
    if (task.status !== 'waiting') return
    clearTimeout(task.timer)
    task.status = status
    task.message = message
    if (status !== 'success') task.controller.abort()
  }
  function state({ id, status, message }) { return { id, status, message } }
  async function start(remote, signal) {
    if (!desktop || !githubURL.test(remote) || !remoteProtocol(remote)) {
      throw new RemoteError('浏览器登录仅适用于 DSH 桌面端的 GitHub.com HTTPS 仓库。')
    }
    if (starting || job?.status === 'waiting') throw new RemoteError('已有登录正在进行，请先完成或取消。')
    starting = true
    try {
      const { file, data } = await check(remote, signal)
      if (!data.browser) throw new RemoteError('请安装并启用 Git Credential Manager，或使用已配置的 SSH 地址。')
      if (disposed || signal.aborted) throw new RemoteError('登录已取消。')
      const task = job = { id: randomUUID(), status: 'waiting', controller: new AbortController() }
      task.timer = setTimeout(() => finish(task, 'failed', '登录等待超时。请检查浏览器，或重新登录。'), 180000)
      task.timer.unref?.()
      Promise.resolve().then(() => launch(file, task.controller.signal)).then(
        () => finish(task, 'success'), () => finish(task, 'failed', failure))
      return state(task)
    } finally { starting = false }
  }
  function status(id, cancel = false) {
    if (!job || job.id !== id) throw new RemoteError('登录已过期，请重新登录。')
    if (cancel) finish(job, 'cancelled', '已停止等待登录。')
    return state(job)
  }
  function dispose() {
    disposed = true
    if (job) finish(job, 'cancelled')
  }
  return { access: async (remote, signal) => (await check(remote, signal)).data, start, status, dispose }
}
