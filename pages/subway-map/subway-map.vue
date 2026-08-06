<template>
	<view class="subway-map-container">
		<!-- 地铁图 Canvas -->
		<canvas
			canvas-id="subwayMap"
			id="subwayMap"
			class="subway-canvas"
			:style="{ width: canvasWidth + 'px', height: canvasHeight + 'px' }"
			@touchstart="onTouchStart"
			@touchmove="onTouchMove"
			@touchend="onTouchEnd"
			@tap="onTap"
			bindlongpress="onLongPress"
		></canvas>

		<!-- 缩放控制按钮 -->
		<view class="zoom-controls">
			<view class="zoom-btn" @tap="zoomIn">
				<text class="zoom-icon">+</text>
			</view>
			<view class="zoom-btn" @tap="zoomOut">
				<text class="zoom-icon">−</text>
			</view>
			<view class="zoom-btn" @tap="resetView">
				<text class="zoom-icon">⟲</text>
			</view>
		</view>

		<!-- 站点信息弹窗 -->
		<view v-if="selectedStation" class="station-popup" :style="popupStyle">
			<view class="popup-header">
				<text class="station-name">{{ selectedStation.name }}</text>
				<view class="close-btn" @tap="closePopup">
					<text class="close-icon">×</text>
				</view>
			</view>
			<view class="popup-lines">
				<view
					v-for="(line, index) in selectedStation.lines"
					:key="index"
					class="line-badge"
					:style="{ backgroundColor: line.color }"
				>
					<text class="line-badge-text">{{ line.name }}</text>
				</view>
			</view>
		</view>

		<!-- 加载提示 -->
		<view v-if="loading" class="loading-container">
			<view class="loading-spinner"></view>
			<text class="loading-text">加载中...</text>
		</view>
	</view>
</template>

<script>
import subwayMapData from '@/static/subway-data/subway-map-data.json'

