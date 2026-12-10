import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { FiPlus, FiDownload } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { downloadFile } from '../../lib/download'
import { inr, fmtDate, errMsg, STATUS_LABEL } from '../../lib/format'
import { useDebounce } from '../../lib/hooks'
import NewOrderModal from '../../components/admin/NewOrderModal'

const STATUSES = ['placed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered', 'cancelled', 'returned']
const tone = { placed: 'bg-blue-50 text-blue-700', confirmed: 'bg-indigo-50 text-indigo-700', packed: 'bg-amber-50 text-amber-700', shipped: 'bg-purple-50 text-purple-700', out_for_delivery: 'bg-purple-50 text-purple-700', delivered: 'bg-green-50 text-green-700', cancelled: 'bg-rose-50 text-rose-700', returned: 'bg-rose-50 text-rose-700' }

const FLOW = ['placed', 'confirmed', 'packed', 'shipped', 'out_for_delivery', 'delivered']
// statuses an order can move to (mirrors the server rules): forward is free, going back is a flagged correction, cancelled / returned are final
const options = (from) => {
  if (from === 'cancelled' || from === 'returned') return [{ s: from }]
  const i = FLOW.indexOf(from)
  return [...FLOW.map((s, j) => ({ s, back: j < i })), { s: from === 'delivered' ? 'returned' : 'cancelled' }]
}
const methodLabel = (m, w = 0) => (m === 'wallet' ? 'Shyfly Pay' : (m === 'cod' ? 'COD' : m === 'manual' ? 'Paid direct' : 'Online') + (w > 0 ? ` + ₹${w} Shyfly Pay` : ''))

