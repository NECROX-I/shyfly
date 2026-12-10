import { FiShoppingBag, FiSmartphone, FiClipboard } from 'react-icons/fi'
import { FaHospital } from 'react-icons/fa'
import { waLink } from './format'

// Shyfly Assistance — one place for the copy, so the floating sheet and the /assistance page always agree.
export const ASSIST_STATEMENT = 'Whatever we assist you with, we do it online only.'
export const ASSIST_AUDIENCE = 'This service is for senior citizens.'

export const ASSIST_SERVICES = [
  { key: 'shopping', title: 'Shopping assistance', Icon: FiShoppingBag, text: 'We help you order groceries, clothes, medicines and household essentials online.' },
  { key: 'hospital', title: 'Hospital assistance', Icon: FaHospital, text: 'We help you book doctor appointments and arrange transport online.' },
  { key: 'digital', title: 'Digital assistance', Icon: FiSmartphone, text: 'Help with smartphones, video calls, apps, online payments and bookings.' },
  { key: 'errands', title: 'Daily errands', Icon: FiClipboard, text: 'We help you pay bills, fill in forms and handle other small tasks online.' },
]

export const ASSIST_TERMS = [
  'This assistance service is meant for senior citizens.',
  'All assistance services are provided online only.',
  'We do not visit, accompany or meet anyone in person as part of assistance.',
]

// tapping a service opens WhatsApp with the request already typed
export const assistLink = (number, service) => waLink(number, `Hi Shyfly! I need help with: ${service.title} (online).`)
