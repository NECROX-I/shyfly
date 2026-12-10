// Small shared pieces for the admin list pages (Customers, Candies, Reviews, Activity)
export const H1 = ({ children, count }) => (
  <h1 className="font-display text-3xl font-semibold leading-tight text-plum-800 sm:text-4xl lg:text-5xl">
    {children}
    {count !== undefined && <span className="ml-2 text-xl text-plum-700/40 sm:text-2xl">{count}</span>}
  </h1>
)

export function Pager({ page, pages, onPage }) {
  if (!(pages > 1)) return null
  return (
    <div className="flex items-center justify-center gap-3">
      <button disabled={page <= 1} onClick={() => onPage(page - 1)} className="btn-outline !py-2.5">Prev</button>
      <span className="text-sm">Page {page} / {pages}</span>
      <button disabled={page >= pages} onClick={() => onPage(page + 1)} className="btn-outline !py-2.5">Next</button>
    </div>
  )
}

export const Empty = ({ children }) => <p className="rounded-2xl bg-white p-8 text-center text-plum-700/60 shadow-soft">{children}</p>

export const Stat = ({ label, value, sub }) => (
  <div className="min-w-0 rounded-2xl bg-white p-4 shadow-soft">
    <p className="text-[11px] uppercase tracking-wider text-plum-700/60">{label}</p>
    <p className="mt-1 text-2xl font-semibold tabular-nums text-plum-800">{value}</p>
    {sub && <p className="mt-0.5 text-xs text-plum-700/60">{sub}</p>}
  </div>
)

export const Stars = ({ n }) => (
  <span className="whitespace-nowrap text-sm tracking-tight text-amber-500" role="img" aria-label={`${n} out of 5 stars`}>
    {'★'.repeat(n)}<span className="text-plum-200">{'★'.repeat(Math.max(0, 5 - n))}</span>
  </span>
)

export const WALLET_TYPE = { topup: 'Added money', spend: 'Used on an order', refund: 'Refund', admin: 'Store adjustment' }
export const CANDY_TYPE = {
  signup: 'Welcome bonus',
  referral_bonus: 'Joined with a code',
  referral_reward: 'Referral reward',
  redeem: 'Used on an order',
  refund: 'Given back',
  admin: 'Store adjustment',
}

export const fmtTime = (d) => new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })

// +50 green / −50 rose
export const Amount = ({ n }) => <b className={`tabular-nums ${n >= 0 ? 'text-green-700' : 'text-rose-600'}`}>{n > 0 ? '+' : n < 0 ? '−' : ''}{Math.abs(n)}</b>
