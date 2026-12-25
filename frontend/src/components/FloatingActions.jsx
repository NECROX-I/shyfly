import { useEffect, useState } from 'react'
import { useLocation } from 'react-router-dom'
import { FaHandsHelping } from 'react-icons/fa'
import { useConfig } from '../lib/hooks'
import { useCompare } from '../store'
import AssistSheet from './AssistSheet'

// Bottom-right Assistance button (opens the 4-service sheet). It only shows where shoppers actually need help:
// the Home page, Me (Account) and the Payment step of checkout — not on every page. (There is no separate WhatsApp bubble any more.)
const showOn = (pathname, search) =>
  pathname === '/'
  || pathname.startsWith('/account')
  || (pathname.startsWith('/checkout') && new URLSearchParams(search).get('step') === 'payment')

export default function FloatingActions() {
  const { whatsapp } = useConfig()
  const { pathname, search } = useLocation()
  const compareOn = useCompare((s) => s.items.length > 0) && !pathname.startsWith('/checkout')
  const [open, setOpen] = useState(false)
  useEffect(() => { setOpen(false) }, [pathname])   // never carry an open sheet over to another page
  if (!whatsapp || !showOn(pathname, search)) return null   // the services end in a WhatsApp chat — nothing to show until the number is set in Admin → Settings

  // phones: sit above the tab bar — or above the sticky "Pay" bar on checkout (≈70px tall)
  const pos = pathname.startsWith('/checkout')
    ? 'max-lg:bottom-[calc(env(safe-area-inset-bottom,0px)+88px)] lg:bottom-6'
    : 'bottom-[calc(var(--bnav-h,58px)+14px+var(--lift,0px))] lg:bottom-6'

  return (
    <>
      <div style={{ '--lift': compareOn ? '64px' : '0px' }} className={`fixed right-3 z-30 flex flex-col items-end gap-2.5 sm:right-4 lg:right-6 lg:gap-3 ${pos}`}>
        <button type="button" onClick={() => setOpen(true)} aria-label="Assistance — how can we help?" aria-haspopup="dialog"
          className="inline-flex h-11 items-center gap-2 rounded-full bg-gradient-to-br from-plum-800 to-rose-500 pl-3.5 pr-4 text-[12px] font-bold uppercase tracking-wider text-white shadow-lift transition active:scale-95 hover:scale-105 lg:h-12 lg:pl-4 lg:pr-5 lg:text-[13px]">
          <FaHandsHelping className="h-5 w-5" /> Assistance
        </button>
      </div>
      <AssistSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}
