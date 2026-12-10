import { useCallback, useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Link, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { FiX, FiDownload, FiCopy, FiSearch } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { downloadFile } from '../../lib/download'
import { errMsg, fmtDate, inr, STATUS_LABEL } from '../../lib/format'
import { useDebounce, useLockBody } from '../../lib/hooks'
import { H1, Pager, Empty, Stat, Amount, CANDY_TYPE, WALLET_TYPE, fmtTime } from '../../components/admin/AdminBits'

const TONE = { placed: 'bg-blue-50 text-blue-700', confirmed: 'bg-blue-50 text-blue-700', packed: 'bg-amber-50 text-amber-700', shipped: 'bg-amber-50 text-amber-700', out_for_delivery: 'bg-amber-50 text-amber-700', delivered: 'bg-green-50 text-green-700', cancelled: 'bg-rose-50 text-rose-700', returned: 'bg-plum-50 text-plum-700' }
const Badge = ({ children, cls }) => <span className={`inline-block rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${cls}`}>{children}</span>
const Blocked = () => <Badge cls="bg-rose-50 text-rose-700">Blocked</Badge>
const Section = ({ title, children, right }) => (
  <section className="rounded-2xl bg-blush/60 p-4">
    <div className="mb-3 flex items-center justify-between gap-3"><h3 className="text-xs font-semibold uppercase tracking-wider text-plum-700/70">{title}</h3>{right}</div>
    {children}
  </section>
)
const copy = async (text) => {
  try { await navigator.clipboard.writeText(text); toast.success('Copied') } catch { window.prompt('Copy this link:', text) }
}

// ── one customer: everything the store can see / do ─────────────
function CustomerDrawer({ id, onClose, onChanged }) {
  const [d, setD] = useState(null)
  const [busy, setBusy] = useState(false)
  const [edit, setEdit] = useState(null) // { name, email, phone } while editing
  const [pw, setPw] = useState(null) // string while the "new password" form is open
  const [link, setLink] = useState(null)
  const [note, setNote] = useState('')
  const [cand, setCand] = useState({ amount: '', reason: '' })
  const [wal, setWal] = useState({ amount: '', reason: '' })
  useLockBody(true)
  useEffect(() => { const k = (e) => e.key === 'Escape' && onClose(); window.addEventListener('keydown', k); return () => window.removeEventListener('keydown', k) }, [onClose])

  const load = useCallback(() => adminAPI.customer(id).then((r) => { setD(r.data); setNote(r.data.customer.adminNote || '') }).catch((e) => { toast.error(errMsg(e)); onClose() }), [id, onClose])
  useEffect(() => { load() }, [load])

  // run an action, then refresh this panel + the list behind it
  const run = async (fn, msg) => {
    setBusy(true)
    try { const r = await fn(); if (msg) toast.success(typeof msg === 'function' ? msg(r) : msg); await load(); onChanged(); return r } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }
  const c = d?.customer
  const save = (body, msg) => run(() => adminAPI.updateCustomer(id, body), msg)

  const adjust = async (e) => {
    e.preventDefault()
    const amount = Math.trunc(Number(cand.amount))
    if (!amount) return toast.error('Enter candies to give (+) or take (−)')
    const r = await run(() => adminAPI.adjustCandies(id, { amount, reason: cand.reason }), (x) => `${x.data.applied > 0 ? '+' : ''}${x.data.applied} candies · balance ${x.data.balance}`)
    if (r) setCand({ amount: '', reason: '' })
  }
  const adjustPay = async (e) => {
    e.preventDefault()
    const amount = Math.trunc(Number(wal.amount))
    if (!amount) return toast.error('Enter ₹ to add (+) or deduct (−)')
    if (!window.confirm(`${amount > 0 ? 'Add' : 'Deduct'} ${inr(Math.abs(amount))} ${amount > 0 ? 'to' : 'from'} ${c.name}'s Shyfly Pay?`)) return
    const r = await run(() => adminAPI.adjustWallet(id, { amount, reason: wal.reason }), (x) => `${x.data.applied > 0 ? '+' : '−'}${inr(Math.abs(x.data.applied))} · Shyfly Pay balance ${inr(x.data.balance)}`)
    if (r) setWal({ amount: '', reason: '' })
  }
  const makeLink = async () => { const r = await run(() => adminAPI.customerResetLink(id), 'Reset link created (valid 1 hour)'); if (r) setLink(r.data) }
  const del = async () => {
    if (!window.confirm(`Delete ${c.name}?\n\nCustomers who have orders are anonymised (their orders and invoices stay for your accounts); others are removed completely. This cannot be undone.`)) return
    setBusy(true)
    try { const r = await adminAPI.deleteCustomer(id); toast.success(r.data.mode === 'anonymised' ? 'Customer anonymised — orders kept' : 'Customer deleted'); onChanged(); onClose() } catch (e) { toast.error(errMsg(e)); setBusy(false) }
  }
  const waText = link && `Hi ${c.name.split(' ')[0]}, here is your Shyfly password reset link (valid 1 hour): ${link.link}`

  // portal: a fixed panel inside the page's `space-y-6` list would get a 24px top margin
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end" role="dialog" aria-modal="true" aria-label="Customer details">
      <div className="absolute inset-0 hidden bg-plum-950/40 md:block" onClick={onClose} />
      <div className="relative flex h-full w-full flex-col overflow-hidden bg-white md:max-w-[34rem] md:shadow-lift">
        <div className="flex items-start justify-between gap-3 border-b border-plum-100 px-4 py-3 sm:px-5">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <p className="flex flex-wrap items-center gap-2 font-display text-2xl font-semibold text-plum-800">{c?.name || 'Customer'} {c && !c.isActive && <Blocked />}</p>
            {c && <p className="text-sm text-plum-700/70">{c.email}{c.phone && ` · ${c.phone}`}</p>}
          </div>
          <button onClick={onClose} aria-label="Close" className="-mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-full text-plum-800 hover:bg-plum-50"><FiX size={22} /></button>
        </div>

        {!d ? <div className="skeleton m-5 h-64" /> : (
          <div className="flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:p-5">
            <div className="grid grid-cols-2 gap-2 text-center sm:grid-cols-4">
              <div className="rounded-2xl bg-blush/60 p-3"><p className="text-xl font-semibold tabular-nums text-plum-800">{d.totals.orders}</p><p className="text-[11px] uppercase tracking-wider text-plum-700/60">Orders</p></div>
              <div className="rounded-2xl bg-blush/60 p-3"><p className="text-xl font-semibold tabular-nums text-plum-800">{inr(d.totals.spent)}</p><p className="text-[11px] uppercase tracking-wider text-plum-700/60">Spent</p></div>
              <div className="rounded-2xl bg-blush/60 p-3"><p className="text-xl font-semibold tabular-nums text-plum-800">🍬 {c.candies || 0}</p><p className="text-[11px] uppercase tracking-wider text-plum-700/60">Candies</p></div>
              <div className="rounded-2xl bg-blush/60 p-3"><p className="text-xl font-semibold tabular-nums text-plum-800">{inr(c.wallet || 0)}</p><p className="text-[11px] uppercase tracking-wider text-plum-700/60">Shyfly Pay</p></div>
            </div>

            <Section title="Details" right={!edit && <button onClick={() => setEdit({ name: c.name, email: c.email, phone: c.phone || '' })} className="min-h-[44px] px-2 text-sm font-medium text-rose-600">Edit</button>}>
              {edit ? (
                <form onSubmit={async (e) => { e.preventDefault(); if (await save(edit, 'Details saved')) setEdit(null) }} className="space-y-3">
                  <div><label className="label">Name</label><input className="input" required value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
                  <div><label className="label">Email</label><input type="email" className="input" required value={edit.email} onChange={(e) => setEdit({ ...edit, email: e.target.value })} /></div>
                  <div><label className="label">Mobile (10 digits)</label><input inputMode="numeric" className="input" value={edit.phone} onChange={(e) => setEdit({ ...edit, phone: e.target.value })} /></div>
                  <div className="flex gap-2"><button disabled={busy} className="btn-plum flex-1">Save</button><button type="button" onClick={() => setEdit(null)} className="btn-outline flex-1">Cancel</button></div>
                </form>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm [overflow-wrap:anywhere]">
                  <dt className="text-plum-700/60">Joined</dt><dd>{fmtDate(c.createdAt)}</dd>
                  <dt className="text-plum-700/60">Referral code</dt><dd className="font-mono tracking-wider">{c.referralCode || '—'}</dd>
                  <dt className="text-plum-700/60">Referred by</dt><dd>{d.referrer ? d.referrer.name : '—'}</dd>
                  <dt className="text-plum-700/60">Reviews</dt><dd>{d.reviewCount ? <Link to={`/admin/reviews?user=${c._id}`} className="text-rose-600 underline">{d.reviewCount} review{d.reviewCount > 1 ? 's' : ''}</Link> : '0'}</dd>
                </dl>
              )}
            </Section>

            <Section title="Account">
              <div className="grid gap-2 sm:grid-cols-2">
                <button disabled={busy} onClick={() => window.confirm(c.isActive ? `Block ${c.name}? They will be signed out and can't log in.` : `Unblock ${c.name}?`) && save({ isActive: !c.isActive }, c.isActive ? 'Customer blocked' : 'Customer unblocked')} className="btn-outline !py-3 !text-[11px]">{c.isActive ? 'Block customer' : 'Unblock customer'}</button>
                <button disabled={busy} onClick={() => window.confirm('Sign this customer out on all devices?') && save({ logoutAll: true }, 'Signed out everywhere')} className="btn-outline !py-3 !text-[11px]">Sign out all devices</button>
                <button disabled={busy} onClick={() => setPw(pw === null ? '' : null)} className="btn-outline !py-3 !text-[11px]">Set new password</button>
                <button disabled={busy} onClick={makeLink} className="btn-outline !py-3 !text-[11px]">Create reset link</button>
              </div>
              {pw !== null && (
                <form onSubmit={async (e) => { e.preventDefault(); if (pw.length < 8) return toast.error('Password must be at least 8 characters'); if (await save({ password: pw }, 'Password changed — customer signed out everywhere')) setPw(null) }} className="mt-3 flex gap-2">
                  <input type="text" autoComplete="off" minLength={8} required className="input" placeholder="New password (min 8)" value={pw} onChange={(e) => setPw(e.target.value)} />
                  <button disabled={busy} className="btn-plum shrink-0">Save</button>
                </form>
              )}
              {link && (
                <div className="mt-3 space-y-2 rounded-xl bg-white p-3 text-sm">
                  <p className="text-xs text-plum-700/70">{link.emailed ? 'Also emailed to the customer. ' : ''}Valid for {link.expiresInMinutes} minutes:</p>
                  <p className="break-all rounded-lg bg-blush/60 p-2 font-mono text-xs">{link.link}</p>
                  <div className="flex flex-wrap gap-2">
                    <button onClick={() => copy(link.link)} className="btn-outline !px-4 !py-2.5 !text-[11px]"><FiCopy /> Copy</button>
                    {c.phone && <a href={`https://wa.me/91${c.phone.replace(/\D/g, '').slice(-10)}?text=${encodeURIComponent(waText)}`} target="_blank" rel="noreferrer" className="btn-plum !px-4 !py-2.5 !text-[11px]">Send on WhatsApp</a>}
                  </div>
                </div>
              )}
            </Section>

            <Section title="🍬 Candies">
              <p className="mb-3 text-sm">Balance <b className="text-lg tabular-nums">{c.candies || 0}</b> <span className="text-plum-700/60">(≈ {inr(c.candies || 0)})</span></p>
              <form onSubmit={adjust} className="grid grid-cols-[5.5rem_1fr_auto] gap-2">
                <input type="number" step="1" className="input !px-3" placeholder="± 50" aria-label="Candies to add or take" value={cand.amount} onChange={(e) => setCand({ ...cand, amount: e.target.value })} />
                <input className="input" maxLength={120} placeholder="Reason (e.g. festival gift)" aria-label="Reason" value={cand.reason} onChange={(e) => setCand({ ...cand, reason: e.target.value })} />
                <button disabled={busy} className="btn-plum !px-4">Apply</button>
              </form>
              <p className="mt-1.5 text-xs text-plum-700/60">Use a minus to take candies away. The balance never goes below 0.</p>
              <div className="mt-3 max-h-64 divide-y divide-plum-100 overflow-y-auto rounded-xl bg-white px-3">
                {d.ledger.map((t) => (
                  <div key={t._id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0 [overflow-wrap:anywhere]"><p className="font-medium">{CANDY_TYPE[t.type] || t.type}</p><p className="text-xs text-plum-700/60">{t.note}{t.orderNumber && ` · ${t.orderNumber}`}</p><p className="text-[11px] text-plum-700/50">{fmtTime(t.createdAt)}</p></div>
                    <div className="shrink-0 text-right"><Amount n={t.amount} /><p className="text-[11px] text-plum-700/50">bal {t.balanceAfter ?? '—'}</p></div>
                  </div>
                ))}
                {!d.ledger.length && <p className="py-4 text-center text-sm text-plum-700/60">No candy activity yet.</p>}
              </div>
            </Section>

            <Section title="💳 Shyfly Pay">
              <p className="mb-3 text-sm">Balance <b className="text-lg tabular-nums">{inr(c.wallet || 0)}</b></p>
              <form onSubmit={adjustPay} className="grid grid-cols-[5.5rem_1fr_auto] gap-2">
                <input type="number" step="1" className="input !px-3" placeholder="± 500" aria-label="Rupees to add or deduct" value={wal.amount} onChange={(e) => setWal({ ...wal, amount: e.target.value })} />
                <input className="input" maxLength={120} placeholder="Reason (e.g. goodwill credit)" aria-label="Reason" value={wal.reason} onChange={(e) => setWal({ ...wal, reason: e.target.value })} />
                <button disabled={busy} className="btn-plum !px-4">Apply</button>
              </form>
              <p className="mt-1.5 text-xs text-plum-700/60">Use a minus to deduct. The balance never goes below ₹0. Every change is recorded in the audit log.</p>
              <div className="mt-3 max-h-64 divide-y divide-plum-100 overflow-y-auto rounded-xl bg-white px-3">
                {(d.walletLedger || []).map((t) => (
                  <div key={t._id} className="flex items-start justify-between gap-3 py-2.5 text-sm">
                    <div className="min-w-0 [overflow-wrap:anywhere]"><p className="font-medium">{WALLET_TYPE[t.type] || t.type}</p><p className="text-xs text-plum-700/60">{t.note}{t.orderNumber && ` · ${t.orderNumber}`}</p><p className="text-[11px] text-plum-700/50">{fmtTime(t.createdAt)}</p></div>
                    <div className="shrink-0 text-right"><b className={t.amount > 0 ? 'text-emerald-600' : 'text-rose-500'}>{t.amount > 0 ? '+' : '−'}{inr(Math.abs(t.amount))}</b><p className="text-[11px] text-plum-700/50">bal {t.balanceAfter != null ? inr(t.balanceAfter) : '—'}</p></div>
                  </div>
                ))}
                {!(d.walletLedger || []).length && <p className="py-4 text-center text-sm text-plum-700/60">No Shyfly Pay activity yet.</p>}
              </div>
            </Section>

            <Section title={`Recent orders (${d.orders.length})`} right={d.totals.orders > d.orders.length && <Link to={`/admin/orders?q=${encodeURIComponent(c.phone || c.email)}`} className="text-xs font-medium text-rose-600 underline">All orders</Link>}>
              <div className="divide-y divide-plum-100 rounded-xl bg-white px-3">
                {d.orders.map((o) => (
                  <Link key={o._id} to={`/admin/orders?q=${o.orderNumber}`} className="flex min-h-[48px] items-center justify-between gap-3 py-2.5 text-sm">
                    <span className="min-w-0"><b className="block truncate tracking-wide text-plum-800">{o.orderNumber}</b><span className="text-xs text-plum-700/60">{fmtDate(o.createdAt)}{o.candyUsed ? ` · 🍬 ${o.candyUsed}` : ''}</span></span>
                    <span className="shrink-0 text-right"><b>{inr(o.total)}</b><span className="mt-0.5 block"><Badge cls={TONE[o.status] || 'bg-plum-50 text-plum-700'}>{STATUS_LABEL[o.status] || o.status}</Badge></span></span>
                  </Link>
                ))}
                {!d.orders.length && <p className="py-4 text-center text-sm text-plum-700/60">No orders yet.</p>}
              </div>
            </Section>

            {d.referrals.length > 0 && (
              <Section title={`Friends referred (${d.referrals.length})`}>
                <div className="flex flex-wrap gap-2">{d.referrals.map((r) => <span key={r._id} className="rounded-full bg-white px-3 py-1.5 text-sm">{r.name} <span className="text-xs text-plum-700/50">{fmtDate(r.createdAt)}</span></span>)}</div>
              </Section>
            )}

            {c.addresses?.length > 0 && (
              <Section title={`Saved addresses (${c.addresses.length})`}>
                <div className="space-y-2">{c.addresses.map((a) => (
                  <p key={a._id} className="rounded-xl bg-white p-3 text-sm [overflow-wrap:anywhere]"><b>{a.label || 'Home'}</b>{a.isDefault && <span className="ml-2 text-xs text-plum-700/60">default</span>}<br />{[a.name, a.phone].filter(Boolean).join(' · ')}<br />{[a.line1, a.line2, a.landmark, a.city, a.state, a.pincode].filter(Boolean).join(', ')}</p>
                ))}</div>
              </Section>
            )}

            <Section title="Private note (only your team sees this)">
              <textarea rows={3} maxLength={500} className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Prefers WhatsApp, wholesale buyer…" />
              <button disabled={busy || note === (c.adminNote || '')} onClick={() => save({ adminNote: note }, 'Note saved')} className="btn-outline mt-2 !py-2.5 !text-[11px]">Save note</button>
            </Section>

            <button disabled={busy} onClick={del} className="btn-outline w-full !border-rose-500 !py-3 !text-[11px] !text-rose-600 hover:!bg-rose-500 hover:!text-white">Delete customer</button>
          </div>
        )}
      </div>
    </div>,
    document.body,
  )
}

// ── list ─────────────────────────────────────────────────────────
const SORTS = [['recent', 'Newest'], ['candies', 'Most candies'], ['wallet', 'Most Shyfly Pay'], ['name', 'Name A–Z']]

export default function AdminCustomers() {
  const [sp] = useSearchParams()
  const [tab, setTab] = useState('registered')
  const [q, setQ] = useState(sp.get('q') || '')
  const [status, setStatus] = useState('')
  const [hasCandies, setHasCandies] = useState(false)
  const [hasWallet, setHasWallet] = useState(false)
  const [sort, setSort] = useState('recent')
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ customers: [], total: 0, pages: 1, page: 1 })
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState(sp.get('open') || null) // ?open=<customerId> opens that customer straight away
  const dq = useDebounce(q, 350)
  const seq = useRef(0)
  const guest = tab === 'guest'

  const load = useCallback(() => {
    const n = ++seq.current
    setLoading(true)
    const params = guest ? { type: 'guest', q: dq, page } : { q: dq, status, candies: hasCandies ? 'has' : undefined, wallet: hasWallet ? 'has' : undefined, sort, page }
    return adminAPI.customers(params).then((r) => n === seq.current && setData(r.data)).catch((e) => toast.error(errMsg(e))).finally(() => n === seq.current && setLoading(false))
  }, [guest, dq, status, hasCandies, hasWallet, sort, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [tab, dq, status, hasCandies, hasWallet, sort])
  const closeDrawer = useCallback(() => setOpen(null), [])
  const S = data.summary

  return (
    <div className="space-y-6">
      <H1 count={data.total}>Customers</H1>

      <div className="flex flex-wrap items-center gap-2">
        {[['registered', 'Registered'], ['guest', 'Guest buyers']].map(([k, l]) => <button key={k} onClick={() => setTab(k)} className={`chip min-h-[44px] ${tab === k ? 'chip-on' : ''}`}>{l}</button>)}
        {!guest && <button onClick={() => downloadFile('/admin/customers/export', {}, 'shyfly-customers.csv')} className="chip ml-auto min-h-[44px]"><FiDownload /> Export CSV</button>}
      </div>

      {!guest && S && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <Stat label="Customers" value={S.all} />
          <Stat label="Blocked" value={S.blocked} />
          <Stat label="Candies out" value={`🍬 ${S.candiesInCirculation}`} />
          <Stat label="Shyfly Pay held" value={inr(S.walletBalances || 0)} />
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-xs"><FiSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-plum-700/50" /><input className="input !pl-10" placeholder={guest ? 'Search name, phone, email' : 'Search name, email, phone, referral code'} value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search customers" /></div>
        {!guest && (
          <>
            <div className="no-scrollbar flex gap-2 overflow-x-auto">{[['', 'All'], ['active', 'Active'], ['blocked', 'Blocked']].map(([k, l]) => <button key={k} onClick={() => setStatus(k)} className={`chip min-h-[44px] shrink-0 ${status === k ? 'chip-on' : ''}`}>{l}</button>)}
              <button onClick={() => setHasCandies(!hasCandies)} className={`chip min-h-[44px] shrink-0 ${hasCandies ? 'chip-on' : ''}`}>🍬 Has candies</button>
              <button onClick={() => setHasWallet(!hasWallet)} className={`chip min-h-[44px] shrink-0 ${hasWallet ? 'chip-on' : ''}`}>💳 Has Shyfly Pay</button></div>
            <select className="input !w-auto" value={sort} onChange={(e) => setSort(e.target.value)} aria-label="Sort by">{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </>
        )}
      </div>

      {loading && !data.customers.length ? <div className="skeleton h-64 rounded-3xl" /> : !data.customers.length ? <Empty>{guest ? 'No guest buyers found.' : 'No customers found.'}</Empty> : (
        <>
          {/* phones: cards */}
          <div className={`space-y-3 md:hidden ${loading ? 'opacity-60' : ''}`}>
            {data.customers.map((c) => guest ? (
              <div key={c._id} className="rounded-2xl bg-white p-4 shadow-soft [overflow-wrap:anywhere]">
                <div className="flex items-start justify-between gap-3"><p className="min-w-0 font-medium">{c.name}</p><p className="shrink-0 text-sm font-semibold">{inr(c.spent)}</p></div>
                <p className="mt-0.5 text-sm text-plum-800/80">{c.phone}{c.email && ` · ${c.email}`}</p>
                <p className="mt-1 text-xs text-plum-700/60">{c.orders} order{c.orders > 1 ? 's' : ''} · last {fmtDate(c.lastOrderAt)}</p>
              </div>
            ) : (
              <button key={c._id} onClick={() => setOpen(c._id)} className="block w-full rounded-2xl bg-white p-4 text-left shadow-soft [overflow-wrap:anywhere] active:scale-[.99]">
                <div className="flex items-start justify-between gap-3"><p className="min-w-0 font-medium">{c.name} {!c.isActive && <Blocked />}</p><p className="shrink-0 text-sm font-semibold">{inr(c.spent)}</p></div>
                <p className="mt-0.5 text-sm text-plum-800/80">{c.email}</p>
                <p className="mt-1 text-xs text-plum-700/60">{c.phone || 'No phone'} · {c.orders} order{c.orders === 1 ? '' : 's'} · 🍬 {c.candies || 0}{c.wallet > 0 && ` · 💳 ${inr(c.wallet)}`} · joined {fmtDate(c.createdAt)}</p>
                {c.adminNote && <p className="mt-1 text-xs italic text-plum-700/70">“{c.adminNote}”</p>}
              </button>
            ))}
          </div>
          {/* tablet / desktop: table */}
          <div className={`hidden overflow-x-auto rounded-3xl bg-white shadow-soft md:block ${loading ? 'opacity-60' : ''}`}>
            <table className="w-full min-w-[720px] text-left text-sm">
              <thead className="bg-blush text-xs uppercase tracking-wider text-plum-700/70"><tr><th className="p-4">Name</th><th>Phone</th><th>Orders</th><th>Spent</th>{guest ? <th>Last order</th> : <><th>Candies</th><th>Shyfly Pay</th><th>Joined</th></>}</tr></thead>
              <tbody>{data.customers.map((c) => (
                <tr key={c._id} onClick={guest ? undefined : () => setOpen(c._id)} onKeyDown={(e) => !guest && e.key === 'Enter' && setOpen(c._id)} tabIndex={guest ? undefined : 0} className={`border-t border-plum-50 ${guest ? '' : 'cursor-pointer hover:bg-blush/50 focus:bg-blush/50 focus:outline-none'}`}>
                  <td className="p-4"><span className="font-medium">{c.name}</span> {!guest && !c.isActive && <Blocked />}<span className="block text-xs text-plum-700/60">{c.email || '—'}</span></td>
                  <td>{c.phone || '—'}</td><td>{c.orders}</td><td>{inr(c.spent)}</td>
                  {guest ? <td>{fmtDate(c.lastOrderAt)}</td> : <><td>🍬 {c.candies || 0}</td><td>{c.wallet > 0 ? inr(c.wallet) : '—'}</td><td>{fmtDate(c.createdAt)}</td></>}
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>
      )}

      <Pager page={page} pages={data.pages} onPage={setPage} />
      {open && <CustomerDrawer id={open} onClose={closeDrawer} onChanged={load} />}
    </div>
  )
}
