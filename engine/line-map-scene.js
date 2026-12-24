/**
 * 线路地图场景层：静态几何预处理 + Canvas 2D 逐帧绘制
 *
 * 绘制语言与参考仓库 beijing-subway-routemap 的 SVG 线路图保持一致：
 * - 线路 3.1 单位圆头描边，弧线用二次贝塞尔，环线首尾闭合
 * - 普通站 r=2.8 / 描边 1.1，暂缓开通站用 1 2 虚线圆环
 * - 换乘站为 r=5 圆标 + 6×6 双箭头图形；虚拟换乘用灰色
 * - 站名 12px / 500 字重 + 2.6 纸色光晕，线路名标牌 12px / 600 白字
 * - 图层顺序（与参考仓库 DOM 顺序一致）：
 *   线路 → 站名 → 普通站 → 线路名标牌 → 换乘站圆标
 *
 * 所有坐标先在官方地图单位空间绘制，再由外层 transform 统一缩放平移；
 * 视口外图元直接剔除，保证平移缩放时的帧率。
 */

const TAU = Math.PI * 2
const FONT = "'PingFang SC','HarmonyOS Sans SC','MiSans','Microsoft YaHei','Noto Sans CJK SC',sans-serif"

/* 官方换乘站双箭头图形（viewBox 1024，在 11×11 圆标内占 6×6） */
const GLYPH_PATH = 'M816.153981 511.552056L608.307962 716.710411h125.424321c-54.649169 94.964129-155.884514 153.19685-265.182852 153.196851-77.046369 0-147.821522-28.668416-201.574803-77.04637l-138.862642 78.838146c86.901137 96.755906 210.533683 151.405074 340.437445 151.405074 199.783027 0 370.897638-128.111986 434.505687-306.393701h120.944882L816.153981 511.552056zM289.371829 306.393701c54.649169-94.964129 155.884514-153.19685 265.182852-153.196851 78.838145 0 149.613298 30.460192 203.366579 78.838146l137.966754-78.838146C808.986877 55.545057 685.354331 0 554.554681 0 359.251094 0.895888 186.344707 123.632546 120.944882 306.393701H0l206.950131 205.158355 206.950131-205.158355H289.371829z'

/* 参考仓库站点几何常量（地图单位） */
const LINE_W = 3.1
const STATION_R = 2.8
const TRANSFER_R = 5
const STATION_SW = 1.1
const GLYPH_SIZE = 6
const LABEL_SIZE = 12
const LABEL_WEIGHT = 500
const LABEL_HALO = 2.6
const BADGE_SIZE = 12
const BADGE_WEIGHT = 600

const DARK_TEXT = '#10131C'
const LIGHT_TEXT = '#FFFFFF'

function parseHex(hex) {
  if (typeof hex !== 'string') return null
  let h = hex.trim().replace('#', '')
  if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2]
  if (h.length !== 6 || /[^0-9a-f]/i.test(h)) return null
  const n = parseInt(h, 16)
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 }
}

function relLuminance({ r, g, b }) {
  const ch = v => {
    const c = v / 255
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)
  }
  return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
}

/** 在给定底色上选择对比度更高的文字色（供线路徽章/起终点标记使用） */
export function pickTextColor(bg) {
  const rgb = parseHex(bg)
  if (!rgb) return LIGHT_TEXT
  const l = relLuminance(rgb)
  const onWhite = 1.05 / (l + 0.05)
  const onDark = (l + 0.05) / (relLuminance({ r: 16, g: 19, b: 28 }) + 0.05)
  return onWhite >= onDark ? LIGHT_TEXT : DARK_TEXT
}

/** 颜色加透明度（引擎内部绘制光晕使用，不进入页面样式） */
export function withAlpha(hex, alpha) {
  const rgb = parseHex(hex)
  if (!rgb) return `rgba(16,19,28,${alpha})`
  return `rgba(${rgb.r},${rgb.g},${rgb.b},${alpha})`
}

