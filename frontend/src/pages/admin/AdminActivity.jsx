import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { FiSearch, FiChevronDown } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { errMsg } from '../../lib/format'
import { useDebounce } from '../../lib/hooks'
import { H1, Pager, Empty, fmtTime } from '../../components/admin/AdminBits'

const pretty = (s) => { try { return JSON.stringify(JSON.parse(s), null, 2) } catch { return s } }

// what was sent with the change (secrets are already removed on the server)
function Details({ l }) {
  return (
    <div className="mt-2 space-y-2 rounded-xl bg-blush/60 p-3 text-xs [overflow-wrap:anywhere]">
      <p className="text-plum-700/70"><b>{l.method}</b> {l.path}{l.ip && ` · ${l.ip}`}{l.entityId && ` · id ${l.entityId}`}</p>
      {l.body ? <pre className="max-h-56 overflow-auto whitespace-pre-wrap font-mono text-[11px] text-plum-800">{pretty(l.body)}</pre> : <p className="text-plum-700/60">No extra data.</p>}
    </div>
  )
}

export default function AdminActivity() {
  const [q, setQ] = useState('')
  const [entity, setEntity] = useState('')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ logs: [], total: 0, pages: 1, entities: [] })
  const [loading, setLoading] = useState(true)
  const [openId, setOpenId] = useState(null)
  const dq = useDebounce(q, 350)
  const seq = useRef(0)

  const load = useCallback(() => {
    const n = ++seq.current
    setLoading(true)
    return adminAPI.audit({ q: dq, entity, from, to, page }).then((r) => n === seq.current && setData(r.data)).catch((e) => toast.error(errMsg(e))).finally(() => n === seq.current && setLoading(false))
  }, [dq, entity, from, to, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [dq, entity, from, to])

  const who = (l) => l.adminName || l.adminEmail || 'Unknown'
  const toggle = (id) => setOpenId(openId === id ? null : id)

  return (
    <div className="space-y-6">
      <H1 count={data.total}>Activity log</H1>
      <p className="-mt-3 text-sm text-plum-700/70">Every change made in this admin panel — who did it, when, and what. Kept for 1 year.</p>

      <div className="flex flex-wrap items-end gap-3">
        <div className="relative w-full sm:max-w-xs"><FiSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-plum-700/50" /><input className="input !pl-10" placeholder="Search action, person, order no…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search activity" /></div>
        <select className="input !w-auto" value={entity} onChange={(e) => setEntity(e.target.value)} aria-label="Area"><option value="">All areas</option>{data.entities.map((x) => <option key={x} value={x}>{x}</option>)}</select>
        <div><label className="label">From</label><input type="date" className="input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label">To</label><input type="date" className="input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
      </div>

      {loading && !data.logs.length ? <div className="skeleton h-64 rounded-3xl" /> : !data.logs.length ? <Empty>No activity found.</Empty> : (
        <>
          {/* phones: cards */}
          <div className={`space-y-3 md:hidden ${loading ? 'opacity-60' : ''}`}>
            {data.logs.map((l) => (
              <div key={l._id} className="rounded-2xl bg-white p-4 shadow-soft [overflow-wrap:anywhere]">
                <p className="text-xs text-plum-700/60">{fmtTime(l.createdAt)} · {who(l)}</p>
                <p className="mt-1 font-medium text-plum-800">{l.action}</p>
                {l.summary && <p className="mt-0.5 text-sm text-plum-800/80">{l.summary}</p>}
                <button onClick={() => toggle(l._id)} aria-expanded={openId === l._id} className="mt-1 flex min-h-[44px] items-center gap-1 text-xs font-medium text-rose-600">Details <FiChevronDown className={`transition ${openId === l._id ? 'rotate-180' : ''}`} /></button>
                {openId === l._id && <Details l={l} />}
              </div>
            ))}
          </div>
          {/* tablet / desktop: table */}
          <div className={`hidden overflow-x-auto rounded-3xl bg-white shadow-soft md:block ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-blush text-xs uppercase tracking-wider text-plum-700/70"><tr><th className="p-4">When</th><th>Who</th><th>What</th><th /></tr></thead>
              <tbody>{data.logs.map((l) => (
                <tr key={l._id} className="border-t border-plum-50 align-top">
                  <td className="whitespace-nowrap p-4 text-plum-700/70">{fmtTime(l.createdAt)}</td>
                  <td className="py-4 pr-3 [overflow-wrap:anywhere]">{who(l)}{l.adminName && l.adminEmail && <span className="block text-xs text-plum-700/60">{l.adminEmail}</span>}</td>
                  <td className="py-4 pr-3 [overflow-wrap:anywhere]"><b className="font-medium">{l.action}</b>{l.summary && <span className="block text-plum-800/80">{l.summary}</span>}{openId === l._id && <Details l={l} />}</td>
                  <td className="py-4 pr-4 text-right"><button onClick={() => toggle(l._id)} aria-expanded={openId === l._id} aria-label="Show details" className="grid h-11 w-11 place-items-center rounded-full text-plum-700 hover:bg-plum-50"><FiChevronDown className={`transition ${openId === l._id ? 'rotate-180' : ''}`} /></button></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}
      <Pager page={page} pages={data.pages} onPage={setPage} />
    </div>
  )
}
