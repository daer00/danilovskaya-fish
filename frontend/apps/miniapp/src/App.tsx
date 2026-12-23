import { useEffect, useMemo, useRef, useState } from 'react'

type Product = {
  id: number
  name: string
  price: string
  description: string | null
  photo_url: string | null
  allow_halves: boolean
  unit: 'pcs' | 'kg'
}
type Batch = {
  id: number
  deadline: string
  pickup_date: string
  pickup_place: string
  is_open: boolean
} | null
/** Один товар может быть в нескольких строках — с разной разделкой */
type CartItem = { id: number; product: Product; quantity: number; cut: string }
type Step = 'catalog' | 'cart' | 'profile'
type PastOrderItem = {
  product_id: number
  product_name: string
  quantity: string
  line_total: string
  cut?: string | null
}
type PastOrder = {
  id: number
  number: number
  status: string
  status_label: string
  сумма: string
  состав: string
  pickup_date: string
  created_at: string
  items: PastOrderItem[]
}

const API = (import.meta.env.VITE_API_BASE ?? '') + '/api/v1'
const MEDIA_BASE = import.meta.env.VITE_API_BASE ?? ''
const CART_KEY = 'fish:miniapp:cart'
const tg = () => window.Telegram?.WebApp

type StoredCartLine = { product_id: number; quantity: number; cut?: string }

const CUTS = ['на стейки', 'на филе']
let lineSeq = 0
function cartLine(product: Product, quantity: number, cut = ''): CartItem {
  return { id: ++lineSeq, product, quantity, cut }
}

