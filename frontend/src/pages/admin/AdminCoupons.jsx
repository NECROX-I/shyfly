import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { FiTrash2, FiEdit2 } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { errMsg, fmtDate } from '../../lib/format'

const E = { code: '', description: '', type: 'percent', value: 10, minOrder: 0, maxDiscount: 0, usageLimit: 0, perUserLimit: 0, firstOrderOnly: false, startsAt: '', expiresAt: '' }
// the server stores exact times (India day start / end); the date inputs want YYYY-MM-DD in India time
const day = (d) => (d ? new Date(d).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' }) : '')
const fromCoupon = (c) => ({ ...E, ...Object.fromEntries(Object.keys(E).map((k) => [k, c[k] ?? E[k]])), startsAt: day(c.startsAt), expiresAt: day(c.expiresAt) })
const offer = (c) => (c.type === 'percent' ? `${c.value}%${c.maxDiscount ? ` (max ₹${c.maxDiscount})` : ''}` : `₹${c.value}`)
// the small print under each coupon
const rules = (c) => [
  `Min ₹${c.minOrder}`,
  `Used ${c.usedCount}${c.usageLimit ? ` / ${c.usageLimit}` : ''}`,
  c.perUserLimit ? `${c.perUserLimit}× per customer` : null,
  c.firstOrderOnly ? 'First order only' : null,
  c.startsAt ? `Starts ${fmtDate(c.startsAt)}` : null,
  `Expires ${c.expiresAt ? fmtDate(c.expiresAt) : '—'}`,
].filter(Boolean).join(' · ')

export default function AdminCoupons() {
  const [list, setList] = useState([])
  const [f, setF] = useState(E)
  const [editing, setEditing] = useState(null) // coupon id while editing
  const load = () => adminAPI.coupons().then((r) => setList(r.data.coupons))
  useEffect(() => { load() }, [])
  const num = (k) => (e) => setF({ ...f, [k]: Number(e.target.value) })
  const reset = () => { setF(E); setEditing(null) }
  const save = async (e) => {
    e.preventDefault()
    const body = { ...f, startsAt: f.startsAt || null, expiresAt: f.expiresAt || null }
    try {
      if (editing) await adminAPI.updateCoupon(editing, body)
      else await adminAPI.createCoupon(body)
      toast.success(editing ? 'Coupon updated' : 'Coupon created'); reset(); load()
    } catch (err) { toast.error(errMsg(err)) }
  }
  const edit = (c) => { setEditing(c._id); setF(fromCoupon(c)); window.scrollTo({ top: 0, behavior: 'smooth' }) }
  const toggle = async (c) => { try { await adminAPI.updateCoupon(c._id, { isActive: !c.isActive }); load() } catch (err) { toast.error(errMsg(err)) } }
  const del = async (c) => { if (window.confirm(`Delete ${c.code}?`)) { try { await adminAPI.deleteCoupon(c._id); if (editing === c._id) reset(); load() } catch (err) { toast.error(errMsg(err)) } } }
  return (
    <div className="space-y-6">
      <h1 className="font-display text-3xl font-semibold leading-tight text-plum-800 sm:text-4xl lg:text-5xl">Coupons</h1>
      <form onSubmit={save} className={`grid grid-cols-2 gap-3 rounded-3xl bg-white p-4 shadow-soft sm:p-5 lg:grid-cols-4 ${editing ? 'ring-2 ring-rose-300' : ''}`}>
        {editing && <p className="col-span-2 text-sm font-medium text-rose-600 lg:col-span-4">Editing {f.code}</p>}
        <div className="col-span-2 lg:col-span-1"><label className="label">Code</label><input className="input uppercase" required value={f.code} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} /></div>
        <div><label className="label">Type</label><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option value="percent">Percent %</option><option value="flat">Flat ₹</option></select></div>
        <div><label className="label">Value</label><input type="number" min="1" max={f.type === 'percent' ? 100 : undefined} className="input" required value={f.value} onChange={num('value')} /></div>
        <div><label className="label">Min order ₹</label><input type="number" min="0" className="input" value={f.minOrder} onChange={num('minOrder')} /></div>
        <div><label className="label">Max discount ₹<span className="hidden sm:inline"> (0 = none)</span></label><input type="number" min="0" className="input" value={f.maxDiscount} onChange={num('maxDiscount')} /></div>
        <div><label className="label">Total uses<span className="hidden sm:inline"> (0 = ∞)</span></label><input type="number" min="0" className="input" value={f.usageLimit} onChange={num('usageLimit')} /></div>
        <div><label className="label">Per customer<span className="hidden sm:inline"> (0 = ∞)</span></label><input type="number" min="0" className="input" value={f.perUserLimit} onChange={num('perUserLimit')} /></div>
        <div><label className="label">Starts</label><input type="date" className="input" value={f.startsAt} max={f.expiresAt || undefined} onChange={(e) => setF({ ...f, startsAt: e.target.value })} /></div>
        <div><label className="label">Expires</label><input type="date" className="input" value={f.expiresAt} min={f.startsAt || undefined} onChange={(e) => setF({ ...f, expiresAt: e.target.value })} /></div>
        <div className="col-span-2"><label className="label">Description</label><input className="input" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></div>
        <label className="col-span-2 flex min-h-[44px] items-center gap-2 text-sm"><input type="checkbox" className="h-5 w-5 accent-plum-700" checked={f.firstOrderOnly} onChange={(e) => setF({ ...f, firstOrderOnly: e.target.checked })} /> First order only</label>
        <div className="col-span-2 flex gap-3 lg:col-span-4"><button className="btn-plum flex-1">{editing ? 'Save changes' : 'Create coupon'}</button>{editing && <button type="button" onClick={reset} className="btn-outline">Cancel</button>}</div>
      </form>
      <div className="space-y-3 md:hidden">{list.map((c) => (
        <div key={c._id} className="rounded-2xl bg-white p-4 shadow-soft">
          <div className="flex items-start justify-between gap-3">
            <div className="min-w-0"><p className="break-all font-semibold tracking-wider">{c.code}</p><p className="mt-0.5 text-sm text-plum-800/80">{offer(c)}</p></div>
            <div className="-mr-2 -mt-1.5 flex shrink-0 items-center gap-1"><button onClick={() => toggle(c)} className={`rounded-full px-4 py-3 text-xs ${c.isActive ? 'bg-green-50 text-green-700' : 'bg-plum-50 text-plum-700'}`}>{c.isActive ? 'On' : 'Off'}</button><button onClick={() => edit(c)} className="grid h-11 w-11 place-items-center text-plum-400 hover:text-rose-500" aria-label="Edit coupon"><FiEdit2 /></button><button onClick={() => del(c)} className="grid h-11 w-11 place-items-center text-plum-300 hover:text-rose-500" aria-label="Delete coupon"><FiTrash2 /></button></div>
          </div>
          <p className="mt-2 text-xs text-plum-700/60">{rules(c)}</p>
        </div>))}{!list.length && <p className="rounded-2xl bg-white p-8 text-center text-plum-700/60 shadow-soft">No coupons yet.</p>}</div>
      <div className="hidden overflow-x-auto rounded-3xl bg-white shadow-soft md:block"><table className="w-full min-w-[720px] text-left text-sm"><thead className="bg-blush text-xs uppercase tracking-wider text-plum-700/70"><tr><th className="p-4">Code</th><th>Offer</th><th>Rules</th><th>Active</th><th /></tr></thead>
        <tbody>{list.map((c) => <tr key={c._id} className="border-t border-plum-50 align-top"><td className="p-4 font-semibold tracking-wider">{c.code}{c.description && <span className="block text-xs font-normal normal-case tracking-normal text-plum-700/60">{c.description}</span>}</td><td className="py-4">{offer(c)}</td><td className="py-4 pr-3 text-xs text-plum-700/70">{rules(c)}</td><td className="py-3"><button onClick={() => toggle(c)} className={`rounded-full px-4 py-2.5 text-xs ${c.isActive ? 'bg-green-50 text-green-700' : 'bg-plum-50 text-plum-700'}`}>{c.isActive ? 'On' : 'Off'}</button></td><td className="whitespace-nowrap pr-4 text-right"><button onClick={() => edit(c)} className="p-3 text-plum-400 hover:text-rose-500" aria-label="Edit coupon"><FiEdit2 /></button><button onClick={() => del(c)} className="p-3 text-plum-300 hover:text-rose-500" aria-label="Delete coupon"><FiTrash2 /></button></td></tr>)}</tbody></table></div>
    </div>
  )
}
