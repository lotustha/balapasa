'use client'

// The checkout's delivery form (spec section 7 and the owner's additions of 2026-12-07): who the
// parcel is for, three fields (mobile first, name, free-text address with suggestions and a map
// pin), an optional email, the signed-in customer's saved addresses, and the delivery partners
// /api/shipping/quote offers for that address, each with what the customer pays.
//
// It owns the quote: asked 600 ms after the last change once the mobile is valid and the address
// has 6 characters, the request before it cancelled, an answer for an older key dropped. The
// parent gets everything through onChange and posts option.token to /api/orders as quoteToken.
//
// The city (owner's additions of 2026-12-08): the place the address resolves to is shown under the
// address field ("Delivering to Kathmandu") as soon as there is one, from the quote's answer or,
// before a quote is possible, from /api/shipping/city. When the address could be several cities
// the choices are buttons that stay, with the picked one marked; "Change" opens a searchable list
// of districts. A small map sits beside the fields (under them on a phone); a pin decides the
// city and writes the address when the customer has not typed one.
// Two looks: 'classic' (the Classic checkout's glass cards) and 'market' (the Marketplace
// checkout's mk-* parts). The old province/district/municipality form stays reachable behind
// "Can't find your area?".

import { useEffect, useMemo, useRef, useState, lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import Image from 'next/image'
import Link from 'next/link'
import {
  AlertCircle, Check, Loader2, Mail, MapPin, MapPinned, Package, Phone, Search, Store, Truck, User, Users, X, Zap,
} from 'lucide-react'
import NepalAddressSelector, { type NepalAddress } from '@/components/checkout/NepalAddressSelector'
import SavedAddressPicker, { type SavedAddress } from '@/components/checkout/SavedAddressPicker'
import AddressDialog from '@/components/account/AddressDialog'
import LoginPromptLink from '@/components/checkout/LoginPromptLink'
import { Btn, Field, SelectField } from '@/components/market/ui'
import { NEPAL_PROVINCES } from '@/data/nepal-addresses'
import { NEPAL_DISTRICT_NAMES } from '@/data/nepal-districts'
import { formatPrice } from '@/lib/utils'
import { normaliseNepalMobile } from '@/lib/delivery/phone'
import { normaliseEmail } from '@/lib/normalise-email'
import {
  canQuote, choiceAfterQuote, quoteKey, savedAddressText, selectorAddressText, QUOTE_DEBOUNCE_MS, MIN_ADDRESS_CHARS, type QuoteLine,
  addressAfterPin, cityChoices, cityKey, pinAddressText, pinFoundText, pinAfterAddressEdit, pinAfterCityPick, pinToHandUp, MIN_CITY_CHARS, PIN_OUTSIDE_NEPAL, type PinPlace,
} from '@/lib/delivery/quick-form'
import type { QuotedOption } from '@/lib/delivery/quote'
import type { Candidate, ResolvedCity } from '@/lib/delivery/resolve-address'
import type { PickedAddress } from './MapPicker'
import type { MiniMapProps } from './MiniMap'
import type { Destination } from '@/lib/delivery/types'

const MapPicker = lazy(() => import('./MapPicker'))
// The small map is an extra: if its code cannot be fetched the box stays plain and the form works.
const MiniMap = lazy<ComponentType<MiniMapProps>>(() => import('./MiniMap').catch(() => ({ default: () => null })))

export type SaveLabel = 'Home' | 'Office' | 'Other'
const SAVE_LABELS: SaveLabel[] = ['Home', 'Office', 'Other']

export interface QuickFormValue {
  deliverTo: 'self' | 'other'
  /** The recipient's: what the order and the courier get. */
  phone: string
  name: string
  address: string
  lat?: number
  lng?: number
  /** The District dropdown's choice, or the resolver's district. */
  district?: string
  resolved: Destination | null
  option: QuotedOption | null
  quoteToken: string | null
  email: string
  newsOptIn: boolean
  /** "Someone else" only: the person ordering. */
  buyerName: string
  buyerPhone: string
  /** The old dropdown form's result, when the address came from it. */
  structured: NepalAddress | null
  /** The saved address in use, unchanged. */
  savedAddressId: string | null
  saveAddress: boolean
  saveLabel: SaveLabel
  /** What still stops the order, in words; null when nothing does. */
  problem: string | null
  quoting: boolean
}

export interface DeliveryQuickFormProps {
  look?: 'classic' | 'market'
  items: QuoteLine[]
  initial: { phone: string; name: string; address: string; lat?: number; lng?: number }
  /** The signed-in customer, for "Myself" and the email; null for a guest. */
  account: { name: string | null; phone: string | null; email: string } | null
  needsDistrict: boolean
  /** False for a cart with only seller items: no delivery partner is chosen here. */
  houseDelivery?: boolean
  /** Bump to ask again and make the customer choose again (after a REQUOTE refusal). */
  requoteNonce?: number
  savedAddresses?: SavedAddress[]
  onSavedAddressesChange?: (list: SavedAddress[]) => void
  onChange: (v: QuickFormValue) => void
}

interface QuoteAnswer {
  resolved: Destination; city?: ResolvedCity | null; needsArea: Candidate[]; options: QuotedOption[]; errors: string[]; unresolved?: boolean; pinIgnored?: boolean
}

/** What is known about where an address text is: from a quote or from /api/shipping/city. */
interface Place { addr: string; city: ResolvedCity | null; candidates: Candidate[]; district?: string; municipality?: string }

function placeOf(addr: string, a: { resolved?: Destination; city?: ResolvedCity | null; needsArea?: Candidate[] }): Place {
  return {
    addr: addr.trim(), city: a.city ?? null, candidates: Array.isArray(a.needsArea) ? a.needsArea : [],
    district: a.resolved?.district, municipality: a.resolved?.municipality,
  }
}

/** Coordinates the address data has for a resolved place: the municipality's, else the district's first known ones. */
function knownCentre(district?: string, municipality?: string): { lat: number; lng: number } | null {
  if (!district) return null
  for (const p of NEPAL_PROVINCES) {
    const d = p.districts.find(x => x.name === district)
    if (!d) continue
    const m = municipality ? d.municipalities.find(x => x.name === municipality) : d.municipalities.find(x => x.lat && x.lng)
    return m?.lat && m?.lng ? { lat: m.lat, lng: m.lng } : null
  }
  return null
}

const sameLabel = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

const PARTNER_LOGO: Record<string, { src: string; w: number } | undefined> = {
  PATHAO:    { src: '/pathao.webp', w: 46 },
  PICKNDROP: { src: '/pick_n_drop.webp', w: 52 },
  HELLOSERVICE: { src: '/hello_service.png', w: 48 },
}

// The seller's district dropdown: the districts the address data (and a seller's delivery terms) know.
// The city chooser lists all 77 (NEPAL_DISTRICT_NAMES).
const ALL_DISTRICTS = [...new Set(NEPAL_PROVINCES.flatMap(p => p.districts.map(d => d.name)))].sort((a, b) => a.localeCompare(b))

const EMPTY_SELECTOR: NepalAddress = { province: '', district: '', municipality: '', ward: '', street: '', tole: '' }

const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

function partnerIcon(provider: string) {
  if (provider === 'STORE_PICKUP') return Store
  if (provider === 'COURIER') return Truck
  return Package
}

/** "Free" over the struck charge, the price, or the price marked approx. */
function priceText(o: QuotedOption): { main: string; struck: string | null; approx: boolean } {
  if (o.finalCharge === 0) return { main: 'Free', struck: o.charge > 0 ? formatPrice(o.charge) : null, approx: false }
  return { main: formatPrice(o.finalCharge), struck: o.finalCharge < o.charge ? formatPrice(o.charge) : null, approx: o.estimated }
}

const etaWords = (o: QuotedOption) => (o.meta?.express === true ? 'Today, express' : o.eta)

export default function DeliveryQuickForm({
  look = 'classic', items, initial, account, needsDistrict, houseDelivery = true, requoteNonce = 0,
  savedAddresses = [], onSavedAddressesChange, onChange,
}: DeliveryQuickFormProps) {
  const market = look === 'market'
  // The address CheckoutClient fills in first (its default, else the first saved one).
  const firstSaved = account ? (savedAddresses.find(a => a.isDefault) ?? savedAddresses[0] ?? null) : null

  // ── Fields ────────────────────────────────────────────────────────────────
  const [deliverTo, setDeliverTo] = useState<'self' | 'other'>('self')
  const [phone, setPhone] = useState(initial.phone)
  const [name, setName] = useState(initial.name)
  const [address, setAddress] = useState(initial.address)
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(isNum(initial.lat) && isNum(initial.lng) ? { lat: initial.lat, lng: initial.lng } : null)
  const [buyerName, setBuyerName] = useState(account?.name ?? '')
  const [buyerPhone, setBuyerPhone] = useState(account?.phone ?? '')
  const [email, setEmail] = useState(account?.email ?? '')
  const [newsOptIn, setNewsOptIn] = useState(false)
  const [structured, setStructured] = useState<NepalAddress | null>(null)
  const [district, setDistrict] = useState('')
  const [savedId, setSavedId] = useState<string | null>(firstSaved && savedAddressText(firstSaved) === initial.address ? firstSaved.id : null)
  const [saveAddress, setSaveAddress] = useState(false)
  const [saveLabel, setSaveLabel] = useState<SaveLabel>(savedAddresses.length === 0 ? 'Home' : 'Other')
  const [touched, setTouched] = useState({ phone: false, name: false, address: false, buyerPhone: false })
  // What each "Deliver to" choice had, so switching back and forth loses nothing.
  const other = useRef<{ phone: string; name: string; address: string; pin: typeof pin } | null>(null)
  const self = useRef<{ phone: string; name: string; address: string; pin: typeof pin } | null>(null)

  function chooseDeliverTo(next: 'self' | 'other') {
    if (next === deliverTo) return
    const now = { phone, name, address, pin }
    if (next === 'other') {
      self.current = now
      // The buyer is the person who was filling "Myself": keep what they typed, account first.
      if (!buyerName.trim()) setBuyerName(account?.name ?? name)
      if (!buyerPhone.trim()) setBuyerPhone(account?.phone ?? phone)
      const back = other.current ?? { phone: '', name: '', address: '', pin: null }
      setPhone(back.phone); setName(back.name); setAddress(back.address); setPin(back.pin); pinText.current = back.pin ? back.address : null
    } else {
      other.current = now
      const back = self.current ?? { phone: account?.phone ?? '', name: account?.name ?? '', address: '', pin: null }
      setPhone(back.phone); setName(back.name); setAddress(back.address); setPin(back.pin); pinText.current = back.pin ? back.address : null
    }
    setSavedId(null); setStructured(null); setPick(null)
    setTouched({ phone: false, name: false, address: false, buyerPhone: false })
    setDeliverTo(next)
  }

  // The address text a pin wrote, so a later pin may replace it; and its lookup in flight.
  const pinWrote = useRef<string | null>(null)
  const pinLookup = useRef<AbortController | null>(null)
  // The address text the pin goes with: what the pin wrote, the text it was set on, or the saved
  // address it came with. While its words stay in the field the pin stays (pinAfterAddressEdit).
  const pinText = useRef<string | null>(isNum(initial.lat) && isNum(initial.lng) ? initial.address : null)

  // Typing makes it a new address: the saved card is no longer the one in use.
  // Adding detail keeps the map pin; deleting or replacing the place the pin goes with, or taking
  // a suggestion, takes the pin away (pinAfterAddressEdit).
  const editAddress = (v: string, by: 'typed' | 'suggestion' = 'typed') => {
    setAddress(v); setSavedId(null); setStructured(null); setPick(null)
    if (pin && !pinAfterAddressEdit(pin, by === 'typed' ? { by, pinText: pinText.current, to: v } : { by })) removePin()
  }
  const editPhone = (v: string) => { setPhone(v); setSavedId(null) }
  const editName = (v: string) => { setName(v); setSavedId(null) }

  // ── Saved addresses ───────────────────────────────────────────────────────
  const [editing, setEditing] = useState<SavedAddress | null>(null)

  function fillFromSaved(a: SavedAddress) {
    // The address book keeps the city apart from the street line: the quote needs both.
    setPhone(a.phone); setName(a.name); setAddress(savedAddressText(a))
    const savedPin = isNum(a.lat) && isNum(a.lng) ? { lat: a.lat, lng: a.lng } : null
    pinLookup.current?.abort(); pinWrote.current = null
    setPin(savedPin); setPinFound(null)
    // A saved pin goes with the saved text: a landmark added to it keeps the pin.
    pinText.current = savedPin ? savedAddressText(a) : null
    setStructured(null); setPick(null); setSavedId(a.id); setSaveAddress(false)
  }

  function startNew() {
    setSavedId(null); setPhone(deliverTo === 'self' ? (account?.phone ?? '') : ''); setName(deliverTo === 'self' ? (account?.name ?? '') : '')
    setAddress(''); setPin(null); setStructured(null); setPick(null)
  }

  async function deleteSaved(id: string) {
    const res = await fetch(`/api/account/addresses/${id}`, { method: 'DELETE' })
    if (!res.ok) return
    onSavedAddressesChange?.(savedAddresses.filter(a => a.id !== id))
    if (savedId === id) startNew()
  }

  async function afterEdit() {
    const id = editing?.id
    setEditing(null)
    try {
      const res = await fetch('/api/account/addresses')
      const d = res.ok ? await res.json() : null
      if (!d || !Array.isArray(d.addresses)) return
      onSavedAddressesChange?.(d.addresses)
      // The edited address fills the form again, and is quoted again.
      const fresh = (d.addresses as SavedAddress[]).find(a => a.id === id)
      if (fresh) fillFromSaved(fresh)
    } catch { /* the list stays as it was */ }
  }

  // ── Address suggestions (the existing OpenStreetMap search) ───────────────
  const [sugg, setSugg] = useState<string[]>([])
  const [suggOpen, setSuggOpen] = useState(false)
  const suggTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  const suggAbort = useRef<AbortController | null>(null)

  function typeAddress(v: string) {
    editAddress(v)
    if (suggTimer.current) clearTimeout(suggTimer.current)
    suggAbort.current?.abort()
    setSugg([])
    const q = v.trim().split(',')[0]?.trim() ?? ''
    if (q.length < 3) return
    suggTimer.current = setTimeout(async () => {
      const ctrl = new AbortController()
      suggAbort.current = ctrl
      try {
        const res = await fetch(`/api/geocode/search?${new URLSearchParams({ q, limit: '5' })}`, { signal: ctrl.signal })
        if (!res.ok) return
        const data = await res.json() as { results: { displayName: string }[] }
        const names = [...new Set(data.results.map(r => r.displayName.replace(/,\s*Nepal$/i, '').split(',').slice(0, 3).join(',').trim()).filter(Boolean))]
        setSugg(names)
        // Only while the customer is still in the field: opened after they left, the list would
        // stay over the city line with nothing to close it.
        const at = document.activeElement?.id
        setSuggOpen(names.length > 0 && (at === 'qf-address' || at === 'mk-qf-address'))
      } catch { /* aborted or offline: no suggestions */ }
    }, 350)
  }
  useEffect(() => () => { if (suggTimer.current) clearTimeout(suggTimer.current); suggAbort.current?.abort() }, [])

  // ── Map pin and the old dropdown form ─────────────────────────────────────
  const [mapOpen, setMapOpen] = useState(false)
  // What the confirmed pin found ("Bafal, Kathmandu"), kept with its coordinates so it is only
  // shown for that pin; and the address text a pin wrote, so a later pin may replace it.
  const [pinFound, setPinFound] = useState<{ lat: number; lng: number; text: string } | null>(null)
  const latest = useRef({ address, pin })
  useEffect(() => { latest.current = { address, pin } }, [address, pin])
  useEffect(() => () => pinLookup.current?.abort(), [])

  /** The pin's names go into the address unless the customer typed their own (addressAfterPin). */
  function applyPinPlace(at: { lat: number; lng: number }, names: PinPlace) {
    const text = pinAddressText(names)
    const current = latest.current.address
    const next = addressAfterPin(current, pinWrote.current, text)
    if (next !== current) {
      setAddress(next); setStructured(null)
      pinWrote.current = text
      pinText.current = next
      latest.current = { ...latest.current, address: next }
    }
    const found = pinFoundText(names)
    setPinFound(found ? { ...at, text: found } : null)
  }

  function confirmPin(p: PickedAddress) {
    const at = { lat: p.lat, lng: p.lng }
    setPin(at); setSavedId(null); setPick(null); setMapOpen(false); setSuggOpen(false)
    latest.current = { address, pin: at }
    pinText.current = address
    pinLookup.current?.abort()
    const names: PinPlace = { suburb: p.suburb, neighbourhood: p.neighbourhood, street: p.street, city: p.city, district: p.district }
    if (pinFoundText(names)) { applyPinPlace(at, names); return }
    // Confirmed before the picker's own lookup answered: ask here. A failure changes nothing,
    // the quote still resolves the pin on the server.
    setPinFound(null)
    const ctrl = new AbortController()
    pinLookup.current = ctrl
    fetch(`/api/geocode/reverse?${new URLSearchParams({ lat: String(at.lat), lon: String(at.lng) })}`, { signal: ctrl.signal })
      .then(res => (res.ok ? res.json() : null))
      .then((d: { result?: { road?: string; suburb?: string; neighbourhood?: string; city?: string; district?: string } | null } | null) => {
        const now = latest.current.pin
        if (!d?.result || !now || now.lat !== at.lat || now.lng !== at.lng) return
        const r = d.result
        applyPinPlace(at, { suburb: r.suburb, neighbourhood: r.neighbourhood, street: r.road, city: r.city, district: r.district })
      })
      .catch(() => { /* aborted or offline */ })
  }

  function removePin() { pinLookup.current?.abort(); pinWrote.current = null; pinText.current = null; setPin(null); setPinFound(null) }
  const [selectorOpen, setSelectorOpen] = useState(false)
  const [selector, setSelector] = useState<NepalAddress>(EMPTY_SELECTOR)
  const selectorText = selectorAddressText(selector)

  function applySelector() {
    if (selectorText.length < MIN_ADDRESS_CHARS) return
    setAddress(selectorText); setSavedId(null); setPick(null)
    setStructured(selector)
    // The dropdown form's own coordinates when it has them; otherwise the old pin goes with the old text.
    const next = pinAfterAddressEdit(pin, { by: 'selector', coords: selector })
    if (next) { pinLookup.current?.abort(); pinWrote.current = null; pinText.current = selectorText; setPin(next) } else removePin()
    if (selector.district) setDistrict(selector.district)
    setSelectorOpen(false)
  }

  // ── The quote ─────────────────────────────────────────────────────────────
  const [pick, setPick] = useState<string | null>(null)
  // Where the address is, and the city key it was answered for (see the city section below).
  const [place, setPlace] = useState<Place | null>(null)
  const [placeKey, setPlaceKey] = useState('')
  // The pin a route answered `pinIgnored` for (outside Nepal): shown with a note, never handed up.
  const [ignoredPin, setIgnoredPin] = useState<{ lat: number; lng: number } | null>(null)
  const pinUp = pinToHandUp(pin, ignoredPin)
  const cKey = cityKey({ address, lat: pin?.lat, lng: pin?.lng, pick: pick ?? undefined })
  const [answer, setAnswer] = useState<QuoteAnswer | null>(null)
  const [answeredKey, setAnsweredKey] = useState('')
  const [quoteError, setQuoteError] = useState('')
  const [loading, setLoading] = useState(false)
  const [chosenId, setChosenId] = useState<string | null>(null)
  const [pickAgain, setPickAgain] = useState(false)
  const [retryN, setRetryN] = useState(0)
  const quoteAbort = useRef<AbortController | null>(null)
  const seq = useRef(0)
  const lastNonce = useRef(requoteNonce)
  const chosenRef = useRef(chosenId)
  useEffect(() => { chosenRef.current = chosenId }, [chosenId])

  const quotable = canQuote(phone, address, normaliseNepalMobile) && items.length > 0
  const key = quoteKey({ phone, address, lat: pin?.lat, lng: pin?.lng, pick: pick ?? undefined, items })
  const keyRef = useRef(key)
  useEffect(() => { keyRef.current = key }, [key])

  useEffect(() => {
    const forced = requoteNonce !== lastNonce.current
    lastNonce.current = requoteNonce
    if (!quotable) {
      // An answer on its way is dropped; its finally clears the spinner.
      quoteAbort.current?.abort()
      return
    }
    if (!forced && key === answeredKey) return
    if (forced) { setPickAgain(true); setChosenId(null) }
    const t = setTimeout(async () => {
      quoteAbort.current?.abort()
      const ctrl = new AbortController()
      quoteAbort.current = ctrl
      const mine = ++seq.current
      const sentKey = key
      const sentCityKey = cKey
      setLoading(true); setQuoteError('')
      try {
        const res = await fetch('/api/shipping/quote', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({
            phone, name, address,
            ...(pin ? { lat: pin.lat, lng: pin.lng } : {}),
            items,
            ...(pick ? { pick } : {}),
          }),
        })
        const data = await res.json().catch(() => null)
        if (mine !== seq.current) return
        if (!res.ok || !data || !Array.isArray(data.options)) {
          setAnswer(null); setAnsweredKey(sentKey); setChosenId(null)
          setQuoteError(data && typeof data.error === 'string' ? data.error : 'We could not check delivery for this address. Please try again.')
          return
        }
        const a = data as QuoteAnswer
        setAnswer(a); setAnsweredKey(sentKey)
        setPlace(placeOf(address, a)); setPlaceKey(sentCityKey)
        setIgnoredPin(a.pinIgnored === true ? pin : null)
        setChosenId(choiceAfterQuote(a.options, chosenRef.current, forced, a.unresolved === true))
      } catch (e) {
        if (e instanceof Error && e.name === 'AbortError') return
        if (mine !== seq.current) return
        setAnswer(null); setAnsweredKey(sentKey)
        setQuoteError('We could not check delivery for this address. Please try again.')
      } finally {
        if (mine === seq.current) setLoading(false)
      }
    }, QUOTE_DEBOUNCE_MS)
    return () => clearTimeout(t)
    // The key covers phone, address, pin, pick and items; name rides along.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, quotable, requoteNonce, retryN])

  useEffect(() => () => quoteAbort.current?.abort(), [])

  const fresh = quotable && answer !== null && answeredKey === key
  const options = fresh ? answer!.options : []
  const option = fresh ? (options.find(o => o.id === chosenId) ?? null) : null
  const resolved = fresh ? answer!.resolved : null
  const needsArea = fresh ? answer!.needsArea : []
  // No partner could place the address: only the flat courier price is there, and it is not chosen for the customer.
  const unresolved = fresh && answer!.unresolved === true
  const stale = quotable && answeredKey !== key

  function choose(id: string) { setChosenId(id); setPickAgain(false) }

  // ── The city ──────────────────────────────────────────────────────────────
  // Before a quote is possible (no valid mobile yet, or a short address) the city is asked for on
  // its own, so it shows as soon as the address says enough. A failure is silent: it is a hint.
  const cityAbort = useRef<AbortController | null>(null)
  // The key a lookup failed for (refused, rate-limited, offline): no "Finding your city" for it.
  const [cityFailedKey, setCityFailedKey] = useState('')
  const canAskCity = address.trim().length >= MIN_CITY_CHARS || !!pin
  useEffect(() => {
    cityAbort.current?.abort()
    if (quotable || !canAskCity || cKey === placeKey) return
    const t = setTimeout(async () => {
      const ctrl = new AbortController()
      cityAbort.current = ctrl
      try {
        const res = await fetch('/api/shipping/city', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: ctrl.signal,
          body: JSON.stringify({ address, ...(pin ? { lat: pin.lat, lng: pin.lng } : {}), ...(pick ? { pick } : {}) }),
        })
        const data = await res.json().catch(() => null)
        if (ctrl.signal.aborted) return
        if (!res.ok || !data) { setCityFailedKey(cKey); return }
        setPlace(placeOf(address, data)); setPlaceKey(cKey)
        setIgnoredPin(data.pinIgnored === true ? pin : null)
      } catch {
        // Aborted: a newer lookup is on its way. Offline or a broken answer: no city line.
        if (!ctrl.signal.aborted) setCityFailedKey(cKey)
      }
    }, QUOTE_DEBOUNCE_MS)
    return () => clearTimeout(t)
    // cKey covers the address, the pin and the pick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cKey, quotable, canAskCity, placeKey])
  useEffect(() => () => cityAbort.current?.abort(), [])

  const placeNow = place && place.addr === address.trim() ? place : null
  // A pick just cleared: its city is not shown while the next answer is on its way.
  const city = placeNow?.city && !(placeNow.city.source === 'pick' && !pick) ? placeNow.city : null
  const cityOptions = placeNow?.candidates ?? []
  const cityPending = canAskCity && cKey !== placeKey && cKey !== cityFailedKey && !quoteError
  const cityUnknown = !cityPending && !!placeNow && !city && cityOptions.length === 0
  const isPicked = (c: { id: string; label: string }) =>
    !!pick && (pick === c.id || (city?.source === 'pick' && sameLabel(city.label, c.label)))

  const [chooserOpen, setChooserOpen] = useState(false)
  const [chooserQuery, setChooserQuery] = useState('')
  const chooserInput = useRef<HTMLInputElement>(null)
  const changeBtn = useRef<HTMLButtonElement>(null)
  useEffect(() => { if (chooserOpen) chooserInput.current?.focus() }, [chooserOpen])
  const choices = chooserOpen ? cityChoices(cityOptions, NEPAL_DISTRICT_NAMES, chooserQuery) : []

  function closeChooser() {
    setChooserOpen(false); setChooserQuery('')
    // Back to where the keyboard was, once the list is gone.
    setTimeout(() => changeBtn.current?.focus(), 0)
  }
  /** Choose a city. Choosing against the pin (the typed place, or another district) removes the pin. */
  function choosePick(id: string | null) {
    setPick(id)
    if (id && pin && !pinAfterCityPick(pin, cityOptions, id)) removePin()
  }
  function pickCity(id: string) { choosePick(id); closeChooser() }

  // ── The small map ─────────────────────────────────────────────────────────
  // Its code and tiles are fetched only once the address block has come on screen.
  const mapSlot = useRef<HTMLDivElement>(null)
  const [mapSeen, setMapSeen] = useState(false)
  useEffect(() => {
    const el = mapSlot.current
    if (!el || mapSeen || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setMapSeen(true); io.disconnect() }
    }, { rootMargin: '200px' })
    io.observe(el)
    return () => io.disconnect()
  }, [mapSeen])
  const areaCentre = useMemo(() => knownCentre(placeNow?.district, placeNow?.municipality), [placeNow?.district, placeNow?.municipality])
  const pinNote = !pin ? null
    : !pinUp ? PIN_OUTSIDE_NEPAL
    : pinFound && pinFound.lat === pin.lat && pinFound.lng === pin.lng ? `Pinned near ${pinFound.text}`
    : city?.source === 'pin' ? `Pinned in ${city.label}`
    : 'Pinned on the map'
  function retry() { setAnsweredKey(''); setQuoteError(''); setRetryN(n => n + 1) }

  // ── Checks and the value handed up ────────────────────────────────────────
  const emailValid = !email.trim() || normaliseEmail(email) !== null
  const phoneOk = normaliseNepalMobile(phone) !== null
  // The buyer's own number is only for the shop to reach them: any phone number, so a buyer abroad can give theirs.
  const buyerPhoneOk = deliverTo === 'self' || /^\+?[\d\s()-]{7,20}$/.test(buyerPhone.trim())
  const chosenDistrict = needsDistrict ? district : (resolved?.district ?? structured?.district ?? '')
  const problem: string | null =
    !phoneOk ? 'Enter a 10-digit mobile number starting 98 or 97.'
    : !name.trim() ? (deliverTo === 'self' ? 'Add the name of the person receiving the parcel.' : 'Add their name.')
    : address.trim().length < MIN_ADDRESS_CHARS ? `Enter the address (at least ${MIN_ADDRESS_CHARS} characters).`
    : deliverTo === 'other' && !buyerName.trim() ? 'Add your own name.'
    : !buyerPhoneOk ? 'Add your own mobile number so we can reach you.'
    : needsDistrict && !district ? 'Choose the district.'
    : houseDelivery && (loading || stale) ? 'Checking delivery for this address…'
    : houseDelivery && quoteError ? quoteError
    // A guest's mistyped email would lose the confirmation and the promised account (an account's own email is not editable here).
    : !account && !emailValid ? 'Check the email address.'
    : houseDelivery && !option ? (unresolved ? (needsArea.length > 0 ? 'Choose your city, or choose a delivery option.' : 'Choose your city or add it to the address, or choose a delivery option.') : 'Choose a delivery option.')
    : null

  // A boolean, not the account object: the parent may hand a new object on every render, and
  // `value` changing on every render would loop through onChange.
  const signedIn = !!account
  const value: QuickFormValue = useMemo(() => ({
    deliverTo, phone, name, address,
    // Not a pin the server ignored (outside Nepal): the order and a saved address get no coordinates then.
    ...(pinUp ? { lat: pinUp.lat, lng: pinUp.lng } : {}),
    district: chosenDistrict || undefined,
    resolved, option, quoteToken: option?.token ?? null,
    email, newsOptIn: newsOptIn && !!email.trim(),
    buyerName: deliverTo === 'other' ? buyerName : '',
    buyerPhone: deliverTo === 'other' ? buyerPhone : '',
    structured, savedAddressId: savedId,
    saveAddress: signedIn && !savedId && saveAddress, saveLabel,
    problem, quoting: loading,
  }), [deliverTo, phone, name, address, pinUp, chosenDistrict, resolved, option, email, newsOptIn, buyerName, buyerPhone,
    structured, savedId, signedIn, saveAddress, saveLabel, problem, loading])

  const onChangeRef = useRef(onChange)
  useEffect(() => { onChangeRef.current = onChange }, [onChange])
  useEffect(() => { onChangeRef.current(value) }, [value])

  // ── Words ─────────────────────────────────────────────────────────────────
  const forOther = deliverTo === 'other'
  const L = {
    phone: forOther ? 'Their mobile number' : 'Mobile number',
    name: forOther ? 'Their name' : 'Deliver to',
    address: forOther ? 'Their address' : 'Address',
  }
  const phoneError = touched.phone && phone.trim() && !phoneOk ? 'Enter a 10-digit mobile number starting 98 or 97' : null
  const buyerPhoneError = touched.buyerPhone && !buyerPhoneOk ? 'Enter your phone number' : null
  const addressHint = 'Area, city and a landmark, e.g. Kalanki, Kathmandu, near Bafal chowk'
  const guestAccountLine = 'We’ll create an account for you so you can track this order — set your password from the link we email you'
  const showSave = !!account && !savedId

  // ── Pieces drawn in both looks ────────────────────────────────────────────
  const savedPicker = account && savedAddresses.length > 0 ? (
    <SavedAddressPicker addresses={savedAddresses} selectedId={savedId} onSelect={fillFromSaved} onAddNew={startNew}
      onEdit={a => setEditing(a)} onDelete={deleteSaved} isAddingNew={!savedId} />
  ) : null

  const dialog = (
    // The checkout is one <form>: the dialog's own form is drawn outside it (a portal), and its
    // submit is stopped here, since React events still bubble to the checkout's onSubmit.
    editing && createPortal(
      <div onSubmit={e => e.stopPropagation()}>
        <AddressDialog open address={editing} onClose={() => setEditing(null)} onSaved={afterEdit} />
      </div>,
      document.body,
    )
  )

  const mapModal = mapOpen ? (
    <Suspense fallback={null}>
      <MapPicker initialLat={pin?.lat ?? null} initialLng={pin?.lng ?? null}
        municipality={placeNow?.municipality} district={placeNow?.district}
        onCancel={() => setMapOpen(false)} onConfirm={confirmPin} />
    </Suspense>
  ) : null

  const suggestions = suggOpen && sugg.length > 0 ? (
    <div role="listbox" aria-label="Address suggestions"
      className={market ? 'mk-qf-sugg' : 'absolute left-0 right-0 top-full z-30 rounded-2xl overflow-hidden shadow-xl bg-surface border border-slate-200'}>
      <p className={market ? 'mk-co-sub' : 'px-3 pt-2 pb-1 text-[11px] font-bold text-slate-500 flex items-center gap-1'}>
        {!market && <Search size={11} aria-hidden="true" />} Suggestions from OpenStreetMap
      </p>
      {sugg.map(s => (
        <button key={s} type="button" role="option" aria-selected={false}
          onMouseDown={e => { e.preventDefault(); editAddress(s, 'suggestion'); setSuggOpen(false) }}
          className={market ? 'mk-qf-sugg-item' : 'w-full text-left px-4 py-3 text-sm text-slate-700 hover:bg-slate-50 cursor-pointer transition-colors'}>
          {s}
        </button>
      ))}
    </div>
  ) : null

  const selectorPanel = selectorOpen ? (
    <div className={market ? 'mk-qf-panel' : 'mt-3 p-4 rounded-2xl border border-slate-200 bg-surface/80 space-y-4'}>
      <NepalAddressSelector value={selector} onChange={setSelector} idPrefix={market ? 'mk-qf-sel' : undefined} />
      <div className={market ? 'mk-co-row' : 'flex flex-wrap gap-2'}>
        {market ? (
          <>
            <Btn variant="primary" onClick={applySelector} disabled={selectorText.length < MIN_ADDRESS_CHARS}>Use this address</Btn>
            <Btn variant="quiet" onClick={() => setSelectorOpen(false)}>Cancel</Btn>
          </>
        ) : (
          <>
            <button type="button" onClick={applySelector} disabled={selectorText.length < MIN_ADDRESS_CHARS}
              className="min-h-11 px-4 py-2.5 rounded-xl bg-primary hover:bg-primary-dark disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-bold cursor-pointer transition-colors">
              Use this address
            </button>
            <button type="button" onClick={() => setSelectorOpen(false)}
              className="min-h-11 px-4 py-2.5 rounded-xl text-sm font-bold text-slate-600 hover:bg-slate-100 cursor-pointer transition-colors">
              Cancel
            </button>
          </>
        )}
      </div>
    </div>
  ) : null

  // ── The city: what was found, the choices when it could be several, the full list ──
  const idp = market ? 'mk-qf' : 'qf'
  const chipCls = (on: boolean) => market
    ? `mk-chip mk-chip-ctl${on ? ' mk-chip-ok' : ''}`
    : `inline-flex items-center gap-1 min-h-11 px-3.5 py-2 rounded-full text-xs font-bold border cursor-pointer transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 ${
      on ? 'border-primary bg-primary-bg text-primary' : 'border-slate-200 bg-surface text-slate-700 hover:border-primary/40'}`
  const linkCls = market ? 'mk-co-link' : 'min-h-11 px-1 text-xs font-bold text-primary underline underline-offset-2 hover:text-primary-dark cursor-pointer'
  const mutedCls = market ? 'mk-co-sub' : 'text-xs text-slate-500'

  const cityLine = (
    <div className={market ? 'mk-qf-city' : 'flex flex-wrap items-center gap-x-2 min-h-11'}>
      {/* Always there, so a screen reader hears the city when it arrives. */}
      <p role="status" aria-live="polite" className={market ? 'mk-qf-city-say' : 'm-0'}>
        {city ? (
          <span className={market ? 'mk-chip mk-chip-ok' : 'inline-flex items-center gap-1.5 min-h-8 px-3 py-1 rounded-full bg-primary-bg text-primary text-xs font-bold'}>
            <Check size={13} aria-hidden="true" /> Delivering to {city.label}
          </span>
        ) : cityPending ? <span className={mutedCls}>Finding your city…</span>
          : cityUnknown ? <span className={mutedCls}>We could not tell the city from this address.</span>
          : null}
      </p>
      {/* A pin decides the city, so there the way to change it is to move or remove the pin (under the map). */}
      {(city || cityUnknown) && city?.source !== 'pin' && (
        <button ref={changeBtn} type="button" className={linkCls} aria-expanded={chooserOpen} aria-controls={`${idp}-chooser`}
          onClick={() => (chooserOpen ? closeChooser() : setChooserOpen(true))}>
          {city ? 'Change' : 'Choose city'}
        </button>
      )}
      <button type="button" onClick={() => setSelectorOpen(v => !v)} aria-expanded={selectorOpen}
        className={market ? 'mk-co-link mk-qf-city-end' : `ml-auto ${linkCls}`}>
        Can&apos;t find your area?
      </button>
    </div>
  )

  const cityButtons = cityOptions.length > 0 ? (
    <div className={market ? 'mk-qf-areas' : 'mb-2'} role="group" aria-labelledby={`${idp}-city-q`}>
      <p id={`${idp}-city-q`} className={market ? 'mk-label' : 'text-xs font-bold text-slate-600 mb-2'}>Which city is this?</p>
      <div className="flex flex-wrap gap-2">
        {cityOptions.map(c => {
          const on = isPicked(c)
          return (
            <button key={c.id} type="button" aria-pressed={on} onClick={() => choosePick(on ? null : c.id)} className={chipCls(on)}>
              {on && <Check size={13} aria-hidden="true" />}{c.label}
            </button>
          )
        })}
        <button type="button" className={chipCls(false)} aria-expanded={chooserOpen} aria-controls={`${idp}-chooser`}
          onClick={() => setChooserOpen(true)}>
          <Search size={13} aria-hidden="true" /> Other city
        </button>
      </div>
    </div>
  ) : null

  const chooser = chooserOpen ? (
    <div id={`${idp}-chooser`} role="group" aria-labelledby={`${idp}-chooser-h`}
      className={market ? 'mk-qf-panel' : 'mb-2 p-4 rounded-2xl border border-slate-200 bg-surface/80 space-y-3'}>
      <div className="flex items-center justify-between gap-2">
        <p id={`${idp}-chooser-h`} className={market ? 'mk-label' : 'text-xs font-bold text-slate-600'}>Choose your city or district</p>
        <button type="button" onClick={closeChooser} aria-label="Close the city list"
          className={market ? 'mk-btn mk-btn-quiet' : 'inline-flex items-center justify-center w-11 h-11 -my-2 -mr-2 rounded-xl text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer transition-colors'}>
          <X size={16} aria-hidden="true" />
        </button>
      </div>
      <label htmlFor={`${idp}-chooser-q`} className={market ? 'mk-sr' : 'sr-only'}>Search cities and districts</label>
      <input ref={chooserInput} id={`${idp}-chooser-q`} type="search" autoComplete="off" value={chooserQuery}
        onChange={e => setChooserQuery(e.target.value)} placeholder="Search, for example Kaski"
        onKeyDown={e => {
          // Enter must not send the whole checkout; with one match left it chooses it.
          if (e.key === 'Enter') { e.preventDefault(); if (choices.length === 1) pickCity(choices[0].id) }
          if (e.key === 'Escape') { e.preventDefault(); closeChooser() }
        }}
        className={market ? 'mk-input' : 'w-full px-4 py-3 rounded-xl text-base sm:text-sm border border-slate-200 bg-surface text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all'} />
      {choices.length > 0 ? (
        <div className={market ? 'mk-qf-choices' : 'flex flex-wrap gap-2 max-h-56 overflow-y-auto p-0.5'}>
          {choices.map(c => {
            const on = isPicked(c)
            return (
              <button key={c.id} type="button" aria-pressed={on} onClick={() => pickCity(c.id)} className={chipCls(on)}>
                {on && <Check size={13} aria-hidden="true" />}{c.label}
              </button>
            )
          })}
        </div>
      ) : (
        <p className={mutedCls} role="status">No city or district matches. Check the spelling, or pin the place on the map.</p>
      )}
    </div>
  ) : null

  const miniMap = (
    <div className={market ? 'mk-qf-map' : ''}>
      <div ref={mapSlot} className={market ? 'mk-qf-map-box' : 'relative isolate h-40 lg:h-[220px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100'}>
        {mapSeen && (
          <Suspense fallback={null}>
            <MiniMap pin={pin} municipality={placeNow?.municipality} district={placeNow?.district} areaCentre={areaCentre}
              pinClassName={market ? 'mk-qf-pin' : 'text-primary'} />
          </Suspense>
        )}
        {/* The whole picture opens the picker for a mouse or a finger; the button below is the one with a name. */}
        <button type="button" tabIndex={-1} aria-hidden="true" onClick={() => setMapOpen(true)}
          className={market ? 'mk-qf-map-cover' : 'absolute inset-0 z-10 w-full h-full cursor-pointer'} />
        <span className={market ? 'mk-qf-map-credit' : 'absolute z-10 top-1.5 right-1.5 px-1.5 rounded bg-surface/80 text-[10px] text-slate-600 pointer-events-none'}>
          © OpenStreetMap
        </span>
        <button type="button" onClick={() => setMapOpen(true)}
          className={market ? 'mk-btn mk-btn-sec mk-qf-map-btn' : 'absolute z-20 left-2 right-2 bottom-2 inline-flex items-center justify-center gap-1.5 min-h-11 px-3 rounded-xl border border-slate-200 bg-surface text-slate-700 hover:text-primary hover:border-primary/40 text-xs font-bold shadow-sm cursor-pointer transition-colors'}>
          <MapPinned size={market ? 16 : 14} aria-hidden="true" /> {pin ? 'Move the pin' : 'Pin your exact location'}
        </button>
      </div>
      {pin && (
        <div className={market ? 'mk-qf-map-note' : 'mt-1 flex flex-wrap items-center gap-x-2 text-xs text-slate-600'}>
          <p role="status" className={market ? 'mk-co-sub' : 'm-0 font-semibold'}>{pinNote}</p>
          <button type="button" onClick={removePin} aria-label="Remove the map pin"
            className={market ? 'mk-co-link' : 'inline-flex items-center gap-1 min-h-11 px-1 text-xs text-slate-500 hover:text-red-600 cursor-pointer transition-colors'}>
            {!market && <X size={12} aria-hidden="true" />} Remove pin
          </button>
        </div>
      )}
    </div>
  )

  const districtField = needsDistrict ? (
    market ? (
      <SelectField id="mk-qf-district" label="District" value={district} onChange={e => setDistrict(e.target.value)}
        hint="For the seller's delivery: we could not tell the district from the address." className="mk-co-wide" required>
        <option value="">Choose a district</option>
        {ALL_DISTRICTS.map(d => <option key={d} value={d}>{d}</option>)}
      </SelectField>
    ) : (
      <div>
        <label htmlFor="qf-district" className="block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5">District <span className="text-red-400">*</span></label>
        <select id="qf-district" value={district} onChange={e => setDistrict(e.target.value)} required
          className="w-full px-4 py-3.5 rounded-xl text-sm border border-slate-200 bg-surface text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 cursor-pointer">
          <option value="">Choose a district</option>
          {ALL_DISTRICTS.map(d => <option key={d} value={d}>{d}</option>)}
        </select>
        <p className="mt-1 text-[11px] text-slate-500">For the seller&apos;s delivery: we could not tell the district from the address.</p>
      </div>
    )
  ) : null

  // ── The partner list ──────────────────────────────────────────────────────
  const partnerState: ReactNode = !houseDelivery ? null
    : !quotable ? (
      <p className={market ? 'mk-co-sub' : 'text-sm text-slate-500'}>
        Enter the mobile number and address above to see who delivers there and what it costs.
      </p>
    )
    : (loading || stale) && options.length === 0 ? (
      market ? <p className="mk-co-sub" role="status">Checking which partners deliver to this address…</p> : (
        <div className="space-y-3" role="status" aria-label="Checking delivery">
          {[1, 2, 3].map(i => <div key={i} className="h-[68px] rounded-2xl skeleton" />)}
        </div>
      )
    )
    : quoteError ? (
      <div className={market ? 'mk-co-err' : 'flex items-start gap-3 p-4 bg-red-50 border border-red-100 rounded-2xl'} role="alert">
        <AlertCircle size={market ? 18 : 15} aria-hidden="true" className={market ? '' : 'text-red-500 mt-0.5 shrink-0'} />
        <span className={market ? '' : 'flex-1 text-sm text-red-700 font-semibold'}>{quoteError}</span>
        {market ? <Btn onClick={retry}>Try again</Btn> : (
          <button type="button" onClick={retry} className="min-h-11 text-xs text-red-600 underline cursor-pointer hover:text-red-800">Try again</button>
        )}
      </div>
    )
    : options.length === 0 ? (
      <p className={market ? 'mk-co-sub' : 'text-sm text-slate-600'} role="status">
        No delivery partner reaches this address yet. Check the spelling, choose your city, or use &ldquo;Can&apos;t find your area?&rdquo;.
      </p>
    )
    : null

  const partnerList = houseDelivery && options.length > 0 ? (
    <fieldset className={market ? 'mk-co-radios' : 'space-y-2.5'} aria-busy={loading || undefined}>
      <legend className={market ? 'mk-sr' : 'sr-only'}>Delivery partner</legend>
      {options.map(o => {
        const p = priceText(o)
        const on = option?.id === o.id
        const logo = PARTNER_LOGO[o.provider]
        const when = etaWords(o)
        if (market) {
          return (
            <label key={o.id} className="mk-radio">
              <input type="radio" name="mk-qf-ship" checked={on} onChange={() => choose(o.id)} />
              <span>
                <b>{o.providerLabel}</b>{o.name !== o.providerLabel && <span className="mk-co-sub">, {o.name}</span>}
                {when && <><br /><span className="mk-co-sub">{when}</span></>}
              </span>
              <span className="mk-co-price">
                {p.main}{p.approx && <span className="mk-co-sub"> approx.</span>}
                {p.struck && <s><span className="mk-sr">was </span>{p.struck}</s>}
              </span>
            </label>
          )
        }
        const Icon = partnerIcon(o.provider)
        return (
          <label key={o.id}
            className={`relative flex items-center gap-3 sm:gap-4 px-3 sm:px-4 py-3 rounded-2xl border cursor-pointer transition-colors duration-200 overflow-hidden focus-within:ring-2 focus-within:ring-primary/30 ${
              on ? 'border-primary bg-primary-bg/60' : 'border-slate-200 bg-surface/80 hover:border-slate-300'}`}>
            <input type="radio" name="qf-ship" className="sr-only" checked={on} onChange={() => choose(o.id)} />
            {on && <span aria-hidden="true" className="absolute left-0 top-0 bottom-0 w-1 bg-primary rounded-r" />}
            <span className="shrink-0 w-[72px] sm:w-[88px] h-12 flex items-center justify-center rounded-xl bg-surface border border-slate-100">
              {logo ? (
                <span className="relative block" style={{ width: logo.w * 1.4, height: 20 }}>
                  <Image src={logo.src} alt="" fill className="object-contain" sizes="80px" />
                </span>
              ) : <Icon size={20} className="text-slate-500" aria-hidden="true" />}
            </span>
            <span className="flex-1 min-w-0">
              <span className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-sm text-slate-900">{o.providerLabel}</span>
                {o.meta?.express === true && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-extrabold rounded-full bg-violet-100 text-violet-700">
                    <Zap size={10} aria-hidden="true" /> Express
                  </span>
                )}
              </span>
              {o.name !== o.providerLabel && <span className="block text-xs text-slate-500 truncate">{o.name}</span>}
              {when && <span className="block text-xs font-semibold text-slate-600 mt-0.5">{when}</span>}
            </span>
            <span className="shrink-0 text-right">
              <span className={`block font-extrabold text-base ${p.main === 'Free' ? 'text-green-600' : on ? 'text-primary' : 'text-slate-800'}`}>{p.main}</span>
              {p.approx && <span className="block text-[11px] text-slate-500 leading-none">approx.</span>}
              {p.struck && <span className="block text-[11px] text-slate-500 line-through leading-none"><span className="sr-only">was </span>{p.struck}</span>}
            </span>
            <span aria-hidden="true" className={`w-5 h-5 shrink-0 rounded-full border-2 flex items-center justify-center ${on ? 'border-primary' : 'border-slate-300'}`}>
              {on && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
            </span>
          </label>
        )
      })}
    </fieldset>
  ) : null

  const unresolvedNote = houseDelivery && unresolved && options.length > 0 ? (
    <p role="status" className={market ? 'mk-co-sub' : 'mb-3 px-4 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800'}>
      {needsArea.length > 0
        ? <>Choose your city above to see every delivery partner and its price. Until then only the standard courier price is shown.</>
        : <>We could not find this area, so only the standard courier price is shown. Choose your city above, add it to the address
          or pin the place on the map to see every delivery partner and its price.</>}
    </p>
  ) : null

  const pickAgainNote = houseDelivery && pickAgain && !option && options.length > 0 ? (
    <p role="alert" className={market ? 'mk-co-err' : 'mb-3 px-4 py-2.5 rounded-2xl bg-amber-50 border border-amber-200 text-xs font-bold text-amber-800'}>
      Delivery prices were updated. Please choose delivery again.
    </p>
  ) : null

  // ── Market look ───────────────────────────────────────────────────────────
  if (market) {
    return (
      <div className="mk-qf">
        {savedPicker && <div className="mk-qf-block">{savedPicker}</div>}

        <fieldset className="mk-co-radios mk-qf-who">
          <legend className="mk-label">Deliver to</legend>
          <label className="mk-radio">
            <input type="radio" name="mk-qf-who" checked={!forOther} onChange={() => chooseDeliverTo('self')} />
            <span><b>Myself</b></span><User size={18} aria-hidden="true" />
          </label>
          <label className="mk-radio">
            <input type="radio" name="mk-qf-who" checked={forOther} onChange={() => chooseDeliverTo('other')} />
            <span><b>Someone else</b></span><Users size={18} aria-hidden="true" />
          </label>
        </fieldset>

        <div className="mk-co-fields">
          <Field id="mk-qf-phone" label={L.phone} type="tel" inputMode="tel" autoComplete={forOther ? 'off' : 'tel'} required
            value={phone} onChange={e => editPhone(e.target.value)} onBlur={() => setTouched(t => ({ ...t, phone: true }))}
            hint="98 or 97 and eight digits" error={phoneError} placeholder="98XXXXXXXX" />
          <Field id="mk-qf-name" label={L.name} autoComplete={forOther ? 'off' : 'name'} required
            value={name} onChange={e => editName(e.target.value)} placeholder={forOther ? 'Full name' : 'Full name of the person receiving it'} />
          <div className="mk-co-wide mk-qf-addr-grid">
            <div className="mk-qf-addr">
              <Field id="mk-qf-address" label={L.address} autoComplete="off" required value={address}
                onChange={e => typeAddress(e.target.value)} onBlur={() => setTimeout(() => setSuggOpen(false), 150)}
                onFocus={() => sugg.length > 0 && setSuggOpen(true)} hint={addressHint}
                onKeyDown={e => { if (e.key === 'Escape') setSuggOpen(false) }} />
              {cityLine}
              {/* After the city line: the list opens under it, never over it. */}
              {suggestions}
            </div>
            {miniMap}
            <div className="mk-qf-addr mk-qf-addr-below">
              {cityButtons}
              {chooser}
              {selectorPanel}
            </div>
          </div>
          {districtField}
          {forOther && (
            <>
              <Field id="mk-qf-buyer-name" label="Your name" autoComplete="name" required value={buyerName} onChange={e => setBuyerName(e.target.value)} />
              <Field id="mk-qf-buyer-phone" label="Your mobile number" type="tel" inputMode="tel" autoComplete="tel" required
                value={buyerPhone} onChange={e => setBuyerPhone(e.target.value)} onBlur={() => setTouched(t => ({ ...t, buyerPhone: true }))}
                hint="So the shop can reach you about the order" error={buyerPhoneError} />
            </>
          )}
          <Field id="mk-qf-email" label="Email (optional)" type="email" autoComplete="email" value={email} readOnly={!!account}
            onChange={e => setEmail(e.target.value)} className="mk-co-wide"
            hint={<>For order updates{!account && email.trim() && <><br />{guestAccountLine}</>}</>}
            error={!emailValid ? 'Check the email address' : null} />
          {email.trim() && (
            <label className="mk-check mk-co-wide" htmlFor="mk-qf-news">
              <input id="mk-qf-news" type="checkbox" checked={newsOptIn} onChange={e => setNewsOptIn(e.target.checked)} />
              <span>Send me news and offers</span>
            </label>
          )}
          {!account && (
            <Link href={`/login?returnTo=${encodeURIComponent('/checkout')}`} className="mk-co-link mk-co-wide">Sign in to fill this in for you</Link>
          )}
          {showSave && (
            <div className="mk-co-wide mk-qf-save">
              <label className="mk-check" htmlFor="mk-qf-save">
                <input id="mk-qf-save" type="checkbox" checked={saveAddress} onChange={e => setSaveAddress(e.target.checked)} />
                <span>Save this address</span>
              </label>
              {saveAddress && (
                <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Save as">
                  {SAVE_LABELS.map(l => (
                    <button key={l} type="button" role="radio" aria-checked={saveLabel === l} onClick={() => setSaveLabel(l)}
                      className={`mk-chip mk-chip-ctl${saveLabel === l ? ' mk-chip-ok' : ''}`}>{l}</button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>

        {houseDelivery && (
          <div className="mk-co-opts mk-qf-opts">
            <h3 className="mk-co-h">Choose delivery</h3>
            {pickAgainNote}
            {unresolvedNote}
            {partnerState}
            {partnerList}
            {loading && options.length > 0 && <p className="mk-co-sub" role="status">Updating prices…</p>}
          </div>
        )}
        {dialog}
        {mapModal}
      </div>
    )
  }

  // ── Classic look ──────────────────────────────────────────────────────────
  const labelCls = 'block text-xs font-bold text-slate-500 uppercase tracking-wider mb-1.5'
  const inputCls = 'w-full pl-10 pr-4 py-3.5 rounded-xl text-base sm:text-sm border border-slate-200 text-slate-800 outline-none focus:border-primary focus:ring-2 focus:ring-primary/15 transition-all'
  const inputStyle = { background: 'rgba(var(--th-surface-rgb),0.75)', backdropFilter: 'blur(8px)' }
  const errCls = 'mt-1 text-[11px] text-red-600 font-medium'
  const whoBtn = (on: boolean) => `flex items-center justify-center gap-2 min-h-11 px-3 py-2.5 rounded-2xl border-2 text-sm font-bold cursor-pointer transition-colors ${
    on ? 'border-primary bg-primary-bg text-primary' : 'border-slate-200 text-slate-600 hover:border-slate-300'}`

  return (
    <>
      {savedPicker && (
        <div className="glass-card p-6">
          <h2 className="font-heading font-bold text-slate-900 mb-5 flex items-center gap-2">
            <MapPin size={16} className="text-primary" aria-hidden="true" /> Saved addresses
            <span className="ml-auto text-xs font-normal text-slate-500">{savedAddresses.length} saved</span>
          </h2>
          {savedPicker}
        </div>
      )}

      <div className="glass-card p-6">
        <div className="flex items-center gap-2 mb-5 flex-wrap">
          <h2 className="font-heading font-bold text-slate-900 flex items-center gap-2">
            <Truck size={16} className="text-primary" aria-hidden="true" /> Delivery details
          </h2>
          {!account && <span className="ml-auto"><LoginPromptLink /></span>}
        </div>

        <div role="radiogroup" aria-label="Deliver to" className="grid grid-cols-2 gap-2 mb-5">
          <button type="button" role="radio" aria-checked={!forOther} onClick={() => chooseDeliverTo('self')} className={whoBtn(!forOther)}>
            <User size={15} aria-hidden="true" /> Myself
          </button>
          <button type="button" role="radio" aria-checked={forOther} onClick={() => chooseDeliverTo('other')} className={whoBtn(forOther)}>
            <Users size={15} aria-hidden="true" /> Someone else
          </button>
        </div>

        <div className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="qf-phone" className={labelCls}>{L.phone} <span className="text-red-400">*</span></label>
              <div className="relative">
                <Phone size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input id="qf-phone" type="tel" inputMode="tel" autoComplete={forOther ? 'off' : 'tel'} required value={phone}
                  onChange={e => editPhone(e.target.value)} onBlur={() => setTouched(t => ({ ...t, phone: true }))}
                  placeholder="98XXXXXXXX" aria-invalid={phoneError ? true : undefined} aria-describedby={phoneError ? 'qf-phone-err' : undefined}
                  className={inputCls} style={inputStyle} />
              </div>
              {phoneError && <p id="qf-phone-err" className={errCls}>{phoneError}</p>}
            </div>
            <div>
              <label htmlFor="qf-name" className={labelCls}>{L.name} <span className="text-red-400">*</span></label>
              <div className="relative">
                <User size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input id="qf-name" type="text" autoComplete={forOther ? 'off' : 'name'} required value={name}
                  onChange={e => editName(e.target.value)} placeholder={forOther ? 'Full name' : 'Full name of the person receiving it'}
                  className={inputCls} style={inputStyle} />
              </div>
            </div>
          </div>

          <div className="grid gap-x-4 gap-y-2 lg:grid-cols-[minmax(0,1fr)_288px]">
            {/* The suggestions are placed against this cell, so they open under the city line, never over it. */}
            <div className="relative min-w-0">
              <label htmlFor="qf-address" className={labelCls}>{L.address} <span className="text-red-400">*</span></label>
              <div className="relative">
                <MapPin size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                <input id="qf-address" type="text" autoComplete="off" required value={address}
                  onChange={e => typeAddress(e.target.value)} onBlur={() => setTimeout(() => setSuggOpen(false), 150)}
                  onFocus={() => sugg.length > 0 && setSuggOpen(true)}
                  onKeyDown={e => { if (e.key === 'Escape') setSuggOpen(false) }}
                  placeholder="Kalanki, Kathmandu, near Bafal chowk" aria-describedby="qf-address-hint"
                  className={inputCls} style={inputStyle} />
              </div>
              <p id="qf-address-hint" className="mt-1 text-[11px] text-slate-500">{addressHint}</p>
              {cityLine}
              {suggestions}
            </div>
            <div className="min-w-0 lg:col-start-2 lg:row-start-1">{miniMap}</div>
            <div className="min-w-0 lg:col-span-2 empty:hidden">
              {cityButtons}
              {chooser}
              {selectorPanel}
            </div>
          </div>

          {districtField}

          {forOther && (
            <div className="grid sm:grid-cols-2 gap-4 pt-4 border-t border-slate-100">
              <div>
                <label htmlFor="qf-buyer-name" className={labelCls}>Your name <span className="text-red-400">*</span></label>
                <div className="relative">
                  <User size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input id="qf-buyer-name" type="text" autoComplete="name" value={buyerName} onChange={e => setBuyerName(e.target.value)}
                    className={inputCls} style={inputStyle} />
                </div>
              </div>
              <div>
                <label htmlFor="qf-buyer-phone" className={labelCls}>Your mobile number <span className="text-red-400">*</span></label>
                <div className="relative">
                  <Phone size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                  <input id="qf-buyer-phone" type="tel" inputMode="tel" autoComplete="tel" required value={buyerPhone}
                    onChange={e => setBuyerPhone(e.target.value)} onBlur={() => setTouched(t => ({ ...t, buyerPhone: true }))}
                    placeholder="98XXXXXXXX" aria-describedby="qf-buyer-phone-hint"
                    className={inputCls} style={inputStyle} />
                </div>
                <p id="qf-buyer-phone-hint" className={buyerPhoneError ? errCls : 'mt-1 text-[11px] text-slate-500'}>
                  {buyerPhoneError ?? 'So the shop can reach you about the order'}
                </p>
              </div>
            </div>
          )}

          <div>
            <label htmlFor="qf-email" className={labelCls}>Email <span className="text-[10px] text-slate-500 font-normal normal-case tracking-normal">(optional)</span></label>
            <div className="relative">
              <Mail size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
              <input id="qf-email" type="email" autoComplete="email" value={email} readOnly={!!account}
                onChange={e => setEmail(e.target.value)} placeholder="you@example.com" aria-describedby="qf-email-hint"
                className={`${inputCls} ${account ? 'cursor-not-allowed opacity-80' : ''}`} style={inputStyle} />
            </div>
            <p id="qf-email-hint" className={!emailValid ? errCls : 'mt-1 text-[11px] text-slate-500'}>
              {!emailValid ? 'Check the email address' : 'For order updates'}
            </p>
            {!account && email.trim() && emailValid && (
              <p className="mt-1 flex items-start gap-1.5 text-[11px] text-slate-600 leading-relaxed">
                <Check size={11} className="text-primary mt-0.5 shrink-0" aria-hidden="true" /> {guestAccountLine}
              </p>
            )}
            {email.trim() && (
              <label htmlFor="qf-news" className="mt-2 inline-flex items-center gap-2 min-h-11 text-sm text-slate-700 cursor-pointer">
                <input id="qf-news" type="checkbox" checked={newsOptIn} onChange={e => setNewsOptIn(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-primary)] cursor-pointer" />
                Send me news and offers
              </label>
            )}
          </div>

          {showSave && (
            <div className="pt-4 border-t border-slate-100">
              <label htmlFor="qf-save" className="inline-flex items-center gap-2 min-h-11 text-sm font-semibold text-slate-700 cursor-pointer">
                <input id="qf-save" type="checkbox" checked={saveAddress} onChange={e => setSaveAddress(e.target.checked)}
                  className="w-4 h-4 accent-[var(--color-primary)] cursor-pointer" />
                Save this address
              </label>
              {saveAddress && (
                <div role="radiogroup" aria-label="Save as" className="mt-2 flex flex-wrap gap-2">
                  {SAVE_LABELS.map(l => (
                    <button key={l} type="button" role="radio" aria-checked={saveLabel === l} onClick={() => setSaveLabel(l)}
                      className={`min-h-11 px-4 py-2 rounded-xl border text-xs font-bold cursor-pointer transition-colors ${
                        saveLabel === l ? 'border-primary bg-primary-bg text-primary' : 'border-slate-200 text-slate-600 hover:bg-slate-50'}`}>
                      {l}
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {houseDelivery && (
        <div className="glass-card p-6">
          <div className="flex items-center justify-between mb-4 gap-3">
            <h2 className="font-heading font-bold text-slate-900 flex items-center gap-2">
              <Truck size={16} className="text-primary" aria-hidden="true" /> Choose delivery
            </h2>
            {loading && (
              <span className="flex items-center gap-1.5 text-xs text-slate-500" role="status">
                <Loader2 size={13} className="animate-spin" aria-hidden="true" /> Checking…
              </span>
            )}
          </div>
          {pickAgainNote}
          {unresolvedNote}
          {partnerState}
          {partnerList}
        </div>
      )}
      {dialog}
      {mapModal}
    </>
  )
}
