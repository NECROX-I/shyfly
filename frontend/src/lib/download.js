import toast from 'react-hot-toast'
import { adminAPI } from '../services/api'
import { errMsg } from './format'

// Download a file (CSV / JSON) from an authenticated admin endpoint — a plain <a href> can't send the login token.
export async function downloadFile(path, params, fallbackName = 'download') {
  try {
    const r = await adminAPI.download(path, params)
    const cd = r.headers['content-disposition'] || ''
    const name = (cd.match(/filename="([^"]+)"/) || [])[1] || fallbackName
    const url = URL.createObjectURL(r.data)
    const a = document.createElement('a')
    a.href = url
    a.download = name
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  } catch (e) {
    toast.error(errMsg(e))
  }
}