function Detail({ o, onSaved }) {
  const [f, setF] = useState({ status: o.status, courier: o.courier || '', trackingId: o.trackingId || '', note: '', paymentStatus: o.payment.status, adminNotes: o.adminNotes || '' })
  const [busy, setBusy] = useState(false)
  const opts = options(o.status)
  const back = !!opts.find((x) => x.s === f.status)?.back
  const locked = ['cancelled', 'returned'].includes(o.status)
  const [edit, setEdit] = useState(null) // delivery details while editing
  const startEdit = () => setEdit({ name: o.customer.name, phone: o.customer.phone, email: o.customer.email || '', line1: o.address.line1, line2: o.address.line2 || '', landmark: o.address.landmark || '', city: o.address.city, state: o.address.state, pincode: o.address.pincode })
  const save = async () => {
    setBusy(true)
    try {
      const body = { ...f, force: back }
      if (edit) { body.customer = { name: edit.name, phone: edit.phone, email: edit.email }; body.address = { line1: edit.line1, line2: edit.line2, landmark: edit.landmark, city: edit.city, state: edit.state, pincode: edit.pincode } }
      if (back && !window.confirm(`Move this order BACK to “${STATUS_LABEL[f.status]}”? Use this only to fix a mistake.`)) return
      const r = await adminAPI.updateOrder(o._id, body); toast.success('Order updated'); setEdit(null); onSaved(r.data.order)
    } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }
  // one-click WhatsApp: opens WhatsApp (app/web) with the customer's number and a ready message — free, no API needed
  const wa = async (kind) => {
    try {
      const { data } = await adminAPI.invoiceLink(o._id)
      const first = o.customer.name.split(' ')[0]
      const text = kind === 'invoice'
        ? `Hi ${first}, thank you for shopping with Shyfly! 💗\nOrder ${o.orderNumber} · ${inr(o.total)}\nDownload your invoice: ${data.pdf}`
        : `Hi ${first}, update on your Shyfly order ${o.orderNumber}: ${STATUS_LABEL[o.status] || o.status}.${o.trackingId ? `\nCourier: ${o.courier || ''} · Tracking ID: ${o.trackingId}` : ''}\nTrack here: ${data.track}`
      window.open(`https://wa.me/${data.phone}?text=${encodeURIComponent(text)}`, '_blank')
    } catch (e) { toast.error(errMsg(e)) }
  }
  const emailInvoice = async () => { try { await adminAPI.sendInvoice(o._id); toast.success(`Invoice emailed to ${o.customer.email}`) } catch (e) { toast.error(errMsg(e)) } }
  const refund = async () => {
    const online = o.total - (o.walletUsed || 0)
    if (!window.confirm(`Refund ${inr(online)} to the customer's original payment method?${o.walletUsed > 0 ? ` (The ${inr(o.walletUsed)} paid with Shyfly Pay goes back to their wallet when the order is cancelled.)` : ''} This cannot be undone.`)) return
    try { const r = await adminAPI.refund(o._id, {}); toast.success('Refund initiated'); onSaved(r.data.order) } catch (e) { toast.error(errMsg(e)) }
  }
  return (
    <div className="grid gap-6 border-t border-plum-100 bg-blush/60 p-5 lg:grid-cols-2">
      <div className="space-y-2 text-sm">
        {edit ? (
          <div className="space-y-2 rounded-xl bg-white p-3">
            <div className="grid gap-2 sm:grid-cols-3"><input className="input" aria-label="Name" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /><input className="input" aria-label="Mobile" inputMode="numeric" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /><input className="input" aria-label="Email" value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} placeholder="Email" /></div>
            <input className="input" aria-label="Address line" value={edit.line1} onChange={(e) => setEdit({ ...edit, line1: e.target.value })} />
            <div className="grid gap-2 sm:grid-cols-2"><input className="input" aria-label="Line 2" value={edit.line2} onChange={(e) => setEdit({ ...edit, line2: e.target.value })} placeholder="Line 2" /><input className="input" aria-label="Landmark" value={edit.landmark} onChange={(e) => setEdit({ ...edit, landmark: e.target.value })} placeholder="Landmark" /></div>
            <div className="grid grid-cols-3 gap-2"><input className="input" aria-label="City" value={edit.city} onChange={(e) => setEdit({ ...edit, city: e.target.value })} /><input className="input" aria-label="State" value={edit.state} onChange={(e) => setEdit({ ...edit, state: e.target.value })} /><input className="input" aria-label="Pincode" inputMode="numeric" maxLength={6} value={edit.pincode} onChange={(e) => setEdit({ ...edit, pincode: e.target.value })} /></div>
            <p className="text-xs text-plum-700/60">Saved with “Save changes” below. The change is noted in the order timeline.</p>
            <button type="button" onClick={() => setEdit(null)} className="min-h-[44px] text-sm font-medium text-rose-600">Cancel editing</button>
          </div>
        ) : (<>
          <p><b>{o.customer.name}</b> · {o.customer.phone} {o.customer.email && `· ${o.customer.email}`}</p>
          <p className="text-plum-800/80">{[o.address.line1, o.address.line2, o.address.landmark, o.address.city, o.address.state, o.address.pincode].filter(Boolean).join(', ')}</p>
          <div className="flex flex-wrap gap-x-4">
            {!locked && <button type="button" onClick={startEdit} className="min-h-[44px] text-sm font-medium text-rose-600 underline underline-offset-2">Edit name / phone / address</button>}
            {o.user && <Link to={`/admin/customers?open=${o.user}`} className="inline-flex min-h-[44px] items-center text-sm font-medium text-rose-600 underline underline-offset-2">View customer</Link>}
          </div>
          {o.createdBy && <p className="text-xs text-plum-700/60">Entered by the store team (phone / WhatsApp order)</p>}
        </>)}
        {o.notes && <p className="rounded-xl bg-white p-3">📝 {o.notes}</p>}
        <div className="divide-y divide-plum-100 rounded-xl bg-white px-3">{o.items.map((i, k) => <div key={k} className="flex justify-between py-2"><span>{i.name} <span className="text-plum-700/60">{[i.color, i.size].filter(Boolean).join('/')} × {i.qty}</span></span><b>{inr(i.price * i.qty)}</b></div>)}</div>
        <p className="text-plum-700/70">Subtotal {inr(o.subtotal)}{o.discount ? ` · ${o.couponCode ? `Coupon ${o.couponCode}` : 'Discount'} −${inr(o.discount)}` : ''} · Ship {inr(o.shipping)}{o.codFee ? ` · COD ${inr(o.codFee)}` : ''}{o.candyUsed ? ` · 🍬 ${o.candyUsed} candies −${inr(o.candyUsed)}` : ''}</p>
        {o.payment.razorpayPaymentId && <p className="text-xs text-plum-700/60">Razorpay: {o.payment.razorpayPaymentId}</p>}
        <div className="pt-1 text-xs text-plum-700/60">{o.timeline.map((t, k) => <div key={k}>• {STATUS_LABEL[t.status] || t.status} — {fmtDate(t.at)} {t.note && `(${t.note})`}</div>)}</div>
      </div>
      <div className="space-y-3">
        <div className="grid grid-cols-2 gap-3">
          <div><label className="label">Status</label><select className="input" value={f.status} disabled={locked} onChange={(e) => setF({ ...f, status: e.target.value })}>{opts.map(({ s, back: b }) => <option key={s} value={s}>{STATUS_LABEL[s]}{b ? ' (go back)' : ''}</option>)}</select></div>
          <div><label className="label">Payment</label><select className="input" value={f.paymentStatus} onChange={(e) => setF({ ...f, paymentStatus: e.target.value })}>{['pending', 'paid', 'failed', 'refund_pending', 'refunded'].map((s) => <option key={s}>{s}</option>)}</select></div>
          <div><label className="label">Courier</label><input className="input" value={f.courier} onChange={(e) => setF({ ...f, courier: e.target.value })} placeholder="Delhivery, India Post…" /></div>
          <div><label className="label">Tracking ID</label><input className="input" value={f.trackingId} onChange={(e) => setF({ ...f, trackingId: e.target.value })} /></div>
        </div>
        <div><label className="label">Note on status change (shown in timeline)</label><input className="input" value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></div>
        <div><label className="label">Internal note</label><input className="input" value={f.adminNotes} onChange={(e) => setF({ ...f, adminNotes: e.target.value })} /></div>
        <button onClick={save} disabled={busy} className="btn-plum w-full">{busy ? 'Saving…' : 'Save changes'}</button>
        <div className="flex flex-wrap gap-3">
          <a href={`/invoice?order=${o.orderNumber}&phone=${o.customer.phone}`} target="_blank" rel="noreferrer" className="btn-outline !py-2.5 !text-[11px]">Invoice (PDF)</a>
          <button onClick={() => wa('invoice')} className="btn-outline !border-green-600 !py-2.5 !text-[11px] !text-green-700 hover:!bg-green-600 hover:!text-white">WhatsApp invoice</button>
          <button onClick={() => wa('update')} className="btn-outline !border-green-600 !py-2.5 !text-[11px] !text-green-700 hover:!bg-green-600 hover:!text-white">WhatsApp update</button>
          {o.customer.email && <button onClick={emailInvoice} className="btn-outline !py-2.5 !text-[11px]">Email invoice</button>}
          {o.payment.method === 'razorpay' && ['paid', 'refund_pending'].includes(o.payment.status) && o.total - (o.walletUsed || 0) > 0 && <button onClick={refund} className="btn-outline !border-rose-500 !py-2.5 !text-[11px] !text-rose-600 hover:!bg-rose-500 hover:!text-white">Refund {inr(o.total - (o.walletUsed || 0))} via Razorpay</button>}
        </div>
        <p className="text-xs text-plum-700/60">{locked ? 'Cancelled / returned orders are final.' : 'Cancelling restocks items and gives back any candies used. Going back a step is allowed only as a correction. The customer is emailed on status changes (if email is set up).'}</p>
      </div>
    </div>
  )
}

