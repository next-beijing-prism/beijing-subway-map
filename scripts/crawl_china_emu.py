#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""抓取 china-emu.cn 北京城市轨道线路信息，生成移动端线路信息页使用的本地 JSON。"""

import html
import json
import os
import re
import sys
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CITY_URL = 'https://www.china-emu.cn/UrbanRails/City/Beijing/'
BASE_URL = 'https://www.china-emu.cn'
HEADERS = {'User-Agent': 'Mozilla/5.0 (compatible; NextBeijing/1.0)'}
CACHE_DIR = os.environ.get('CHINA_EMU_CACHE')
OUTPUT = os.path.join(ROOT, 'static', 'data', 'china-emu-beijing.json')
LOCAL_MAP_DATA = os.path.join(ROOT, 'static', 'subway-data', 'subway-map-data.json')

# 源站线路编号 -> 本地线路地图中的线路名（用于复用本地配色与站点英文名）
LOCAL_LINE_BY_ID = {
    '110001': '1号线',
    '110002': '2号线',
    '110003': '3号线',
    '110004': '4号线',
    '110005': '5号线',
    '110006': '6号线',
    '110007': '7号线',
    '110008': '8号线',
    '110009': '9号线',
    '110010': '10号线',
    '110011': '11号线',
    '110012': '12号线',
    '110013': '13号线',
    '110014': '14号线',
    '110015': '15号线',
    '110016': '16号线',
    '110017': '17号线',
    '110018': '18号线',
    '110019': '19号线',
    '110022': '22号线',
    '110024': '亦庄线',
    '110025': '房山线',
    '110026': 'S1线',
    '110027': '昌平线',
    '110029': '燕房线',
    '110041': '首都机场线',
    '110051': '大兴机场线',
    '110061': '西郊线',
    '110062': '亦庄T1线',
}

GROUP_DEFAULT = '地铁'


def fetch(url):
    cache_path = None
    if CACHE_DIR:
        os.makedirs(CACHE_DIR, exist_ok=True)
        name = 'city.html' if url == CITY_URL else re.sub(r'[^0-9A-Za-z-]', '_', url.rstrip('/').split('/')[-1]) + '.html'
        cache_path = os.path.join(CACHE_DIR, name)
        if os.path.exists(cache_path):
            return open(cache_path, encoding='utf-8').read()
    req = urllib.request.Request(url, headers=HEADERS)
    data = urllib.request.urlopen(req, timeout=40).read().decode('utf-8', 'ignore')
    if cache_path:
        open(cache_path, 'w', encoding='utf-8').write(data)
    return data


def strip_tags(value):
    value = re.sub(r'<script.*?</script>|<style.*?</style>', ' ', value, flags=re.S)
    value = re.sub(r'<[^>]+>', ' ', value)
    return re.sub(r'\s+', ' ', html.unescape(value)).strip()


def clean(value):
    return re.sub(r'\s+', ' ', html.unescape(value or '')).replace('\xa0', ' ').strip()


def absolute_url(path):
    if not path:
        return ''
    if path.startswith('http'):
        return path
    return BASE_URL + path