export default {
	data() {
		return {
			// Canvas 尺寸
			canvasWidth: 0,
			canvasHeight: 0,
			// 视图变换
			scale: 1,
			offsetX: 0,
			offsetY: 0,
			minScale: 0.3,
			maxScale: 5,
			// 触摸状态
			isDragging: false,
			lastTouchX: 0,
			lastTouchY: 0,
			lastPinchDist: 0,
			touchStartDist: 0,
			isPinching: false,
			// 数据
			mapData: null,
			loading: true,
			// 选中站点
			selectedStation: null,
			popupX: 0,
			popupY: 0,
			// 绘制参数
			lineWidth: 6,
			stationRadius: 3,
			transferStationRadius: 5,
			labelFontSize: 11,
		}
	},

	onLoad() {
		this.initMapData()
		this.initCanvasSize()
	},

	onReady() {
		this.$nextTick(() => {
			this.initView()
			this.drawMap()
		})
	},

	methods: {
		// 初始化地图数据
		initMapData() {
			this.mapData = subwayMapData
			this.loading = false
		},

		// 初始化 Canvas 尺寸
		initCanvasSize() {
			const sysInfo = uni.getSystemInfoSync()
			this.canvasWidth = sysInfo.windowWidth
			this.canvasHeight = sysInfo.windowHeight
		},

		// 初始化视图（居中显示整个地图）
		initView() {
			if (!this.mapData || !this.mapData.bounds) return

			const bounds = this.mapData.bounds
			const mapWidth = bounds.width
			const mapHeight = bounds.height

			// 计算缩放比例，使地图适配屏幕（留边距）
			const padding = 40
			const scaleX = (this.canvasWidth - padding * 2) / mapWidth
			const scaleY = (this.canvasHeight - padding * 2) / mapHeight
			this.scale = Math.min(scaleX, scaleY) * 0.9

			// 计算偏移使地图居中
			const scaledWidth = mapWidth * this.scale
			const scaledHeight = mapHeight * this.scale
			this.offsetX = (this.canvasWidth - scaledWidth) / 2 - bounds.minX * this.scale
			this.offsetY = (this.canvasHeight - scaledHeight) / 2 - bounds.minY * this.scale
		},

		// 绘制地图
		drawMap() {
			if (!this.mapData || !this.mapData.lines) return

			const ctx = uni.createCanvasContext('subwayMap', this)

			// 清空画布
			ctx.setFillStyle('#0f1115')
			ctx.fillRect(0, 0, this.canvasWidth, this.canvasHeight)

			ctx.save()
			ctx.translate(this.offsetX, this.offsetY)
			ctx.scale(this.scale, this.scale)

			// 1. 绘制所有线路
			this.drawLines(ctx)

			// 2. 绘制站点
			this.drawStations(ctx)

			// 3. 绘制全部站点名称
			this.drawStationLabels(ctx)

			ctx.restore()

			ctx.draw()
		},

		// 绘制线路
		drawLines(ctx) {
			const lines = this.mapData.lines

			for (const line of lines) {
				if (!line.points || line.points.length < 2) continue

				ctx.beginPath()
				ctx.setStrokeStyle(line.color)
				ctx.setLineWidth(this.lineWidth / this.scale)
				ctx.setLineCap('round')
				ctx.setLineJoin('round')

				const points = line.points
				ctx.moveTo(points[0].x, points[0].y)

				for (let i = 1; i < points.length; i++) {
					ctx.lineTo(points[i].x, points[i].y)
				}

				// 如果是环线，闭合
				if (line.loop && points.length > 2) {
					ctx.closePath()
				}

				ctx.stroke()
			}
		},

		// 绘制站点
		drawStations(ctx) {
			const stationCoords = this.mapData.stationCoords
			const transferStations = new Set(this.mapData.transferStations)

			for (const [name, coord] of Object.entries(stationCoords)) {
				const baseName = name.split('(')[0]
				const isTransfer = transferStations.has(baseName)
				const radius = isTransfer
					? this.transferStationRadius / this.scale
					: this.stationRadius / this.scale

				// 绘制站点外圈（深色背景）
				ctx.beginPath()
				ctx.arc(coord.x, coord.y, radius + 1 / this.scale, 0, Math.PI * 2)
				ctx.setFillStyle('#0f1115')
				ctx.fill()

				// 绘制站点内圈
				ctx.beginPath()
				ctx.arc(coord.x, coord.y, radius, 0, Math.PI * 2)

				if (isTransfer) {
					// 换乘站：白色填充
					ctx.setFillStyle('#ffffff')
				} else {
					// 普通站：获取线路颜色
					const lines = this.mapData.stationLineMap[baseName]
					if (lines && lines.length > 0) {
						const lineData = this.mapData.lines.find(l => l.name === lines[0])
						ctx.setFillStyle(lineData ? lineData.color : '#ffffff')
					} else {
						ctx.setFillStyle('#ffffff')
					}
				}
				ctx.fill()

				// 换乘站添加边框
				if (isTransfer) {
					ctx.beginPath()
					ctx.arc(coord.x, coord.y, radius, 0, Math.PI * 2)
					ctx.setLineWidth(1.5 / this.scale)
					ctx.setStrokeStyle('#ffffff')
					ctx.stroke()
				}
			}
		},

		// 绘制站点名称（分级显示 + 防重叠，文字在站点上方）
		drawStationLabels(ctx) {
			const stationCoords = this.mapData.stationCoords
			const transferStations = new Set(this.mapData.transferStations)

			// 地图坐标系下的字号与站点半径（屏幕大小恒定）
			const fontSize = this.labelFontSize / this.scale
			const stationR = this.stationRadius / this.scale
			const transferR = this.transferStationRadius / this.scale
			const gap = 2 / this.scale

			// 重要站点：换乘站 + 各线路端点站
			const importantStations = new Set()
			for (const s of transferStations) importantStations.add(s)
			for (const line of this.mapData.lines) {
				if (line.points && line.points.length > 0) {
					importantStations.add(line.points[0].name.split('(')[0])
					importantStations.add(line.points[line.points.length - 1].name.split('(')[0])
				}
			}

			ctx.setFontSize(fontSize)
			ctx.setFillStyle('#c8cdd6')
			ctx.setTextAlign('center')
			ctx.setTextBaseline('bottom')

			// 去重（同名站点如"木樨地(1号线)/(16号线)"只绘制一次），并按优先级排序
			const entries = []
			const seen = new Set()
			for (const [name, coord] of Object.entries(stationCoords)) {
				const baseName = name.split('(')[0]
				if (seen.has(baseName)) continue
				seen.add(baseName)
				const isImportant = importantStations.has(baseName)
				entries.push({
					name: baseName,
					coord,
					priority: isImportant ? 0 : 1,
					isImportant
				})
			}
			entries.sort((a, b) => a.priority - b.priority)

			// 已占用的矩形区域（地图坐标系，与绘制变换一致）
			const usedRects = []
			// 放大到较高级别时强制绘制全部站点文字（不做防重叠跳过）
			const drawAll = this.scale >= 1.2

			for (const item of entries) {
				// 缩放分级：全图时只显示重要站，放大后逐步显示全部
				if (!drawAll && this.scale < 0.5 && !item.isImportant) continue

				const sx = item.coord.x
				const sy = item.coord.y
				const sr = item.isImportant ? transferR : stationR

				// 文字尺寸估算（中文全角字符宽度≈字号）
				const textWidth = item.name.length * fontSize
				const textHeight = fontSize
				const halfW = textWidth / 2

				// 候选位置：优先上方，其次下方
				const candidates = [
					{
						rect: {
							left: sx - halfW, right: sx + halfW,
							top: sy - sr - gap - textHeight, bottom: sy - sr - gap
						},
						y: sy - sr - gap
					},
					{
						rect: {
							left: sx - halfW, right: sx + halfW,
							top: sy + sr + gap, bottom: sy + sr + gap + textHeight
						},
						y: sy + sr + gap + textHeight
					}
				]

				// 放大到全部显示级别时直接绘制，不做防重叠跳过
				if (drawAll) {
					ctx.fillText(item.name, sx, candidates[0].y)
					continue
				}

				// 防重叠检测：找到第一个不重叠的候选位置
				let placed = false
				for (const cand of candidates) {
					let overlapped = false
					for (const used of usedRects) {
						if (cand.rect.left < used.right && cand.rect.right > used.left &&
							cand.rect.top < used.bottom && cand.rect.bottom > used.top) {
							overlapped = true
							break
						}
					}
					if (!overlapped) {
						usedRects.push(cand.rect)
						// 绘制文字
						ctx.fillText(item.name, sx, cand.y)
						placed = true
						break
					}
				}
				if (!placed) continue
			}
		},

		// 触摸开始
		onTouchStart(e) {
			const touches = e.touches

			if (touches.length === 1) {
				// 单指 - 拖拽
				this.isDragging = true
				this.isPinching = false
				this.lastTouchX = touches[0].x
				this.lastTouchY = touches[0].y
			} else if (touches.length === 2) {
				// 双指 - 缩放
				this.isPinching = true
				this.isDragging = false
				this.lastPinchDist = this.getPinchDistance(touches)
				this.touchStartDist = this.lastPinchDist
			}
		},

		// 触摸移动
		onTouchMove(e) {
			const touches = e.touches

			if (this.isPinching && touches.length === 2) {
				// 双指缩放
				const currentDist = this.getPinchDistance(touches)
				const deltaScale = currentDist / this.lastPinchDist

				// 以双指中心点为缩放中心
				const centerX = (touches[0].x + touches[1].x) / 2
				const centerY = (touches[0].y + touches[1].y) / 2

				this.zoomAt(centerX, centerY, deltaScale)
				this.lastPinchDist = currentDist
			} else if (this.isDragging && touches.length === 1) {
				// 单指拖拽
				const deltaX = touches[0].x - this.lastTouchX
				const deltaY = touches[0].y - this.lastTouchY

				this.offsetX += deltaX
				this.offsetY += deltaY

				this.lastTouchX = touches[0].x
				this.lastTouchY = touches[0].y

				this.drawMap()
			}
		},

		// 触摸结束
		onTouchEnd(e) {
			if (e.touches.length === 0) {
				this.isDragging = false
				this.isPinching = false
			} else if (e.touches.length === 1) {
				this.isPinching = false
				this.isDragging = true
				this.lastTouchX = e.touches[0].x
				this.lastTouchY = e.touches[0].y
			}
		},

		// 计算双指距离
		getPinchDistance(touches) {
			const dx = touches[0].x - touches[1].x
			const dy = touches[0].y - touches[1].y
			return Math.sqrt(dx * dx + dy * dy)
		},

		// 以指定点为中心缩放
		zoomAt(centerX, centerY, deltaScale) {
			const newScale = this.scale * deltaScale

			if (newScale < this.minScale || newScale > this.maxScale) {
				return
			}

			// 计算缩放中心在地图坐标中的位置
			const mapX = (centerX - this.offsetX) / this.scale
			const mapY = (centerY - this.offsetY) / this.scale

			this.scale = newScale

			// 调整偏移使缩放中心保持在屏幕同一位置
			this.offsetX = centerX - mapX * this.scale
			this.offsetY = centerY - mapY * this.scale

			this.drawMap()
		},

		// 放大
		zoomIn() {
			const centerX = this.canvasWidth / 2
			const centerY = this.canvasHeight / 2
			this.zoomAt(centerX, centerY, 1.3)
		},

		// 缩小
		zoomOut() {
			const centerX = this.canvasWidth / 2
			const centerY = this.canvasHeight / 2
			this.zoomAt(centerX, centerY, 1 / 1.3)
		},

		// 重置视图
		resetView() {
			this.selectedStation = null
			this.initView()
			this.drawMap()
		},

		// 点击事件
		onTap(e) {
			const x = e.detail.x
			const y = e.detail.y

			// 转换为地图坐标
			const mapX = (x - this.offsetX) / this.scale
			const mapY = (y - this.offsetY) / this.scale

			// 查找点击的站点
			const stationCoords = this.mapData.stationCoords
			const clickRadius = 20 / this.scale // 点击容差

			let closestStation = null
			let closestDist = Infinity

			for (const [name, coord] of Object.entries(stationCoords)) {
				const dx = mapX - coord.x
				const dy = mapY - coord.y
				const dist = Math.sqrt(dx * dx + dy * dy)

				if (dist < clickRadius && dist < closestDist) {
					closestDist = dist
					closestStation = { name, coord }
				}
			}

			if (closestStation) {
				this.showStationPopup(closestStation.name, closestStation.coord, x, y)
			} else {
				this.selectedStation = null
			}
		},

		// 显示站点弹窗
		showStationPopup(stationName, coord, screenX, screenY) {
			const baseName = stationName.split('(')[0]
			const lineNames = this.mapData.stationLineMap[baseName] || []

			const lines = lineNames.map(name => {
				const lineData = this.mapData.lines.find(l => l.name === name)
				return {
					name,
					color: lineData ? lineData.color : '#999999'
				}
			})

			this.selectedStation = {
				name: baseName,
				lines
			}

			// 计算弹窗位置
			this.popupX = screenX
			this.popupY = screenY
		},

		// 关闭弹窗
		closePopup() {
			this.selectedStation = null
		},

		// 长按事件
		onLongPress(e) {
			// 可以添加长按功能
		},
	},

	computed: {
		popupStyle() {
			// 调整弹窗位置，避免超出屏幕
			let left = this.popupX + 10
			let top = this.popupY - 60

			// 右侧超出则左移
			if (left > this.canvasWidth - 200) {
				left = this.canvasWidth - 210
			}
			// 顶部超出则下移
			if (top < 10) {
				top = this.popupY + 20
			}

			return {
				left: left + 'px',
				top: top + 'px'
			}
		}
	}
}
</script>

