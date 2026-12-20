import React, { useEffect, useRef, useState } from 'react'

const command = 'git credential-manager github login --device'
const docs = {
  git: 'https://git-scm.com/install/',
  github: 'https://docs.github.com/zh/get-started/git-basics/caching-your-github-credentials-in-git',
  manager: 'https://github.com/git-ecosystem/git-credential-manager/blob/main/docs/install.md',
  ssh: 'https://docs.github.com/zh/authentication/connecting-to-github-with-ssh',
  key: 'https://git-scm.com/book/zh/v2/服务器上的-Git-生成-SSH-公钥',
  helper: 'https://git-scm.com/docs/gitcredentials'
}

export function credentialAddress(value) {
  return /^(?:https?:\/\/[^/]*@|ssh:\/\/[^/]*:[^/]*@|[a-z]+:\/\/.*[?#])/i.test(value) ||
    /(?:github_pat_|gh[pousr]_|glpat-)[a-zA-Z0-9_-]+|-----BEGIN [^\n]*PRIVATE KEY-----/.test(value)
}

// Only complete, credential-free locations trigger a local environment check.
// Never use the user-supplied host as a link or as a browser request target.
function accessKey(remote) {
  if (!remote || remote.length > 2048 || credentialAddress(remote) || /[\x00-\x1f]/.test(remote)) return
  if (/^(?:[a-z]:[\\/]|\/[^/])/i.test(remote)) return 'file'
  if (/\s|[\\%?#]/.test(remote)) return
  const scp = /^[\w.][\w.-]*@([\w][\w.-]*):[\w~/.][\w~/.+-]*$/.exec(remote)
  if (scp) return 'ssh://' + scp[1].toLowerCase()
  const alias = /^([\w][\w.-]+):\/[\w~.][\w~/.+-]*$/.exec(remote)
  if (alias && !/^(?:file|http|https|ssh|git|ext)$/i.test(alias[1])) return 'ssh://' + alias[1].toLowerCase()
  if (!/^(?:https|ssh):\/\//.test(remote)) return
  try {
    const url = new URL(remote)
    if (!url.host || url.password || url.pathname.length < 2) return
    if (url.protocol === 'https:' && (remote.includes('@') || url.username)) return
    if (url.hostname === 'github.com' && url.protocol === 'https:' &&
        !/^https:\/\/github\.com\/[a-z0-9][a-z0-9-]{0,38}\/[\w.-]+\/?$/i.test(remote)) return
    return url.protocol + '//' + url.host
  } catch { return }
}

export async function postSettings(info, action, params, signal) {
  const response = await fetch('api/ame/settings', {
    method: 'POST', signal, cache: 'no-store', keepalive: action === 'cancelLogin',
    headers: { 'content-type': 'application/json', 'x-mistcedar-token': info.token },
    body: JSON.stringify({ action, revision: info.revision, ...params })
  })
  const data = await response.json()
  return response.ok ? data : { ok: false, error: data.error }
}

// Fetch the handle even if the user leaves during startup, so the host can
// cancel the matching process. No GitHub token or browser URL crosses here.
export async function loginGitHub(info, remote, signal) {
  const started = await postSettings(info, 'login', { remote }, AbortSignal.timeout(15000))
  if (!started.ok || !started.id) return { error: started.error || '无法开始登录，请重试。' }
  const id = started.id
  let done = false
  try {
    while (!signal.aborted) {
      await new Promise(resolve => {
        const finish = () => {
          clearTimeout(timer)
          signal.removeEventListener('abort', finish)
          resolve()
        }
        const timer = setTimeout(finish, 2000)
        signal.addEventListener('abort', finish, { once: true })
      })
      signal.throwIfAborted()
      const data = await postSettings(info, 'loginStatus', { id }, signal)
      signal.throwIfAborted()
      if (!data.ok) return { error: data.error || '无法查询登录进度，请重试。' }
      if (data.status === 'waiting') continue
      done = true
      if (data.status === 'success') return { ok: true }
      return { error: data.message || (data.status === 'cancelled' ? '登录已取消。' : '未能完成登录，请重试。') }
    }
    signal.throwIfAborted()
  } finally {
    if (!done) await postSettings(info, 'cancelLogin', { id }, AbortSignal.timeout(5000)).catch(() => {})
  }
}

function DeviceHelp() {
  const [copied, setCopied] = useState('')
  async function copy() {
    try {
      await navigator.clipboard.writeText(command)
      setCopied('已复制')
    } catch { setCopied('请手动复制命令') }
  }
  return <>
    <p>在运行 DSH 的电脑上，以同一用户在终端运行以下命令。按提示授权后，回到这里测试连接。</p>
    <div className="ame-row"><code>{command}</code>
      <button type="button" className="ame-outline" onClick={copy}>{copied || '复制命令'}</button>
    </div>
  </>
}

function Guide({ access, githubSSH, onLogin, busy, waiting, cancel }) {
  if (!access.git) return <p>DSH 未检测到 Git。请在运行 DSH 的电脑上
    <a href={docs.git} target="_blank" rel="noopener noreferrer">安装 Git</a>，然后重启 DSH。</p>
  if (access.protocol === 'ssh') return <p>请确认运行 DSH 的用户已配置
    <a href={githubSSH ? docs.ssh : docs.key} target="_blank" rel="noopener noreferrer">SSH 密钥</a>
    ，并已核对服务器指纹。请勿在这里填写私钥。</p>
  if (!access.github) return <p>在运行 DSH 的电脑上，用
    <a href={docs.helper} target="_blank" rel="noopener noreferrer">Git 凭据助手</a>
    登录对应平台后测试连接。使用仓库的 HTTPS 克隆地址，勿附带令牌。</p>
  if (!access.manager) return <p>若还未登录，请在运行 DSH 的电脑上
    <a href={docs.manager} target="_blank" rel="noopener noreferrer">安装并启用 Git Credential Manager</a>
    ，或用 <a href={docs.github} target="_blank" rel="noopener noreferrer">GitHub CLI</a> 登录后测试连接。</p>
  if (!access.browser || !access.desktop) return <DeviceHelp />
  if (waiting) return <div className="ame-row">
    <p role="status">请在系统浏览器中授权。完成后仅测试连接。</p>
    <button className="ame-outline" type="button" onClick={cancel}>取消登录</button>
  </div>
  return <div className="ame-row">
    <p>系统 Git Credential Manager 会打开浏览器授权。雾杉不接收令牌。登录后仅测试连接，不上传记忆。</p>
    <button className="ame-outline" type="button" disabled={busy} onClick={onLogin}>登录 GitHub</button>
  </div>
}

export function GitAccess({ info, remote, collapse, ...props }) {
  const { token, revision } = info
  const host = accessKey(remote)
  const [result, setResult] = useState(null)
  const latest = useRef(null)
  const key = host && revision + ':' + host
  useEffect(() => {
    if (!key || !token) return
    if (latest.current?.key === key && Date.now() - latest.current.time < 60000) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const access = await postSettings({ token, revision }, 'access', { remote }, controller.signal)
        if (!access.ok || controller.signal.aborted || typeof access.git !== 'boolean') return
        latest.current = { key, time: Date.now() }
        setResult({ key, access })
      } catch { /* Environment hints are optional. A manual probe gives the actual error. */ }
    }, 500)
    return () => { clearTimeout(timer); controller.abort() }
  }, [key, remote, token, revision])
  if (!key || key !== result?.key) return null
  const { access } = result
  if (access.protocol === 'file' && access.git) return null
  const help = <Guide access={access} githubSSH={host === 'ssh://github.com'} {...props} />
  if (!collapse || !access.git || props.waiting) return <div className="ame-auth">{help}</div>
  return <details className="ame-auth">
    <summary>{access.browser ? '登录 GitHub 与连接帮助' : '连接帮助'}</summary>
    {help}
  </details>
}
