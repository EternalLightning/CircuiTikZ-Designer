"""Comparison gallery for the dual-corpus audit, with independently cropped columns."""
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw
import json, html, sys

root = Path(sys.argv[1])
data = json.loads((root / 'results.json').read_text(encoding='utf-8'))
samples = [s for s in data['samples'] + data['authored'] if s.get('visualSelected')]
rows = []
parts = ['<!doctype html><meta charset="utf-8"><title>TikZ MCP audit</title>',
         '<style>body{font:16px system-ui;margin:24px auto;max-width:1800px}img{width:100%}section{border-top:1px solid #bbb;padding:20px 0}pre{white-space:pre-wrap}a{color:#1765b4}</style>',
         '<h1>TikZ MCP 一致性测试 · 2026-10-30</h1>',
         '<p>每行从左到右：原代码 XeLaTeX、MCP 画布预览、导出代码 XeLaTeX。关闭网格吸附。各列独立裁边、等比例缩放，不能用此图判断绝对尺寸。编译通过不等于内容一致。</p>',
         '<p><a href="README.md">测试结论与 MCP 改进建议</a> · <a href="results.json">机器结果</a></p>']
for s in samples:
    directory = root / s['id']
    sheet = Image.new('RGB', (1800, 530), '#eeeeee')
    draw = ImageDraw.Draw(sheet)
    for col, (name, title) in enumerate([('original.png', 'Original XeLaTeX'), ('preview.png', 'MCP preview'), ('export.png', 'Export XeLaTeX')]):
        draw.text((col * 600 + 10, 10), s['id'] + ' | ' + title, fill='black')
        file = directory / name
        if not file.exists():
            draw.text((col * 600 + 10, 50), 'Unavailable - see diagnostics', fill='red')
            continue
        im = Image.open(file).convert('RGB')
        box = ImageChops.difference(im, Image.new('RGB', im.size, 'white')).getbbox()
        if box:
            im = im.crop((max(0, box[0] - 8), max(0, box[1] - 8), min(im.width, box[2] + 8), min(im.height, box[3] + 8)))
        im.thumbnail((578, 475), Image.Resampling.LANCZOS)
        sheet.paste(im, (col * 600 + (600 - im.width) // 2, 35 + (475 - im.height) // 2))
    sheet.save(directory / 'comparison.png')
    rows.append(sheet)
    warning = '\n'.join(s.get('warnings', [])) or s.get('importError', '')
    title = f"{s['id']} · {s['file']} 第 {s['ordinal']} 图 (line {s['line']})"
    parts.append(f'<section id="{s["id"]}"><h2>{html.escape(title)}</h2><p>严格导入：{s.get("strictAccepted")} · 原图编译：{s.get("originalCompile",{}).get("ok")} · 导出编译：{s.get("exportCompile",{}).get("ok")}</p><pre>{html.escape(warning)}</pre><a href="{s["id"]}/comparison.png"><img loading="lazy" src="{s["id"]}/comparison.png"></a></section>')
for start in range(0, len(rows), 4):
    montage = Image.new('RGB', (1800, 530 * len(rows[start:start + 4])), 'white')
    for i, row in enumerate(rows[start:start + 4]):
        montage.paste(row, (0, i * 530))
    montage.save(root / f'overview-{start // 4 + 1:02}.png')
parts.append('<section><h2>Native MCP batch task</h2><img src="native-task/preview.png"><img src="native-task/canvas.png"></section>')
(root / 'index.html').write_text(''.join(parts), encoding='utf-8')
print(f'{len(rows)} comparison sheets, {(len(rows)+3)//4} overviews')