def parse_city(city_html):
    """解析城市页的线路卡片与分组。"""
    cards = []
    card_starts = [m.start() for m in re.finditer(r'<div class="cityrail-line-box', city_html)]
    if not card_starts:
        return cards

    # 找出真正的分组标题（位于卡片闭合 </a> 之后，排除卡片内部误匹配）
    heading_positions = []
    for m in re.finditer(r'<div class="p-y-1 m-t-2 font-mid font-weight-bold">(.*?)</div>', city_html, re.S):
        pos = m.start()
        prev_card = max([s for s in card_starts if s < pos], default=-1)
        if prev_card >= 0 and city_html.rfind('</a>', 0, pos) < prev_card:
            continue
        text = clean(strip_tags(m.group(1)))
        if text:
            heading_positions.append((pos, text))

    for idx, start in enumerate(card_starts):
        end = card_starts[idx + 1] if idx + 1 < len(card_starts) else min(len(city_html), start + 7000)
        block = city_html[start:end]
        before = city_html[max(0, start - 400):start]
        id_match = re.search(r'href="/UrbanRails/Line/(\d+)/"', before)
        line_id = id_match.group(1) if id_match else ''
        color_match = re.search(r'style="color:(#[0-9A-Fa-f]{3,6});', block)
        num_match = re.search(r'<div class="big-number"[^>]*>(.*?)</div>', block, re.S)
        name_match = re.search(r'<div class="marquee word-inline font-mid font-weight-bold">(.*?)</div>', block, re.S)
        badge_match = re.search(r'<div class="marquee font-x-small">(.*?)</div>', block, re.S)
        right_match = re.search(r'<div class="right-top-05[^"]*"[^>]*>(.*?)</div>', block, re.S)
        left_match = re.search(r'<div class="left-top-05[^"]*"[^>]*>(.*?)</div>', block, re.S)

        group = GROUP_DEFAULT
        for pos, text in heading_positions:
            if pos < start:
                group = text
            else:
                break

        left = clean(strip_tags(left_match.group(1))) if left_match else ''
        right = clean(strip_tags(right_match.group(1))) if right_match else ''
        planned = 'blur(' in block
        name = clean(strip_tags(name_match.group(1))) if name_match else ''
        code = clean(strip_tags(num_match.group(1))) if num_match else ''
        badge = clean(strip_tags(badge_match.group(1))) if badge_match else ''
        loop = ('环线' in badge) or (not left and not right and '环线' in strip_tags(block))
        if loop:
            left, right = '', ''

        cards.append({
            'id': line_id,
            'code': code,
            'name': name,
            'badge': badge,
            'color': color_match.group(1).upper() if color_match else '',
            'group': group,
            'loop': loop,
            'planned': planned,
            'endpoints': [v for v in (left, right) if v],
            'url': f'{BASE_URL}/UrbanRails/Line/{line_id}/' if line_id else '',
        })
    return cards


def parse_transfers(popup, local_colors):
    transfers = []
    chunks = popup.split('<div class="text-white transfer-lg border-2"')[1:]
    for chunk in chunks:
        color_match = re.search(r'style="background:\s*(#[0-9A-Fa-f]{3,6})', chunk)
        color = color_match.group(1).upper() if color_match else ''
        name_match = re.search(r'<div class="font-weight-bold marquee"[^>]*>(.*?)</div>', chunk, re.S)
        name = clean(strip_tags(name_match.group(1))) if name_match else ''
        if not name:
            continue
        is_railway = 'CR.svg' in chunk
        out_of_station = 'transfer-exit' in chunk
        if not is_railway and name in local_colors:
            color = local_colors[name]
        transfers.append({
            'name': name,
            'color': color,
            'railway': bool(is_railway),
            'outOfStation': bool(out_of_station and not is_railway),
        })
    return transfers


def parse_stations(detail_html, local_colors, local_stations):
    starts = [m.start() for m in re.finditer(r'class="line-name-box-a ([^"]*)"', detail_html)]
    stations = []
    seen = set()
    for idx, start in enumerate(starts):
        end = starts[idx + 1] if idx + 1 < len(starts) else len(detail_html)
        block = detail_html[max(0, start - 120):end]
        info = re.search(r"showinfo\('([^']+)'\s*,\s*'([^']+)'", block)
        if not info:
            continue
        name, popup_id = info.group(1), info.group(2)
        if name in seen:
            continue
        seen.add(name)

        # 站点自身名称区域（不含换乘弹窗）
        popup_pos = block.find(f'id="{popup_id}"')
        own_area = block[:popup_pos] if popup_pos >= 0 else block
        popup = ''
        if popup_pos >= 0:
            popup_end = block.find('class="line-name-box-outer"', popup_pos)
            popup = block[popup_pos:popup_end if popup_end > popup_pos else end]
        not_open = bool(re.search(r'class="not-open(?:-b)?"', own_area))

        local_station = local_stations.get(name, {})
        stations.append({
            'name': name,
            'en': local_station.get('en', ''),
            'notOpen': not_open,
            'transfers': parse_transfers(popup, local_colors),
        })
    return stations


