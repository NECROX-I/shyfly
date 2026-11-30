import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import toast from 'react-hot-toast'
import { adminAPI } from '../../services/api'
import { errMsg, fmtDate, inr } from '../../lib/format'
import { H1, Pager, Empty, Stat, Amount, CANDY_TYPE, fmtTime } from '../../components/admin/AdminBits'

const TYPES = Object.keys(CANDY_TYPE)
const who = (u) => (u ? { name: u.name, to: `/admin/customers?q=${encodeURIComponent(u.email || u.phone || u.name)}`, sub: u.email || u.phone } : { name: 'Deleted customer', to: null, sub: '' })

// editable candy rules (stored in Store settings; env values are the fallback)
function Rules({ rules, defaults, onSaved }) {
  const [f, setF] = useState({ signup: rules.signupBonus, referral: rules.referralBonus, percent: rules.maxRedeemPercent })
  const [busy, setBusy] = useState(false)
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value })
  const save = async (e) => {
    e.preventDefault()
    const n = { signup: Number(f.signup), referral: Number(f.referral), percent: Number(f.percent) }
    if (Object.values(n).some((x) => !Number.isFinite(x) || x < 0)) return toast.error('Enter numbers of 0 or more')
    if (n.percent > 90) return toast.error('Candies can pay at most 90% of an order')
    setBusy(true)
    try { await adminAPI.saveSettings({ candySignupBonus: n.signup, candyReferralBonus: n.referral, candyMaxRedeemPercent: n.percent }); toast.success('Candy rules saved'); onSaved() } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }
  return (
    <form onSubmit={save} className="rounded-3xl bg-white p-4 shadow-soft sm:p-6">
      <h2 className="font-display text-2xl font-semibold text-plum-800 sm:text-3xl">Candy rules</h2>
      <p className="mt-1 text-sm text-plum-700/70">1 candy = ₹1. Changes apply from the next signup / order.</p>
      <div className="mt-4 grid gap-3 sm:grid-cols-3">
        <div><label className="label">Welcome bonus (own signup)</label><input type="number" min="0" step="1" className="input" value={f.signup} onChange={set('signup')} /><p className="mt-1 text-xs text-plum-700/50">Default {defaults.signupBonus}</p></div>
        <div><label className="label">Referral bonus (each side)</label><input type="number" min="0" step="1" className="input" value={f.referral} onChange={set('referral')} /><p className="mt-1 text-xs text-plum-700/50">Default {defaults.referralBonus}</p></div>
        <div><label className="label">Max % of order payable (≤ 90)</label><input type="number" min="0" max="90" step="1" className="input" value={f.percent} onChange={set('percent')} /><p className="mt-1 text-xs text-plum-700/50">Default {defaults.maxRedeemPercent}%</p></div>
      </div>
      <button disabled={busy} className="btn-plum mt-4 w-full sm:w-auto">Save rules</button>
    </form>
  )
}

