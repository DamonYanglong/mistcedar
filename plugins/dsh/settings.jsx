import React, { useEffect, useRef, useState } from 'react'
import { credentialAddress, GitAccess, loginGitHub, postSettings } from './auth.jsx'

const sources = { settings: '自定义', config: '插件配置', environment: '环境变量 MEMORY_DIR', default: '默认' }
// 只描述 Git 同步状态。目录不是 Git 仓库时不显示 Git 徽标；识别到网盘时改显示由谁负责同步。
const syncStates = {
  off: '自动同步已关', pending: '等待首次同步',
  skipped: '待检查', pulling: '正在拉取', pushing: '正在推送', synced: '上次同步成功', error: '同步未完成'
}
const actions = {
  create: ['新建本地记忆库', '从空目录开始，无需 Git 账号', '创建并使用'],
  open: ['打开已有记忆库', '连接这台电脑上的雾杉或 MCP 记忆', '确认使用'],
  restore: ['从远端恢复', '把私有 Git 仓库中的记忆下载到本机', '恢复并使用'],
  connect: ['连接空仓库', '将这份记忆库首次上传到空的私有 Git 仓库', '确认上传']
}
const icons = {
  create: 'M12 5v14M5 12h14M3 3h18v18H3z',
  open: 'M3 18V5h7l2 3h8v3M3 19l3-8h16l-3 8z',
  restore: 'M6 17a5 5 0 0 1-1-9 7 7 0 0 1 13 1 4 4 0 0 1 0 8M12 11v10m-4-4 4 4 4-4',
  connect: 'M6 17a5 5 0 0 1-1-9 7 7 0 0 1 13 1 4 4 0 0 1 0 8M12 21V11m-4 4 4-4 4 4',
  right: 'm9 6 6 6-6 6', down: 'm6 9 6 6 6-6', back: 'm10 5-7 7 7 7M3 12h18'
}
function Icon({ name, size = 16 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d={icons[name]} />
  </svg>
}
function Cedar() {
  return <svg width="24" height="24" viewBox="0 0 36 36" aria-hidden="true">
    <path fill="#248670" d="M17 6.1a1.2 1.2 0 0 1 2 0l5.4 7.6a.8.8 0 0 1-.7 1.3h-2.2l5.4 6.7a.8.8 0 0 1-.7 1.3h-5.7v6l-2.5-1.6-2.5 1.6v-6H9.8a.8.8 0 0 1-.7-1.3l5.4-6.7h-2.2a.8.8 0 0 1-.7-1.3z"/>
    <path fill="#46B99C" d="M17 6.1a1.2 1.2 0 0 1 1-.54V23H9.8a.8.8 0 0 1-.7-1.3l5.4-6.7h-2.2a.8.8 0 0 1-.7-1.3z"/>
    <path stroke="#87DCC7" strokeWidth="2.2" strokeLinecap="round" d="M6.5 18h10M20.5 18h5"/>
  </svg>
}

function AutoSync({ active, set, disabled }) {
  return <div className="ame-row ame-auto">
    <div><strong>自动同步</strong><p>新会话开始时拉取，保存记忆后推送到远端。</p></div>
    <button type="button" className="ame-switch" role="switch" aria-label="自动同步"
      aria-checked={active} disabled={disabled} onClick={() => set(!active)} />
  </div>
}

function Picker({ listing, browse, select, cancel, busy }) {
  const { directory, parent, folders, roots } = listing
  const path = name => directory + (/[\\/]$/.test(directory) ? '' : directory.includes('\\') ? '\\' : '/') + name
  return <div className="ame-picker" aria-label="浏览目录">
    <div className="ame-actions">
      <button type="button" disabled={busy || !parent} onClick={() => browse(parent)}>
        <Icon name="back" />上一级
      </button>
      {roots.map(root => <button type="button" key={root} disabled={busy} onClick={() => browse(root)}>{root}</button>)}
    </div>
    <code>{directory}</code>
    <div className="ame-folders" key={directory}>
      {folders.map(name => <button type="button" key={name} disabled={busy} onClick={() => browse(path(name))}>
        <Icon name="open" />{name}
      </button>)}
      {!folders.length && <p>此目录下没有可浏览的文件夹。</p>}
    </div>
    <div className="ame-actions ame-end">
      <button type="button" disabled={busy} onClick={cancel}>取消</button>
      <button type="button" disabled={busy} onClick={() => select(directory)} className="ame-outline">使用此目录</button>
    </div>
  </div>
}

function Choices({ choose, fresh, busy }) {
  return <div className="ame-options">
    <div className="ame-row">
      <strong>{fresh ? '选择记忆的存放方式' : '切换记忆库'}</strong>
      {!fresh && <button type="button" disabled={busy} onClick={() => choose('')}>取消</button>}
    </div>
    {(fresh ? ['create', 'open', 'restore'] : ['create', 'open', 'restore', 'connect']).map(key =>
      <button key={key} type="button" disabled={busy} className="ame-option" data-ame-action={key} onClick={() => choose(key)}>
        <span className="ame-option-icon"><Icon name={key} size={19} /></span>
        <span><strong>{actions[key][0]}</strong><small>{actions[key][1]}</small></span>
        <Icon name="right" />
      </button>)}
  </div>
}

const success = {
  create: '本地记忆库已创建。试着在新对话中告诉 AI 你的偏好。',
  open: '已打开记忆库。请在新对话中使用。',
  restore: '已从远端恢复记忆。请在新对话中使用。',
  connect: '已将本地记忆库上传到指定仓库。',
  sync: '同步完成。'
}
export function LibrarySettings({ info, reload, updating, clearNotice }) {
  const fresh = info.initialized === false || info.unavailable
  const [expanded, setExpanded] = useState(false)
  const [mode, setMode] = useState('')
  const [directory, setDirectory] = useState('')
  const [remote, setRemote] = useState('')
  const [auto, setAuto] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const [folders, setFolders] = useState(null)
  const [probe, setProbe] = useState(null)
  const [error, setError] = useState('')
  const [failed, setFailed] = useState('')
  const [pending, setPending] = useState('')
  const request = useRef(null)
  useEffect(() => {
    const leave = () => request.current?.abort()
    window.addEventListener('pagehide', leave)
    return () => { window.removeEventListener('pagehide', leave); leave() }
  }, [])
  const syncing = ['pulling', 'pushing'].includes(info.sync)
  const busy = Boolean(pending || updating || syncing)
  const connect = mode === 'connect'
  const needsRemote = connect || mode === 'restore'
  const compatible = probe && probe.empty === connect
  const suggestions = (!mode && fresh) || mode === 'choose'
  // Stop common pasted credential URLs before the DSH transport sees them.
  // The host independently validates every location and protocol.
  const address = remote.trim()
  const credentials = credentialAddress(address)
  const target = needsRemote ? address : info.remote
  const waiting = pending === 'login'
  const active = useRef(null)
  active.current = { remote: target, revision: info.revision }
  // 只有连接类操作（测试、登录、上传、恢复）失败，或 Git 同步本身出错，才展开凭据帮助。
  // 同步被跳过是目录识别问题，和网络、SSH 无关。
  const connectionError = error && ['probe', 'login', 'connect', 'restore'].includes(failed)
  const access = target && !credentialAddress(target) && <GitAccess info={info} remote={target} busy={busy}
    collapse={(!needsRemote || !!probe) && !connectionError && info.sync !== 'error'}
    waiting={waiting} cancel={() => request.current?.abort('cancel')}
    onLogin={() => send('login', { remote: target })} />
  const status = info.remote && !info.auto && info.sync === 'synced' ? 'off' : info.sync

  function clear() {
    clearNotice()
    setProbe(null)
    setConfirm(false)
    setError('')
    setFailed('')
  }
  function choose(action) {
    clear()
    setMode(action)
    setDirectory(fresh && !info.unavailable && ['create', 'restore'].includes(action) ? info.directory : '')
    setRemote('')
    setAuto(['restore', 'connect'].includes(action))
    setFolders(null)
  }
  async function send(action, params = {}) {
    if (busy || request.current) return
    const login = action === 'login'
    if (action === 'probe' || login) {
      setProbe(null)
      setConfirm(false)
    }
    const controller = new AbortController()
    request.current = controller
    setPending(action)
    setError('')
    setFailed('')
    clearNotice()
    const { signal } = controller
    const timer = setTimeout(() => controller.abort(), login ? 190000 : 90000)
    try {
      if (login) {
        const result = await loginGitHub(info, params.remote, signal)
        signal.throwIfAborted()
        if (!result.ok) return setError(result.error)
        if (active.current.remote !== params.remote || active.current.revision !== info.revision) {
          return setError('记忆库设置已变化，请刷新后再测试连接。')
        }
        action = 'probe'
        setPending(action)
      }
      const data = await postSettings(info, action, params, signal)
      if (!data.ok) {
        setFailed(action)
        setError((login ? '已完成 GitHub 登录。' : '') + (data.error || '操作未完成，请刷新重试。'))
        if (action === 'sync') reload()
      } else if (action === 'folders') setFolders(data)
      else if (action === 'probe') setProbe(data)
      else {
        choose('')
        reload(success[action] || (params.auto ? '已开启自动同步。' : '已关闭自动同步。'))
      }
    } catch {
      setFailed(action)
      setError(signal.reason === 'cancel' ? '已停止登录，请关闭授权页面。'
        : signal.aborted ? '等待超时。请刷新并核对记忆库状态。' : '没有收到处理结果，请检查 DSH 连接并刷新。')
    } finally {
      clearTimeout(timer)
      request.current = null
      setPending('')
    }
  }
  function browse(directory) { return send('folders', { directory }) }
  function select(path) {
    setError('')
    setDirectory(path)
    setFolders(null)
  }
  async function pick() {
    const native = globalThis.__DSH_DIRECTORY_PICKER__
    if (!native?.pick) return browse()
    setPending('picker')
    try {
      const path = await native.pick()
      if (path) select(path)
    } catch {
      setPending('')
      return browse()
    } finally {
      setPending('')
    }
  }
  function apply() {
    if (connect) return send(mode, { remote: address, auto, confirm })
    const params = { directory: directory.trim(), auto }
    if (needsRemote) params.remote = address
    return send(mode, params)
  }
  const invalid = (!connect && !directory.trim()) || (needsRemote && !compatible) || (connect && !confirm)
  const probeResult = probe && <p role="status" className={compatible || !mode ? 'ame-success' : 'ame-error'}>
    {probe.empty ? '连接成功，远端仓库为空。' : '连接成功，远端已有内容。'}
    {mode === 'restore' && probe.empty && '请选择含有记忆的仓库。'}
    {connect && !probe.empty && '请使用空仓库，或返回选择“从远端恢复”。'}
  </p>
  const statusText = info.blocked ? '请核对远端' : syncStates[status]
  const last = info.lastSync && new Date(info.lastSync)
  return <div className={'ame-library' + (fresh || expanded ? ' ame-expanded' : '')}>
    {fresh ? <div className="ame-library-heading"><Cedar />雾杉<span>{info.version}</span></div>
      : <button type="button" className="ame-library-toggle" aria-expanded={expanded} disabled={Boolean(pending || updating)}
        onClick={() => { choose(''); setExpanded(!expanded) }}>
        <Cedar />记忆库设置
        {status !== 'local' ? <span className="ame-state" data-state={info.blocked ? 'error' : status}>{statusText}</span>
          : info.provider && <span className="ame-state" data-state="provider">由 {info.provider} 同步</span>}
        <Icon name={expanded ? 'down' : 'right'} />
      </button>}
    {(fresh || expanded) && <div className="ame-content">
      {info.unavailable && <div role="alert" className="ame-warning">
        <strong>已暂停自动读写</strong>
        <p>无法读取记忆目录或配置。请确认磁盘已连接后刷新，或重新选择记忆库。</p>
        <code>{info.directory}</code>
      </div>}
      {suggestions ? <>
        <Choices fresh={fresh} choose={choose} busy={busy} />
        {fresh && !info.unavailable && <p className="ame-hint">也可以直接对 AI 说「请记住，以后用中文写提交说明」。首次保存时将使用此目录
          <code>{info.directory}</code></p>}
      </> : mode ? <>
        <div className="ame-row"><strong>{actions[mode][0]}</strong>
          {!fresh && <button type="button" disabled={busy} onClick={() => choose('choose')}>取消</button>}
        </div>
        {connect && <p>首次上传将提交此目录的全部文件（包括你放入的其他文件），本机候选队列除外。
          <code>{info.directory}</code></p>}
        {connect && !probe && <p>使用自己的空私有仓库，或
          <a href="https://github.com/new?visibility=private" target="_blank" rel="noopener noreferrer">在 GitHub 新建</a>
          。确认选中 Private，不添加 README、.gitignore 或许可证。</p>}
        {needsRemote && <>
          <div className="ame-field">
            <label>远程仓库
              <input aria-label="远程仓库" value={remote} autoComplete="off" spellCheck={false} disabled={busy}
                onChange={event => { clear(); setRemote(event.target.value) }}
                placeholder="https://github.com/you/private-memory.git" />
            </label>
            <button type="button" className="ame-outline" disabled={busy || !address || credentials}
              onClick={() => send('probe', { remote: address })}>测试连接</button>
          </div>
          {credentials ? <p className="ame-error" role="alert">请删除地址中的账号凭据和参数。此地址未发送。</p>
            : probeResult || (!waiting && <p>请先测试连接。支持 HTTPS、SSH 和本地 Git 裸仓库路径，勿填写密码或令牌。</p>)}
          {access}
        </>}
        {!connect && <>
          <div className="ame-field">
            <label>记忆目录
              <input aria-label="记忆目录" value={directory} disabled={busy} autoComplete="off" spellCheck={false}
                onChange={event => select(event.target.value)} placeholder="输入 DSH 所在电脑的绝对路径" />
            </label>
            <button type="button" className="ame-outline" aria-label="选择目录" disabled={busy}
              onClick={pick}><Icon name="open" />选择目录</button>
          </div>
          {folders && <Picker listing={folders} busy={busy} browse={browse} select={select} cancel={() => setFolders(null)} />}
          <div className="ame-actions">
            <p>{mode === 'open' ? '请选择包含 .meta/registry.yaml 的记忆库根目录。打开后可单独开启同步。'
              : '请使用空目录或新路径，已有文件不会被覆盖。'}</p>
            {!folders && info.defaultDirectory && info.defaultDirectory !== directory &&
              info.defaultDirectory !== info.directory &&
              <button type="button" disabled={busy} onClick={() => select(info.defaultDirectory)}>填入默认路径</button>}
          </div>
        </>}
        {needsRemote && <AutoSync active={auto} set={setAuto} disabled={busy} />}
        {connect && <label className="ame-consent">
          <input type="checkbox" checked={confirm} disabled={busy || !compatible} onChange={event => setConfirm(event.target.checked)} />
          我确认远端为可信私有仓库，同意上传本机记忆。
        </label>}
        {!fresh && !connect && <p>确认后 DSH 将使用新目录。原目录及其他客户端的配置保持不变。</p>}
        <div className="ame-actions ame-end">
          <button type="button" disabled={busy} onClick={() => choose('choose')}>
            <Icon name="back" />返回
          </button>
          <button type="button" className="ame-primary" disabled={busy || invalid || !!folders} onClick={apply}>
            {actions[mode][2]}
          </button>
        </div>
      </> : <>
        <div className="ame-row ame-path">
          <div>记忆目录 <span>{sources[info.source]}</span><code>{info.directory}</code></div>
          <button type="button" className="ame-outline" disabled={busy} onClick={() => choose('choose')}>切换记忆库</button>
        </div>
        {info.blocked ? <p role="alert">无法安全使用当前远端。请核对 Git 配置，使用一个可信、不含凭据的私有仓库地址。</p>
          : info.remote ? <>
            <div>远程仓库<code>{info.remote}</code></div>
            <AutoSync active={info.auto} disabled={busy} set={auto => send('toggle', { auto, remote: info.remote })} />
            {last && <p>上次同步　<time dateTime={info.lastSync}>{last.toLocaleString('zh-CN', { hour12: false })}</time></p>}
            {info.sync === 'error' && <p role="alert">已保留本机记忆。请核对网络、Git 凭据和仓库状态后重试。</p>}
            {info.changed ? <p role="alert">远程仓库地址已更改，自动同步已暂停。请核对新地址，再开启同步。</p>
              : info.sync === 'skipped' && <p>暂未同步。请核对记忆库已初始化、只配置了一个可信远端且与设置一致，记忆文件未被 .gitignore 忽略。</p>}
            <div className="ame-actions">
              <button type="button" disabled={busy} className="ame-outline"
                onClick={() => send('probe', { remote: info.remote })}>测试连接</button>
              <button type="button" disabled={busy} className="ame-outline"
                onClick={() => send('sync', { remote: info.remote })}>立即同步</button>
            </div>
            {probeResult}
            {access}
            <p>手动同步会拉取远端记录，并向此仓库推送本地更改。</p>
          </> : info.provider && <p>此目录位于 {info.provider}，跨设备同步由它负责，雾杉不参与。</p>}
        <p className="ame-version">雾杉 {info.version}</p>
      </>}
      {pending && !waiting && <p role="status">{pending === 'probe' ? '正在测试连接…' : pending === 'restore'
        ? '正在下载并检查记忆库…' : pending === 'connect' ? '正在上传记忆库…' : pending === 'sync'
          ? '正在同步记忆…' : '正在处理…'}</p>}
      {error && <p role="alert" className="ame-error">{error}</p>}
    </div>}
  </div>
}