function buildLinePath(nodes, loop) {
  if (typeof Path2D === 'undefined') return null
  try {
    const path = new Path2D()
    if (!nodes || !nodes.length) return path
    path.moveTo(nodes[0].x, nodes[0].y)
    for (let i = 1; i < nodes.length; i++) {
      const prev = nodes[i - 1]
      const cur = nodes[i]
      if (prev.a) path.quadraticCurveTo(prev.a[0], prev.a[1], cur.x, cur.y)
      else path.lineTo(cur.x, cur.y)
    }
    const last = nodes[nodes.length - 1]
    if (loop && nodes.length > 1) {
      if (last && last.a) path.quadraticCurveTo(last.a[0], last.a[1], nodes[0].x, nodes[0].y)
      else path.lineTo(nodes[0].x, nodes[0].y)
    }
    return path
  } catch (e) {
    return null
  }
}

/** 不支持 Path2D 的旧 WebView 回退：直接按节点重放路径 */
function traceLinePath(ctx, nodes, loop) {
  if (!nodes || !nodes.length) return
  ctx.beginPath()
  ctx.moveTo(nodes[0].x, nodes[0].y)
  for (let i = 1; i < nodes.length; i++) {
    const prev = nodes[i - 1]
    const cur = nodes[i]
    if (prev.a) ctx.quadraticCurveTo(prev.a[0], prev.a[1], cur.x, cur.y)
    else ctx.lineTo(cur.x, cur.y)
  }
  const last = nodes[nodes.length - 1]
  if (loop && nodes.length > 1) {
    if (last && last.a) ctx.quadraticCurveTo(last.a[0], last.a[1], nodes[0].x, nodes[0].y)
    else ctx.lineTo(nodes[0].x, nodes[0].y)
  }
  ctx.stroke()
}

function bboxOfNodes(nodes) {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const n of nodes) {
    if (n.x < minX) minX = n.x
    if (n.x > maxX) maxX = n.x
    if (n.y < minY) minY = n.y
    if (n.y > maxY) maxY = n.y
    if (n.a) {
      if (n.a[0] < minX) minX = n.a[0]
      if (n.a[0] > maxX) maxX = n.a[0]
      if (n.a[1] < minY) minY = n.a[1]
      if (n.a[1] > maxY) maxY = n.a[1]
    }
  }
  return { minX, minY, maxX, maxY }
}

/** 预计算一次：Path2D 路径、包围盒、站点聚合、双箭头图形 */
export function createScene(data) {
  const lines = []
  for (const line of data.lines || []) {
    const nodes = line.nodes || []
    lines.push({
      name: line.name,
      color: line.color,
      loop: !!line.loop,
      nodes,
      path: buildLinePath(nodes, !!line.loop),
      bbox: bboxOfNodes(nodes)
    })
  }

  const badges = []
  for (const line of data.lines || []) {
    for (const b of line.badges || []) {
      badges.push({
        x: b.x,
        y: b.y,
        w: b.w,
        h: b.h,
        text: b.text,
        en: b.en || b.text,
        color: line.color
      })
    }
  }

  const stations = []
  const byName = new Map()
  const stationCoords = data.stationCoords || {}
  const stationMeta = data.stations || {}
  const transferR = data.transferRadius || 36
  for (const name of Object.keys(stationCoords)) {
    const c = stationCoords[name]
    const s = stationMeta[name]
    if (!c || !s) continue
    const st = {
      name,
      en: s.en || name,
      x: c.x,
      y: c.y,
      transfer: !!s.transfer || c.r >= transferR,
      virtual: !!s.virtual,
      closed: !!s.closed,
      label: s.label || null,
      labelEn: s.labelEn || (s.label ? { x: s.label.x, y: s.label.y + 12.5 } : null)
    }
    stations.push(st)
    byName.set(name, st)
  }

  /* 换乘双箭头：预变换到以原点为中心的 6×6 局部坐标（±3），绘制时只做平移缩放 */
  let glyph = null
  try {
    if (typeof Path2D !== 'undefined' && typeof DOMMatrix !== 'undefined') {
      glyph = new Path2D()
      glyph.addPath(
        new Path2D(GLYPH_PATH),
        new DOMMatrix([6 / 1024, 0, 0, 6 / 1024, -3, -3])
      )
    }
  } catch (e) {
    glyph = null
  }

  return {
    bounds: data.bounds,
    lines,
    badges,
    stations,
    byName,
    glyph,
    _tw: new Map(),
    _bw: new Map()
  }
}

