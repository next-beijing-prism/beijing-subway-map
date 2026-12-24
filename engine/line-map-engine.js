/**
 * 线路地图交互引擎（Canvas 2D + Path2D）
 *
 * - 视图状态放在非响应式实例字段上，手势每帧只改 transform 并合并到一次 rAF 重绘
 * - 手势过程中降级（跳过站名文字与碰撞检测），停手 150ms 后补绘完整标签
 * - 缩放/平移始终以锚点为基准，并约束在地图包围盒内
 * - 命中检测按屏幕 24px 容差选最近站
 */
import { clamp, prefersReducedMotion } from './motion.js'
import { createScene, drawScene } from './line-map-scene.js'

const TAP_MAX_MS = 400
const MOVE_SLOP = 3
const SETTLE_MS = 150
const HIT_TOLERANCE_PX = 24
const ZOOM_ANIM_MS = 200
const MAX_K = 4

const DEFAULT_PALETTE = {
  paper: '#FFFFFF',
  ink: '#14141A',
  subInk: '#3C3C38',
  muted: '#8A8A82',
  accent: '#1141E6',
  accent2: '#D94524',
  halo: '#FFFFFF'
}

export default class LineMapEngine {
  constructor(canvas, options = {}) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')
    this.data = options.data || null
    this.scene = this.data ? createScene(this.data) : null

    this.onSelect = options.onSelect || null
    this.onView = options.onView || null
    this.onGesture = options.onGesture || null

    this.palette = Object.assign({}, DEFAULT_PALETTE, options.palette || {})
    this.lang = options.lang || 'zh'
    this.selection = { selected: null, from: null, to: null }

    /* 视图：k = 1 地图单位对应的 CSS 像素；tx/ty 为地图原点的屏幕偏移 */
    this.view = { k: 1, tx: 0, ty: 0 }
    this.fitK = 1
    this.minK = 0.05
    this.maxK = MAX_K
    this.W = 0
    this.H = 0
    this.dpr = 1
    this._fitted = false

    this._el = null
    this._rect = { left: 0, top: 0 }
    this._raf = 0
    this._settleTimer = 0
    this._anim = null
    this._animRaf = 0
    this._wantLabels = true
    this._touch = null
    this._mouse = null
    this._gestureActive = false
    this._wheelBusy = false
    this._lastTouchTime = 0
    this._lastPct = -1
    this._lastBar = -1

