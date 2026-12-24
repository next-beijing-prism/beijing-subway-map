<template>
	<view class="map-page">
		<view class="map-header">
			<view class="map-title">
				<text class="title-main">北京地铁线路图</text>
				<text class="title-sub">BEIJING SUBWAY · {{ metaText }}</text>
			</view>
			<view class="pill-btn" role="button" :aria-label="'切换地图语言，当前' + langAria" @tap="cycleLang">
				<text class="pill-text">{{ langLabel }}</text>
			</view>
		</view>

		<view class="map-stage">
			<view id="mapHost" class="map-host"></view>

			<view class="hint" :class="{ 'is-hidden': hintHidden }">
				<text>拖动平移 · 滚轮 / 双指缩放 · 点击车站查看线路</text>
			</view>

			<view class="glass zoom-readout">
				<text class="zoom-pct">{{ zoomPct }}%</text>
				<view class="zoom-track"><view class="zoom-fill" :style="{ width: zoomBar + '%' }"></view></view>
			</view>

			<view class="glass zoom-rail">
				<view class="rail-btn" role="button" aria-label="放大" @tap="zoomIn"><text class="rail-glyph">+</text></view>
				<view class="rail-line"></view>
				<view class="rail-btn" role="button" aria-label="缩小" @tap="zoomOut"><text class="rail-glyph">−</text></view>
				<view class="rail-line"></view>
				<view class="rail-btn" role="button" aria-label="重置视图" @tap="resetView"><text class="rail-glyph rail-reset">↻</text></view>
			</view>

			<view v-if="loading || loadError" class="loading-mask">
				<view v-if="!loadError" class="spinner"></view>
				<text class="loading-text">{{ loadError ? '线路图加载失败，请重试' : '正在绘制线网…' }}</text>
				<view v-if="loadError" class="retry-btn" role="button" aria-label="重新加载" @tap="retryInit">
					<text class="retry-text">重新加载</text>
				</view>
			</view>

			<view v-if="selectedStation" class="glass station-popup" :style="popupStyle" @tap.stop>
				<view class="popup-header">
					<view class="popup-title">
						<text class="station-name">{{ selectedStation.name }}</text>
						<text v-if="selectedStation.en" class="station-en">{{ selectedStation.en }}</text>
					</view>
					<view class="close-btn" role="button" aria-label="关闭站点信息" @tap="closePopup">
						<text class="close-glyph">×</text>
					</view>
				</view>
				<view class="popup-tags">
					<text class="tag" :class="{ 'is-transfer': selectedStation.transfer }">{{ selectedStation.transfer ? '换乘站' : '普通车站' }}</text>
					<text v-if="selectedStation.virtual" class="tag">虚拟换乘</text>
					<text v-if="selectedStation.closed" class="tag">暂缓开通</text>
					<text class="tag">{{ selectedStation.lines.length }} 条线路途经</text>
				</view>
				<view class="popup-lines">
					<view
						v-for="(line, index) in selectedStation.lines"
						:key="index"
						class="line-badge"
						:style="{ backgroundColor: line.color, color: line.textColor }"
					>
						<text class="line-badge-text">{{ line.name }}</text>
					</view>
				</view>
				<text class="popup-tip">点击地图空白处或右上角关闭；拖动与滚轮可继续浏览线网。</text>
			</view>
		</view>
	</view>
</template>

<script>
import subwayMapData from '@/static/subway-data/subway-map-data.json'
import LineMapEngine from '@/engine/line-map-engine.js'
import { pickTextColor } from '@/engine/line-map-scene.js'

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