<style lang="scss" scoped>
.subway-map-container {
	position: relative;
	width: 100%;
	height: 100vh;
	background-color: #0f1115;
	overflow: hidden;
}

.subway-canvas {
	display: block;
	touch-action: none;
}

/* 缩放控制按钮 */
.zoom-controls {
	position: fixed;
	right: 16px;
	bottom: 100px;
	display: flex;
	flex-direction: column;
	gap: 8px;
	z-index: 100;
}

.zoom-btn {
	width: 44px;
	height: 44px;
	background-color: rgba(42, 47, 55, 0.9);
	border-radius: 22px;
	display: flex;
	align-items: center;
	justify-content: center;
	box-shadow: 0 2px 8px rgba(0, 0, 0, 0.3);

	&:active {
		background-color: rgba(60, 67, 75, 0.9);
		transform: scale(0.95);
	}
}

.zoom-icon {
	font-size: 24px;
	color: #f2f3f5;
	font-weight: 300;
	line-height: 1;
}

/* 站点信息弹窗 */
.station-popup {
	position: fixed;
	min-width: 180px;
	max-width: 240px;
	background-color: rgba(30, 33, 40, 0.95);
	border-radius: 12px;
	padding: 12px 14px;
	box-shadow: 0 4px 20px rgba(0, 0, 0, 0.4);
	z-index: 200;
	border: 1px solid #2a2f37;
}

