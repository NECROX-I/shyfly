import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { FiArrowLeft, FiCheckCircle } from 'react-icons/fi'
import { authAPI } from '../services/api'
import { errMsg } from '../lib/format'

// Mobile-number OTP login: number → 6-digit SMS code → (new numbers only) name + email → in.
// onDone(data) gets the same { token, user, candyBonus? } the password login returns.
export default function OtpLogin({ refCode = '', onDone }) {
  const [step, setStep] = useState('phone') // phone → code → details
  const [phone, setPhone] = useState('')
  const [code, setCode] = useState('')
  const [wait, setWait] = useState(0) // seconds until "Resend code" works
  const [busy, setBusy] = useState(false)
  const [signupToken, setSignupToken] = useState('')
  const [d, setD] = useState({ name: '', email: '', ref: refCode })

  useEffect(() => {
    if (wait <= 0) return undefined
    const t = setTimeout(() => setWait((w) => w - 1), 1000)
    return () => clearTimeout(t)
  }, [wait])

  const send = async (e) => {
    e?.preventDefault()
    if (!/^[6-9]\d{9}$/.test(phone)) return toast.error('Enter a valid 10-digit mobile number')
    setBusy(true)
    try {
      const r = await authAPI.otpSend(phone)
      setStep('code'); setCode(''); setWait(r.data.resendIn || 30)
      toast.success(r.data.devOtp ? `Test code: ${r.data.devOtp}` : 'We sent a 6-digit code by SMS', { duration: r.data.devOtp ? 12000 : 4000 })
    } catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }

  const verify = async (e) => {
    e.preventDefault()
    if (code.length !== 6) return toast.error('Enter the 6-digit code')
    setBusy(true)
    try {
      const r = await authAPI.otpVerify(phone, code)
      if (r.data.newUser) { setSignupToken(r.data.signupToken); setStep('details') } else onDone(r.data)
    } catch (err) { toast.error(errMsg(err)); setCode('') } finally { setBusy(false) }
  }

  const complete = async (e) => {
    e.preventDefault()
    if (!d.name.trim()) return toast.error('Please enter your name')
    setBusy(true)
    try { const r = await authAPI.otpComplete({ signupToken, name: d.name.trim(), email: d.email.trim(), referralCode: d.ref.trim() || undefined }); onDone(r.data) }
    catch (err) { toast.error(errMsg(err)) } finally { setBusy(false) }
  }

  if (step === 'phone') return (
    <form onSubmit={send} className="mt-6">
      <label className="label" htmlFor="otp-phone">Mobile number</label>
      <div className="relative">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-sm text-plum-700/70">+91</span>
        <input id="otp-phone" className="input !pl-14" inputMode="numeric" autoComplete="tel-national" placeholder="10-digit number" value={phone} autoFocus
          onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} />
      </div>
      <p className="mt-2 text-xs text-plum-700/70">We’ll text you a 6-digit code. New here? We’ll set up your account right after.</p>
      <button disabled={busy} className="btn-plum btn-sheen mt-6 w-full">{busy ? 'Sending…' : 'Send code'}</button>
    </form>
  )

  if (step === 'code') return (
    <form onSubmit={verify} className="mt-6">
      <button type="button" onClick={() => { setStep('phone'); setCode('') }} className="-ml-1 mb-3 inline-flex min-h-[40px] items-center gap-1.5 px-1 text-sm text-plum-700 hover:text-rose-500"><FiArrowLeft size={15} /> Change number</button>
      <label className="label" htmlFor="otp-code">Enter the code sent to +91 {phone}</label>
      <input id="otp-code" className="input text-center font-display text-3xl tracking-[.5em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} placeholder="••••••" value={code} autoFocus
        onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
      <button disabled={busy || code.length !== 6} className="btn-plum btn-sheen mt-6 w-full">{busy ? 'Checking…' : 'Verify & continue'}</button>
      <p className="mt-4 text-center text-sm text-plum-800/70">
        Didn’t get it?{' '}
        {wait > 0 ? <span className="text-plum-700/60">Resend in {wait}s</span> : <button type="button" disabled={busy} onClick={send} className="inline-block py-2 font-medium text-rose-500 underline">Resend code</button>}
      </p>
    </form>
  )

  return (
    <form onSubmit={complete} className="mt-6 space-y-4">
      <p className="flex items-center gap-2 rounded-2xl bg-green-50 px-4 py-3 text-sm text-green-800"><FiCheckCircle className="shrink-0" /> +91 {phone} verified. Tell us a little about you to finish.</p>
      <div><label className="label" htmlFor="otp-name">Name</label><input id="otp-name" className="input" value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} autoComplete="name" required autoFocus /></div>
      <div><label className="label" htmlFor="otp-email">Email</label><input id="otp-email" type="email" className="input" value={d.email} onChange={(e) => setD({ ...d, email: e.target.value })} autoComplete="email" required /></div>
      <div><label className="label" htmlFor="otp-ref">Referral code (optional)</label><input id="otp-ref" className="input uppercase" placeholder="e.g. SHYK3M9QX" value={d.ref} onChange={(e) => setD({ ...d, ref: e.target.value.replace(/\s/g, '').toUpperCase().slice(0, 20) })} autoCapitalize="characters" autoComplete="off" /></div>
      <button disabled={busy} className="btn-plum btn-sheen mt-2 w-full">{busy ? 'Please wait…' : 'Create my account'}</button>
    </form>
  )
}