export default {
	data() {
		return {
			loading: true,
			loadError: false,
			hintHidden: false,
			langMode: 'zh',
			zoomPct: 100,
			zoomBar: 0,
			selectedStation: null,
			popupX: 0,
			popupY: 0,
			winW: 375,
			winH: 667,
			headerBottom: 56
		}
	},

	computed: {
		metaText() {
			const lines = subwayMapData.lines || []
			const stations = subwayMapData.stations ? Object.keys(subwayMapData.stations).length : 0
			return `${lines.length} 条线路 · ${stations} 座车站`
		},
		langLabel() {
			return LANG_LABEL[this.langMode] || LANG_LABEL.zh
		},
		langAria() {
			return LANG_ARIA[this.langMode] || LANG_ARIA.zh
		},
		popupStyle() {
			const W = this.winW || 375
			const H = this.winH || 667
			const w = Math.min(300, W - 24)
			let left = this.popupX - w / 2
			left = Math.max(12, Math.min(left, W - w - 12))
			const est = 250
			let top = this.popupY + 22
			if (top + est > H - 16) top = this.popupY - est - 22
			top = Math.max(this.headerBottom + 10, Math.min(top, H - 160))
			return {
				left: left + 'px',
				top: top + 'px',
				width: w + 'px',
				maxHeight: Math.max(160, H - top - 16) + 'px'
			}
		}
	},

	watch: {
		langMode(next) {
			if (this._engine) this._engine.setLang(next)
		}
	},

	onLoad() {
		const sys = uni.getSystemInfoSync()
		this.winW = sys.windowWidth || 375
		this.winH = sys.windowHeight || 667
	},

	onReady() {
		this.$nextTick(() => this.initEngine())
	},

	onUnload() {
		this._teardownEngine()
	},

	created() {
		this._engine = null
		this._host = null
		this._lineColor = new Map()
		this._pickTimer = null
		this._initRaf = 0
		this._resizeObserver = null
		const lines = subwayMapData.lines || []
		for (let i = 0; i < lines.length; i++) this._lineColor.set(lines[i].name, lines[i].color)
	},

	mounted() {
		this.$nextTick(() => this.initEngine())
		if (typeof window !== 'undefined') {
			this._onResize = () => this.handleResize()
			window.addEventListener('resize', this._onResize)
		}
		this._hintTimer = setTimeout(() => { this.hintHidden = true }, 8000)
	},

	beforeUnmount() {
		if (typeof window !== 'undefined' && this._onResize) window.removeEventListener('resize', this._onResize)
		if (this._hintTimer) clearTimeout(this._hintTimer)
		if (this._pickTimer) clearTimeout(this._pickTimer)
		if (this._initRaf) cancelAnimationFrame(this._initRaf)
		this._teardownEngine()
	},

	methods: {
		initEngine(retry = 0) {
			if (this._engine) return
			const host = document.getElementById('mapHost') || (this.$el && this.$el.querySelector ? this.$el.querySelector('.map-host') : null)
			if (!host) {
				this.loading = false
				this.loadError = true
				return
			}
			const rect = host.getBoundingClientRect ? host.getBoundingClientRect() : null
			const w = (rect && rect.width) || 0
			const h = (rect && rect.height) || 0
			if ((!w || !h) && retry < 20) {
				this._initRaf = requestAnimationFrame(() => {
					this._initRaf = 0
					this.initEngine(retry + 1)
				})
				return
			}
			this.loadError = false
			try {
				this._createEngine(host, w || this.winW, h || Math.max(240, this.winH - 56))
			} catch (e) {
				console.error('[subway-map] init failed', e)
				this._teardownEngine()
				this.loadError = true
				this.loading = false
			}
		},

		_createEngine(host, w, h) {
			const canvas = document.createElement('canvas')
			canvas.className = 'map-canvas'
			canvas.setAttribute('role', 'img')
			canvas.setAttribute('aria-label', '北京地铁线路图，可拖动缩放并点选车站')
			host.appendChild(canvas)
			this._host = host
			const header = this.$el && this.$el.querySelector ? this.$el.querySelector('.map-header') : null
			if (header && header.getBoundingClientRect) {
				const r = header.getBoundingClientRect()
				if (r && r.bottom > 0) this.headerBottom = Math.round(r.bottom)
			}
			const engine = new LineMapEngine(canvas, {
				data: subwayMapData,
				palette: PALETTE,
				lang: this.langMode,
				onSelect: (name, x, y) => this.handleSelect(name, x, y),
				onView: (v) => {
					this.zoomPct = v.pct
					this.zoomBar = v.bar
				},
				onGesture: () => { this.hintHidden = true }
			})
			if (!engine.ctx) throw new Error('canvas 2d context unavailable')
			engine.bind(host)
			this._engine = engine
			if (typeof window !== 'undefined' && window.addEventListener) {
				host.addEventListener('pointerdown', () => { this.hintHidden = true }, { passive: true })
				host.addEventListener('wheel', () => { this.hintHidden = true }, { passive: true })
			}
			const dpr = (typeof window !== 'undefined' && window.devicePixelRatio) || 1
			engine.resize(w, h, dpr)
			engine.setView(HOME_VIEW.k, HOME_VIEW.x, HOME_VIEW.y, false)
			engine.setSelection({ selected: null, from: null, to: null }, false)
			engine.requestDraw(true)
			if (typeof ResizeObserver !== 'undefined') {
				this._resizeObserver = new ResizeObserver(() => this.handleResize())
				this._resizeObserver.observe(host)
			}
			this.loading = false
		},

		_teardownEngine() {
			if (this._resizeObserver) {
				this._resizeObserver.disconnect()
				this._resizeObserver = null
			}
			if (this._engine) {
				this._engine.destroy()
				this._engine = null
			}
			if (this._host && this._host.querySelector) {
				const old = this._host.querySelector('.map-canvas')
				if (old && old.parentNode) old.parentNode.removeChild(old)
			}
		},

		retryInit() {
			this._teardownEngine()
			this.loadError = false
			this.loading = true
			this.initEngine()
		},

		handleResize() {
			if (!this._engine || !this._host) return
			const rect = this._host.getBoundingClientRect ? this._host.getBoundingClientRect() : null
			if (!rect || !rect.width || !rect.height) return
			this.winW = window.innerWidth || this.winW
			this.winH = window.innerHeight || this.winH
			this._engine.resize(rect.width, rect.height, window.devicePixelRatio || 1)
		},

		cycleLang() {
			const idx = LANG_CYCLE.indexOf(this.langMode)
			this.langMode = LANG_CYCLE[(idx + 1) % LANG_CYCLE.length]
		},

		handleSelect(name, clientX, clientY) {
			if (!name) {
				this.closePopup()
				return
			}
			const meta = subwayMapData.stations && subwayMapData.stations[name]
			if (!meta) {
				this.closePopup()
				return
			}
			const lines = (meta.lines || []).map((lineName) => {
				const color = this._lineColor.get(lineName) || '#697084'
				return { name: lineName, color, textColor: pickTextColor(color) }
			})
			this.selectedStation = {
				name,
				en: meta.en || '',
				transfer: !!meta.transfer,
				virtual: !!meta.virtual,
				closed: !!meta.closed,
				lines
			}
			this.popupX = clientX
			this.popupY = clientY
			if (this._engine) this._engine.setSelection({ selected: name, from: null, to: null })
		},

		closePopup() {
			if (!this.selectedStation) return
			this.selectedStation = null
			if (this._engine) this._engine.setSelection({ selected: null, from: null, to: null })
		},

		zoomIn() {
			if (this._engine) this._engine.zoomBy(1.35)
		},

		zoomOut() {
			if (this._engine) this._engine.zoomBy(1 / 1.35)
		},

		resetView() {
			this.closePopup()
			this.hintHidden = true
			if (this._engine) this._engine.setView(HOME_VIEW.k, HOME_VIEW.x, HOME_VIEW.y, true)
		}
	}
}
</script>