.popup-header {
	display: flex;
	align-items: center;
	justify-content: space-between;
	margin-bottom: 10px;
}

.station-name {
	font-size: 16px;
	font-weight: 600;
	color: #f2f3f5;
}

.close-btn {
	width: 24px;
	height: 24px;
	display: flex;
	align-items: center;
	justify-content: center;
}

.close-icon {
	font-size: 20px;
	color: #6b7280;
	line-height: 1;
}

.popup-lines {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.line-badge {
	padding: 4px 10px;
	border-radius: 12px;
}

.line-badge-text {
	font-size: 12px;
	color: #ffffff;
	font-weight: 500;
}

/* 加载提示 */
.loading-container {
	position: fixed;
	top: 0;
	left: 0;
	right: 0;
	bottom: 0;
	display: flex;
	flex-direction: column;
	align-items: center;
	justify-content: center;
	background-color: #0f1115;
	z-index: 300;
}

.loading-spinner {
	width: 40px;
	height: 40px;
	border: 3px solid #2a2f37;
	border-top-color: #3C99BD;
	border-radius: 50%;
	animation: spin 0.8s linear infinite;
}

.loading-text {
	margin-top: 16px;
	font-size: 14px;
	color: #6b7280;
}

@keyframes spin {
	to {
		transform: rotate(360deg);
	}
}
</style>
