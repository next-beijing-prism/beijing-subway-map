import LineMapEngine from '../engine/line-map-engine.js'
import { pickTextColor } from '../engine/line-map-scene.js'

const DATA_URL = new URL('../static/subway-data/subway-map-data.json', import.meta.url).href
const HOME_VIEW = { k: 1, x: 950, y: 600 }
const LANG_CYCLE = ['zh', 'both', 'en']
const LANG_LABEL = { zh: '中文', both: '中英', en: 'EN' }
const LANG_ARIA = { zh: '中文', both: '中英双语', en: 'English' }
const PALETTE = {
  paper: '#f5f7fd',
  ink: '#141821',
  subInk: '#3c4354',
  muted: '#697084',
  accent: '#1141e6',
  accent2: '#d94524',
  halo: '#f5f7fd'
}

const topbar = document.querySelector('.topbar')
const host = document.getElementById('mapHost')
const loading = document.getElementById('loading')
const loadingText = document.getElementById('loadingText')
const retryBtn = document.getElementById('retryBtn')
const popup = document.getElementById('popup')
const hint = document.getElementById('hint')
const metaText = document.getElementById('metaText')
const langBtn = document.getElementById('langBtn')
const zoomPctEl = document.getElementById('zoomPct')
const zoomBarEl = document.getElementById('zoomBar')
const zoomInBtn = document.getElementById('zoomInBtn')
const zoomOutBtn = document.getElementById('zoomOutBtn')
const zoomResetBtn = document.getElementById('zoomResetBtn')

let mapData = null
let engine = null
let lineColors = new Map()
let langMode = 'zh'
let selectedName = null
let resizeObserver = null
let hintTimer = null

function showLoading(text, canRetry = false) {
  loadingText.textContent = text
  retryBtn.hidden = !canRetry
  loading.classList.remove('is-hidden')
}

function hideLoading() {
  loading.classList.add('is-hidden')
}

function applyView(v) {
  if (!v) return
  zoomPctEl.textContent = `${v.pct}%`
  zoomBarEl.style.width = `${v.bar}%`
}

function updateLangButton() {
  langBtn.textContent = LANG_LABEL[langMode]
  langBtn.setAttribute('aria-label', `切换地图语言，当前${LANG_ARIA[langMode]}`)
}

function cycleLang() {
  const idx = LANG_CYCLE.indexOf(langMode)
  langMode = LANG_CYCLE[(idx + 1) % LANG_CYCLE.length]
  updateLangButton()
  if (engine) engine.setLang(langMode)
}

function hideHint() {
  hint.classList.add('is-hidden')
  if (hintTimer) {
    clearTimeout(hintTimer)
    hintTimer = null
  }
}

function closePopup() {
  if (!selectedName && popup.hidden) return
  selectedName = null
  popup.hidden = true
  if (engine) engine.setSelection({ selected: null, from: null, to: null })
}

function makeTag(text, className = '') {
  const span = document.createElement('span')
  span.className = `tag${className ? ' ' + className : ''}`
  span.textContent = text
  return span
}

function showPopup(name, clientX, clientY) {
  const meta = mapData && mapData.stations && mapData.stations[name]
  if (!meta) {
    closePopup()
    return
  }
  selectedName = name
  popup.textContent = ''

  const header = document.createElement('div')
  header.className = 'popup-header'
  const title = document.createElement('div')
  title.className = 'popup-title'
  const h = document.createElement('h2')
  h.className = 'popup-name'
  h.textContent = meta.name || name
  title.appendChild(h)
  if (meta.en) {
    const en = document.createElement('span')
    en.className = 'popup-en'
    en.textContent = meta.en
    title.appendChild(en)
  }
  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.className = 'popup-close'
  closeBtn.setAttribute('aria-label', '关闭站点信息')
  closeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l12 12M18 6L6 18"/></svg>'
  closeBtn.addEventListener('click', closePopup)
  header.appendChild(title)
  header.appendChild(closeBtn)
  popup.appendChild(header)

  const lineNames = meta.lines || []
  const tags = document.createElement('div')
  tags.className = 'popup-tags'
  if (meta.transfer) tags.appendChild(makeTag(lineNames.length > 1 ? '换乘站' : '换乘站', 'is-transfer'))
  else tags.appendChild(makeTag('普通车站'))
  if (meta.virtual) tags.appendChild(makeTag('虚拟换乘'))
  if (meta.closed) tags.appendChild(makeTag('暂缓开通'))
  tags.appendChild(makeTag(`${lineNames.length} 条线路途经`))
  popup.appendChild(tags)

  const linesBox = document.createElement('div')
  linesBox.className = 'popup-lines'
  lineNames.forEach((lineName) => {
    const color = lineColors.get(lineName) || '#697084'
    const badge = document.createElement('span')
    badge.className = 'line-badge'
    badge.style.backgroundColor = color
    badge.style.color = pickTextColor(color)
    badge.textContent = lineName
    linesBox.appendChild(badge)
  })
  popup.appendChild(linesBox)

  const tip = document.createElement('p')
  tip.className = 'popup-tip'
  tip.textContent = '点击地图空白处或右上角关闭；拖动与滚轮可继续浏览线网。'
  popup.appendChild(tip)

  popup.hidden = false
  positionPopup(clientX, clientY)
  if (engine) engine.setSelection({ selected: name, from: null, to: null })
}

