# 北京地铁线路图

## 预计下次更新 2026.12.31 (UTC +08:00)

基于 uni-app（Vue 3）的北京地铁线路图应用，地图使用 Canvas 绘制，支持 H5、微信小程序与 App 多端运行。线路与站点数据由 Python 预处理脚本从公开地铁数据源抓取生成，运行时直接读取 JSON 数据渲染。

## 功能特性

- Canvas 绘制全部地铁线路、站点与换乘站，深色主题
- 单指拖拽、双指捏合缩放，缩放范围 0.3x 至 5x，支持一键复位
- 站名分级显示与防重叠布局，全图只显示换乘站与线路端点，放大后逐步展示全部站点
- 点击站点弹出信息卡片，显示途经线路及对应颜色
- H5 版本额外支持鼠标拖拽、滚轮缩放与线路图例

## 技术栈

- uni-app + Vue 3
- Canvas 2D 绘图
- Python（数据预处理）

## 目录结构

| 路径 | 说明 |
| ---- | ---- |
| pages/subway-map/subway-map.vue | 地铁图主页面，包含 Canvas 绘制与全部交互逻辑 |
| static/subway-data/subway-map-data.json | 应用运行时加载的地图数据 |
| subway-data/ | 预处理生成的中间数据文件（坐标、线路、绘制数据） |
| preprocess_data.py | 数据预处理脚本 |
| index.html | 独立 H5 版本，单文件可直接部署，无需编译 |

## 快速开始

### 独立 H5 版本

index.html 通过 fetch 加载 static/subway-data/subway-map-data.json，直接双击打开会因跨域限制失败，需要启动本地 HTTP 服务器：

```powershell
python -m http.server 8000
```

浏览器访问 http://localhost:8000 即可查看。

### uni-app 工程

使用 HBuilderX 打开项目根目录，选择"运行到浏览器"或对应平台（H5 / 微信小程序 / App）。

## 更新地铁数据

数据来源为 [Mick235711/Beijing-Subway-Tools](https://github.com/Mick235711/Beijing-Subway-Tools) 的 JSON5 数据。运行 preprocess_data.py 会拉取最新线路数据，生成 coordinates.json、lines.json 与整合后的 subway-map-data.json，并输出到 subway-data 目录；再将生成结果复制到 static/subway-data 供应用加载。

```powershell
python preprocess_data.py
```

脚本依赖 json5、requests、urllib3，运行前请先安装：

```powershell
pip install json5 requests urllib3
```
