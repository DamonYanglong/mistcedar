import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs'
import { lstat, mkdir, readdir, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join, parse, resolve } from 'node:path'
import { validateLibrary, withLibraryWrite } from './guard.js'
import { connectRemote, probeRemote, remoteInfo, RemoteError, restoreRemote } from './remote.js'
import { librarySync, remoteId, syncProvider } from './sync.js'
import { json, libraryDirectory } from './viewer.js'
import { githubLogin } from './auth.js'

class Notice extends Error {}
const registry = dir => join(dir, '.meta', 'registry.yaml')
const wait = '正在读写记忆库，请稍后重试。'
const reload = '设置已变更，请刷新记忆页再试。'
const invalid = '请检查填写的设置，再试一次。'

// Owner actions use host paths. Do not resolve relative paths against the DSH workspace.
function folder(value, allowRoot = false) {
  if (typeof value !== 'string' || value.length > 4096 || value.trim() !== value ||
      !isAbsolute(value) || /^[\\/]{2}|[\x00-\x1f]/.test(value) ||
      (process.platform === 'win32' && (!/^[a-z]:[\\/]/i.test(value) || /[:*?"<>|]/.test(value.slice(2)))) ||
      value.split(/[\\/]/).some(s => s === '..' || s.toLowerCase() === '.git' || s === '.meta')) {
    throw new Notice('请使用 DSH 所在电脑的本地绝对路径。')
  }
  const path = resolve(value)
  if (!allowRoot && (dirname(path) === path || path === homedir())) {
    throw new Notice('请选择单独的记忆文件夹，不能直接使用主目录或磁盘根目录。')
  }
  return path
}

async function folders(input) {
  const directory = folder(input || homedir(), true)
  try {
    const roots = [...new Set([homedir(), parse(homedir()).root, parse(directory).root])]
    const entries = await readdir(directory, { withFileTypes: true })
    const names = entries.filter(d => d.isDirectory() && !d.name.startsWith('.') && !d.name.startsWith('$'))
      .map(d => d.name).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }))
    return { directory, parent: dirname(directory) === directory ? null : dirname(directory), roots, folders: names }
  } catch {
    throw new Notice('无法打开这个目录。请检查访问权限或直接输入完整路径。')
  }
}

async function create(dir, signal) {
  try {
    await withLibraryWrite(dir, signal, async () => {
      if ((await readdir(dir)).length) throw new Notice('目录内已有文件。请选择空目录，已有记忆请使用“打开已有库”。')
      await mkdir(join(dir, '.meta'), { mode: 0o700 })
      await writeFile(registry(dir), JSON.stringify({ entries: [], lastUpdated: new Date().toISOString() }) + '\n',
        { mode: 0o600, flag: 'wx' })
    })
  } catch (error) {
    if (error instanceof Notice) throw error
    throw new Notice('无法创建记忆库。请选择可写的空目录，勿使用已有项目或记忆库。')
  }
}

async function checkLibrary(dir) {
  try {
    if (!(await lstat(registry(dir))).isFile()) throw new Error()
    await validateLibrary(dir)
  } catch {
    throw new Notice('未找到完整的雾杉记忆库。请选择含 .meta/registry.yaml 和记忆正文的目录，或新建本地库。')
  }
}

// Only persist a local path, the sync preference, a destination fingerprint and a timestamp.
// Never rewrite cordis.patch.yml or the user's other clients.
function save(file, value) {
  const temp = file + '.' + randomUUID() + '.tmp'
  try {
    writeFileSync(temp, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 })
    renameSync(temp, file)
  } catch {
    try { unlinkSync(temp) } catch {}
    throw new Notice('无法保存配置。请检查 DSH 配置目录的写入权限。')
  }
}

function load(file) {
  if (!file) return
  try {
    const stat = lstatSync(file)
    if (!stat.isFile() || stat.size > 16384) throw new Error()
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    if (error.code !== 'ENOENT') throw new Notice('无法读取雾杉配置。')
  }
}