function positionPopup(clientX, clientY) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  const w = popup.offsetWidth || Math.min(300, vw - 24)
  const h = popup.offsetHeight || 220
  const headerBottom = topbar ? topbar.getBoundingClientRect().bottom : 58
  let left = clientX - w / 2
  left = Math.max(12, Math.min(left, vw - w - 12))
  let top = clientY + 22
  if (top + h > vh - 16) top = clientY - h - 22
  top = Math.max(headerBottom + 10, Math.min(top, vh - h - 16))
  popup.style.left = `${left}px`
  popup.style.top = `${top}px`
}

function handleResize() {
  if (!engine || !host) return
  const rect = host.getBoundingClientRect()
  if (!rect.width || !rect.height) return
  engine.resize(rect.width, rect.height, window.devicePixelRatio || 1)
}

function teardownEngine() {
  closePopup()
  if (resizeObserver) {
    resizeObserver.disconnect()
    resizeObserver = null
  }
  if (engine) {
    engine.destroy()
    engine = null
  }
  const old = host.querySelector('canvas')
  if (old && old.parentNode) old.parentNode.removeChild(old)
}

function startEngine() {
  teardownEngine()
  const canvas = document.createElement('canvas')
  canvas.className = 'map-canvas'
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '北京地铁线路图，可拖动缩放并点选车站')
  host.appendChild(canvas)

  const rect = host.getBoundingClientRect()
  engine = new LineMapEngine(canvas, {
    data: mapData,
    palette: PALETTE,
    lang: langMode,
    onSelect: (name, clientX, clientY) => {
      if (!name) {
        closePopup()
        return
      }
      showPopup(name, clientX, clientY)
    },
    onView: applyView,
    onGesture: () => {
      hideHint()
    }
  })
  engine.bind(host)
  engine.resize(rect.width || window.innerWidth, rect.height || Math.max(240, window.innerHeight - 58), window.devicePixelRatio || 1)
  engine.setView(HOME_VIEW.k, HOME_VIEW.x, HOME_VIEW.y, false)
  engine.setSelection({ selected: null, from: null, to: null }, false)
  engine.setLang(langMode)
  engine.requestDraw(true)

  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(handleResize)
    resizeObserver.observe(host)
  }
  hideLoading()
}

async function loadData() {
  showLoading('正在加载线网数据…')
  try {
    const res = await fetch(DATA_URL, { cache: 'no-cache' })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    mapData = await res.json()
    const lines = mapData.lines || []
    lineColors = new Map(lines.map((line) => [line.name, line.color]))
    const stationCount = mapData.stations ? Object.keys(mapData.stations).length : 0
    metaText.textContent = `${lines.length} 条线路 · ${stationCount} 座车站`
    showLoading('正在绘制线网…')
    requestAnimationFrame(() => {
      try {
        startEngine()
      } catch (err) {
        console.error('[subway-map] init failed', err)
        showLoading('线路图加载失败，请重试', true)
      }
    })
  } catch (err) {
    console.error('[subway-map] data load failed', err)
    showLoading('线网数据加载失败，请重试', true)
  }
}

retryBtn.addEventListener('click', loadData)
langBtn.addEventListener('click', cycleLang)
zoomInBtn.addEventListener('click', () => engine && engine.zoomBy(1.35))
zoomOutBtn.addEventListener('click', () => engine && engine.zoomBy(1 / 1.35))
zoomResetBtn.addEventListener('click', () => {
  closePopup()
  if (engine) engine.setView(HOME_VIEW.k, HOME_VIEW.x, HOME_VIEW.y, true)
})
window.addEventListener('resize', () => {
  closePopup()
  handleResize()
})
window.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') closePopup()
})
host.addEventListener('pointerdown', hideHint, { passive: true })
host.addEventListener('wheel', hideHint, { passive: true })
hintTimer = setTimeout(hideHint, 8000)

updateLangButton()
loadData()