function measure(ctx, cache, text, size, weight) {
  const key = weight + '|' + size + '|' + text
  let w = cache.get(key)
  if (w === undefined) {
    ctx.font = `${weight} ${size}px ${FONT}`
    w = ctx.measureText(text).width
    cache.set(key, w)
  }
  return w
}

/** 站名：与参考仓库一致，全量绘制（不做碰撞剔除），仅按视口裁剪 */
function drawLabels(ctx, scene, st, vx0, vy0, vx1, vy1) {
  const { k, lang, palette: pal } = st
  if (!st.labels || k < 0.26) return
  const cache = scene._tw
  const showZh = lang !== 'en'
  const showEnMain = lang === 'en'
  const showEnSub = lang === 'both'

  ctx.textAlign = 'left'
  ctx.textBaseline = 'alphabetic'
  ctx.lineJoin = 'round'

  for (const s of scene.stations) {
    if (!s.label) continue
    /* 站名本体可能向左上延伸，裁剪范围放宽 */
    if (s.label.x < vx0 - 60 || s.label.x > vx1 + 120 || s.label.y < vy0 - 20 || s.label.y > vy1 + 30) continue

    if (showZh) {
      ctx.font = `${LABEL_WEIGHT} ${LABEL_SIZE}px ${FONT}`
      ctx.lineWidth = LABEL_HALO
      ctx.strokeStyle = pal.halo
      ctx.strokeText(s.name, s.label.x, s.label.y)
      ctx.fillStyle = pal.ink
      ctx.fillText(s.name, s.label.x, s.label.y)
    } else if (showEnMain && s.labelEn) {
      ctx.font = `${LABEL_WEIGHT} ${LABEL_SIZE}px ${FONT}`
      ctx.lineWidth = LABEL_HALO
      ctx.strokeStyle = pal.halo
      ctx.strokeText(s.en, s.labelEn.x, s.labelEn.y)
      ctx.fillStyle = pal.ink
      ctx.fillText(s.en, s.labelEn.x, s.labelEn.y)
    }
    if (showEnSub && s.labelEn) {
      ctx.font = `500 9.2px ${FONT}`
      ctx.lineWidth = 2
      ctx.strokeStyle = pal.halo
      ctx.strokeText(s.en, s.labelEn.x, s.labelEn.y)
      ctx.fillStyle = pal.subInk
      ctx.fillText(s.en, s.labelEn.x, s.labelEn.y)
    }
  }
}

function layoutBadges(ctx, scene, k, lang, vx0, vy0, vx1, vy1) {
  const out = []
  const cache = scene._bw
  for (const b of scene.badges) {
    if (b.x + b.w < vx0 || b.x > vx1 || b.y + b.h < vy0 || b.y > vy1) continue
    const text = lang === 'en' ? b.en : b.text
    let w = b.w
    let x = b.x
    if (lang === 'en') {
      /* 英文标牌按文字宽度居中扩展，避免超出官方标牌底色 */
      const tw = measure(ctx, cache, text, BADGE_SIZE, BADGE_WEIGHT)
      const need = Math.max(b.w, tw + 10)
      x = b.x - (need - b.w) / 2
      w = need
    }
    out.push({ x, y: b.y, w, h: b.h, text, color: b.color })
  }
  return out
}

