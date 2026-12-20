import React, { useEffect, useId, useRef, useState } from 'react'
import styles from './memory.css'
import { LibrarySettings } from './settings.jsx'

export const name = 'ame-settings'
export const inject = ['slots']
const id = 'ame-memory'
const pageSize = 20
const categories = { principles: '原则', details: '细节', cases: '案例' }
const filters = { '': '全部', ...categories }

export function apply(ctx) {
  ctx.slots.inject('settings.section', () => ctx.slots.register({
    name: 'settings.section', id, order: 30, label: () => '记忆'
  }, MemoryPage))
  ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
    name: 'settings.section.icon', id
  }, Book))
}

function Book({ size = 18 }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 19V5a2 2 0 0 1 2-2h12v14H7a2 2 0 0 0 0 4h12v-4M9 3v14M13 8h3" />
  </svg>
}

// The relative URL also works through the desktop carrier and behind a Web prefix.
function useData(params, revision = 0, delay = 0) {
  const url = 'api/ame/memories?' + new URLSearchParams(params)
  const [result, setResult] = useState(null)
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(url, { signal, cache: 'no-store' })
        if (!response.ok) throw new Error('unavailable')
        const data = await response.json()
        if (!signal.aborted) setResult({ url, revision, data })
      } catch {
        if (!signal.aborted) setResult({ url, revision, error: true })
      }
    }, delay)
    return () => { clearTimeout(timer); controller.abort() }
  }, [url, revision, delay])
  return result?.url === url && (result.revision === revision || params.info === '1') ? result : {}
}

function MemoryPage() {
  const [revision, refresh] = useState(0)
  const [poll, setPoll] = useState(0)
  const [notice, setNotice] = useState('')
  const [updating, setUpdating] = useState(false)
  const top = useRef(null)
  const stamp = revision + '-' + poll
  const { data: info, error, revision: received } = useData({ info: '1' }, stamp)
  const busy = info?.sync === 'pulling' || info?.sync === 'pushing'
  useEffect(() => {
    if (received === stamp) setUpdating(false)
  }, [received, stamp])
  useEffect(() => {
    if (updating) return
    // A turn in another window can finish between visits. Refresh status only
    // in the foreground, without remounting an unfinished setup form.
    const check = () => { if (!document.hidden) setPoll(n => n + 1) }
    const timer = setInterval(check, busy ? 2500 : info?.auto ? 10000 : 30000)
    window.addEventListener('focus', check)
    document.addEventListener('visibilitychange', check)
    return () => {
      window.removeEventListener('focus', check)
      document.removeEventListener('visibilitychange', check)
      clearInterval(timer)
    }
  }, [busy, updating, info?.auto])
  function reload(message = '') {
    setNotice(message)
    if (message) setUpdating(true)
    refresh(n => n + 1)
  }
  return <section className="ame-settings" ref={top}>
    <style>{styles}</style>
    <div className="ame-row">
      <h2>记忆</h2>
      <button className="ame-refresh" type="button" disabled={updating} onClick={() => reload()}>
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor"
          strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M20 5v6h-6M4 19v-6h6M5 8a8 8 0 0 1 15 3M4 13a8 8 0 0 0 15 3" />
        </svg>刷新
      </button>
    </div>
    <p className="ame-description">AI 会在对话中整理和更新记忆。你可以在这里查看原文。</p>
    {notice && <p className="ame-notice" role="status">{notice}</p>}
    {error ? <p role="alert">无法读取雾杉状态，请检查插件是否已启用，然后刷新。</p>
      : !info ? <p role="status">正在读取记忆库…</p>
      : <>
        <LibrarySettings key={info.directory + Boolean(info.unavailable)} info={info} updating={updating} reload={reload}
          clearNotice={() => setNotice('')} />
        {info.initialized !== false && !info.unavailable && !updating &&
          <MemoryBrowser key={info.directory} revision={revision + '-' + info.lastSync} top={top} />}
      </>}
  </section>
}