def parse_specs(detail_html):
    """解析线路制式、参数、位置、运营模式、运营单位、车辆与历史沿革。"""
    # 数值/文字参数
    stats = []
    for m in re.finditer(r'<div class="para">(.*?<div class="para-M">.*?</div>)\s*</div>', detail_html, re.S):
        block = m.group(1)
        label_match = re.search(r'<div class="para-M">(.*?)</div>', block, re.S)
        value_match = re.search(r'<div class="para-N(?:2)?"[^>]*>(.*?)</div>', block, re.S)
        if not label_match or not value_match:
            continue
        label = clean(strip_tags(label_match.group(1)))
        value = clean(strip_tags(value_match.group(1)))
        if not label or not value:
            continue
        if not any(s['label'] == label and s['value'] == value for s in stats):
            stats.append({'label': label, 'value': value})

    # 线路制式（国标分类 + 制式属性）
    system = {'name': '', 'en': ''}
    specs = []
    type_start = detail_html.find('线路制式')
    type_end = detail_html.find('运营模式', type_start if type_start >= 0 else 0)
    type_area = detail_html[type_start:type_end] if type_start >= 0 and type_end > type_start else ''
    type_pairs = []
    for m in re.finditer(r'<div class="title1[^"]*">(.*?)</div>\s*<div class="title2[^"]*">(.*?)</div>', type_area, re.S):
        value = clean(strip_tags(m.group(1)))
        label = clean(strip_tags(m.group(2)))
        if value and label:
            type_pairs.append((label, value))
    if type_pairs:
        # 第一组为国家标准分类（如 地铁系统 / Metro Subway）
        first_label, first_value = type_pairs[0]
        if not re.search(r'[\u4e00-\u9fff]', first_label):
            system = {'name': first_value, 'en': first_label}
            type_pairs = type_pairs[1:]
        else:
            system = {'name': first_value, 'en': first_label}
    for label, value in type_pairs:
        if not any(s['label'] == label and s['value'] == value for s in specs):
            specs.append({'label': label, 'value': value})

    location_match = re.search(r'<div class="para-M">[^<]*<i[^>]*></i>\s*线路位置\s*</div>\s*(.*?)</div>', detail_html, re.S)
    location = clean(strip_tags(location_match.group(1))) if location_match else ''
    if not location:
        location_match = re.search(r'线路位置\s*</div>\s*([^<]+)', detail_html)
        location = clean(location_match.group(1)) if location_match else ''

    # 运营模式
    rules = []
    op_start = detail_html.find('运营模式')
    op_end = detail_html.find('运营单位', op_start if op_start >= 0 else 0)
    op_area = detail_html[op_start:op_end] if op_start >= 0 and op_end > op_start else ''
    for m in re.finditer(r'<div class="title1[^"]*">(.*?)</div>\s*<div class="title2">(.*?)</div>', op_area, re.S):
        value = clean(strip_tags(m.group(1)))
        label = clean(strip_tags(m.group(2)))
        if value and label:
            rules.append({'label': label, 'value': value})

    # 运营单位
    operator = ''
    op_section = detail_html[op_end:] if op_end >= 0 else ''
    op_match = re.search(r'运营单位.*?<div class="bg-white w-100 word-inline"[^>]*>(.*?)</div>', op_section, re.S)
    if op_match:
        operator = clean(strip_tags(op_match.group(1)))

    # 车辆
    vehicles = []
    model_starts = [m.start() for m in re.finditer(r'<div class="series-list-Model p-a-1">', detail_html)]
    for idx, start in enumerate(model_starts):
        end = model_starts[idx + 1] if idx + 1 < len(model_starts) else min(len(detail_html), start + 6000)
        chunk = detail_html[start:end]
        before = detail_html[max(0, start - 1500):start]
        manufacturer_matches = re.findall(r'<div class="name-title"[^>]*>(.*?)</div>', before, re.S)
        manufacturer = clean(strip_tags(manufacturer_matches[-1])) if manufacturer_matches else ''
        model_match = re.search(r'<div class="series-list-Model-word[^"]*">\s*<a[^>]*href="([^"]*)"[^>]*>(.*?)</a>', chunk, re.S)
        if not model_match:
            continue
        model = clean(strip_tags(model_match.group(2)))
        specs_row = re.search(r'<div class="font-small row m-y-1">(.*?)</div>\s*<div class="word-inline">', chunk, re.S)
        model_specs = []
        if specs_row:
            for item in re.findall(r'<div class="col-xs-12[^"]*"[^>]*>(.*?)</div>', specs_row.group(1), re.S):
                item_text = clean(strip_tags(item))
                if item_text:
                    model_specs.append(item_text)
        tail_match = re.search(r'<div class="word-inline">(.*?)</div>', chunk, re.S)
        tail_text = clean(strip_tags(tail_match.group(1))) if tail_match else ''
        count_match = re.search(r'(\d+(?:[-~]\d+)?)\s*组', tail_text)
        built_match = re.search(r'(\d{4}(?:-\d{4}|-\d{2}-\d{2})?)\s*造', tail_text)
        vehicles.append({
            'model': model,
            'url': absolute_url(model_match.group(1)),
            'manufacturer': manufacturer,
            'specs': model_specs,
            'count': count_match.group(1) + ' 组' if count_match else '',
            'built': built_match.group(1) if built_match else '',
        })

    # 发展历程
    history = []
    hist_idx = detail_html.find('发展历程</div>')
    if hist_idx >= 0:
        next_title = detail_html.find('class="title-bg', hist_idx)
        hist_area = detail_html[hist_idx:next_title if next_title > hist_idx else hist_idx + 20000]
        for m in re.finditer(r'<div class="word-inline font-mid">(.*?)</div>', hist_area, re.S):
            event = clean(strip_tags(m.group(1)))
            if not event:
                continue
            date_match = re.match(r'(\d{4}年\d{2}月\d{2}日)\s*(.*)', event)
            if date_match:
                history.append({'date': date_match.group(1), 'event': date_match.group(2)})
            else:
                history.append({'date': '', 'event': event})

    return {
        'stats': stats,
        'system': system,
        'specs': specs,
        'location': location,
        'rules': rules,
        'operator': operator,
        'vehicles': vehicles,
        'history': history,
    }


