import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import toast from 'react-hot-toast'
import { FiX, FiSearch, FiTrash2 } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { errMsg, img, inr } from '../../lib/format'
import { useDebounce, useLockBody } from '../../lib/hooks'

const blankAddr = { line1: '', line2: '', landmark: '', city: '', state: '', pincode: '' }

// Order taken by phone / WhatsApp / in person. Stock is reserved exactly like a website order.
export default function NewOrderModal({ onClose, onCreated }) {
  useLockBody(true)
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])
  const [c, setC] = useState({ name: '', phone: '', email: '' })
  const [a, setA] = useState(blankAddr)
  const [items, setItems] = useState([]) // { product, variantId, qty, price }
  const [pay, setPay] = useState('cod') // cod = collect on delivery · paid = already paid to the store (UPI / cash)
  const [discount, setDiscount] = useState('')
  const [shipping, setShipping] = useState('')
  const [notes, setNotes] = useState('')
  const [notify, setNotify] = useState(true)
  const [busy, setBusy] = useState(false)
  const [q, setQ] = useState('')
  const dq = useDebounce(q, 300)
  const [found, setFound] = useState([])
  useEffect(() => {
    if (dq.trim().length < 2) return setFound([])
    let live = true
    adminAPI.products({ q: dq.trim(), status: 'active' }).then((r) => live && setFound(r.data.products.slice(0, 6))).catch(() => {})
    return () => { live = false }
  }, [dq])

  const add = (p) => {
    const vs = p.variants || []
    setItems((x) => [...x, { product: p, variantId: vs.length === 1 ? vs[0]._id : '', qty: 1, price: p.price }])
    setQ(''); setFound([])
  }
  const set = (i, patch) => setItems((x) => x.map((it, k) => (k === i ? { ...it, ...patch } : it)))
  const subtotal = items.reduce((s, it) => s + (Number(it.price) || 0) * (Number(it.qty) || 0), 0)
  const disc = Math.min(subtotal, Math.max(0, Number(discount) || 0))

  const submit = async (e) => {
    e.preventDefault()
    if (!items.length) return toast.error('Add at least one product')
    if (items.some((it) => !it.variantId)) return toast.error('Choose a size / colour for every product')
    setBusy(true)
    try {
      const r = await adminAPI.createOrder({
        customer: c, address: a, notes, notify,
        items: items.map((it) => ({ productId: it.product._id, variantId: it.variantId, qty: Number(it.qty) || 1, price: Number(it.price) })),
        paymentMethod: pay === 'paid' ? 'manual' : 'cod', paid: pay === 'paid',
        discount: disc || undefined, shipping: shipping === '' ? undefined : Number(shipping),
      })
      toast.success(`Order ${r.data.order.orderNumber} created`)
      onCreated(r.data.order)
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  const f = (obj, setter, k) => ({ value: obj[k], onChange: (e) => setter({ ...obj, [k]: e.target.value }) })

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-stretch justify-center md:items-center md:p-6" role="dialog" aria-modal="true" aria-label="New order">
      <div className="absolute inset-0 bg-plum-950/40" onClick={onClose} />
      <form onSubmit={submit} className="relative flex h-full w-full max-w-3xl flex-col overflow-hidden bg-white md:h-auto md:max-h-full md:rounded-3xl md:shadow-lift">
        <div className="flex items-center justify-between gap-3 border-b border-plum-100 px-4 py-3 sm:px-6">
          <h2 className="font-display text-2xl font-semibold text-plum-800">New order</h2>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-2 grid h-11 w-11 place-items-center rounded-full hover:bg-plum-50"><FiX size={22} /></button>
        </div>
        <div className="flex-1 space-y-5 overflow-y-auto overscroll-contain p-4 sm:p-6">
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-plum-700/70">Customer</h3>
            <div className="grid gap-3 sm:grid-cols-3">
              <div><label className="label">Name</label><input required className="input" {...f(c, setC, 'name')} /></div>
              <div><label className="label">Mobile</label><input required inputMode="numeric" className="input" placeholder="10 digits" {...f(c, setC, 'phone')} /></div>
              <div><label className="label">Email (optional)</label><input type="email" className="input" {...f(c, setC, 'email')} /></div>
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-plum-700/70">Delivery address</h3>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="sm:col-span-2"><label className="label">Address line</label><input required className="input" {...f(a, setA, 'line1')} /></div>
              <div><label className="label">Line 2 (optional)</label><input className="input" {...f(a, setA, 'line2')} /></div>
              <div><label className="label">Landmark (optional)</label><input className="input" {...f(a, setA, 'landmark')} /></div>
              <div><label className="label">City</label><input required className="input" {...f(a, setA, 'city')} /></div>
              <div><label className="label">State</label><input required className="input" {...f(a, setA, 'state')} /></div>
              <div><label className="label">Pincode</label><input required inputMode="numeric" maxLength={6} className="input" {...f(a, setA, 'pincode')} /></div>
            </div>
          </section>
          <section>
            <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-plum-700/70">Items</h3>
            <div className="relative">
              <FiSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-plum-700/50" />
              <input className="input !pl-10" placeholder="Search a product to add…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search products" />
              {found.length > 0 && (
                <ul className="absolute z-10 mt-1 max-h-72 w-full overflow-y-auto rounded-2xl border border-plum-100 bg-white p-1 shadow-lift">
                  {found.map((p) => (
                    <li key={p._id}><button type="button" onClick={() => add(p)} className="flex min-h-[52px] w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-blush">
                      {p.images?.[0]?.url ? <img src={img(p.images[0].url, 80)} alt="" className="h-10 w-10 rounded-lg object-cover" /> : <span className="h-10 w-10 rounded-lg bg-blush" />}
                      <span className="min-w-0 flex-1 truncate text-sm">{p.name}</span><b className="text-sm">{inr(p.price)}</b>
                    </button></li>
                  ))}
                </ul>
              )}
            </div>
            <div className="mt-3 space-y-3">
              {items.map((it, i) => (
                <div key={i} className="rounded-2xl bg-blush/60 p-3">
                  <div className="flex items-start justify-between gap-3"><p className="min-w-0 text-sm font-medium [overflow-wrap:anywhere]">{it.product.name}</p><button type="button" onClick={() => setItems((x) => x.filter((_, k) => k !== i))} aria-label="Remove item" className="-mr-1 -mt-1 grid h-11 w-11 shrink-0 place-items-center rounded-full text-plum-400 hover:text-rose-500"><FiTrash2 /></button></div>
                  <div className="grid grid-cols-[1fr_4.5rem_5.5rem] gap-2">
                    <select required className="input !px-3" value={it.variantId} onChange={(e) => set(i, { variantId: e.target.value })} aria-label="Size / colour">
                      <option value="">Choose size / colour</option>
                      {(it.product.variants || []).map((v) => <option key={v._id} value={v._id} disabled={v.stock < 1}>{[v.color, v.size].filter(Boolean).join(' / ') || 'Default'} — {v.stock > 0 ? `${v.stock} in stock` : 'out of stock'}</option>)}
                    </select>
                    <input type="number" min="1" max="50" className="input !px-3" value={it.qty} onChange={(e) => set(i, { qty: e.target.value })} aria-label="Quantity" />
                    <input type="number" min="0" className="input !px-3" value={it.price} onChange={(e) => set(i, { price: e.target.value })} aria-label="Price each (₹)" title="Price each (₹) — change it to give a special price" />
                  </div>
                </div>
              ))}
              {!items.length && <p className="rounded-2xl bg-blush/60 p-4 text-center text-sm text-plum-700/60">Search above and tap a product to add it.</p>}
            </div>
          </section>
          <section className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="label">Payment</label>
              <select className="input" value={pay} onChange={(e) => setPay(e.target.value)}>
                <option value="cod">Cash on delivery — collect from customer</option>
                <option value="paid">Already paid to the store (UPI / cash / bank)</option>
              </select>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div><label className="label">Discount ₹</label><input type="number" min="0" className="input" value={discount} onChange={(e) => setDiscount(e.target.value)} placeholder="0" /></div>
              <div><label className="label">Shipping ₹</label><input type="number" min="0" className="input" value={shipping} onChange={(e) => setShipping(e.target.value)} placeholder="Auto" /></div>
            </div>
            <div className="sm:col-span-2"><label className="label">Note (optional)</label><input className="input" maxLength={500} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="e.g. gift wrap, call before delivery" /></div>
            <label className="flex min-h-[44px] items-center gap-2 text-sm sm:col-span-2"><input type="checkbox" className="h-5 w-5 accent-plum-700" checked={notify} onChange={(e) => setNotify(e.target.checked)} /> Email the customer a confirmation (if email is given)</label>
          </section>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-plum-100 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:px-6">
          <p className="text-sm">Items <b>{inr(subtotal)}</b>{disc > 0 && <> · Discount −{inr(disc)}</>}<span className="block text-xs text-plum-700/60">Shipping is added automatically unless you set it.</span></p>
          <button disabled={busy} className="btn-plum w-full sm:w-auto">{busy ? 'Creating…' : 'Create order'}</button>
        </div>
      </form>
    </div>,
    document.body,
  )
}
