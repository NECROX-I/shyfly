import { Link } from 'react-router-dom'
import { FaWhatsapp } from 'react-icons/fa'
import { FiCheck, FiGlobe } from 'react-icons/fi'
import SEO from '../components/SEO'
import { useConfig } from '../lib/hooks'
import { ASSIST_AUDIENCE, ASSIST_SERVICES, ASSIST_STATEMENT, ASSIST_TERMS, assistLink } from '../lib/assist'

export default function Assistance() {
  const { whatsapp, loaded } = useConfig()
  return (
    <div className="container-x max-w-4xl py-6 sm:py-14">
      <SEO title="Assistance" description="Shyfly Assistance — shopping, hospital, digital and daily-errand help for senior citizens. All assistance is provided online only." />
      <p className="eyebrow">Assistance</p>
      <h1 className="h-section mt-2">A helping hand, online</h1>
      <p className="mt-3 inline-flex items-center gap-2 rounded-full bg-blush px-4 py-2 text-[15px] font-semibold text-plum-800">👵 {ASSIST_AUDIENCE}</p>
      <p className="mt-3 max-w-2xl text-[16px] leading-relaxed text-plum-900/80">Tell us what you need and we’ll guide you step by step on WhatsApp.</p>

      <div className="mt-6 flex items-start gap-3 rounded-3xl bg-gradient-to-br from-plum-800 to-rose-500 p-5 text-white shadow-soft sm:items-center sm:p-6">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full bg-white/20"><FiGlobe size={20} /></span>
        <p className="font-display text-[20px] font-semibold leading-snug sm:text-[24px]">{ASSIST_STATEMENT}</p>
      </div>

      <h2 className="mt-10 font-display text-[24px] font-semibold text-plum-800 sm:text-[28px]">Services we offer</h2>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 sm:gap-4">
        {ASSIST_SERVICES.map((s) => (
          <div key={s.key} className="flex flex-col rounded-3xl border border-plum-100 bg-white p-5 shadow-soft">
            <span className="grid h-12 w-12 place-items-center rounded-full bg-blush text-rose-500"><s.Icon size={22} /></span>
            <h3 className="mt-3 text-[18px] font-semibold text-plum-800">{s.title}</h3>
            <p className="mt-1 flex-1 text-[15px] leading-relaxed text-plum-700/80">{s.text}</p>
            {!loaded
              ? <span className="mt-4 block h-12" aria-hidden="true" />   /* keeps the card height steady until the WhatsApp number arrives */
              : whatsapp
              ? <a href={assistLink(whatsapp, s)} target="_blank" rel="noopener noreferrer" className="mt-4 inline-flex h-12 items-center justify-center gap-2 rounded-full bg-[#25D366] text-[13px] font-bold uppercase tracking-wide text-white transition active:scale-[.98] hover:brightness-95"><FaWhatsapp size={19} /> Chat on WhatsApp</a>
              : <Link to="/contact" className="btn-plum mt-4 h-12">Contact us</Link>}
          </div>
        ))}
      </div>

      <h2 id="terms" className="mt-10 scroll-mt-28 font-display text-[24px] font-semibold text-plum-800 sm:text-[28px]">Terms</h2>
      <ul className="mt-4 space-y-3 rounded-3xl bg-blush p-5 sm:p-6">
        {ASSIST_TERMS.map((t) => (
          <li key={t} className="flex items-start gap-3 text-[15px] leading-relaxed text-plum-900/80">
            <span className="mt-0.5 grid h-6 w-6 shrink-0 place-items-center rounded-full bg-white text-rose-500"><FiCheck size={14} /></span>{t}
          </li>
        ))}
      </ul>
    </div>
  )
}