def load_local_resources():
    if not os.path.exists(LOCAL_MAP_DATA):
        return {}, {}, {}
    data = json.load(open(LOCAL_MAP_DATA, encoding='utf-8'))
    colors = {}
    for line in data.get('lines', []):
        if line.get('name') and line.get('color'):
            colors[line['name']] = line['color'].upper()
    for name, color in (data.get('lineColors') or {}).items():
        colors.setdefault(name, color.upper())
    return colors, data.get('stations', {}), {line['name']: line for line in data.get('lines', [])}


def main():
    local_colors, local_stations, local_lines = load_local_resources()
    city_html = fetch(CITY_URL)
    cards = parse_city(city_html)
    print(f'cards: {len(cards)}')

    result = {
        'source': CITY_URL,
        'sourceName': 'China-EMU 城市与市域轨道',
        'city': '北京',
        'updatedAt': time.strftime('%Y-%m-%d'),
        'groups': [],
        'lines': [],
    }

    seen_groups = []
    for card in cards:
        if card['group'] not in seen_groups:
            seen_groups.append(card['group'])

    for card in cards:
        line = dict(card)
        local_name = LOCAL_LINE_BY_ID.get(card['id'], '')
        line['localLine'] = local_name
        line['sourceColor'] = card['color']
        if local_name and local_name in local_colors:
            line['color'] = local_colors[local_name]
        line['pageTitle'] = card['name']
        line['stationCount'] = 0
        line['stations'] = []
        line.update({
            'stats': [],
            'system': {'name': '', 'en': ''},
            'specs': [],
            'location': '',
            'rules': [],
            'operator': '',
            'vehicles': [],
            'history': [],
        })

        if card['url']:
            detail_html = fetch(card['url'])
            time.sleep(0.25)
            h2_match = re.search(r'<h2[^>]*>(.*?)</h2>', detail_html, re.S)
            if h2_match:
              line['pageTitle'] = clean(strip_tags(h2_match.group(1)))
            line['stations'] = parse_stations(detail_html, local_colors, local_stations)
            line['stationCount'] = len(line['stations'])
            line.update(parse_specs(detail_html))
            # 本地线路配色的覆盖需要放到解析后，避免被页面内颜色覆盖
            if local_name and local_name in local_lines:
                line['localLineColor'] = local_lines[local_name].get('color', '')
        if not line['endpoints'] and line['stations']:
            line['endpoints'] = [line['stations'][0]['name'], line['stations'][-1]['name']]
        result['lines'].append(line)
        print(f"  {line['id'] or '-':>6} {line['name']} [{line['group']}] stations={line['stationCount']}")

    result['groups'] = seen_groups

    os.makedirs(os.path.dirname(OUTPUT), exist_ok=True)
    with open(OUTPUT, 'w', encoding='utf-8') as f:
        json.dump(result, f, ensure_ascii=False, indent=2)
    print('written', OUTPUT, os.path.getsize(OUTPUT))


if __name__ == '__main__':
    main()
