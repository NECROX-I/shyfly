import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { FaWhatsapp, FaHandsHelping } from 'react-icons/fa'
import { useConfig } from '../lib/hooks'
import { useCompare } from '../store'
import { waLink } from '../lib/format'
import AssistSheet from './AssistSheet'

// Bottom-right floating buttons on every storefront page: Assistance (opens the 4-service sheet) above the WhatsApp chat bubble.
// One container so the two never overlap, and it lifts itself above the sticky Add-to-bag / Pay bars and the compare bar.
export default function FloatingActions() {
  const { whatsapp } = useConfig()
  const { pathname } = useLocation()
  const compareOn = useCompare((s) => s.items.length > 0) && !pathname.startsWith('/checkout')
  const [open, setOpen] = useState(false)
  if (!whatsapp) return null   // both buttons end in a WhatsApp chat — nothing to show until the number is set in Admin → Settings

  const onProduct = pathname.startsWith('/product')
  const onCheckout = pathname.startsWith('/checkout') || pathname.startsWith('/cart')
  // phones: sit above the tab bar — or above the sticky action bar on product / checkout (≈70px tall)
  const pos = onProduct
    ? 'max-lg:bottom-[calc(env(safe-area-inset-bottom,0px)+84px+var(--lift,0px))] lg:bottom-24'
    : onCheckout
      ? 'max-lg:bottom-[calc(env(safe-area-inset-bottom,0px)+88px)] lg:bottom-6'
      : 'bottom-[calc(var(--bnav-h,58px)+14px+var(--lift,0px))] lg:bottom-6'
  // the WhatsApp bubble hides on phones where the sticky bars are (the Assistance button stays)
  const hideWa = /^\/(product|checkout|cart)/.test(pathname)

  return (
    <>
      <div style={{ '--lift': compareOn ? '64px' : '0px' }} className={`fixed right-3 z-30 flex flex-col items-end gap-2.5 sm:right-4 lg:right-6 lg:gap-3 ${pos}`}>
        <button type="button" onClick={() => setOpen(true)} aria-label="Assistance — how can we help?" aria-haspopup="dialog"
          className="inline-flex h-11 items-center gap-2 rounded-full bg-gradient-to-br from-plum-800 to-rose-500 pl-3.5 pr-4 text-[12px] font-bold uppercase tracking-wider text-white shadow-lift transition active:scale-95 hover:scale-105 lg:h-12 lg:pl-4 lg:pr-5 lg:text-[13px]">
          <FaHandsHelping className="h-5 w-5" /> Assistance
        </button>
        <a href={waLink(whatsapp, 'Hi Shyfly! I need help with an order 💗')} target="_blank" rel="noreferrer" aria-label="Chat on WhatsApp"
          className={`relative grid h-11 w-11 place-items-center rounded-full bg-[#25D366] text-white shadow-lift transition hover:scale-110 lg:h-14 lg:w-14 ${hideWa ? 'max-lg:hidden' : ''}`}>
          <span className="absolute inset-0 animate-ping rounded-full bg-[#25D366] opacity-30" />
          <FaWhatsapp className="relative h-6 w-6 lg:h-7 lg:w-7" />
        </a>
      </div>
      <AssistSheet open={open} onClose={() => setOpen(false)} />
    </>
  )
}