function drawBadges(ctx, badges, k) {
  if (!badges.length) return
  const showText = k >= 0.3
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = `${BADGE_WEIGHT} ${BADGE_SIZE}px ${FONT}`
  ctx.fillStyle = LIGHT_TEXT
  for (const b of badges) {
    ctx.fillStyle = b.color
    ctx.fillRect(b.x, b.y, b.w, b.h)
    if (!showText) continue
    ctx.fillStyle = LIGHT_TEXT
    ctx.fillText(b.text, b.x + b.w / 2, b.y + b.h / 2 + 0.6)
  }
}

/** 普通站（含暂缓开通虚线圆环） */
function drawRegularStations(ctx, scene, st, vx0, vy0, vx1, vy1) {
  const { k, palette: pal } = st
  /* 正常倍率使用参考仓库精确尺寸；极限缩小时保底最小屏幕尺寸 */
  const r = Math.max(STATION_R, 1.3 / k)
  const sw = Math.max(STATION_SW, 0.55 / k)

  ctx.lineJoin = 'round'
  ctx.fillStyle = pal.paper
  ctx.strokeStyle = pal.ink
  ctx.lineWidth = sw
  let dashed = false
  for (const s of scene.stations) {
    if (s.transfer) continue
    if (s.x < vx0 || s.x > vx1 || s.y < vy0 || s.y > vy1) continue
    ctx.beginPath()
    ctx.arc(s.x, s.y, r, 0, TAU)
    ctx.fill()
    if (s.closed !== dashed) {
      dashed = s.closed
      ctx.setLineDash(dashed ? [1, 2] : [])
    }
    ctx.stroke()
  }
  if (dashed) ctx.setLineDash([])
}

/** 换乘站圆标 + 双箭头（虚拟换乘灰色） */
function drawTransferStations(ctx, scene, st, vx0, vy0, vx1, vy1) {
  const { k, palette: pal } = st
  const r = Math.max(TRANSFER_R, 2.4 / k)
  const sw = Math.max(STATION_SW, 0.7 / k)
  const size = r * 1.2
  const glyph = scene.glyph
  const showGlyph = k >= 0.42

  ctx.lineJoin = 'round'
  for (const s of scene.stations) {
    if (!s.transfer) continue
    if (s.x < vx0 || s.x > vx1 || s.y < vy0 || s.y > vy1) continue
    const color = s.virtual ? pal.muted : pal.ink
    ctx.beginPath()
    ctx.arc(s.x, s.y, r, 0, TAU)
    ctx.fillStyle = pal.paper
    ctx.fill()
    ctx.strokeStyle = color
    ctx.lineWidth = sw
    ctx.stroke()
    if (!showGlyph) continue
    ctx.fillStyle = color
    if (glyph) {
      ctx.save()
      ctx.translate(s.x, s.y)
      ctx.scale(size / GLYPH_SIZE, size / GLYPH_SIZE)
      ctx.fill(glyph)
      ctx.restore()
    } else {
      /* 旧 WebView 无 DOMMatrix 时的简化双箭头 */
      ctx.save()
      ctx.translate(s.x - size / 2, s.y - size / 2)
      const u = size / 6
      ctx.beginPath()
      ctx.moveTo(0.8 * u, 1.9 * u)
      ctx.lineTo(2.9 * u, 1.9 * u)
      ctx.lineTo(2.9 * u, 1.1 * u)
      ctx.lineTo(4.3 * u, 2.6 * u)
      ctx.lineTo(2.9 * u, 4.1 * u)
      ctx.lineTo(2.9 * u, 3.3 * u)
      ctx.lineTo(0.8 * u, 3.3 * u)
      ctx.closePath()
      ctx.moveTo(5.2 * u, 4.1 * u)
      ctx.lineTo(3.1 * u, 4.1 * u)
      ctx.lineTo(3.1 * u, 4.9 * u)
      ctx.lineTo(1.7 * u, 3.4 * u)
      ctx.lineTo(3.1 * u, 1.9 * u)
      ctx.lineTo(3.1 * u, 2.7 * u)
      ctx.lineTo(5.2 * u, 2.7 * u)
      ctx.closePath()
      ctx.fill()
      ctx.restore()
    }
  }
}

