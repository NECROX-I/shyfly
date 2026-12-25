import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { AnimatePresence, motion } from 'framer-motion'
import { FaWhatsapp } from 'react-icons/fa'
import { FiX } from 'react-icons/fi'
import { useConfig, useLockBody } from '../lib/hooks'
import { ASSIST_AUDIENCE, ASSIST_SERVICES, ASSIST_STATEMENT, assistLink } from '../lib/assist'

// Assistance — opened from the floating button (Home, Me and the Payment step). Shows the 4 services; tapping one opens WhatsApp directly.
export default function AssistSheet({ open, onClose }) {
  const { whatsapp } = useConfig()
  useLockBody(open)
  useEffect(() => {
    if (!open) return
    const k = (e) => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', k)
    return () => window.removeEventListener('keydown', k)
  }, [open, onClose])

  return (
    <AnimatePresence>
      {open && (
        <motion.div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/55 sm:items-center sm:p-6" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose}>
          <motion.div role="dialog" aria-modal="true" aria-label="Assistance" onClick={(e) => e.stopPropagation()}
            initial={{ y: 60, opacity: 0.6 }} animate={{ y: 0, opacity: 1 }} exit={{ y: 60, opacity: 0 }} transition={{ duration: 0.22 }}
            className="safe-b flex max-h-[92dvh] w-full flex-col overflow-hidden rounded-t-3xl bg-white shadow-2xl sm:max-w-md sm:rounded-3xl">
            <div className="relative bg-gradient-to-br from-plum-800 to-rose-500 px-6 pb-5 pt-5 text-white">
              <span className="mx-auto mb-3 block h-1 w-10 rounded-full bg-white/40 sm:hidden" />
              <button type="button" onClick={onClose} aria-label="Close" className="absolute right-3 top-3 grid h-10 w-10 place-items-center rounded-full text-white/90 hover:bg-white/10"><FiX size={20} /></button>
              <p className="text-[11px] font-semibold uppercase tracking-[.2em] text-white/80">Assistance</p>
              <h2 className="mt-1 pr-8 font-display text-[26px] font-semibold leading-tight">How can we help?</h2>
              <p className="mt-1 text-[14px] font-semibold text-white/95">👵 {ASSIST_AUDIENCE}</p>
              <p className="mt-2 rounded-2xl bg-white/15 px-3.5 py-2.5 text-[14px] font-medium leading-snug">{ASSIST_STATEMENT}</p>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-5">
              <ul className="space-y-2.5">
                {ASSIST_SERVICES.map((s) => (
                  <li key={s.key}>
                    <a href={whatsapp ? assistLink(whatsapp, s) : undefined} target="_blank" rel="noopener noreferrer" onClick={onClose}
                      className="flex min-h-[72px] items-center gap-3.5 rounded-2xl border border-plum-100 bg-blush/60 p-3.5 text-left transition active:scale-[.98] hover:border-rose-300 hover:bg-blush">
                      <span className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-white text-rose-500 shadow-soft"><s.Icon size={21} /></span>
                      <span className="min-w-0 flex-1">
                        <b className="block text-[16px] leading-tight text-plum-800">{s.title}</b>
                        <span className="mt-0.5 block text-[13px] leading-snug text-plum-700/80">{s.text}</span>
                      </span>
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-[#25D366] text-white" aria-hidden="true"><FaWhatsapp size={18} /></span>
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-3.5 text-center text-[12px] text-plum-700/60">Tap a service to chat with us on WhatsApp · <Link to="/assistance" onClick={onClose} className="font-semibold text-rose-500 underline-offset-2 hover:underline">Terms</Link></p>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  )
}
