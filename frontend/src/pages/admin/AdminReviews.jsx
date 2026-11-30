import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import { FiTrash2, FiSearch, FiX } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { errMsg, fmtDate, img } from '../../lib/format'
import { useDebounce } from '../../lib/hooks'
import { H1, Pager, Empty, Stars } from '../../components/admin/AdminBits'

export default function AdminReviews() {
  const [sp, setSp] = useSearchParams()
  const product = sp.get('product') || ''
  const user = sp.get('user') || ''
  const [q, setQ] = useState('')
  const [rating, setRating] = useState('')
  const [hidden, setHidden] = useState('') // '' | 'false' (visible) | 'true' (hidden)
  const [page, setPage] = useState(1)
  const [data, setData] = useState({ reviews: [], total: 0, pages: 1, hiddenCount: 0 })
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(null)
  const dq = useDebounce(q, 350)
  const seq = useRef(0)

  const load = useCallback(() => {
    const n = ++seq.current
    setLoading(true)
    return adminAPI.reviews({ q: dq, rating, hidden, product, user, page }).then((r) => n === seq.current && setData(r.data)).catch((e) => toast.error(errMsg(e))).finally(() => n === seq.current && setLoading(false))
  }, [dq, rating, hidden, product, user, page])
  useEffect(() => { load() }, [load])
  useEffect(() => { setPage(1) }, [dq, rating, hidden, product, user])

  const toggle = async (r) => {
    setBusy(r._id)
    try { await adminAPI.updateReview(r._id, { isHidden: !r.isHidden }); toast.success(r.isHidden ? 'Review is visible again' : 'Review hidden from the store'); await load() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(null) }
  }
  const del = async (r) => {
    if (!window.confirm(`Delete ${r.name}'s ${r.rating}★ review permanently?`)) return
    setBusy(r._id)
    try { await adminAPI.deleteReview(r._id); toast.success('Review deleted'); await load() } catch (e) { toast.error(errMsg(e)) } finally { setBusy(null) }
  }
  const clearScope = () => setSp({})
  const scopeName = product ? (data.reviews[0]?.product?.name || 'one product') : user ? (data.reviews[0]?.name || 'one customer') : ''

  return (
    <div className="space-y-6">
      <H1 count={data.total}>Reviews</H1>
      <p className="-mt-3 text-sm text-plum-700/70">Hidden reviews disappear from the product page and the star rating. Delete removes them for good.</p>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative w-full sm:max-w-xs"><FiSearch className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-plum-700/50" /><input className="input !pl-10" placeholder="Search name, title, comment" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search reviews" /></div>
        <select className="input !w-auto" value={rating} onChange={(e) => setRating(e.target.value)} aria-label="Rating"><option value="">All ratings</option>{[5, 4, 3, 2, 1].map((n) => <option key={n} value={n}>{n} ★</option>)}</select>
        <div className="no-scrollbar flex gap-2 overflow-x-auto">
          {[['', 'All'], ['false', 'Visible'], ['true', 'Hidden']].map(([k, l]) => <button key={k} onClick={() => setHidden(k)} className={`chip min-h-[44px] shrink-0 ${hidden === k ? 'chip-on' : ''}`}>{l}{k === 'true' && data.hiddenCount > 0 && <span className="rounded-full bg-rose-50 px-2 text-xs font-semibold text-rose-700">{data.hiddenCount}</span>}</button>)}
        </div>
      </div>
      {(product || user) && <button onClick={clearScope} className="chip min-h-[44px]">Only {product ? 'this product' : 'this customer'}{scopeName && `: ${scopeName}`} <FiX aria-label="Clear filter" /></button>}

      {loading && !data.reviews.length ? <div className="skeleton h-64 rounded-3xl" /> : !data.reviews.length ? <Empty>No reviews found.</Empty> : (
        <div className={`space-y-3 ${loading ? 'opacity-60' : ''}`}>
          {data.reviews.map((r) => (
            <article key={r._id} className={`rounded-2xl bg-white p-4 shadow-soft sm:p-5 ${r.isHidden ? 'ring-1 ring-rose-200' : ''}`}>
              <div className="flex gap-3 sm:gap-4">
                {r.product?.image ? <img src={img(r.product.image, 120)} alt="" loading="lazy" className="h-14 w-14 shrink-0 rounded-xl object-cover sm:h-16 sm:w-16" /> : <div className="h-14 w-14 shrink-0 rounded-xl bg-blush sm:h-16 sm:w-16" />}
                <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    {r.product ? <Link to={`/product/${r.product.slug}`} target="_blank" className="font-medium text-plum-800 hover:text-rose-600">{r.product.name}</Link> : <span className="font-medium text-plum-700/60">Deleted product</span>}
                    <Stars n={r.rating} />
                    {r.isHidden && <span className="rounded-full bg-rose-50 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700">Hidden</span>}
                    {r.verified && <span className="rounded-full bg-green-50 px-2.5 py-0.5 text-[11px] font-semibold text-green-700">Verified buyer</span>}
                  </div>
                  {r.title && <p className="mt-1.5 font-semibold">{r.title}</p>}
                  {r.comment && <p className="mt-1 whitespace-pre-line text-sm text-plum-800/80">{r.comment}</p>}
                  <p className="mt-1.5 text-xs text-plum-700/60">{r.name} · {fmtDate(r.createdAt)}{r.user && <> · <Link to={`/admin/customers?open=${r.user}`} className="underline">customer</Link></>}</p>
                </div>
              </div>
              <div className="mt-3 flex items-center justify-end gap-2 border-t border-plum-50 pt-3">
                <button disabled={busy === r._id} onClick={() => toggle(r)} className="btn-outline !py-2.5 !text-[11px]">{r.isHidden ? 'Show again' : 'Hide'}</button>
                <button disabled={busy === r._id} onClick={() => del(r)} className="grid h-11 w-11 place-items-center rounded-full text-plum-300 hover:text-rose-500" aria-label="Delete review"><FiTrash2 /></button>
              </div>
            </article>
          ))}
        </div>
      )}
      <Pager page={page} pages={data.pages} onPage={setPage} />
    </div>
  )
}
