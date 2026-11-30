import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { FiSearch, FiTrash2, FiMail, FiDownload } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { downloadFile } from '../../lib/download'
import { errMsg } from '../../lib/format'
import { useDebounce } from '../../lib/hooks'
import { H1, Pager, Empty, fmtTime } from '../../components/admin/AdminBits'

const TABS = [['', 'All'], ['contact', 'Enquiries'], ['newsletter', 'Subscribers']]

export default function AdminMessages() {
  const [type, setType] = useState('')
  const [unread, setUnread] = useState(false)
  const [q, setQ] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ messages: [], total: 0, unread: 0, pages: 1 })
  const [loading, setLoading] = useState(true)
  const dq = useDebounce(q, 350)
  const seq = useRef(0)

  const load = useCallback(() => {
    const n = ++seq.current
    setLoading(true)
    return adminAPI.messages({ type, unread: unread ? 'true' : undefined, q: dq, page }).then((r) => n === seq.current && setData(r.data)).catch((e) => toast.error(errMsg(e))).finally(() => n === seq.current && setLoading(false))
  }, [type, unread, dq, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [type, unread, dq])

  const act = async (fn, msg) => { try { await fn(); if (msg) toast.success(msg); await load() } catch (e) { toast.error(errMsg(e)) } }
  const del = (m) => window.confirm(`Delete this ${m.type === 'newsletter' ? 'subscriber' : 'message'} from ${m.email || m.name || m.phone}? This cannot be undone.`) && act(() => adminAPI.deleteMessage(m._id), 'Deleted')
  const waLink = (m) => `https://wa.me/91${String(m.phone).replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(`Hi ${(m.name || '').split(' ')[0] || 'there'}, thanks for contacting Shyfly! `)}`
  const mailLink = (m) => `mailto:${m.email}?subject=${encodeURIComponent('Re: your message to Shyfly')}&body=${encodeURIComponent(`Hi ${(m.name || '').split(' ')[0] || 'there'},\n\n`)}`

  return (
    <div className="space-y-6">
      <H1 count={data.total}>Messages</H1>
      <div className="flex flex-wrap items-center gap-2">
        {TABS.map(([k, l]) => <button key={k} onClick={() => setType(k)} className={`chip min-h-[44px] ${type === k ? 'chip-on' : ''}`}>{l}</button>)}
        <button onClick={() => setUnread(!unread)} className={`chip min-h-[44px] ${unread ? 'chip-on' : ''}`}>Unread{data.unread > 0 && <span className="rounded-full bg-rose-50 px-2 text-xs font-semibold text-rose-700">{data.unread}</span>}</button>
        <div className="ml-auto flex flex-wrap gap-2">
          {data.unread > 0 && <button onClick={() => act(() => adminAPI.readAllMessages(), 'All marked read')} className="chip min-h-[44px]">Mark all read</button>}
          <button onClick={() => downloadFile('/admin/messages/export', { type: type || 'newsletter' }, 'shyfly-subscribers.csv')} className="chip min-h-[44px]"><FiDownload /> Export {type === 'contact' ? 'enquiries' : 'subscribers'} CSV</button>
        </div>
      </div>
      <div className="relative w-full sm:max-w-xs"><FiSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-plum-700/50" /><input className="input !pl-10" placeholder="Search name, email, phone, message" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search messages" /></div>

      {loading && !data.messages.length ? <div className="skeleton h-48 rounded-3xl" /> : !data.messages.length ? <Empty>Nothing here.</Empty> : (
        <div className={`space-y-3 ${loading ? 'opacity-60' : ''}`}>
          {data.messages.map((m) => (
            <article key={m._id} className={`rounded-2xl bg-white p-4 shadow-soft [overflow-wrap:anywhere] sm:p-5 ${m.isRead ? 'opacity-70' : 'ring-1 ring-rose-200'}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm"><b>{m.name || 'Subscriber'}</b>{m.email && <> · {m.email}</>}{m.phone && <> · {m.phone}</>} <span className="ml-1 rounded-full bg-blush px-2 py-0.5 text-[11px] uppercase">{m.type}</span>{!m.isRead && <span className="ml-1 rounded-full bg-rose-50 px-2 py-0.5 text-[11px] font-semibold text-rose-700">New</span>}</p>
                <span className="text-xs text-plum-700/60">{fmtTime(m.createdAt)}</span>
              </div>
              {m.message && <p className="mt-2 whitespace-pre-line text-[15px]">{m.message}</p>}
              <div className="mt-2 flex flex-wrap items-center gap-1 border-t border-plum-50 pt-2">
                {m.type === 'contact' && m.email && <a href={mailLink(m)} className="inline-flex min-h-[44px] items-center gap-1.5 px-3 text-sm font-medium text-rose-600"><FiMail /> Reply</a>}
                {m.phone && <a href={waLink(m)} target="_blank" rel="noreferrer" className="inline-flex min-h-[44px] items-center px-3 text-sm font-medium text-green-700">WhatsApp</a>}
                <button onClick={() => act(() => (m.isRead ? adminAPI.unreadMessage(m._id) : adminAPI.readMessage(m._id)))} className="min-h-[44px] px-3 text-sm text-plum-700 underline">{m.isRead ? 'Mark unread' : 'Mark read'}</button>
                <button onClick={() => del(m)} aria-label="Delete" className="ml-auto grid h-11 w-11 place-items-center rounded-full text-plum-300 hover:text-rose-500"><FiTrash2 /></button>
              </div>
            </article>
          ))}
        </div>
      )}
      <Pager page={page} pages={data.pages} onPage={setPage} />
    </div>
  )
}
