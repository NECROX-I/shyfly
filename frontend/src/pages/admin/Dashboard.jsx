import { Link } from 'react-router-dom'
import { AreaChart, Area, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts'
import { FiTrendingUp, FiShoppingBag, FiUsers, FiBox, FiAlertTriangle, FiClock, FiRotateCcw, FiGift, FiTruck } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { useAsync } from '../../lib/hooks'
import { inr, STATUS_LABEL } from '../../lib/format'
import ProductImage from '../../components/ProductImage'

export default function Dashboard() {
  const { loading, data: r, error } = useAsync(() => adminAPI.stats().then((x) => x.data), [])
  if (loading) return <div className="skeleton h-96 rounded-3xl" />
  if (error) return <p className="text-rose-500">Could not load stats.</p>
  const t = r.totals
  const toDispatch = ['placed', 'confirmed', 'packed'].reduce((s, k) => s + (r.byStatus[k] || 0), 0)
  // revenue = money actually received (paid orders minus refunds); "to collect" = live orders not paid yet (COD / awaiting payment)
  const cards = [
    ['Revenue collected', inr(t.revenue), FiTrendingUp, '/admin/orders?payment=paid', 'Paid orders, after refunds'],
    ['To collect', inr(t.pendingRevenue || 0), FiClock, '/admin/orders?payment=pending', 'COD + unpaid orders'],
    ['To dispatch', toDispatch, FiTruck, '/admin/orders?status=placed', 'Placed, confirmed or packed'],
    ['Orders', t.orders, FiShoppingBag, '/admin/orders', `${inr(t.grossSales || 0)} booked`],
    ['Refunded', inr(t.refunded || 0), FiRotateCcw, '/admin/returns', 'Sent back to customers'],
    ['Customers', t.customers, FiUsers, '/admin/customers'],
    ['Candies out', `🍬 ${t.candiesInCirculation || 0}`, FiGift, '/admin/candies', 'Held by customers'],
    ['Products', t.products, FiBox, '/admin/products'],
  ]
  return (
    <div className="space-y-8">
      <h1 className="font-display text-3xl font-semibold leading-tight text-plum-800 sm:text-4xl lg:text-5xl">Dashboard</h1>
      {r.totals.openReturns > 0 && <Link to="/admin/returns" className="flex items-center justify-between rounded-2xl bg-amber-50 p-4 text-amber-800"><span><b>{r.totals.openReturns}</b> return / exchange request{r.totals.openReturns > 1 ? 's' : ''} waiting for review</span><span className="underline">Review</span></Link>}
      {(t.walletBalances || 0) > 0 && <Link to="/admin/customers" className="flex items-center justify-between gap-3 rounded-2xl bg-blush p-4 text-plum-800"><span>💳 <b>{inr(t.walletBalances)}</b> is held in customers’ Shyfly Pay wallets</span><span className="shrink-0 underline">Customers</span></Link>}
      <div className="grid grid-cols-2 gap-3 sm:gap-4 xl:grid-cols-4">{cards.map(([l, v, I, to, sub]) => <Link key={l} to={to} className="min-w-0 rounded-3xl bg-white p-4 shadow-soft transition hover:-translate-y-0.5 sm:p-5"><span className="grid h-11 w-11 place-items-center rounded-full bg-blush text-rose-500"><I size={20} /></span><p className="mt-3 text-sm text-plum-700/60 sm:mt-4">{l}</p><p className="font-display text-[1.65rem] font-semibold leading-tight text-plum-800 [overflow-wrap:anywhere] sm:text-4xl">{v}</p>{sub && <p className="mt-0.5 text-xs text-plum-700/50">{sub}</p>}</Link>)}</div>
      <div className="grid gap-6 xl:grid-cols-3">
        <div className="rounded-3xl bg-white p-6 shadow-soft xl:col-span-2">
          <h2 className="font-display text-2xl font-semibold text-plum-800">Sales — last 14 days</h2>
          <div className="mt-4 h-60 sm:h-72"><ResponsiveContainer><AreaChart data={r.series.map((d) => ({ ...d, label: d.date.slice(5) }))}>
            <defs><linearGradient id="rev" x1="0" y1="0" x2="0" y2="1"><stop offset="5%" stopColor="#ec4876" stopOpacity={0.5} /><stop offset="95%" stopColor="#ec4876" stopOpacity={0} /></linearGradient></defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#f3e0e8" /><XAxis dataKey="label" tick={{ fontSize: 12 }} /><YAxis tick={{ fontSize: 12 }} width={50} />
            <Tooltip formatter={(v, n) => (n === 'revenue' ? inr(v) : v)} /><Area type="monotone" dataKey="revenue" stroke="#ec4876" fill="url(#rev)" strokeWidth={2.5} />
          </AreaChart></ResponsiveContainer></div>
        </div>
        <div className="rounded-3xl bg-white p-6 shadow-soft">
          <h2 className="font-display text-2xl font-semibold text-plum-800">Orders by status</h2>
          <div className="mt-4 space-y-2">{Object.entries(r.byStatus).map(([s, n]) => <Link key={s} to={`/admin/orders?status=${s}`} className="flex items-center justify-between rounded-xl bg-blush px-4 py-2.5 text-sm hover:bg-plum-50"><span>{STATUS_LABEL[s] || s}</span><b>{n}</b></Link>)}{!Object.keys(r.byStatus).length && <p className="text-sm text-plum-700/60">No orders yet.</p>}</div>
        </div>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="rounded-3xl bg-white p-6 shadow-soft"><h2 className="font-display text-2xl font-semibold text-plum-800">Top sellers</h2>
          <div className="mt-4 divide-y divide-plum-50">{r.topProducts.map((p) => <div key={p._id} className="flex items-center gap-3 py-3"><div className="h-12 w-10 overflow-hidden rounded-lg bg-plum-50"><ProductImage product={{ name: p.name, images: p.image ? [{ url: p.image }] : [] }} w={100} className="h-full w-full object-cover" /></div><p className="flex-1 truncate text-sm font-medium">{p.name}</p><span className="text-sm text-plum-700/60">{p.qty} sold</span><b className="text-sm">{inr(p.revenue)}</b></div>)}{!r.topProducts.length && <p className="text-sm text-plum-700/60">Nothing sold yet.</p>}</div></div>
        <div className="rounded-3xl bg-white p-6 shadow-soft"><h2 className="flex items-center gap-2 font-display text-2xl font-semibold text-plum-800"><FiAlertTriangle className="text-rose-500" /> Low stock</h2>
          <div className="mt-4 divide-y divide-plum-50">{r.lowStock.map((p) => <Link to="/admin/products" key={p._id} className="flex items-center justify-between py-3 text-sm hover:text-rose-500"><span className="truncate">{p.name}</span><b className={p.stockLeft === 0 ? 'text-rose-500' : ''}>{p.stockLeft} left</b></Link>)}{!r.lowStock.length && <p className="text-sm text-plum-700/60">All stocked up 🎉</p>}</div></div>
      </div>
    </div>
  )
}