export function librarySettings(profile, config, version, logger, desktop = false) {
  const auth = githubLogin(desktop)
  const file = profile && isAbsolute(profile) ? join(profile, 'mistcedar.settings.json') : null
  const token = randomUUID()
  const defaultDirectory = libraryDirectory(config)
  let writing = false, users = 0, broken = false
  let stored
  try {
    stored = load(file)
    if (stored !== undefined && (!stored || folder(stored.directory) !== stored.directory ||
        typeof stored.auto !== 'boolean' || (stored.auto && !/^[a-f0-9]{64}$/.test(stored.target)))) throw new Error()
  } catch {
    broken = true
    stored = undefined
    logger.warn('雾杉配置损坏，已暂停自动读写。请在设置中重新选择记忆库。')
  }

  function snapshot(dir, gitSync, source, lastSync = null, target) {
    const state = {
      dir, gitSync, source, revision: randomUUID(), lastSync, target,
      sync: gitSync === false ? 'off' : lastSync ? 'synced' : 'pending',
      report(status) {
        if (state !== current) return
        state.sync = status
        if (status !== 'synced') return
        state.lastSync = new Date().toISOString()
        if (file && source === 'settings') {
          try { save(file, { directory: dir, auto: gitSync, target, lastSync: state.lastSync }) }
          catch { logger.warn('无法记录上次同步时间。') }
        }
      }
    }
    return state
  }
  const initialSource = config.memoryDir != null ? 'config' : process.env.MEMORY_DIR != null ? 'environment' : 'default'
  let current = stored
    ? snapshot(stored.directory, stored.auto, 'settings',
        typeof stored.lastSync === 'string' && Number.isFinite(Date.parse(stored.lastSync)) ? stored.lastSync : null,
        stored.target)
    : snapshot(defaultDirectory, broken ? false : config.gitSync, initialSource)
  const missing = () => broken || (current.source === 'settings' && !existsSync(registry(current.dir)))

  async function info() {
    const state = current
    const location = await remoteInfo(state.dir)
    const changed = Boolean(state.target && location.remote && state.target !== remoteId(location.remote))
    const initialized = !broken && existsSync(registry(state.dir))
    const unavailable = missing()
    return {
      version, directory: state.dir, defaultDirectory, source: state.source, initialized,
      ...location, blocked: !!location.blocked, token, revision: state.revision,
      // 目录不是 Git 仓库时，看看是否落在网盘等第三方同步范围内；识别不到为 null。
      provider: (await syncProvider(state.dir)) ?? null,
      auto: !changed && state.gitSync !== false && !!location.remote,
      lastSync: changed ? null : state.lastSync, unavailable, changed,
      sync: unavailable ? 'error' : location.blocked && state.gitSync !== false ? 'skipped'
        : changed ? 'skipped' : !location.remote && !location.blocked ? 'local' : state.sync
    }
  }

  async function change(input, signal) {
    const { action, remote, auto } = input
    if (!file) throw new Notice('未取得 DSH 配置目录，请在桌面端或 Web 配置中重新加载插件。')
    const old = current
    const switching = ['create', 'open', 'restore'].includes(action)
    const dir = switching ? folder(input.directory) : old.dir
    if (switching) {
      for (let parent = dirname(dir); parent !== dirname(parent); parent = dirname(parent)) {
        if (existsSync(registry(parent))) throw new Notice('请勿在另一个记忆库中嵌套新库。')
      }
    } else if (missing()) throw new Notice('记忆库无法访问，请先确认磁盘已连接或重新选择目录。')
    if (action === 'sync' || action === 'toggle' && auto) {
      const location = await remoteInfo(dir)
      if (!location.remote) throw new Notice('请先连接一个可用的 Git 远程仓库。')
      if (remote !== location.remote) throw new Notice('远端地址已发生变化，请刷新后核对。')
    }
    if (action === 'sync') {
      await checkLibrary(dir)
      const session = {}
      const sync = librarySync(dir, true, status => {
        if (status !== 'synced') old.report(status)
      }, logger, remoteId(remote))
      const pulled = await sync('pull', signal, session)
      // undefined 表示同步被跳过（目录未识别为记忆库、远端与设置不符或记忆文件被忽略），
      // 不是 Git 出错。保留 skipped 状态，让界面说明原因，而不是去展开凭据帮助。
      if (pulled !== true && pulled !== 'pending') {
        if (pulled !== undefined) old.sync = 'error'
        throw new Notice(pulled === undefined
          ? '未执行同步：此目录暂不可同步。请核对记忆库已初始化、远端与设置一致，且记忆文件未被 .gitignore 忽略。'
          : '同步未完成，已保留本机记忆。请检查网络、Git 权限和分支后重试。')
      }
      if (!await sync('push', signal, session)) {
        old.sync = 'error'
        throw new Notice('同步未完成，已保留本机记忆。请检查网络、Git 权限和分支后重试。')
      }
      old.report('synced')
      if (old.gitSync === false) old.sync = 'off'
      return
    }

    if (typeof auto !== 'boolean') throw new Notice(invalid)
    let lastSync = old.dir === dir ? old.lastSync : null
    if (action === 'create') {
      await create(dir, signal)
      lastSync = null
    } else if (action === 'open') {
      await checkLibrary(dir)
    } else if (action === 'restore' || action === 'connect') {
      if (action === 'connect') {
        if (input.confirm !== true) throw new Notice('请先确认将本机记忆上传到自己的空私有仓库。')
        await checkLibrary(dir)
        await connectRemote(remote, dir, signal)
      } else {
        await restoreRemote(remote, dir, signal)
      }
      lastSync = new Date().toISOString()
    } else if (action === 'toggle') {
      if (auto) await checkLibrary(dir)
    } else throw new Notice(invalid)
    // Opening an existing library never grants upload permission. Only enable after
    // showing the configured destination, or when the user provided it explicitly.
    const enabled = action !== 'create' && action !== 'open' && auto
    const target = enabled ? remoteId(remote) : undefined
    if (action === 'toggle' && old.target && old.target !== target && enabled) lastSync = null
    try { save(file, { directory: dir, auto: enabled, target, lastSync }) }
    catch (error) {
      if (action === 'connect' || action === 'restore') {
        throw new Notice('已完成 Git 传输，但未能保存配置。请检查 DSH 目录权限，再打开已传输的本地库。')
      }
      throw error
    }
    current = snapshot(dir, enabled, 'settings', lastSync, target)
    broken = false
  }

  async function handle(request) {
    if (request.method !== 'POST' || request.headers.get('x-mistcedar-token') !== token ||
        request.headers.get('sec-fetch-site') === 'cross-site' ||
        !/^application\/json(?:\s*;|$)/i.test(request.headers.get('content-type') || '')) {
      return json({ error: '请从 DSH 设置中的记忆页操作，刷新后重试。' }, 403)
    }
    try {
      const raw = await request.text()
      if (raw.length > 16384) return json({ error: invalid }, 413)
      const input = JSON.parse(raw)
      if (input?.revision !== current.revision) return json({ error: reload }, 409)
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(60000)])
      if (input.action === 'access') return json({ ok: true, ...await auth.access(input.remote, signal) })
      if (input.action === 'login') return json({ ok: true, ...await auth.start(input.remote, signal) })
      if (input.action === 'loginStatus' || input.action === 'cancelLogin') {
        return json({ ok: true, ...auth.status(input.id, input.action === 'cancelLogin') })
      }
      if (input.action === 'folders') return json({ ok: true, ...await folders(input.directory) })
      if (input.action === 'probe') return json({ ok: true, ...await probeRemote(input.remote, signal) })
      if (writing || users) return json({ error: wait }, 409)
      writing = true
      try { await change(input, signal) }
      finally { writing = false }
      return json({ ok: true })
    } catch (error) {
      return json({ error: error instanceof Notice || error instanceof RemoteError ? error.message : invalid }, 400)
    }
  }

  return {
    current: () => current, busy: () => writing || missing(), info, handle, dispose: auth.dispose,
    async use(work) {
      users++
      try { return await work() } finally { users-- }
    }
  }
}

export function registerSettings(ctx, settings) {
  ctx.connection.fetch.register({
    path: '/api/ame/settings', methods: ['POST'], requestBody: 'buffered', fetch: settings.handle
  })
}