export default function AdminCandies() {
  const [type, setType] = useState('')
  const [page, setPage] = useState(1)
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [ver, setVer] = useState(0) // bumps after saving rules so the form re-reads them

  const load = useCallback(() => {
    setLoading(true)
    return adminAPI.candies({ type, page }).then((r) => setData(r.data)).catch((e) => toast.error(errMsg(e))).finally(() => setLoading(false))
  }, [type, page])
  useEffect(() => { load() }, [load])
  const pick = (t) => { setType(t); setPage(1) }

  if (!data) return <div className="space-y-6"><H1>Candies</H1><div className="skeleton h-64 rounded-3xl" /></div>
  const { summary: S, byType, holders, transactions } = data
  return (
    <div className="space-y-6">
      <H1>Candies</H1>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="In circulation" value={`🍬 ${S.inCirculation}`} sub={`≈ ${inr(S.rupeeValue)} if all redeemed`} />
        <Stat label="Holders" value={S.holders} sub="customers with candies" />
        <Stat label="Earned (all time)" value={S.earned} />
        <Stat label="Spent (all time)" value={S.spent} />
      </div>

      <Rules key={ver} rules={data.rules} defaults={data.defaults} onSaved={() => { setVer(ver + 1); load() }} />

      <div className="grid gap-6 lg:grid-cols-2">
        <section className="rounded-3xl bg-white p-4 shadow-soft sm:p-6">
          <h2 className="font-display text-2xl font-semibold text-plum-800">By type</h2>
          <div className="mt-3 divide-y divide-plum-100">
            {TYPES.map((t) => (
              <div key={t} className="flex items-center justify-between gap-3 py-2.5 text-sm"><span>{CANDY_TYPE[t]}</span><span className="text-right"><Amount n={byType[t]?.amount || 0} /><span className="ml-2 text-xs text-plum-700/50">{byType[t]?.n || 0}×</span></span></div>
            ))}
          </div>
        </section>
        <section className="rounded-3xl bg-white p-4 shadow-soft sm:p-6">
          <h2 className="font-display text-2xl font-semibold text-plum-800">Top holders</h2>
          <div className="mt-3 divide-y divide-plum-100">
            {holders.map((h) => (
              <Link key={h._id} to={`/admin/customers?q=${encodeURIComponent(h.email)}`} className="flex min-h-[48px] items-center justify-between gap-3 py-2.5 text-sm hover:text-rose-600">
                <span className="min-w-0 [overflow-wrap:anywhere]"><b className="font-medium">{h.name}</b><span className="block text-xs text-plum-700/60">{h.email}</span></span>
                <b className="shrink-0 tabular-nums">🍬 {h.candies}</b>
              </Link>
            ))}
            {!holders.length && <p className="py-4 text-center text-sm text-plum-700/60">Nobody holds candies yet.</p>}
          </div>
        </section>
      </div>

      <section className="space-y-3">
        <h2 className="font-display text-2xl font-semibold text-plum-800 sm:text-3xl">Every movement <span className="text-lg text-plum-700/40">{data.total}</span></h2>
        <div className="no-scrollbar flex gap-2 overflow-x-auto">{['', ...TYPES].map((t) => <button key={t} onClick={() => pick(t)} className={`chip min-h-[44px] shrink-0 ${type === t ? 'chip-on' : ''}`}>{t ? CANDY_TYPE[t] : 'All'}</button>)}</div>

        {!transactions.length ? <Empty>No candy movements{type ? ' of this type' : ''} yet.</Empty> : (
          <>
            <div className={`space-y-3 md:hidden ${loading ? 'opacity-60' : ''}`}>
              {transactions.map((t) => { const u = who(t.user); return (
                <div key={t._id} className="rounded-2xl bg-white p-4 shadow-soft [overflow-wrap:anywhere]">
                  <div className="flex items-start justify-between gap-3"><div className="min-w-0">{u.to ? <Link to={u.to} className="font-medium text-plum-800 underline-offset-2 hover:underline">{u.name}</Link> : <span className="font-medium">{u.name}</span>}<p className="text-xs text-plum-700/60">{u.sub}</p></div><span className="shrink-0 text-lg"><Amount n={t.amount} /></span></div>
                  <p className="mt-1.5 text-sm">{CANDY_TYPE[t.type] || t.type}{t.note ? <span className="text-plum-700/70"> — {t.note}</span> : ''}</p>
                  <p className="mt-1 text-xs text-plum-700/60">{fmtTime(t.createdAt)}{t.orderNumber && ` · ${t.orderNumber}`}{t.balanceAfter != null && ` · balance ${t.balanceAfter}`}</p>
                </div>) })}
            </div>
            <div className={`hidden overflow-x-auto rounded-3xl bg-white shadow-soft md:block ${loading ? 'opacity-60' : ''}`}>
              <table className="w-full min-w-[720px] text-left text-sm">
                <thead className="bg-blush text-xs uppercase tracking-wider text-plum-700/70"><tr><th className="p-4">Customer</th><th>Type</th><th>Candies</th><th>Balance</th><th>Note</th><th>When</th></tr></thead>
                <tbody>{transactions.map((t) => { const u = who(t.user); return (
                  <tr key={t._id} className="border-t border-plum-50 align-top">
                    <td className="p-4">{u.to ? <Link to={u.to} className="font-medium hover:text-rose-600">{u.name}</Link> : <span className="font-medium">{u.name}</span>}<span className="block text-xs text-plum-700/60">{u.sub}</span></td>
                    <td className="py-4">{CANDY_TYPE[t.type] || t.type}</td><td className="py-4"><Amount n={t.amount} /></td><td className="py-4 tabular-nums">{t.balanceAfter ?? '—'}</td>
                    <td className="max-w-[16rem] py-4 pr-3 [overflow-wrap:anywhere]">{t.note}{t.orderNumber && <span className="block text-xs text-plum-700/60">{t.orderNumber}</span>}</td>
                    <td className="whitespace-nowrap py-4 pr-4 text-plum-700/70">{fmtDate(t.createdAt)}</td>
                  </tr>) })}</tbody>
              </table>
            </div>
          </>
        )}
        <Pager page={page} pages={data.pages} onPage={setPage} />
      </section>
    </div>
  )
}