function readStoredCart(): StoredCartLine[] {
  try {
    const raw = localStorage.getItem(CART_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as StoredCartLine[]
    return Array.isArray(parsed) ? parsed.filter((x) => x.product_id && x.quantity > 0) : []
  } catch {
    return []
  }
}

function writeStoredCart(cart: CartItem[]) {
  localStorage.setItem(
    CART_KEY,
    JSON.stringify(cart.map((i) => ({ product_id: i.product.id, quantity: i.quantity, cut: i.cut }))),
  )
}

function restoreCart(products: Product[], stored: StoredCartLine[]): CartItem[] {
  const out: CartItem[] = []
  for (const line of stored) {
    const product = products.find((p) => p.id === line.product_id)
    if (product) out.push(cartLine(product, line.quantity, line.cut))
  }
  return out
}

function syncCartProducts(cart: CartItem[], products: Product[]): CartItem[] {
  return cart
    .map((item) => {
      const product = products.find((p) => p.id === item.product.id)
      return product ? { ...item, product } : null
    })
    .filter((x): x is CartItem => x !== null)
}

function promoPreviewBody(code: string, amount: number) {
  const init_data = tg()?.initData?.trim() || ''
  return JSON.stringify({ init_data, code: code.trim(), amount })
}

function mediaSrc(url: string | null) {
  if (!url) return null
  if (/^https?:\/\//i.test(url)) return url
  return `${MEDIA_BASE}${url}`
}

function fmtMoney(v: string | number) {
  return `${Number(v).toLocaleString('ru-RU', { maximumFractionDigits: 0 })} ₽`
}
function fmtQty(q: number) {
  return String(q).replace('.', ',')
}
function fmtDate(iso: string) {
  return new Date(`${iso}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
}
function fmtDeadline(iso: string) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'long',
    hour: '2-digit',
    minute: '2-digit',
  })
}
function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString('ru-RU', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  })
}
function stepSize(product: Product) {
  return product.unit === 'kg' || product.allow_halves ? 0.5 : 1
}
function cartQty(cart: CartItem[], id: number) {
  return cart.reduce((s, x) => (x.product.id === id ? s + x.quantity : s), 0)
}
function unitSuffix(unit: Product['unit']) {
  return unit === 'kg' ? 'кг' : 'шт.'
}
function fmtQtyUnit(q: number, unit: Product['unit']) {
  return `${fmtQty(q)} ${unitSuffix(unit)}`
}

function humanizeApiError(raw: string) {
  const t = raw.toLowerCase()
  if (t.includes('401') || t.includes('init_data')) {
    return 'Сессия Telegram устарела. Закройте мини-апп и откройте каталог заново.'
  }
  if (t.includes('deadline')) return 'Приём заказов уже закрыт (прошёл дедлайн).'
  if (t.includes('no_batch')) return 'Сейчас нет открытой партии.'
  if (t.includes('too_many')) return 'Слишком часто. Подождите несколько секунд.'
  if (t.includes('product_gone') || t.includes('not in batch')) return 'Товар уже недоступен в этой партии.'
  if (t.includes('промокод') || t.includes('promo')) return raw.replace(/^\d+\s*/, '').trim() || 'Промокод не подошёл'
  return 'Не удалось отправить. Попробуйте ещё раз.'
}
function qtySubtitle(q: number, product: Product) {
  if (product.unit === 'kg') {
    return q <= 0 ? 'нажмите +, чтобы добавить' : ''
  }
  if (q <= 0) return 'нажмите +, чтобы добавить'
  if (product.allow_halves) {
    if (q === 0.5) return 'половина рыбы'
    if (q === 1) return 'одна рыба'
    if (q === 1.5) return 'полторы рыбы'
    if (q === 2) return 'две рыбы'
  } else if (q === 1) return 'одна рыба'
  return ''
}

function qtyHint(product: Product) {
  if (product.unit === 'kg') return ''
  return product.allow_halves ? '0,5 — половина · 1 — одна рыба' : '1 — одна рыба'
}

function cartPayload(cart: CartItem[], promoCode?: string) {
  return {
    items: cart.map((i) => ({
      product_id: i.product.id,
      name: i.product.name,
      price: i.product.price,
      quantity: String(i.quantity),
      cut: i.cut.trim() || null,
    })),
    ...(promoCode?.trim() ? { promo_code: promoCode.trim() } : {}),
  }
}

function AppNav({
  step,
  onNav,
  count,
}: {
  step: Step
  onNav: (s: Step) => void
  count: number
}) {
  return (
    <nav className="app-nav">
      <button type="button" className={step === 'catalog' ? 'on' : ''} onClick={() => onNav('catalog')}>
        Каталог
      </button>
      <button type="button" className={step === 'cart' ? 'on' : ''} onClick={() => onNav('cart')}>
        Корзина
        {count > 0 && <em>{fmtQty(count)}</em>}
      </button>
      <button type="button" className={step === 'profile' ? 'on' : ''} onClick={() => onNav('profile')}>
        Мои заказы
      </button>
    </nav>
  )
}

function CutPicker({ cut, onChange }: { cut: string; onChange: (cut: string) => void }) {
  const [custom, setCustom] = useState(Boolean(cut) && !CUTS.includes(cut))
  return (
    <div className="cut-picker">
      <select
        aria-label="Разделка"
        value={custom ? 'custom' : cut}
        onChange={(e) => {
          const own = e.target.value === 'custom'
          setCustom(own)
          onChange(own ? '' : e.target.value)
        }}
      >
        <option value="">Без разделки</option>
        {CUTS.map((c) => (
          <option key={c} value={c}>
            Разделать {c}
          </option>
        ))}
        <option value="custom">Свой вариант…</option>
      </select>
      {custom && (
        <input
          aria-label="Свой вариант разделки"
          value={cut}
          maxLength={255}
          placeholder="Например: голову на стейки, хвост на филе"
          onChange={(e) => onChange(e.target.value)}
        />
      )}
    </div>
  )
}

function QtyStepper({
  product,
  qty,
  onChange,
}: {
  product: Product
  qty: number
  onChange: (delta: number) => void
}) {
  const step = stepSize(product)
  const sub = qtySubtitle(qty, product)
  const hint = qtyHint(product)
  return (
    <div className="stepper-wrap">
      <div className="stepper">
        <button
          type="button"
          className="stepper-btn minus"
          disabled={qty < step}
          aria-label="Убрать"
          onClick={() => onChange(-step)}
        >
          −
        </button>
        <div className="stepper-value">
          <strong>
            {fmtQty(qty)} {unitSuffix(product.unit)}
          </strong>
          {sub && <span>{sub}</span>}
        </div>
        <button
          type="button"
          className="stepper-btn plus"
          aria-label="Добавить"
          onClick={() => onChange(step)}
        >
          +
        </button>
      </div>
      {hint ? <p className="qty-hint">{hint}</p> : null}
    </div>
  )
}

export function App() {
  const [batch, setBatch] = useState<Batch>(null)
  const [products, setProducts] = useState<Product[]>([])
  const [cart, setCart] = useState<CartItem[]>([])
  const [orders, setOrders] = useState<PastOrder[]>([])
  const [step, setStep] = useState<Step>('catalog')
  const [loading, setLoading] = useState(true)
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [profileNote, setProfileNote] = useState<string | null>(null)
  const [orderNotice, setOrderNotice] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [promoInput, setPromoInput] = useState('')
  const [promoApplied, setPromoApplied] = useState<{
    code: string
    discount: number
    total: number
    label: string
  } | null>(null)
  const [promoErr, setPromoErr] = useState<string | null>(null)
  const [promoBusy, setPromoBusy] = useState(false)
  const sending = useRef(false)
  const inTelegram = Boolean(tg()?.initData || tg()?.initDataUnsafe?.user)
  const itemCount = useMemo(() => cart.reduce((s, i) => s + i.quantity, 0), [cart])
  const subtotal = useMemo(
    () => cart.reduce((s, i) => s + Number(i.product.price) * i.quantity, 0),
    [cart],
  )
  const total = promoApplied ? promoApplied.total : subtotal
  const shopOpen = useMemo(() => {
    if (!batch?.is_open) return false
    const dl = Date.parse(batch.deadline)
    return Number.isFinite(dl) ? Date.now() <= dl : true
  }, [batch])

  useEffect(() => {
    Promise.all([
      fetch(`${API}/batches/active`).then((r) => r.json()),
      fetch(`${API}/catalog`).then((r) => r.json()),
    ])
      .then(([b, p]) => {
        setBatch(b)
        const list = (Array.isArray(p) ? p : []).map((x: Product) => ({
          ...x,
          unit: x.unit === 'kg' ? 'kg' : 'pcs',
          allow_halves: x.unit === 'kg' ? true : Boolean(x.allow_halves),
        })) as Product[]
        setProducts(list)
        const stored = readStoredCart()
        if (stored.length) setCart(restoreCart(list, stored))
      })
      .catch(() => setError('Не удалось загрузить каталог'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    if (!products.length) return
    setCart((c) => syncCartProducts(c, products))
  }, [products])

  useEffect(() => {
    writeStoredCart(cart)
  }, [cart])

  useEffect(() => {
    if (step !== 'profile') return
    void loadOrders()
    const id = setInterval(() => void loadOrders(), 5000)
    return () => clearInterval(id)
  }, [step])

  useEffect(() => {
    const w = tg()
    if (!w?.MainButton) return
    const onClick = () => {
      if (step === 'catalog' && cart.length) setStep('cart')
      else if (step === 'cart' && cart.length) {
        if (!promoApplied) {
          setPromoErr('Промокод обязателен — введите код зоны/маршрута')
          return
        }
        void sendToBot()
      }
    }
    w.MainButton.onClick(onClick)
    if (!inTelegram || step === 'profile') {
      w.MainButton.hide()
    } else if (step === 'catalog' && cart.length) {
      w.MainButton.setText(`Корзина · ${fmtMoney(total)}`)
      w.MainButton.show()
      w.MainButton.enable()
    } else if (step === 'cart' && cart.length && !busy) {
      if (!promoApplied) {
        w.MainButton.setText('Введите промокод')
        w.MainButton.show()
        w.MainButton.enable()
      } else {
        w.MainButton.setText('Оформить в боте')
        w.MainButton.show()
        w.MainButton.enable()
      }
    } else {
      w.MainButton.hide()
    }
    return () => w.MainButton.offClick(onClick)
  }, [step, cart, total, itemCount, busy, inTelegram, promoApplied])

  useEffect(() => {
    if (!promoApplied) return
    if (!cart.length || subtotal <= 0) {
      setPromoApplied(null)
      return
    }
    const init = tg()?.initData?.trim()
    if (!init) return
    void fetch(`${API}/webapp/promo/preview`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: promoPreviewBody(promoApplied.code, subtotal),
    })
      .then(async (r) => {
        if (!r.ok) {
          setPromoApplied(null)
          setPromoErr('Промокод больше не действует')
          return
        }
        const d = await r.json()
        setPromoApplied({
          code: d.code,
          discount: Number(d.discount),
          total: Number(d.total),
          label: d.label,
        })
      })
      .catch(() => undefined)
  }, [subtotal, cart.length])

  function clearPromo() {
    setPromoApplied(null)
    setPromoInput('')
    setPromoErr(null)
  }

  async function applyPromo() {
    setPromoErr(null)
    if (!promoInput.trim()) {
      clearPromo()
      return
    }
    if (subtotal <= 0) {
      setPromoErr('Добавьте товары в корзину')
      return
    }
    const init = tg()?.initData?.trim()
    if (!init) {
      setPromoErr('Промокод доступен только в Telegram-боте')
      return
    }
    setPromoBusy(true)
    try {
      const r = await fetch(`${API}/webapp/promo/preview`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: promoPreviewBody(promoInput, subtotal),
      })
      const text = await r.text()
      if (!r.ok) {
        let msg = 'Промокод не подошёл'
        try {
          const j = JSON.parse(text)
          if (typeof j.detail === 'string') msg = j.detail
        } catch {
          /* ignore */
        }
        setPromoApplied(null)
        setPromoErr(msg)
        return
      }
      const d = JSON.parse(text)
      setPromoApplied({
        code: d.code,
        discount: Number(d.discount),
        total: Number(d.total),
        label: d.label,
      })
      setPromoInput(d.code)
      tg()?.HapticFeedback?.notificationOccurred?.('success')
    } catch {
      setPromoErr('Не удалось проверить промокод')
    } finally {
      setPromoBusy(false)
    }
  }

  async function loadOrders() {
    setOrdersLoading(true)
    setProfileNote(null)
    const initData = tg()?.initData?.trim() || ''
    try {
      if (initData) {
        const r = await fetch(`${API}/webapp/orders`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ init_data: initData }),
        })
        if (!r.ok) throw new Error(String(r.status))
        setOrders(await r.json())
        return
      }
      const uid = tg()?.initDataUnsafe?.user?.id
      if (import.meta.env.DEV && uid) {
        const r = await fetch(`${API}/orders/by-telegram/${uid}`)
        if (r.ok) setOrders(await r.json())
        return
      }
      setOrders([])
      setProfileNote('История заказов доступна в Telegram-боте')
    } catch {
      setProfileNote('Не удалось загрузить заказы')
      setOrders([])
    } finally {
      setOrdersLoading(false)
    }
  }

  /** Без lineId (каталог): меняем последнюю строку товара или добавляем новую */
  function changeQty(p: Product, delta: number, lineId?: number) {
    setCart((c) => {
      const line = lineId ? c.find((x) => x.id === lineId) : c.filter((x) => x.product.id === p.id).pop()
      if (!line) return delta > 0 ? [...c, cartLine(p, delta)] : c
      const quantity = +(line.quantity + delta).toFixed(2)
      return quantity <= 0 ? c.filter((x) => x !== line) : c.map((x) => (x === line ? { ...x, quantity } : x))
    })
    tg()?.HapticFeedback?.impactOccurred('light')
  }

  function splitLine(line: CartItem) {
    setCart((c) => c.flatMap((x) => (x.id === line.id ? [x, cartLine(x.product, stepSize(x.product))] : [x])))
  }

  function repeatOrder(order: PastOrder, withChanges: boolean) {
    if (!shopOpen) {
      setError('Приём заказов сейчас закрыт — повторить заказ нельзя')
      return
    }
    const next: CartItem[] = []
    let skipped = 0
    for (const row of order.items) {
      const product = products.find((p) => p.id === row.product_id)
      if (product) next.push(cartLine(product, Number(row.quantity), row.cut || ''))
      else skipped += 1
    }
    if (!next.length) {
      setError('Товары из этого заказа сейчас недоступны в каталоге')
      setStep('catalog')
      return
    }
    setCart(next)
    setError(null)
    if (skipped) {
      setOrderNotice(
        `В корзину добавлено ${next.length} из ${order.items.length} позиций. Остальное сейчас нет в каталоге.`,
      )
    }
    setStep(withChanges ? 'catalog' : 'cart')
    tg()?.HapticFeedback?.notificationOccurred?.('success')
  }

  async function sendToBot() {
    if (sending.current || !cart.length) return
    if (!promoApplied?.code) {
      setPromoErr('Промокод обязателен — введите код зоны/маршрута')
      setError('Без промокода заказ не оформить')
      return
    }
    sending.current = true
    setBusy(true)
    setError(null)
    setOrderNotice(null)
    const w = tg()
    const initData = w?.initData?.trim() || ''
    const payload = cartPayload(cart, promoApplied.code)

    try {
      if (initData) {
        const r = await fetch(`${API}/webapp/cart`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ init_data: initData, ...payload }),
        })
        if (!r.ok) {
          const detail = await r.text().catch(() => '')
          throw new Error(`${r.status} ${detail}`.slice(0, 180))
        }
        const data = await r.json()
        if (data.order) {
          setOrders((prev) => [data.order, ...prev.filter((o) => o.id !== data.order.id)])
          setOrderNotice(
            `Заказ №${data.order.number} создан со статусом «${data.order.status_label}». ` +
              'Завершите подтверждение в чате с ботом — статус обновится автоматически.',
          )
        }
        setCart([])
        localStorage.removeItem(CART_KEY)
        setPromoApplied(null)
        setPromoInput('')
        setStep('profile')
        w?.HapticFeedback?.notificationOccurred?.('success')
        sending.current = false
        setBusy(false)
        return
      }
      if (typeof w?.sendData === 'function') {
        w.sendData(JSON.stringify(payload))
        setCart([])
        localStorage.removeItem(CART_KEY)
        setPromoApplied(null)
        setPromoInput('')
        setStep('profile')
        setOrderNotice('Корзина отправлена в бот. Завершите оформление в чате.')
        sending.current = false
        setBusy(false)
        return
      }
      setError('Откройте каталог кнопкой «Каталог» в боте (не через браузер).')
      sending.current = false
      setBusy(false)
    } catch (e) {
      const msg = e instanceof Error ? e.message : ''
      setError(humanizeApiError(msg))
      sending.current = false
      setBusy(false)
    }
  }

  const nav = <AppNav step={step} onNav={setStep} count={itemCount} />

  if (loading) {
    return (
      <div className="page state">
        <p className="state-text">Загружаем каталог…</p>
      </div>
    )
  }

  if (step === 'profile') {
    return (
      <div className="page has-nav">
        <div className="cart-page profile-page">
          <h1>Мои заказы</h1>
          <p className="muted">История ваших заказов и быстрый повтор</p>
          {orderNotice && <p className="notice">{orderNotice}</p>}
          {profileNote && <p className="muted">{profileNote}</p>}
          {error && <p className="err">{error}</p>}
          {ordersLoading ? (
            <p className="empty">Загружаем заказы…</p>
          ) : !orders.length ? (
            <p className="empty">Заказов пока нет. Соберите первый в каталоге.</p>
          ) : (
            <ul className="list orders-list">
              {orders.map((o) => (
                <li key={o.id} className="order-card">
                  <div className="list-top">
                    <div>
                      <b>Заказ №{o.number}</b>
                      <p className="order-meta">
                        {o.pickup_date && `Выдача ${fmtDate(o.pickup_date)}`}
                        {o.pickup_date && o.created_at && ' · '}
                        {o.created_at && fmtDateTime(o.created_at)}
                      </p>
                    </div>
                    <span className={`status status-${o.status}`}>{o.status_label}</span>
                  </div>
                  <p className="order-compose">{o.состав}</p>
                  <p className="order-sum">{o.сумма}</p>
                  {shopOpen && o.status !== 'processing' && o.status !== 'cancelled' && (
                    <div className="order-actions">
                      <button type="button" className="btn outline" onClick={() => repeatOrder(o, false)}>
                        Повторить заказ
                      </button>
                      <button type="button" className="btn outline accent" onClick={() => repeatOrder(o, true)}>
                        Повторить с изменениями
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
        {nav}
      </div>
    )
  }

  if (!shopOpen) {
    return (
      <div className="page has-nav state closed">
        {error ? (
          <>
            <h1>Не удалось загрузить</h1>
            <p>{error}</p>
          </>
        ) : (
          <>
            <h1>Даниловская рыба</h1>
            <p>
              Приём заказов сейчас закрыт.
              <br />
              Загляните позже — мы сообщим в боте.
            </p>
          </>
        )}
        {nav}
      </div>
    )
  }

  if (step === 'cart') {
    return (
      <div className="page has-nav">
        <div className="cart-page">
          <h1>Ваш заказ</h1>
          <ol className="howto">
            <li>Проверьте состав и выберите разделку</li>
            <li>Введите промокод зоны — без него заказ не оформить</li>
            <li>Нажмите «Оформить» — бот пришлёт подтверждение</li>
            <li>Оплата и детали — в чате с ботом</li>
          </ol>
          {!inTelegram && <p className="err">Для оформления откройте каталог в Telegram-боте</p>}
          {!cart.length ? (
            <p className="empty">Пока пусто. Вернитесь в каталог и выберите рыбу.</p>
          ) : (
            <ul className="list">
              {cart.map((i) => {
                const line = Number(i.product.price) * i.quantity
                return (
                  <li key={i.id}>
                    <div className="list-top">
                      <b>{i.product.name}</b>
                      <div className="list-meta">
                        <span className="line-sum">{fmtMoney(line)}</span>
                        <span className="line-qty">{fmtQtyUnit(i.quantity, i.product.unit)}</span>
                      </div>
                    </div>
                    <QtyStepper
                      product={i.product}
                      qty={i.quantity}
                      onChange={(d) => changeQty(i.product, d, i.id)}
                    />
                    {i.product.unit !== 'kg' && (
                      <>
                        <CutPicker
                          cut={i.cut}
                          onChange={(cut) => setCart((c) => c.map((x) => (x.id === i.id ? { ...x, cut } : x)))}
                        />
                        <button type="button" className="cut-split" onClick={() => splitLine(i)}>
                          + Ещё такую же с другой разделкой
                        </button>
                      </>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {!!cart.length && (
            <div className="promo-box">
              <label className="promo-label" htmlFor="promo">
                Промокод <span className="promo-req">обязательно</span>
              </label>
              <p className="promo-hint">Код зоны доставки — без него заказ не отправить</p>
              <div className="promo-row">
                <input
                  id="promo"
                  className="promo-input"
                  value={promoInput}
                  onChange={(e) => setPromoInput(e.target.value.toUpperCase())}
                  placeholder="Введите код"
                  autoCapitalize="characters"
                />
                <button
                  type="button"
                  className="btn promo-btn"
                  disabled={promoBusy || !promoInput.trim()}
                  onClick={() => void applyPromo()}
                >
                  {promoBusy ? '…' : 'Применить'}
                </button>
              </div>
              {promoApplied && (
                <p className="promo-ok">
                  Код {promoApplied.code}: скидка {promoApplied.label} (−{fmtMoney(promoApplied.discount)})
                </p>
              )}
              {promoApplied && (
                <button type="button" className="promo-clear" onClick={clearPromo}>
                  Убрать промокод
                </button>
              )}
              {promoErr && <p className="err">{promoErr}</p>}
            </div>
          )}
          {!!cart.length && (
            <div className="total-box">
              <span>Итого</span>
              <span>
                {promoApplied && promoApplied.discount > 0 ? (
                  <>
                    <span className="total-old">{fmtMoney(subtotal)}</span> {fmtMoney(total)}
                  </>
                ) : (
                  fmtMoney(total)
                )}
              </span>
            </div>
          )}
          {error && <p className="err">{error}</p>}
          {!!cart.length && (!inTelegram || !tg()?.MainButton) && (
            <button
              type="button"
              className="btn wide"
              disabled={busy || !promoApplied}
              onClick={() => void sendToBot()}
            >
              {busy ? 'Отправляем…' : promoApplied ? 'Оформить в боте' : 'Сначала введите промокод'}
            </button>
          )}
        </div>
        {nav}
      </div>
    )
  }

  return (
    <div className="page has-nav">
      <header className="hero">
        <h1 className="brand">Даниловская рыба</h1>
        <p className="subtitle">Свежая рыба с предзаказом — заберёте на выдаче в церкви</p>
        <div className="pills">
          <span className="pill">
            Выдача {fmtDate(batch!.pickup_date)}, {batch!.pickup_place}
          </span>
          <span className="pill pill-deadline">Заказать до {fmtDeadline(batch!.deadline)}</span>
        </div>
      </header>

      {error && <p className="err" style={{ padding: '0 1rem' }}>{error}</p>}

      <div className="catalog">
        {!products.length && (
          <p className="empty" style={{ gridColumn: '1 / -1' }}>
            В этой партии пока нет товаров. Загляните позже или напишите нам в бот.
          </p>
        )}
        {products.map((p) => {
          const qty = cartQty(cart, p.id)
          const line = Number(p.price) * qty
          return (
            <article key={p.id} className="card">
              <div className="photo-wrap">
                {p.photo_url ? (
                  <img src={mediaSrc(p.photo_url) || undefined} alt={p.name} className="photo" />
                ) : (
                  <div className="photo-placeholder">Фото скоро</div>
                )}
              </div>
              <div className="card-body">
                <h2>{p.name}</h2>
                <p className="price">
                  {fmtMoney(p.price)} <span>{p.unit === 'kg' ? 'за кг' : 'за шт.'}</span>
                </p>
                {p.description && <p className="desc">{p.description}</p>}
                {qty > 0 && (
                  <div className="in-cart">
                    <span>В заказе</span>
                    <strong>
                      {fmtQtyUnit(qty, p.unit)} · {fmtMoney(line)}
                    </strong>
                  </div>
                )}
                <QtyStepper product={p} qty={qty} onChange={(d) => changeQty(p, d)} />
              </div>
            </article>
          )
        })}
      </div>
      {nav}
    </div>
  )
}