function MemoryBrowser({ revision, top }) {
  const [query, setQuery] = useState('')
  const [type, setType] = useState('')
  const [offset, setOffset] = useState(0)
  const [open, setOpen] = useState(null)
  const q = query.trim()
  const { data, error } = useData({ q, type, offset }, revision, q && !offset ? 180 : 0)
  const counts = data?.counts
  const total = counts && Object.keys(categories).reduce((sum, key) => sum + counts[key], 0)
  const changePage = next => {
    setOpen(null)
    setOffset(next)
  }
  const pages = data?.total > pageSize && <Pagination offset={offset} total={data.total}
    onChange={next => {
      changePage(next)
      top.current?.scrollIntoView({ block: 'start' })
    }} />

  return <>
    <label className="ame-search">
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
        <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
      </svg>
      <input type="search" maxLength={128} placeholder="搜索摘要或关键词" aria-label="搜索摘要或关键词"
        value={query} onChange={event => { setQuery(event.target.value); changePage(0) }} />
    </label>
    <div className="ame-row ame-toolbar">
      <div className="ame-filters" role="group" aria-label="记忆分类">
        {Object.entries(filters).map(([key, title]) =>
          <button type="button" key={key} aria-pressed={key === type}
            onClick={() => { setType(key); changePage(0) }}>
            {title}<span>{key ? counts?.[key] ?? '–' : total ?? '–'}</span>
          </button>)}
      </div>
      {pages}
    </div>
    {error ? <p className="ame-empty" role="alert">暂时无法读取记忆，请刷新重试。</p>
      : !data ? <p className="ame-empty" role="status">正在读取记忆…</p>
      : !data.results.length ? <div className="ame-empty" role="status">
        <Book size={24} />
        {type && total > 0 ? '此分类没有匹配的记忆，请切换分类。'
          : q ? '没有匹配的记忆，试试其他关键词。' : '暂无记忆。请在普通对话中让 AI 记住一条偏好，保存后刷新此页。'}
      </div>
      : <>
        <div className="ame-list">
          {data.results.map(item => <MemoryItem key={item.filePath} item={item}
            expanded={open === item.filePath} toggle={() => setOpen(open === item.filePath ? null : item.filePath)} />)}
        </div>
        {pages && <div className="ame-footer">{pages}</div>}
      </>}
  </>
}

function Pagination({ offset, total, onChange }) {
  return <div className="ame-pages">
    <button type="button" disabled={!offset} aria-label="上一页" title="上一页" onClick={() => onChange(offset - pageSize)}>
      <Chevron direction="left" />
    </button>
    <span role="status">{1 + offset / pageSize} / {Math.ceil(total / pageSize)}</span>
    <button type="button" disabled={offset + pageSize >= total} aria-label="下一页" title="下一页"
      onClick={() => onChange(offset + pageSize)}><Chevron direction="right" /></button>
  </div>
}

function Chevron({ direction }) {
  return <svg className={'ame-' + direction} width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden="true">
    <path d="m4 6 4 4 4-4" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
}

function MemoryItem({ item, expanded, toggle }) {
  const panel = useId()
  const date = new Date(item.updatedAt)
  const words = item.keywords ?? []
  return <article>
    <button className="ame-entry" type="button" aria-expanded={expanded} aria-controls={panel} onClick={toggle}>
      <span className="ame-info">
        <span className="ame-title">{item.summary.trim() || item.filePath}</span>
        <span className="ame-meta">
          <span>{categories[item.type]}</span>
          {item.scope === 'history' && <span>历史</span>}
          {!expanded && words.length > 0 && <span className="ame-preview">{words.slice(0, 4).join(' · ')}</span>}
          {item.updatedAt && Number.isFinite(date.getTime()) &&
            <time dateTime={item.updatedAt} title={date.toLocaleString('zh-CN')}>
              {date.toLocaleDateString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' })}
            </time>}
        </span>
      </span>
      <Chevron direction={expanded ? 'up' : 'down'} />
    </button>
    <div id={panel} hidden={!expanded}>
      {expanded && <MemoryDetail file={item.filePath} words={words} />}
    </div>
  </article>
}

function MemoryDetail({ file, words }) {
  const { data, error } = useData({ file })
  // Preserve old files with no header. Render untrusted Markdown as selectable text.
  const text = data?.markdown ?? ''
  const header = /^\uFEFF?---[ \t]*\r?\n[\s\S]*?^---[ \t]*(?:\r?\n|$)/m.exec(text)
  const metadata = header?.index === 0 ? header[0] : ''
  return <div className="ame-detail">
    {words.length > 0 && <div className="ame-keywords">{words.map((word, i) => <span key={i}>{word}</span>)}</div>}
    {error ? <p role="alert">这条记忆暂时无法读取，请刷新列表。</p> : !data ? <p role="status">正在读取原文…</p>
      : <>
        <pre>{text.slice(metadata.length).trim() || '暂无正文'}</pre>
        <details>
          <summary>文件信息</summary>
          <div className="ame-file">{file}</div>
          {metadata && <pre>{metadata.trim()}</pre>}
        </details>
      </>}
  </div>
}
