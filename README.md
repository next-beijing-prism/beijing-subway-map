# 北京地铁线路图

基于 Canvas 2D 的北京地铁交互式线路图，包含 2026 年最新线网数据（29 条线路、443 座车站，22 号线按新线路图重排）。

在线演示：<https://next-beijing-prism.github.io/beijing-subway-map/>

## 功能特性

- Canvas 自绘全部线路、普通站、换乘站与虚拟换乘圆标；图层顺序与官方线路图一致
- 单指拖拽、双指捏合缩放，桌面端支持鼠标拖拽与滚轮缩放；缩放约束在线网包围盒内
- 缩放范围自适应线网全图到 4×，支持一键复位与初始核心区视图
- 站名分级显示，自动避让碰撞；中 / 中英 / EN 三种站名语言循环切换
- 点击车站弹出玻璃信息卡，展示中英文站名、车站类型、途经线路徽章
- 独立 H5 演示页零构建、零依赖，直接托管在 GitHub Pages

## 技术栈

- Canvas 2D + Path2D（场景预处理与逐帧绘制分离）
- 原生 JavaScript ES Module 引擎，可独立嵌入任意 Web 页面
- uni-app + Vue 3 页面示例（H5 / App WebView）

## 目录结构

| 路径 | 说明 |
| ---- | ---- |
| `index.html` | 独立 H5 演示页面，直接访问即可查看线路图 |
| `demo/demo.css`、`demo/demo.js` | 演示页样式与交互逻辑 |
| `engine/line-map-engine.js` | 线路图交互引擎：手势、缩放平移、命中检测、动画与重绘调度 |
| `engine/line-map-scene.js` | 场景几何预处理与 Canvas 绘制（线路、站名、圆标、标签避让） |
| `engine/motion.js` | 动效偏好与数值工具 |
| `static/subway-data/subway-map-data.json` | 应用运行时加载的最新地图数据 |
| `subway-data/subway-map-data.json` | 同上，数据目录副本 |
| `pages/subway-map/subway-map.vue` | uni-app（Vue 3）页面示例，使用同一套引擎与数据 |
| `App.vue`、`main.js`、`manifest.json`、`pages.json` | uni-app 工程入口与页面配置 |

## 本地预览

独立 H5 演示需要通过 HTTP 服务访问（`fetch` 读取 JSON，不能直接双击打开）：

```powershell
python -m http.server 8000
```

浏览器访问 <http://localhost:8000/> 即可查看。也可以任意静态服务器托管仓库根目录。

## 嵌入到自己的页面

```js
import LineMapEngine from './engine/line-map-engine.js'
import { pickTextColor } from './engine/line-map-scene.js'

const data = await fetch('./static/subway-data/subway-map-data.json').then((r) => r.json())
const canvas = document.createElement('canvas')
host.appendChild(canvas)

const engine = new LineMapEngine(canvas, {
  data,
  lang: 'zh',
  onSelect: (name, clientX, clientY) => {
    // name 为站名；为空表示点击了空白处
  },
  onView: ({ pct, bar }) => {
    // 缩放百分比与进度条
  }
})
engine.bind(host)
engine.resize(host.clientWidth, host.clientHeight, window.devicePixelRatio || 1)
engine.setView(1, 950, 600, false) // 初始核心区视图
engine.setSelection({ selected: null, from: null, to: null })
engine.requestDraw(true)
```

常用实例方法：`setLang('zh' | 'both' | 'en')`、`setPalette({ paper, ink, subInk, muted, accent, accent2, halo })`、`zoomBy(factor)`、`setView(k, cx, cy, animate)`、`setSelection({ selected, from, to })`、`resize(w, h, dpr)`、`destroy()`。

## 数据说明

`subway-map-data.json` 顶层字段：

- `version`、`source`：数据版本与来源说明
- `coordinate`、`radius`、`transferRadius`、`bounds`：坐标系、站点半径与线网包围盒
- `lines`：线路数组，包含 `name`、`fullName`、`en`、`color`、`loop`、`points`、`nodes`、`badges`
- `stations`：按站名索引的站点信息（`name`、`en`、`x`、`y`、`lines`、`transfer`、`virtual`、`closed`、`label`、`labelEn`）
- `stationCoords`、`stationLineMap`、`transferStations`：兼容旧版渲染器与数据消费方而保留的派生索引

数据由项目内构建脚本生成：线路走向与站点坐标参考官方线路图，22 号线按 2026 年线路图重新排布，并同步「通州北关 → 运河商务区」「城市副中心 → 北运河东」站名。

## uni-app 工程

使用 HBuilderX 打开仓库根目录，运行到浏览器即可查看 `pages/subway-map/subway-map` 页面；页面通过 `@/engine/line-map-engine.js` 加载同一套引擎。

## 许可协议

- **源代码**（`engine/`、`demo/`、`pages/`、`scripts/`、`index.html` 等）：[Mozilla Public License 2.0](./LICENSE)（MPL-2.0）。
- **地图数据**（`static/subway-data/`、`subway-data/`）：[Creative Commons Attribution-ShareAlike 4.0 International](./LICENSE-DATA)（CC BY-SA 4.0）。
- 使用、修改或分发时请保留本仓库及上游来源的致谢；地图数据的衍生作品需以相同协议共享。
- `static/data/china-emu-beijing.json` 为公开页面数据快照，仅用于数据核对，相关权利归原来源所有。

## 致谢

- 线路图绘制语言与几何组织参考 [BoyInTheSun/beijing-subway-routemap](https://github.com/BoyInTheSun/beijing-subway-routemap)（MPL-2.0 / CC BY-SA 4.0）；本仓库仅包含线路图 Canvas 引擎与地图数据，不包含动态运行图的时刻表及静态资源。
- 历史数据管线曾参考 [Mick235711/Beijing-Subway-Tools](https://github.com/Mick235711/Beijing-Subway-Tools)，相关旧版脚本与中间文件已由当前引擎与数据替代。