export default function AdminOrders() {
  const [sp, setSp] = useSearchParams()
  const [q, setQ] = useState(sp.get('q') || '')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [method, setMethod] = useState('')
  const [creating, setCreating] = useState(false)
  const dq = useDebounce(q, 350)
  const [data, setData] = useState({ orders: [], total: 0, pages: 1, page: 1 })
  const [page, setPage] = useState(1)
  const [open, setOpen] = useState(null)
  const [loading, setLoading] = useState(true)
  const status = sp.get('status') || ''
  const payment = sp.get('payment') || ''
  useEffect(() => { setPage(1) }, [status, payment, dq, from, to, method])
  const load = () => { setLoading(true); return adminAPI.orders({ status, payment, q: dq, from, to, method, page }).then((r) => setData(r.data)).catch((e) => toast.error(errMsg(e))).finally(() => setLoading(false)) }
  useEffect(() => { load() }, [status, payment, dq, from, to, method, page]) // eslint-disable-line
  const replace = (o) => setData((d) => ({ ...d, orders: d.orders.map((x) => (x._id === o._id ? o : x)) }))
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-display text-3xl font-semibold leading-tight text-plum-800 sm:text-4xl lg:text-5xl">Orders <span className="text-xl text-plum-700/40 sm:text-2xl">{data.total}</span></h1>
        <div className="flex flex-wrap gap-2">
          <button onClick={() => downloadFile('/admin/orders-export', { from, to, status }, 'shyfly-orders.csv')} className="btn-outline !py-2.5 !text-[11px]"><FiDownload /> Export CSV</button>
          <button onClick={() => setCreating(true)} className="btn-plum !py-2.5 !text-[11px]"><FiPlus /> New order</button>
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3"><input className="input max-w-xs" placeholder="Search order no., name, phone, email, tracking" aria-label="Search orders" value={q} onChange={(e) => setQ(e.target.value)} />
        <div><label className="label">From</label><input type="date" className="input" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} /></div>
        <div><label className="label">To</label><input type="date" className="input" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} /></div>
        <select className="input !w-auto" value={method} onChange={(e) => setMethod(e.target.value)} aria-label="Payment type"><option value="">All payments</option><option value="cod">COD</option><option value="razorpay">Online</option><option value="manual">Paid direct</option></select>
        <div className="no-scrollbar flex gap-2 overflow-x-auto">{['', ...STATUSES].map((s) => <button key={s} onClick={() => setSp(s ? { status: s } : {})} className={`chip shrink-0 ${status === s ? 'chip-on' : ''}`}>{s ? STATUS_LABEL[s] : 'All'}</button>)}</div></div>
      <div className="overflow-hidden rounded-3xl bg-white shadow-soft">
        {loading ? <div className="skeleton h-64" /> : data.orders.length === 0 ? <p className="p-10 text-center text-plum-700/60">No orders found.</p> : data.orders.map((o) => (
          <div key={o._id} className="border-b border-plum-50 last:border-0">
            <button onClick={() => setOpen(open === o._id ? null : o._id)} className="grid w-full grid-cols-2 items-center gap-2 px-5 py-4 text-left text-sm hover:bg-blush/50 sm:grid-cols-[1.3fr_1.2fr_.8fr_.9fr_.9fr]">
              <span className="font-semibold tracking-wide text-plum-800">{o.orderNumber}</span>
              <span>{o.customer.name}<span className="block text-xs text-plum-700/60">{o.customer.phone}</span></span>
              <span className="hidden sm:block">{fmtDate(o.createdAt)}</span>
              <span className="font-semibold">{inr(o.total)}<span className="block text-xs font-normal text-plum-700/60">{methodLabel(o.payment.method, o.walletUsed)} · {o.payment.status.replace('_', ' ')}</span></span>
              <span><span className={`rounded-full px-3 py-1 text-xs font-semibold ${tone[o.status]}`}>{STATUS_LABEL[o.status]}</span></span>
            </button>
            {open === o._id && <Detail o={o} onSaved={replace} />}
          </div>
        ))}
      </div>
      {creating && <NewOrderModal onClose={() => setCreating(false)} onCreated={() => { setCreating(false); load() }} />}
      {data.pages > 1 && <div className="flex justify-center gap-3"><button disabled={page <= 1} onClick={() => setPage(page - 1)} className="btn-outline !py-2.5">Prev</button><span className="self-center text-sm">Page {page} / {data.pages}</span><button disabled={page >= data.pages} onClick={() => setPage(page + 1)} className="btn-outline !py-2.5">Next</button></div>}
    </div>
  )
}
