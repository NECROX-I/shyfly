import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { FiUser, FiPackage, FiStar, FiEdit2, FiCheck, FiTruck, FiGift, FiPercent, FiMapPin, FiCopy, FiShare2, FiCreditCard, FiLogOut, FiPlus, FiLock } from 'react-icons/fi'
import SEO from '../components/SEO'
import OrderTracker from '../components/OrderTracker'
import { authAPI, orderAPI, walletAPI } from '../services/api'
import { useAuth } from '../store'
import { errMsg, fmtDate, inr } from '../lib/format'
import { loadRazorpay } from '../lib/razorpay'

const CandyIcon = ({ size = 16 }) => <span style={{ fontSize: size, lineHeight: 1 }}>🍬</span>
const TABS = [['profile', 'My Profile', FiUser], ['orders', 'My Orders', FiPackage], ['wallet', 'Shyfly Pay', FiCreditCard], ['premium', 'Shyfly Premium', FiStar]]

const Row = ({ label, children }) => (
  <div className="flex items-center justify-between gap-4 border-b border-plum-50 py-3.5 last:border-0">
    <span className="text-sm text-plum-700/60">{label}</span>
    <span className="text-right text-[15px] font-medium text-plum-800">{children}</span>
  </div>
)

function Profile({ user, setUser }) {
  const [edit, setEdit] = useState(false)
  const [f, setF] = useState({ name: user.name || '', phone: user.phone || '' })
  const [busy, setBusy] = useState(false)
  const addrs = user.addresses || []
  const open = () => { setF({ name: user.name || '', phone: user.phone || '' }); setEdit(true) }
  const save = async (e) => {
    e.preventDefault()
    if (!f.name.trim()) return toast.error('Name is required')
    if (f.phone && !/^[6-9]\d{9}$/.test(f.phone)) return toast.error('Enter a valid 10-digit mobile number')
    setBusy(true)
    try { const r = await authAPI.update({ name: f.name.trim(), phone: f.phone }); setUser(r.data.user); setEdit(false); toast.success('Profile updated') }
    catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  const saveAddrs = async (list, msg) => {
    try { const r = await authAPI.update({ addresses: list }); setUser(r.data.user); toast.success(msg) } catch (err) { toast.error(errMsg(err)) }
  }
  const makeDefault = (id) => saveAddrs(addrs.map((a) => ({ ...a, isDefault: a._id === id })), 'Default address changed')
  const remove = (a) => {
    if (!window.confirm('Remove this address?')) return
    const rest = addrs.filter((x) => x._id !== a._id)
    if (a.isDefault && rest.length) rest[0] = { ...rest[0], isDefault: true }
    saveAddrs(rest, 'Address removed')
  }
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="h-fit rounded-3xl bg-blush p-6 sm:p-8">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-4">
            <span className="grid h-14 w-14 place-items-center rounded-full bg-plum-700 font-display text-2xl text-white">{(user.name || '?').trim()[0]?.toUpperCase()}</span>
            <h2 className="font-display text-2xl font-semibold text-plum-800 sm:text-3xl">My Profile</h2>
          </div>
          {!edit && <button onClick={open} className="inline-flex min-h-[44px] items-center gap-2 rounded-full border border-plum-200 bg-white px-4 text-sm text-plum-800 hover:border-rose-400 hover:text-rose-500"><FiEdit2 size={14} /> Edit</button>}
        </div>

        {!edit ? (
          <div className="mt-5 rounded-2xl bg-white px-5">
            <Row label="Name">{user.name}</Row>
            <Row label="Mobile">{user.phone ? `+91 ${user.phone}` : <button onClick={open} className="text-rose-500 underline">Add mobile number</button>}</Row>
            <Row label="Email"><span className="break-all">{user.email}</span></Row>
          </div>
        ) : (
          <form onSubmit={save} className="mt-5 space-y-4">
            <div><label className="label">Name</label><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} autoComplete="name" /></div>
            <div><label className="label">Mobile</label><input className="input" inputMode="numeric" autoComplete="tel-national" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value.replace(/\D/g, '').slice(0, 10) })} /></div>
            <div><label className="label">Email</label><input className="input opacity-60" value={user.email} disabled /></div>
            <div className="flex gap-3"><button disabled={busy} className="btn-plum flex-1">{busy ? 'Saving…' : 'Save'}</button><button type="button" onClick={() => setEdit(false)} className="btn-outline flex-1">Cancel</button></div>
          </form>
        )}
      </section>

      <section className="h-fit rounded-3xl border border-plum-100 p-6 sm:p-8">
        <h2 className="flex items-center gap-2 font-display text-3xl font-semibold text-plum-800"><FiMapPin size={22} className="text-rose-500" /> Saved address</h2>
        {addrs.length === 0 ? (
          <p className="mt-4 text-sm leading-relaxed text-plum-700/70">No address saved yet. Enter it once while placing your order — we’ll save it and fill it in for you next time.</p>
        ) : (
          <div className="mt-5 space-y-4">
            {addrs.map((a) => (
              <div key={a._id} className="rounded-2xl bg-blush/60 p-4 text-[15px] leading-relaxed text-plum-800">
                <div className="flex items-start justify-between gap-3">
                  <b>{a.name}</b>
                  {a.isDefault && <span className="inline-flex items-center gap-1 rounded-full bg-green-50 px-3 py-1 text-xs font-semibold text-green-700"><FiCheck size={12} /> Default</span>}
                </div>
                <p className="mt-1 text-plum-700/80">{[a.line1, a.line2, a.landmark].filter(Boolean).join(', ')}<br />{a.city}, {a.state} – {a.pincode}</p>
                {a.phone && <p className="text-sm text-plum-700/60">+91 {a.phone}</p>}
                <div className="mt-2 flex gap-5 text-sm">
                  {!a.isDefault && <button onClick={() => makeDefault(a._id)} className="text-rose-500 underline">Make default</button>}
                  <button onClick={() => remove(a)} className="text-plum-700/60 underline">Remove</button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  )
}

function Candy({ user, setUser }) {
  const [d, setD] = useState(null)
  useEffect(() => {
    authAPI.candies().then((r) => { setD(r.data); if (r.data.balance !== user.candies) setUser({ ...user, candies: r.data.balance, referralCode: r.data.referralCode }) }).catch(() => setD(false))
  }, []) // eslint-disable-line
  if (d === null) return <div className="skeleton h-64 rounded-3xl" />
  if (d === false) return <p className="rounded-3xl border border-dashed border-plum-200 p-10 text-center text-plum-700/70">Couldn’t load your candies. Please try again.</p>
  const rules = d.rules || {}
  const code = d.referralCode
  const link = code ? `${window.location.origin}/login?ref=${code}` : ''
  const msg = `Join Shyfly with my code ${code} and we both get ${rules.referralBonus || 100} candies 🍬 (1 candy = ₹1). ${link}`
  const copy = async (text, ok) => { try { await navigator.clipboard.writeText(text); toast.success(ok) } catch { toast.error('Couldn’t copy — please copy it manually') } }
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="h-fit rounded-3xl bg-gradient-to-br from-plum-800 to-rose-500 p-7 text-white sm:p-9">
        <p className="text-[11px] font-semibold uppercase tracking-[.2em] text-white/80">Your candy balance</p>
        <p className="mt-3 font-display text-7xl font-semibold leading-none">🍬 {d.balance}</p>
        <p className="mt-3 text-white/85">Worth ₹{d.balance * (rules.rate || 1)} — 1 candy = ₹1</p>
        <p className="mt-5 rounded-2xl bg-white/10 px-4 py-3 text-sm text-white/90">Use candies at checkout to pay up to {rules.maxRedeemPercent ?? 50}% of your order. Cancelled orders get their candies back.</p>
      </section>

      <section className="h-fit rounded-3xl border border-plum-100 p-6 sm:p-8">
        <h2 className="flex items-center gap-2 font-display text-3xl font-semibold text-plum-800"><FiGift size={22} className="text-rose-500" /> Invite friends</h2>
        <p className="mt-2 text-sm leading-relaxed text-plum-700/70">Share your code. When a friend signs up with it, you both get <b>{rules.referralBonus || 100} candies</b>.</p>
        {code ? (
          <>
            <div className="mt-5 flex items-center justify-between gap-3 rounded-2xl bg-blush px-5 py-4">
              <span className="font-display text-3xl font-semibold tracking-wider text-plum-800">{code}</span>
              <button onClick={() => copy(code, 'Code copied')} aria-label="Copy code" className="grid h-11 w-11 place-items-center rounded-full bg-white text-plum-800 hover:text-rose-500"><FiCopy size={17} /></button>
            </div>
            <div className="mt-4 flex flex-wrap gap-3">
              <button onClick={() => copy(link, 'Invite link copied')} className="btn-outline inline-flex items-center gap-2"><FiCopy size={15} /> Copy link</button>
              <a href={`https://wa.me/?text=${encodeURIComponent(msg)}`} target="_blank" rel="noopener noreferrer" className="btn-plum inline-flex items-center gap-2"><FiShare2 size={15} /> Share on WhatsApp</a>
            </div>
          </>
        ) : <p className="mt-4 text-sm text-plum-700/70">Your code is being generated — please refresh in a moment.</p>}
        <p className="mt-5 text-sm text-plum-700/70">Friends joined with your code: <b className="text-plum-800">{d.referred}</b></p>
      </section>

      <section className="rounded-3xl border border-plum-100 p-6 sm:p-8 lg:col-span-2">
        <h2 className="font-display text-3xl font-semibold text-plum-800">Candy history</h2>
        {d.history.length === 0 ? <p className="mt-4 text-sm text-plum-700/70">Nothing here yet.</p> : (
          <ul className="mt-4 divide-y divide-plum-50">
            {d.history.map((h) => (
              <li key={h._id} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0"><p className="text-[15px] font-medium text-plum-800">{h.note || h.type}</p><p className="text-xs text-plum-700/60">{fmtDate(h.createdAt)}</p></div>
                <span className={`shrink-0 font-semibold ${h.amount > 0 ? 'text-emerald-600' : 'text-rose-500'}`}>{h.amount > 0 ? '+' : '−'}{Math.abs(h.amount)} 🍬</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}


// 💳 Shyfly Pay — balance, add money (Razorpay), history
const QUICK_AMOUNTS = [100, 500, 1000, 2000]
function Money({ user, setUser }) {
  const [d, setD] = useState(null)
  const [amt, setAmt] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => walletAPI.get().then((r) => {
    setD(r.data)
    const u = useAuth.getState().user
    if (u && r.data.balance !== u.wallet) setUser({ ...u, wallet: r.data.balance })
  }).catch(() => setD((x) => x || false))
  useEffect(() => { load() }, []) // eslint-disable-line
  if (d === null) return <div className="skeleton h-64 rounded-3xl" />
  if (d === false) return <p className="rounded-3xl border border-dashed border-plum-200 p-10 text-center text-plum-700/70">Couldn’t load Shyfly Pay. Please try again.</p>
  const rules = d.rules || {}
  const n = Math.floor(Number(amt) || 0)
  const bad = !rules.canTopup ? '' : n && n < rules.minTopup ? `Minimum ${inr(rules.minTopup)}` : n > rules.room ? (rules.room > 0 ? `You can add up to ${inr(rules.room)} more` : 'Your wallet is full') : ''

  const add = async () => {
    if (!n) return toast.error('Enter an amount')
    if (bad) return toast.error(bad)
    setBusy(true)
    try {
      const { data } = await walletAPI.topup(n)
      await loadRazorpay()
      const rz = new window.Razorpay({
        key: data.razorpay.keyId, amount: data.razorpay.amount, currency: 'INR', name: 'Shyfly', description: 'Add money to Shyfly Pay',
        order_id: data.razorpay.orderId, image: '/icon-192.png', theme: { color: '#6b1544' },
        prefill: { name: user.name, email: user.email, contact: user.phone },
        handler: async (resp) => {
          try { const v = await walletAPI.verify(resp); toast.success(v.data.credited ? `${inr(v.data.credited)} added to Shyfly Pay 💗` : 'Money added') }
          catch { toast('Payment received — your balance will update in a moment.', { icon: '⏳', duration: 6000 }) }
          setAmt(''); setBusy(false); load()
        },
        modal: { ondismiss: () => setBusy(false) },
      })
      rz.on('payment.failed', (r) => toast.error(r.error?.description || 'Payment failed, please try again'))
      rz.open()
    } catch (e) { toast.error(errMsg(e)); setBusy(false) }
  }

  const quick = QUICK_AMOUNTS.filter((a) => a >= rules.minTopup && a <= rules.room)
  return (
    <div className="grid gap-8 lg:grid-cols-2">
      <section className="h-fit rounded-3xl bg-gradient-to-br from-plum-800 to-rose-500 p-7 text-white sm:p-9">
        <p className="text-[11px] font-semibold uppercase tracking-[.2em] text-white/80">Shyfly Pay balance</p>
        <p className="mt-3 font-display text-7xl font-semibold leading-none">{inr(d.balance)}</p>
        <p className="mt-5 rounded-2xl bg-white/10 px-4 py-3 text-sm text-white/90">Pay for any Shyfly order with this balance. If you cancel an order or return something you paid for with Shyfly Pay, the money comes back here instantly.</p>
      </section>

      <section className="h-fit rounded-3xl border border-plum-100 p-6 sm:p-8">
        <h2 className="flex items-center gap-2 font-display text-3xl font-semibold text-plum-800"><FiPlus size={22} className="text-rose-500" /> Add money</h2>
        {!rules.canTopup ? (
          <p className="mt-4 rounded-2xl bg-blush p-4 text-sm text-plum-800">{rules.topupEnabled === false ? 'Adding money is switched off right now.' : 'Adding money is not available right now. Please try again later.'} You can still use the balance you already have.</p>
        ) : rules.room <= 0 ? (
          <p className="mt-4 rounded-2xl bg-blush p-4 text-sm text-plum-800">Your wallet is full ({inr(rules.maxBalance)} limit). Use some of it on an order to add more.</p>
        ) : (
          <>
            {quick.length > 0 && (
              <div className="mt-5 flex flex-wrap gap-2">
                {quick.map((a) => <button key={a} type="button" onClick={() => setAmt(String(a))} className={`chip ${n === a ? 'chip-on' : ''}`}>+ {inr(a)}</button>)}
              </div>
            )}
            <label className="label mt-5">Amount</label>
            <div className="relative">
              <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-plum-700/70">₹</span>
              <input className={`input !pl-9 ${bad ? '!border-rose-500' : ''}`} inputMode="numeric" placeholder={`Min. ${rules.minTopup}`} value={amt} onChange={(e) => setAmt(e.target.value.replace(/\D/g, '').slice(0, 7))} />
            </div>
            {bad ? <p className="mt-1.5 text-xs text-rose-500">{bad}</p> : <p className="mt-1.5 text-xs text-plum-700/70">Min. {inr(rules.minTopup)} · you can add up to {inr(rules.room)} more</p>}
            <button type="button" onClick={add} disabled={busy || !n || !!bad} className="btn-plum mt-5 w-full disabled:opacity-50"><FiLock size={15} className="mr-1.5 inline" />{busy ? 'Please wait…' : n ? `Add ${inr(n)}` : 'Add money'}</button>
            <p className="mt-3 text-center text-xs text-plum-700/60">Secure payment by Razorpay (UPI, cards, net banking)</p>
          </>
        )}
        <p className="mt-5 text-xs leading-relaxed text-plum-700/60">Shyfly Pay money can only be used to shop on Shyfly. It can’t be withdrawn or transferred to a bank account.</p>
      </section>

      <section className="rounded-3xl border border-plum-100 p-6 sm:p-8 lg:col-span-2">
        <h2 className="font-display text-3xl font-semibold text-plum-800">Shyfly Pay history</h2>
        {d.history.length === 0 ? <p className="mt-4 text-sm text-plum-700/70">Nothing here yet. Add money to get started.</p> : (
          <ul className="mt-4 divide-y divide-plum-50">
            {d.history.map((h) => (
              <li key={h._id} className="flex items-center justify-between gap-4 py-3.5">
                <div className="min-w-0"><p className="text-[15px] font-medium text-plum-800">{h.note || h.type}</p><p className="text-xs text-plum-700/60">{fmtDate(h.createdAt)}{h.balanceAfter != null ? ` · balance ${inr(h.balanceAfter)}` : ''}</p></div>
                <span className={`shrink-0 font-semibold ${h.amount > 0 ? 'text-emerald-600' : 'text-rose-500'}`}>{h.amount > 0 ? '+' : '−'}{inr(Math.abs(h.amount))}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

// Shyfly Pay tab: money + Candy as a sub-section
function Wallet({ user, setUser, sub, setSub }) {
  const pills = [['money', 'Shyfly Pay', <FiCreditCard key="i" size={15} />, user.wallet > 0 ? inr(user.wallet) : null], ['candy', 'Candy', <CandyIcon key="i" size={15} />, user.candies > 0 ? String(user.candies) : null]]
  return (
    <div>
      <div role="tablist" aria-label="Wallet sections" className="mb-5 inline-flex rounded-full bg-blush p-1 sm:mb-6">
        {pills.map(([k, label, icon, badge]) => (
          <button key={k} role="tab" aria-selected={sub === k} onClick={() => setSub(k)}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-full px-4 text-sm font-semibold transition sm:px-6 ${sub === k ? 'bg-plum-700 text-white shadow-soft' : 'text-plum-800 hover:text-rose-500'}`}>
            {icon}{label}{badge && <span className={`rounded-full px-2 text-xs tabular-nums ${sub === k ? 'bg-white/20' : 'bg-white'}`}>{badge}</span>}
          </button>
        ))}
      </div>
      {sub === 'candy' ? <Candy user={user} setUser={setUser} /> : <Money user={user} setUser={setUser} />}
    </div>
  )
}

function Premium() {
  const perks = [[FiTruck, 'Free delivery', 'On every order, no minimum.'], [FiPercent, 'Member-only prices', 'Special offers kept just for members.'], [FiGift, 'Early access', 'Shop new collections before everyone else.']]
  return (
    <div className="overflow-hidden rounded-3xl bg-gradient-to-br from-plum-800 to-rose-500 p-7 text-white sm:p-10">
      <span className="inline-block rounded-full bg-white/20 px-4 py-1.5 text-[11px] font-semibold uppercase tracking-[.2em]">Coming soon</span>
      <h2 className="mt-5 font-display text-5xl font-semibold leading-none sm:text-6xl">Shyfly Premium</h2>
      <p className="mt-4 max-w-xl text-white/85">A little extra love for our regulars. We’re putting the finishing touches on it — you’ll find it right here when it’s ready.</p>
      <div className="mt-8 grid gap-4 sm:grid-cols-3">
        {perks.map(([I, t, d]) => (
          <div key={t} className="rounded-2xl bg-white/10 p-5 backdrop-blur"><I size={22} /><p className="mt-3 font-medium">{t}</p><p className="mt-1 text-sm text-white/75">{d}</p></div>
        ))}
      </div>
    </div>
  )
}

export default function Account() {
  const { user, setUser, logout } = useAuth()
  const nav = useNavigate()
  const [sp, setSp] = useSearchParams()
  const rawTab = sp.get('tab')
  const tab = rawTab === 'candy' ? 'wallet' : TABS.some(([k]) => k === rawTab) ? rawTab : 'profile' // always open on My Profile (view mode); old ?tab=candy links land in Shyfly Pay → Candy
  const sub = rawTab === 'candy' || sp.get('sub') === 'candy' ? 'candy' : 'money'
  const [orders, setOrders] = useState(null)
  const load = () => orderAPI.mine().then((r) => setOrders(r.data.orders)).catch(() => setOrders([]))
  useEffect(() => { if (user) load() }, [user?._id]) // eslint-disable-line
  if (!user) return <Navigate to="/login" state={{ from: '/account' }} replace />

  const cancel = async (o) => {
    const paid = o.payment?.status === 'paid'
    const w = o.walletUsed || 0
    const online = Math.max(0, o.total - w)
    const msg = !paid && !w ? 'Cancel this order?' : w && (!paid || online === 0) ? `Cancel this order? ${inr(w)} will go back to your Shyfly Pay.` : w ? `Cancel this order? ${inr(w)} goes back to your Shyfly Pay and ${inr(online)} to your original payment method.` : 'Cancel this order? Your payment will be refunded to the original payment method.'
    if (!window.confirm(msg)) return
    try { const r = await orderAPI.cancel({ orderNumber: o.orderNumber, phone: o.customer?.phone || user.phone || '' }); setOrders((x) => x.map((y) => (y._id === o._id ? { ...y, ...r.data.order } : y))); toast.success(w ? `Order cancelled — ${inr(w)} is back in Shyfly Pay` : paid ? 'Order cancelled — refund started' : 'Order cancelled'); if (o.candyUsed > 0 || o.walletUsed > 0) authAPI.me().then((m) => setUser(m.data.user)).catch(() => {}) }
    catch (err) { toast.error(errMsg(err)) }
  }
  return (
    <div className="container-x py-6 sm:py-12">
      <SEO title="My account" noindex />
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div><p className="eyebrow">Hello</p><h1 className="h-section mt-2">{user.name}</h1></div>
        {user.role === 'admin' && <Link to="/admin" className="btn-rose">Admin panel</Link>}
      </div>

      <div role="tablist" className="mt-5 grid grid-cols-2 gap-2 sm:mt-8 sm:flex sm:flex-wrap">
        {TABS.map(([k, label, I]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => setSp(k === 'profile' ? {} : { tab: k }, { replace: true })}
            className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-full border px-3 text-sm sm:justify-start sm:px-5 font-medium transition ${tab === k ? 'border-plum-700 bg-plum-700 text-white' : 'border-plum-200 bg-white text-plum-800 hover:border-rose-400'}`}>
            <I size={16} /> {label}{k === 'orders' && orders?.length ? <span className={`rounded-full px-2 text-xs ${tab === k ? 'bg-white/20' : 'bg-plum-50'}`}>{orders.length}</span> : null}
          </button>
        ))}
      </div>

      <div className="mt-5 sm:mt-8">
        {tab === 'profile' && <Profile user={user} setUser={setUser} />}
        {tab === 'orders' && (
          <div className="space-y-5">
            {orders === null ? <div className="skeleton h-40 rounded-3xl" /> : orders.length === 0
              ? <p className="rounded-3xl border border-dashed border-plum-200 p-10 text-center text-plum-700/70">No orders yet. <Link to="/shop" className="text-rose-500 underline">Start shopping</Link></p>
              : orders.map((o) => <OrderTracker key={o._id} order={o} onCancel={cancel} onReload={load} collapsible />)}
          </div>
        )}
        {tab === 'wallet' && <Wallet user={user} setUser={setUser} sub={sub} setSub={(k) => setSp(k === 'candy' ? { tab: 'wallet', sub: 'candy' } : { tab: 'wallet' }, { replace: true })} />}
        {tab === 'premium' && <Premium />}
      </div>

      {/* log out — at the very bottom of the page */}
      <div className="mt-12 border-t border-plum-100 pt-6 sm:mt-16">
        <button onClick={() => { logout(); nav('/') }} className="btn-outline inline-flex items-center justify-center gap-2 px-8"><FiLogOut size={16} /> Log out</button>
      </div>
    </div>
  )
}