    this._onTouchStart = this._handleTouchStart.bind(this)
    this._onTouchMove = this._handleTouchMove.bind(this)
    this._onTouchEnd = this._handleTouchEnd.bind(this)
    this._onMouseDown = this._handleMouseDown.bind(this)
    this._onMouseMove = this._handleMouseMove.bind(this)
    this._onMouseUp = this._handleMouseUp.bind(this)
    this._onWheel = this._handleWheel.bind(this)
  }

  // ==================== 生命周期 ====================

  bind(el) {
    if (!el || this._el) return
    this._el = el
    el.addEventListener('touchstart', this._onTouchStart, { passive: false })
    el.addEventListener('touchmove', this._onTouchMove, { passive: false })
    el.addEventListener('touchend', this._onTouchEnd, { passive: false })
    el.addEventListener('touchcancel', this._onTouchEnd, { passive: false })
    el.addEventListener('mousedown', this._onMouseDown)
    el.addEventListener('wheel', this._onWheel, { passive: false })
  }

  destroy() {
    const el = this._el
    if (el) {
      el.removeEventListener('touchstart', this._onTouchStart)
      el.removeEventListener('touchmove', this._onTouchMove)
      el.removeEventListener('touchend', this._onTouchEnd)
      el.removeEventListener('touchcancel', this._onTouchEnd)
      el.removeEventListener('mousedown', this._onMouseDown)
      el.removeEventListener('wheel', this._onWheel)
    }
    this._detachMouseWindow()
    this._el = null
    this._touch = null
    this._mouse = null
    if (this._raf) {
      cancelAnimationFrame(this._raf)
      this._raf = 0
    }
    if (this._settleTimer) {
      clearTimeout(this._settleTimer)
      this._settleTimer = 0
    }
    this._stopAnim()
  }

  // ==================== 尺寸与视图 ====================

  resize(w, h, dpr) {
    if (!w || !h) return
    this.dpr = Math.min(2.5, dpr || 1)
    const wasFitted = !this._fitted || Math.abs(this.view.k - this.fitK) < 1e-4
    const center = this._fitted ? this._centerMap() : null

    this.W = w
    this.H = h
    const canvas = this.canvas
    const pw = Math.round(w * this.dpr)
    const ph = Math.round(h * this.dpr)
    if (canvas.width !== pw) canvas.width = pw
    if (canvas.height !== ph) canvas.height = ph
    canvas.style.width = w + 'px'
    canvas.style.height = h + 'px'

    const f = this._computeFit()
    this.fitK = f.k
    this.minK = f.k
    this.maxK = Math.max(MAX_K, f.k * 3)
    this._refreshRect()

    if (wasFitted || !center) {
      this.view.k = f.k
      this.view.tx = f.tx
      this.view.ty = f.ty
    } else {
      const k = clamp(center.k, this.minK, this.maxK)
      this.view.k = k
      this.view.tx = this.W / 2 - center.x * k
      this.view.ty = this.H / 2 - center.y * k
      this._clampView()
    }
    this._fitted = true
    this._publishView()
    this.requestDraw(true)
  }

  _computeFit() {
    const b = this.data.bounds
    const pad = 12
    const k = Math.max(1e-4, Math.min((this.W - pad * 2) / b.width, (this.H - pad * 2) / b.height))
    return {
      k,
      tx: (this.W - b.width * k) / 2 - b.minX * k,
      ty: (this.H - b.height * k) / 2 - b.minY * k
    }
  }

  _centerMap() {
    const v = this.view
    return {
      x: (this.W / 2 - v.tx) / v.k,
      y: (this.H / 2 - v.ty) / v.k,
      k: v.k
    }
  }

  _refreshRect() {
    if (!this._el || !this._el.getBoundingClientRect) return
    const r = this._el.getBoundingClientRect()
    this._rect = { left: r.left, top: r.top }
  }

  fit(animate = false) {
    if (!this.data || !this.W) return
    const f = this._computeFit()
    this.fitK = f.k
    this.minK = f.k
    this.maxK = Math.max(MAX_K, f.k * 3)
    if (animate && !prefersReducedMotion()) {
      this._startAnim(f.k, f.tx, f.ty)
    } else {
      this._anim = null
      this.view.k = f.k
      this.view.tx = f.tx
      this.view.ty = f.ty
      this._publishView()
      this.requestDraw(true)
    }
  }

  zoomBy(factor) {
    if (!this.W) return
    this._stopAnim()
    if (this._zoomAt(this.W / 2, this.H / 2, factor)) {
      this._publishView()
      this.requestDraw(true)
    }
  }

  /** 直接定位到指定缩放与地图中心点（地图坐标系） */
  setView(k, cx, cy, animate = false) {
    if (!this.W) return
    this._stopAnim()
    if (!this._fitted) return
    const targetK = clamp(k || 1, this.minK, this.maxK)
    const tx = this.W / 2 - cx * targetK
    const ty = this.H / 2 - cy * targetK
    if (animate && !prefersReducedMotion()) {
      this._startAnim(targetK, tx, ty)
      return
    }
    const v = this.view
    v.k = targetK
    v.tx = tx
    v.ty = ty
    this._clampView()
    this._publishView()
    this.requestDraw(true)
  }

  _zoomAt(sx, sy, factor) {
    const v = this.view
    const k0 = v.k
    const k = clamp(k0 * factor, this.minK, this.maxK)
    if (Math.abs(k - k0) < 1e-6) return false
    const mx = (sx - v.tx) / k0
    const my = (sy - v.ty) / k0
    v.k = k
    v.tx = sx - mx * k
    v.ty = sy - my * k
    this._clampView()
    return true
  }

  _clampView() {
    if (!this.data) return
    const b = this.data.bounds
    const v = this.view
    const margin = 24
    const mapW = b.width * v.k
    const mapH = b.height * v.k
    const left = b.minX * v.k + v.tx
    const top = b.minY * v.k + v.ty
    if (mapW + margin * 2 <= this.W) v.tx += (this.W - mapW) / 2 - left
    else {
      if (left > margin) v.tx += margin - left
      const right = left + mapW
      if (right < this.W - margin) v.tx += this.W - margin - right
    }
    if (mapH + margin * 2 <= this.H) v.ty += (this.H - mapH) / 2 - top
    else {
      if (top > margin) v.ty += margin - top
      const bottom = top + mapH
      if (bottom < this.H - margin) v.ty += this.H - margin - bottom
    }
  }

  _startAnim(k, tx, ty) {
    this._stopAnim()
    this._anim = {
      k0: this.view.k, tx0: this.view.tx, ty0: this.view.ty,
      k1: k, tx1: tx, ty1: ty,
      start: typeof performance !== 'undefined' ? performance.now() : Date.now()
    }
    const step = () => {
      const a = this._anim
      if (!a) return
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now()
      const t = clamp((now - a.start) / ZOOM_ANIM_MS, 0, 1)
      const e = 1 - Math.pow(1 - t, 3)
      this.view.k = a.k0 + (a.k1 - a.k0) * e
      this.view.tx = a.tx0 + (a.tx1 - a.tx0) * e
      this.view.ty = a.ty0 + (a.ty1 - a.ty0) * e
      this._publishView()
      if (t >= 1) {
        this._anim = null
        this._animRaf = 0
        this.requestDraw(true)
      } else {
        this.requestDraw(true)
        this._animRaf = requestAnimationFrame(step)
      }
    }
    this._animRaf = requestAnimationFrame(step)
  }

  _stopAnim() {
    if (this._animRaf) {
      cancelAnimationFrame(this._animRaf)
      this._animRaf = 0
    }
    this._anim = null
  }

  _publishView() {
    if (!this.onView || !this.fitK) return
    /* 缩放读数与参考仓库基准一致：1 地图单位 = 1 CSS px 记作 100% */
    const pct = Math.round(this.view.k * 100)
    const bar = clamp(Math.round(((this.view.k - this.minK) / (this.maxK - this.minK || 1)) * 100), 0, 100)
    if (pct === this._lastPct && bar === this._lastBar) return
    this._lastPct = pct
    this._lastBar = bar
    this.onView({ pct, bar })
  }

  // ==================== 外观与数据接口 ====================

  setPalette(palette) {
    if (!palette) return
    this.palette = Object.assign({}, DEFAULT_PALETTE, palette)
    this.requestDraw(true)
  }

  setLang(mode) {
    if (!mode || mode === this.lang) return
    this.lang = mode
    this.requestDraw(true)
  }

  setSelection(sel, redraw = true) {
    this.selection = {
      selected: (sel && sel.selected) || null,
      from: (sel && sel.from) || null,
      to: (sel && sel.to) || null
    }
    if (redraw) this.requestDraw(true)
  }

  hitTest(clientX, clientY) {
    if (!this.scene || !this.W) return null
    if (this._el && this._el.getBoundingClientRect) this._refreshRect()
    const sx = clientX - this._rect.left
    const sy = clientY - this._rect.top
    const v = this.view
    const mx = (sx - v.tx) / v.k
    const my = (sy - v.ty) / v.k
    const tol = HIT_TOLERANCE_PX / v.k
    const tol2 = tol * tol
    let best = null
    let bestD = tol2
    const list = this.scene.stations
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      const dx = s.x - mx
      const dy = s.y - my
      const d = dx * dx + dy * dy
      if (d < bestD) {
        bestD = d
        best = s.name
      }
    }
    return best
  }

  // ==================== 绘制调度 ====================

  requestDraw(labels = true) {
    this._wantLabels = this._wantLabels || labels
    if (this._raf) return
    this._raf = requestAnimationFrame(() => {
      this._raf = 0
      const useLabels = this._wantLabels
      this._wantLabels = false
      this._draw(useLabels)
    })
  }

  _draw(withLabels) {
    const ctx = this.ctx
    if (!ctx || !this.W || !this.H) return
    const v = this.view
    drawScene(ctx, this.scene, {
      W: this.W,
      H: this.H,
      dpr: this.dpr,
      k: v.k,
      tx: v.tx,
      ty: v.ty,
      lang: this.lang,
      palette: this.palette,
      labels: withLabels,
      selection: this.selection
    })
  }

  _setGesturing(active) {
    if (this._gestureActive === active) return
    this._gestureActive = active
    if (this.onGesture) this.onGesture(active)
  }

  _scheduleSettle() {
    if (this._settleTimer) clearTimeout(this._settleTimer)
    this._settleTimer = setTimeout(() => {
      this._settleTimer = 0
      if (this._wheelBusy) {
        this._wheelBusy = false
        this._setGesturing(false)
      }
      if (!this._touch && !this._mouse) this.requestDraw(true)
    }, SETTLE_MS)
  }

  _emitTap(clientX, clientY) {
    const name = this.hitTest(clientX, clientY)
    if (this.onSelect) this.onSelect(name, clientX, clientY)
  }

  // ==================== 触摸手势 ====================

  _handleTouchStart(e) {
    if (!this._el) return
    e.preventDefault()
    this._lastTouchTime = Date.now()
    this._refreshRect()
    this._stopAnim()
    const touches = e.touches
    if (touches.length === 1) {
      const t = touches[0]
      this._touch = { mode: 'pan', x: t.clientX, y: t.clientY, sx: t.clientX, sy: t.clientY, moved: false, time: Date.now() }
    } else if (touches.length >= 2) {
      const a = touches[0]
      const b = touches[1]
      this._touch = {
        mode: 'pinch',
        dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
        cx: (a.clientX + b.clientX) / 2,
        cy: (a.clientY + b.clientY) / 2,
        moved: true,
        time: 0
      }
      this._setGesturing(true)
    }
  }

  _handleTouchMove(e) {
    const t = this._touch
    if (!t) return
    e.preventDefault()
    const touches = e.touches
    if (touches.length >= 2) {
      const a = touches[0]
      const b = touches[1]
      const dist = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY)
      const midX = (a.clientX + b.clientX) / 2
      const midY = (a.clientY + b.clientY) / 2
      if (t.mode !== 'pinch') {
        t.mode = 'pinch'
        t.dist = dist
        t.cx = midX
        t.cy = midY
        t.moved = true
        this._setGesturing(true)
        return
      }
      if (dist > 0 && t.dist > 0) {
        const factor = dist / t.dist
        const sx = midX - this._rect.left
        const sy = midY - this._rect.top
        if (this._zoomAt(sx, sy, factor)) this._publishView()
        const dx = midX - t.cx
        const dy = midY - t.cy
        if (dx || dy) {
          this.view.tx += dx
          this.view.ty += dy
          this._clampView()
        }
        t.dist = dist
        t.cx = midX
        t.cy = midY
        this.requestDraw(true)
      }
      return
    }
    if (touches.length === 1) {
      const p = touches[0]
      if (t.mode !== 'pan') {
        t.mode = 'pan'
        t.x = p.clientX
        t.y = p.clientY
        t.moved = true
        return
      }
      const dx = p.clientX - t.x
      const dy = p.clientY - t.y
      if (!t.moved && Math.hypot(p.clientX - t.sx, p.clientY - t.sy) > MOVE_SLOP) {
        t.moved = true
        this._setGesturing(true)
      }
      if (!t.moved) return
      t.x = p.clientX
      t.y = p.clientY
      if (dx || dy) {
        this.view.tx += dx
        this.view.ty += dy
        this._clampView()
        this.requestDraw(true)
      }
    }
  }

  _handleTouchEnd(e) {
    const t = this._touch
    if (!t) return
    if (e.touches && e.touches.length > 0) return
    this._touch = null
    if (t.mode === 'pinch' || t.moved) {
      this._setGesturing(false)
      this._scheduleSettle()
      return
    }
    if (t.mode === 'pan' && !t.moved && t.time && Date.now() - t.time < TAP_MAX_MS && e.changedTouches && e.changedTouches.length === 1) {
      t.time = 0
      const ct = e.changedTouches[0]
      this._emitTap(ct.clientX, ct.clientY)
    }
  }

  // ==================== 鼠标与滚轮（H5 桌面） ====================

  _attachMouseWindow() {
    window.addEventListener('mousemove', this._onMouseMove)
    window.addEventListener('mouseup', this._onMouseUp)
  }

  _detachMouseWindow() {
    window.removeEventListener('mousemove', this._onMouseMove)
    window.removeEventListener('mouseup', this._onMouseUp)
  }

  _handleMouseDown(e) {
    if (e.button !== 0) return
    if (Date.now() - this._lastTouchTime < 700) return
    this._refreshRect()
    this._stopAnim()
    this._mouse = { x: e.clientX, y: e.clientY, sx: e.clientX, sy: e.clientY, moved: false, time: Date.now() }
    this._attachMouseWindow()
  }

  _handleMouseMove(e) {
    const m = this._mouse
    if (!m) return
    if (!m.moved && Math.hypot(e.clientX - m.sx, e.clientY - m.sy) > MOVE_SLOP) {
      m.moved = true
      this._setGesturing(true)
    }
    if (!m.moved) return
    this.view.tx += e.clientX - m.x
    this.view.ty += e.clientY - m.y
    m.x = e.clientX
    m.y = e.clientY
    this._clampView()
    this.requestDraw(true)
  }

  _handleMouseUp(e) {
    const m = this._mouse
    this._mouse = null
    this._detachMouseWindow()
    if (!m) return
    if (m.moved) {
      this._setGesturing(false)
      this._scheduleSettle()
    } else if (Date.now() - m.time < TAP_MAX_MS) {
      this._emitTap(e.clientX, e.clientY)
    }
  }

  _handleWheel(e) {
    e.preventDefault()
    this._refreshRect()
    this._stopAnim()
    const factor = e.deltaY < 0 ? 1.14 : 1 / 1.14
    if (!this._zoomAt(e.clientX - this._rect.left, e.clientY - this._rect.top, factor)) return
    this._publishView()
    if (!this._wheelBusy) {
      this._wheelBusy = true
      this._setGesturing(true)
    }
    this.requestDraw(true)
    this._scheduleSettle()
  }
}
