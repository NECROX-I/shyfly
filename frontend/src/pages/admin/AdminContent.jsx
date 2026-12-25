import { useEffect, useId, useState } from 'react'
import toast from 'react-hot-toast'
import { FiTrash2, FiPlus, FiArrowUp, FiArrowDown } from 'react-icons/fi'
import { adminAPI } from '../../services/api'
import { errMsg } from '../../lib/format'
import ImageUpload from '../../components/admin/ImageUpload'

const KINDS = ['ornaments', 'clothing', 'footwear', 'handbags', 'eyewear', 'accessories']
const Card = ({ title, hint, children }) => <section className="rounded-3xl bg-white p-4 shadow-soft sm:p-6"><h2 className="font-display text-2xl font-semibold text-plum-800 sm:text-3xl">{title}</h2>{hint && <p className="mt-1 text-sm text-plum-700/60">{hint}</p>}<div className="mt-5">{children}</div></section>
const In = ({ label, value, onChange, ph, area, rows = 3 }) => { const id = useId(); return <div><label className="label" htmlFor={id}>{label}</label>{area ? <textarea id={id} rows={rows} className="input" placeholder={ph} value={value ?? ''} onChange={onChange} /> : <input id={id} className="input" placeholder={ph} value={value ?? ''} onChange={onChange} />}</div> }
const Kind = ({ value, onChange, label = 'Icon' }) => { const id = useId(); return <div><label className="label" htmlFor={id}>{label}</label><select id={id} className="input" value={value} onChange={onChange}>{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select></div> }
// upload a picture (Cloudinary) — or paste a link instead. `item` is the slide / tile; onChange gets { image, imagePublicId }
const Photo = ({ item, onChange, hint }) => (
  <div className="space-y-3">
    <ImageUpload value={item} onChange={onChange} round={false} size="h-24 w-36" hint={hint} />
    <In label="…or paste a photo link" ph="https://…" value={item.image} onChange={(e) => onChange({ image: e.target.value, imagePublicId: '' })} />
  </div>
)
// ▲ ▼ ✕ for one row of a list
const RowTools = ({ i, n, onMove, onRemove, what }) => (
  <div className="-mr-2 flex items-center">
    <button type="button" onClick={() => onMove(-1)} disabled={i === 0} className="grid h-11 w-9 place-items-center text-plum-400 hover:text-plum-800 disabled:opacity-30" aria-label={`Move ${what} up`}><FiArrowUp /></button>
    <button type="button" onClick={() => onMove(1)} disabled={i === n - 1} className="grid h-11 w-9 place-items-center text-plum-400 hover:text-plum-800 disabled:opacity-30" aria-label={`Move ${what} down`}><FiArrowDown /></button>
    <button type="button" onClick={onRemove} className="grid h-11 w-11 place-items-center text-plum-300 hover:text-rose-500" aria-label={`Remove ${what}`}><FiTrash2 /></button>
  </div>
)

export default function AdminContent() {
  const [f, setF] = useState(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => { adminAPI.settings().then((r) => setF(r.data.settings)) }, [])
  if (!f) return <div className="skeleton h-96 rounded-3xl" />
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }))
  const setIn = (k, sub, v) => set(k, { ...f[k], [sub]: v })
  const setList = (k, i, sub, v) => set(k, f[k].map((x, j) => (j === i ? { ...x, [sub]: v } : x)))
  const patchList = (k, i, patch) => setF((x) => ({ ...x, [k]: x[k].map((y, j) => (j === i ? { ...y, ...patch } : y)) })) // several fields at once (photo + its id)
  const move = (k, i, d) => setF((x) => { const a = [...x[k]]; const j = i + d; if (j < 0 || j >= a.length) return x; [a[i], a[j]] = [a[j], a[i]]; return { ...x, [k]: a } })
  const save = async () => {
    setBusy(true)
    try { const r = await adminAPI.saveSettings({ heroSlides: f.heroSlides, promoTiles: f.promoTiles,specialTiles: f.specialTiles, social: f.social, about: f.about, policies: f.policies, footerTagline: f.footerTagline }); setF(r.data.settings); toast.success('Website updated — live now') } catch (e) { toast.error(errMsg(e)) } finally { setBusy(false) }
  }
  return (
    <div className="max-w-4xl space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h1 className="font-display text-3xl font-semibold leading-tight text-plum-800 sm:text-4xl lg:text-5xl">Website content</h1><p className="mt-1 text-sm text-plum-700/60">Change what customers see on the home page (banner, tiles, photos), About page, policies and footer. Press Save to make it live.</p></div><button onClick={save} disabled={busy} className="btn-plum">{busy ? 'Saving…' : 'Save all changes'}</button></div>

      <Card title="Home page banner slides" hint="The big rotating banner. Up to 6 slides — change them for every season or sale. Link examples: /shop/ornaments · /shop/footwear/heels · /shop?sale=true · /shop?isNew=true">
        <div className="space-y-5">
          {f.heroSlides.map((h, i) => (
            <div key={i} className="rounded-2xl border border-plum-100 p-4">
              <div className="mb-3 flex items-center justify-between"><b className="text-sm text-plum-700/70">Slide {i + 1}</b><RowTools i={i} n={f.heroSlides.length} what="slide" onMove={(d) => move('heroSlides', i, d)} onRemove={() => set('heroSlides', f.heroSlides.filter((_, j) => j !== i))} /></div>
              <div className="grid gap-3 sm:grid-cols-3"><In label="Small heading" value={h.eyebrow} onChange={(e) => setList('heroSlides', i, 'eyebrow', e.target.value)} /><In label="Title line 1" value={h.title1} onChange={(e) => setList('heroSlides', i, 'title1', e.target.value)} /><In label="Title line 2 (italic)" value={h.title2} onChange={(e) => setList('heroSlides', i, 'title2', e.target.value)} /></div>
              <div className="mt-3"><In label="Short description" area rows={2} value={h.sub} onChange={(e) => setList('heroSlides', i, 'sub', e.target.value)} /></div>
              <div className="mt-3 grid gap-3 sm:grid-cols-3"><In label="Button text" value={h.cta} onChange={(e) => setList('heroSlides', i, 'cta', e.target.value)} /><In label="Button links to" value={h.to} onChange={(e) => setList('heroSlides', i, 'to', e.target.value)} /><Kind label="Icon (when there is no photo)" value={h.kind} onChange={(e) => setList('heroSlides', i, 'kind', e.target.value)} /></div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div><label className="label">Photo (optional)</label><Photo item={h} onChange={(v) => patchList('heroSlides', i, v)} hint="JPG / PNG / WebP · max 6 MB · square, 1200 × 1200 or bigger, with the important part in the middle" /></div>
                <div>
                  <label className="label" htmlFor={`layout-${i}`}>Photo style</label>
                  <select id={`layout-${i}`} className="input" value={h.layout === 'full' ? 'full' : 'circle'} onChange={(e) => setList('heroSlides', i, 'layout', e.target.value)}>
                    <option value="circle">Round frame (classic)</option>
                    <option value="full">Full banner photo</option>
                  </select>
                  <p className="mt-1.5 text-xs text-plum-700/60">{!h.image ? 'Upload a photo first to use the full-banner style.' : h.layout === 'full' ? 'Tip: for a ready-made poster, clear the heading, title and description — only the photo and the button stay.' : 'The photo sits in a round frame next to the text. Choose “Full banner photo” to fill the whole slide, with the text on top.'}</p>
                </div>
              </div>
            </div>
          ))}
          {f.heroSlides.length < 6 && <button onClick={() => set('heroSlides', [...f.heroSlides, { eyebrow: '', title1: '', title2: '', sub: '', cta: 'Shop now', to: '/shop', kind: 'ornaments', image: '', imagePublicId: '', layout: 'circle' }])} className="inline-flex items-center gap-1 text-sm text-rose-500 underline"><FiPlus /> Add slide</button>}
        </div>
      </Card>

      <Card title="Home page circles — New In & Sale" hint="The two fixed circles at the end of the category row. Change the picture and name whenever the offer changes (e.g. “Diwali Sale”). Other circles come from Admin → Categories.">
        <div className="grid gap-5 sm:grid-cols-2">
          {[['newIn', 'New In circle'], ['sale', 'Sale circle']].map(([k, title]) => (
            <div key={k} className="space-y-3 rounded-2xl border border-plum-100 p-4">
              <b className="text-sm text-plum-700/70">{title}</b>
              <ImageUpload value={f.specialTiles?.[k]} onChange={(v) => set('specialTiles', { ...f.specialTiles, [k]: { ...f.specialTiles?.[k], ...v } })} />
              <In label="Name shown under the circle" value={f.specialTiles?.[k]?.label} onChange={(e) => set('specialTiles', { ...f.specialTiles, [k]: { ...f.specialTiles?.[k], label: e.target.value } })} />
            </div>
          ))}
        </div>
      </Card>
      <Card title="Promo tiles" hint="The small cards beside the banner — 2 to 6 of them. Add a photo to turn a tile into a picture card; without a photo it shows the line-art icon. Link examples: /shop/handbags?isNew=true · /shop/footwear?sale=true · /shop/eyewear?sort=popular · /product/your-product-slug">
        <div className="space-y-4">
          {f.promoTiles.map((t, i) => (
            <div key={i} className="rounded-2xl border border-plum-100 p-4">
              <div className="mb-3 flex items-center justify-between"><b className="text-sm text-plum-700/70">Tile {i + 1}</b><RowTools i={i} n={f.promoTiles.length} what="tile" onMove={(d) => move('promoTiles', i, d)} onRemove={() => set('promoTiles', f.promoTiles.filter((_, j) => j !== i))} /></div>
              <div className="grid gap-3 sm:grid-cols-2">
                <In label="Badge (Hot, New, Top Deal…)" value={t.tag} onChange={(e) => setList('promoTiles', i, 'tag', e.target.value)} />
                <In label="Headline" value={t.label} onChange={(e) => setList('promoTiles', i, 'label', e.target.value)} />
                <In label="Small line at the bottom (e.g. Weekly offers)" value={t.sub} onChange={(e) => setList('promoTiles', i, 'sub', e.target.value)} />
                <In label="Links to" value={t.to} onChange={(e) => setList('promoTiles', i, 'to', e.target.value)} />
              </div>
              <div className="mt-4 grid gap-4 sm:grid-cols-2">
                <div><label className="label">Photo (optional)</label><Photo item={t} onChange={(v) => patchList('promoTiles', i, v)} hint="JPG / PNG / WebP · max 6 MB · square or 4:3, 800 px or bigger" /></div>
                <Kind label="Icon (when there is no photo)" value={t.kind} onChange={(e) => setList('promoTiles', i, 'kind', e.target.value)} />
              </div>
            </div>
          ))}
          {f.promoTiles.length < 6 && <button onClick={() => set('promoTiles', [...f.promoTiles, { tag: '', label: '', sub: '', to: '/shop', kind: 'ornaments', image: '', imagePublicId: '' }])} className="inline-flex items-center gap-1 text-sm text-rose-500 underline"><FiPlus /> Add tile</button>}
          <p className="text-xs text-plum-700/60">A tile with no headline is dropped when you save. With an odd number of tiles the last one stretches across the full width.</p>
        </div>
      </Card>

      <Card title="Social links" hint="Leave blank to hide an icon from the footer.">
        <div className="grid gap-3 sm:grid-cols-3"><In label="Instagram URL" value={f.social.instagram} onChange={(e) => setIn('social', 'instagram', e.target.value)} ph="https://instagram.com/…" /><In label="Facebook URL" value={f.social.facebook} onChange={(e) => setIn('social', 'facebook', e.target.value)} /><In label="YouTube URL" value={f.social.youtube} onChange={(e) => setIn('social', 'youtube', e.target.value)} /></div>
        <div className="mt-4"><In label="Footer tagline" area rows={2} value={f.footerTagline} onChange={(e) => set('footerTagline', e.target.value)} /></div>
      </Card>

      <Card title="About page" hint="Separate paragraphs with a blank line.">
        <div className="space-y-3"><In label="Heading" value={f.about.heading} onChange={(e) => setIn('about', 'heading', e.target.value)} /><In label="Intro line" value={f.about.intro} onChange={(e) => setIn('about', 'intro', e.target.value)} /><In label="Our story" area rows={7} value={f.about.story} onChange={(e) => setIn('about', 'story', e.target.value)} /></div>
      </Card>

      <Card title="Policy pages (optional)" hint="Empty by default. A page and its footer link appear only after you write text here. Separate paragraphs with a blank line. You can use {{freeShippingMin}}, {{shippingFee}}, {{codFee}}, {{codMax}}, {{processingDays}}, {{returnWindowDays}}.">
        <div className="space-y-4">{[['shipping', 'Shipping policy'], ['returns', 'Returns & exchange'], ['privacy', 'Privacy policy'], ['terms', 'Terms of service']].map(([k, l]) => <In key={k} label={l} area rows={6} value={f.policies[k]} onChange={(e) => setIn('policies', k, e.target.value)} />)}</div>
      </Card>
      <button onClick={save} disabled={busy} className="btn-plum">{busy ? 'Saving…' : 'Save all changes'}</button>
    </div>
  )
}