<style>
.map-page {
	height: 100vh;
	height: 100dvh;
	display: flex;
	flex-direction: column;
	overflow: hidden;
	background: #f5f7fd;
	color: #141821;
	font-family: -apple-system, BlinkMacSystemFont, 'PingFang SC', 'HarmonyOS Sans SC', 'Microsoft YaHei', sans-serif;
}

.map-header {
	flex: none;
	display: flex;
	align-items: center;
	justify-content: space-between;
	gap: 16rpx;
	padding: calc(env(safe-area-inset-top, 0px) + 12rpx) 28rpx 12rpx;
	background: rgba(255, 255, 255, 0.84);
	border-bottom: 1px solid rgba(20, 24, 33, 0.1);
	box-sizing: border-box;
}
.map-title {
	display: flex;
	flex-direction: column;
	gap: 2rpx;
	min-width: 0;
}
.title-main {
	font-size: 32rpx;
	font-weight: 700;
	color: #141821;
}
.title-sub {
	font-size: 18rpx;
	letter-spacing: 0.08em;
	color: #697084;
}
.pill-btn {
	min-width: 120rpx;
	min-height: 88rpx;
	padding: 0 28rpx;
	display: flex;
	align-items: center;
	justify-content: center;
	box-sizing: border-box;
	border-radius: 999rpx;
	background: rgba(255, 255, 255, 0.76);
	border: 1px solid rgba(255, 255, 255, 0.82);
	box-shadow: 0 4rpx 20rpx rgba(20, 28, 64, 0.08);
}
.pill-text {
	font-size: 24rpx;
	font-weight: 700;
	color: #141821;
}
.map-stage {
	position: relative;
	flex: 1;
	min-height: 0;
	overflow: hidden;
}
.map-host {
	position: absolute;
	left: 0;
	top: 0;
	right: 0;
	bottom: 0;
	touch-action: none;
	user-select: none;
	-webkit-user-select: none;
	cursor: grab;
}
.map-canvas {
	display: block;
}
.hint {
	position: absolute;
	left: 50%;
	top: 20rpx;
	transform: translateX(-50%);
	z-index: 8;
	padding: 12rpx 24rpx;
	border-radius: 999rpx;
	background: rgba(255, 255, 255, 0.78);
	border: 1px solid rgba(255, 255, 255, 0.82);
	box-shadow: 0 6rpx 24rpx rgba(20, 28, 64, 0.1);
	font-size: 20rpx;
	color: #3c4354;
	white-space: nowrap;
	pointer-events: none;
	transition: opacity 0.35s ease;
}
.hint.is-hidden {
	opacity: 0;
}
.glass {
	background: rgba(255, 255, 255, 0.78);
	border: 1px solid rgba(255, 255, 255, 0.84);
	box-shadow: 0 16rpx 44rpx rgba(20, 28, 64, 0.14);
	backdrop-filter: blur(18px);
	-webkit-backdrop-filter: blur(18px);
}
.zoom-readout {
	position: absolute;
	left: 24rpx;
	bottom: calc(28rpx + env(safe-area-inset-bottom, 0px));
	z-index: 8;
	width: 184rpx;
	padding: 18rpx 22rpx;
	border-radius: 24rpx;
	display: flex;
	flex-direction: column;
	gap: 12rpx;
	box-sizing: border-box;
}
.zoom-pct {
	font-size: 26rpx;
	font-weight: 700;
	color: #141821;
}
.zoom-track {
	width: 100%;
	height: 6rpx;
	border-radius: 999rpx;
	background: rgba(20, 24, 33, 0.1);
	overflow: hidden;
}
.zoom-fill {
	height: 100%;
	border-radius: 999rpx;
	background: #1141e6;
}
.zoom-rail {
	position: absolute;
	right: 24rpx;
	bottom: calc(28rpx + env(safe-area-inset-bottom, 0px));
	z-index: 8;
	padding: 6rpx;
	border-radius: 28rpx;
	display: flex;
	flex-direction: column;
	align-items: center;
}
.rail-btn {
	width: 88rpx;
	height: 88rpx;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 22rpx;
}
.rail-btn:active {
	background: rgba(17, 65, 230, 0.1);
}
.rail-glyph {
	font-size: 40rpx;
	line-height: 1;
	color: #141821;
}
.rail-reset {
	font-size: 34rpx;
}
.rail-line {
	width: 48rpx;
	height: 1px;
	background: rgba(20, 24, 33, 0.1);
}
.loading-mask {
	position: absolute;
	left: 0;
	top: 0;
	right: 0;
	bottom: 0;
	z-index: 12;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	gap: 18rpx;
	background: rgba(245, 247, 253, 0.92);
}
.spinner {
	width: 56rpx;
	height: 56rpx;
	border-radius: 50%;
	border: 4rpx solid rgba(20, 24, 33, 0.12);
	border-top-color: #1141e6;
	animation: sm-spin 0.9s linear infinite;
}
.loading-text {
	font-size: 26rpx;
	color: #3c4354;
}
.retry-btn {
	min-height: 88rpx;
	padding: 0 44rpx;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 999rpx;
	background: #1141e6;
}
.retry-text {
	font-size: 26rpx;
	font-weight: 700;
	color: #ffffff;
}
@keyframes sm-spin {
	to { transform: rotate(360deg); }
}
.station-popup {
	position: fixed;
	z-index: 20;
	padding: 28rpx;
	border-radius: 32rpx;
	box-sizing: border-box;
	overflow-y: auto;
}
.popup-header {
	display: flex;
	align-items: flex-start;
	justify-content: space-between;
	gap: 16rpx;
}
.popup-title {
	flex: 1;
	min-width: 0;
	display: flex;
	flex-direction: column;
	gap: 4rpx;
}
.station-name {
	font-size: 36rpx;
	font-weight: 700;
	color: #141821;
}
.station-en {
	font-size: 22rpx;
	color: #697084;
}
.close-btn {
	width: 88rpx;
	height: 88rpx;
	margin: -20rpx -20rpx -20rpx 0;
	display: flex;
	align-items: center;
	justify-content: center;
	border-radius: 50%;
	color: #697084;
	flex: none;
}
.close-btn:active {
	background: rgba(20, 24, 33, 0.06);
}
.close-glyph {
	font-size: 44rpx;
	line-height: 1;
}
.popup-tags {
	display: flex;
	flex-wrap: wrap;
	gap: 10rpx;
	margin-top: 16rpx;
}
.tag {
	padding: 6rpx 16rpx;
	border-radius: 999rpx;
	background: rgba(20, 24, 33, 0.06);
	color: #3c4354;
	font-size: 20rpx;
	font-weight: 600;
}
.tag.is-transfer {
	background: rgba(17, 65, 230, 0.1);
	color: #1141e6;
}
.popup-lines {
	display: flex;
	flex-wrap: wrap;
	gap: 14rpx;
	margin-top: 20rpx;
}
.line-badge {
	min-height: 64rpx;
	padding: 0 22rpx;
	border-radius: 18rpx;
	display: flex;
	align-items: center;
	justify-content: center;
}
.line-badge-text {
	font-size: 26rpx;
	font-weight: 700;
}
.popup-tip {
	display: block;
	margin-top: 20rpx;
	padding-top: 16rpx;
	border-top: 1px solid rgba(20, 24, 33, 0.1);
	font-size: 20rpx;
	line-height: 1.5;
	color: #697084;
}
</style>