function drawSelection(ctx, scene, st, sel) {
  const { dpr, k, tx, ty, W, H, palette: pal } = st
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  const ring = (s, color, label) => {
    const sx = tx + s.x * k
    const sy = ty + s.y * k
    if (sx < -48 || sx > W + 48 || sy < -48 || sy > H + 48) return
    const baseR = (s.transfer ? 5 : 2.8) * k
    const ringR = baseR + 6
    ctx.save()
    ctx.beginPath()
    ctx.arc(sx, sy, ringR, 0, TAU)
    ctx.lineWidth = 7
    ctx.strokeStyle = withAlpha(color, 0.2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(sx, sy, ringR, 0, TAU)
    ctx.lineWidth = 2.2
    ctx.strokeStyle = color
    ctx.stroke()
    if (label) {
      const r = 9
      const cx = sx + ringR * 0.72
      const cy = sy - ringR * 0.72
      ctx.beginPath()
      ctx.arc(cx, cy, r, 0, TAU)
      ctx.fillStyle = color
      ctx.fill()
      ctx.lineWidth = 1.6
      ctx.strokeStyle = pal.paper
      ctx.stroke()
      ctx.fillStyle = pickTextColor(color)
      ctx.font = `600 10px ${FONT}`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.fillText(label, cx, cy + 0.4)
    }
    ctx.restore()
  }
  const from = sel.from ? scene.byName.get(sel.from) : null
  const to = sel.to ? scene.byName.get(sel.to) : null
  const cur = sel.selected ? scene.byName.get(sel.selected) : null
  if (from) ring(from, pal.accent, '起')
  if (to) ring(to, pal.accent2, '终')
  if (cur) ring(cur, pal.accent, '')
}

/**
 * 逐帧绘制入口
 * state: { W, H, dpr, k, tx, ty, lang, palette, labels, selection }
 */
export function drawScene(ctx, scene, st) {
  const { W, H, dpr, k, tx, ty, palette: pal } = st
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
  ctx.fillStyle = pal.paper
  ctx.fillRect(0, 0, W, H)
  if (!scene) return

  ctx.save()
  ctx.setTransform(dpr * k, 0, 0, dpr * k, dpr * tx, dpr * ty)

  const padX = 48 / k
  const padY = 32 / k
  const vx0 = -tx / k - padX
  const vx1 = (W - tx) / k + padX
  const vy0 = -ty / k - padY
  const vy1 = (H - ty) / k + padY

  /* 1. 线路：视口裁剪 + 正常倍率精确线宽 */
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  ctx.lineWidth = Math.max(LINE_W, 1.1 / k)
  for (const line of scene.lines) {
    const b = line.bbox
    if (b.maxX < vx0 || b.minX > vx1 || b.maxY < vy0 || b.minY > vy1) continue
    ctx.strokeStyle = line.color
    if (line.path) ctx.stroke(line.path)
    else traceLinePath(ctx, line.nodes, line.loop)
  }

  /* 2. 站名（手势中由引擎跳过，松手后补绘） */
  drawLabels(ctx, scene, st, vx0, vy0, vx1, vy1)

  /* 3. 普通站 */
  drawRegularStations(ctx, scene, st, vx0, vy0, vx1, vy1)

  /* 4. 线路名标牌（覆盖在站名与普通站之上） */
  drawBadges(ctx, layoutBadges(ctx, scene, k, st.lang, vx0, vy0, vx1, vy1), k)

  /* 5. 换乘站圆标（最顶层，与参考仓库 g_symbols 顺序一致） */
  drawTransferStations(ctx, scene, st, vx0, vy0, vx1, vy1)

  ctx.restore()

  /* 6. 选中站 / 起终点标记（屏幕空间，固定像素尺寸） */
  if (st.selection) drawSelection(ctx, scene, st, st.selection)
}
