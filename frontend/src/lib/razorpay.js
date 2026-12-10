// Loads Razorpay's checkout script once (used by Checkout and by "Add money" in Shyfly Pay).
export const loadRazorpay = () =>
  new Promise((res, rej) => {
    if (window.Razorpay) return res()
    const s = document.createElement('script')
    s.src = 'https://checkout.razorpay.com/v1/checkout.js'
    s.onload = res
    s.onerror = () => rej(new Error('Could not load payment gateway'))
    document.body.appendChild(s)
  })
