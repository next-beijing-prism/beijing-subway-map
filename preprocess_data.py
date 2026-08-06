#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
北京地铁数据预处理脚本
从 GitHub 拉取 JSON5 数据，转换为标准 JSON 格式供 uniapp 使用
"""

import json
import json5
import requests
import os

BASE_URL = "https://raw.githubusercontent.com/Mick235711/Beijing-Subway-Tools/main/data/beijing"

# 所有线路文件列表
LINE_FILES = [
    "line1.json5",
    "line2.json5",
    "line3.json5",
    "line4.json5",
    "line5.json5",
    "line6.json5",
    "line7.json5",
    "line8.json5",
    "line9.json5",
    "line10.json5",
    "line11.json5",
    "line12.json5",
    "line13.json5",
    "line14.json5",
    "line15.json5",
    "line16.json5",
    "line17.json5",
    "line18.json5",
    "line19.json5",
    "changping-line.json5",
    "fangshan-line.json5",
    "yizhuang-line.json5",
    "yanfang-line.json5",
    "xijiao-line.json5",
    "line-s1.json5",
    "capital-airport-express.json5",
    "daxing-airport-express.json5",
    "yizhuang-t1-line.json5",
]


import urllib3
urllib3.disable_warnings(urllib3.exceptions.InsecureRequestWarning)


def fetch_json5(url):
    """从 URL 获取 JSON5 数据并解析"""
    try:
        response = requests.get(url, timeout=30, verify=False)
        response.raise_for_status()
        return json5.loads(response.text)
    except Exception as e:
        print(f"获取失败 {url}: {e}")
        return None


def main():
    output_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), "subway-data")
    os.makedirs(output_dir, exist_ok=True)

    # 1. 获取坐标数据
    print("正在获取坐标数据...")
    coords_data = fetch_json5(f"{BASE_URL}/maps/official.json5")
    if coords_data:
        with open(os.path.join(output_dir, "coordinates.json"), "w", encoding="utf-8") as f:
            json.dump(coords_data, f, ensure_ascii=False, indent=2)
        print(f"坐标数据已保存，共 {len(coords_data.get('coordinates', {}))} 个站点")

    # 2. 获取所有线路数据
    print("\n正在获取线路数据...")
    lines = []
    for line_file in LINE_FILES:
        print(f"  获取 {line_file}...")
        line_data = fetch_json5(f"{BASE_URL}/{line_file}")
        if line_data:
            simplified = {
                "name": line_data.get("name", ""),
                "color": line_data.get("color", "#999999"),
                "stations": [s["name"] for s in line_data.get("stations", [])],
                "loop": line_data.get("loop", False),
            }
            lines.append(simplified)
            print(f"    - {simplified['name']}: {len(simplified['stations'])} 站, 颜色 {simplified['color']}")

    with open(os.path.join(output_dir, "lines.json"), "w", encoding="utf-8") as f:
        json.dump(lines, f, ensure_ascii=False, indent=2)
    print(f"\n线路数据已保存，共 {len(lines)} 条线路")

    # 3. 生成整合的绘制数据
    print("\n正在生成绘制数据...")
    coordinates = coords_data.get("coordinates", {}) if coords_data else {}

    # 构建站点坐标查找表
    station_coords = {}
    for name, coord in coordinates.items():
        if "path_coords" in coord:
            pc = coord["path_coords"]
            station_coords[name] = {"x": pc["x"], "y": pc["y"], "r": pc.get("r", 22)}
        else:
            station_coords[name] = {"x": coord["x"], "y": coord["y"], "r": coord.get("r", 22)}

    # 构建线路绘制路径
    line_paths = []
    for line in lines:
        points = []
        for station_name in line["stations"]:
            coord = None
            if station_name in station_coords:
                coord = station_coords[station_name]
            else:
                base_name = station_name.split("(")[0]
                for key in station_coords:
                    if key.startswith(base_name):
                        coord = station_coords[key]
                        break
            if coord:
                points.append({
                    "name": station_name,
                    "x": coord["x"],
                    "y": coord["y"],
                    "r": coord.get("r", 22)
                })

        line_paths.append({
            "name": line["name"],
            "color": line["color"],
            "points": points,
            "loop": line["loop"]
        })

    # 找出换乘站
    station_line_map = {}
    for line in line_paths:
        for point in line["points"]:
            base_name = point["name"].split("(")[0]
            if base_name not in station_line_map:
                station_line_map[base_name] = []
            if line["name"] not in station_line_map[base_name]:
                station_line_map[base_name].append(line["name"])

    transfer_stations_set = {name for name, lines_list in station_line_map.items() if len(lines_list) >= 2}
    print(f"换乘站数量: {len(transfer_stations_set)}")

    # 计算坐标边界
    all_x = []
    all_y = []
    for coord in station_coords.values():
        all_x.append(coord["x"])
        all_y.append(coord["y"])

    bounds = {
        "minX": min(all_x) if all_x else 0,
        "maxX": max(all_x) if all_x else 0,
        "minY": min(all_y) if all_y else 0,
        "maxY": max(all_y) if all_y else 0,
    }
    bounds["width"] = bounds["maxX"] - bounds["minX"]
    bounds["height"] = bounds["maxY"] - bounds["minY"]

    # 保存绘制数据
    draw_data = {
        "lines": line_paths,
        "stationCoords": station_coords,
        "transferStations": list(transfer_stations_set),
        "stationLineMap": station_line_map,
        "bounds": bounds,
        "radius": coords_data.get("radius", 22) if coords_data else 22,
        "transferRadius": coords_data.get("transfer_radius", 36) if coords_data else 36,
    }

    with open(os.path.join(output_dir, "subway-map-data.json"), "w", encoding="utf-8") as f:
        json.dump(draw_data, f, ensure_ascii=False, indent=2)

    print(f"\n绘制数据已生成:")
    print(f"  线路数: {len(line_paths)}")
    print(f"  站点数: {len(station_coords)}")
    print(f"  换乘站数: {len(transfer_stations_set)}")
    print(f"  地图范围: {bounds['width']} x {bounds['height']}")
    print(f"\n数据文件保存在: {output_dir}")


if __name__ == "__main__":
    main()
