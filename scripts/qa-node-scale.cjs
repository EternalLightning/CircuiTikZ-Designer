/*
 * SPDX-License-Identifier: GPL-3.0-only
 * Part of CircuiTikZ-Designer; see LICENSE and NOTICE.md for copyright and origin.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('../.qa-tools/node_modules/playwright');

const dist = path.resolve(process.argv[2] || path.join(__dirname, '../dist'));
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml' };
const server = http.createServer((request, response) => {
  const pathname = new URL(request.url, 'http://localhost').pathname;
  const file = path.join(dist, pathname === '/' ? 'index.html' : pathname);
  if (!file.startsWith(dist + path.sep) || !fs.existsSync(file)) return response.writeHead(404).end();
  response.setHeader('Content-Type', mime[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(response);
});

async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack));
    await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.waitForFunction(() => window.mainController?.isDocumentReady);

    const importTikz = source => page.evaluate(source => {
      document.querySelector('#importModal').dispatchEvent(new Event('hidden.bs.modal'));
      document.querySelector('#importTikzContent').value = source;
      document.querySelector('#importCheckGrid').checked = false;
      document.querySelector('#importCheckRemove').checked = true;
      document.querySelector('#importTikzButton').click();
    }, source);
    const state = () => page.evaluate(() => {
      const component = window.mainController.circuitComponents[0];
      return { save: component.toJson(), tikz: component.toTikzString() };
    });
    const scaleField = label => page.locator('#properties-content .input-group').filter({
      has: page.getByText(label, { exact: true }),
    }).locator('input');
    const xscale = scaleField('xscale');
    const yscale = scaleField('yscale');
    await importTikz(String.raw`\begin{tikzpicture}[transform shape]
      \node[transformer, xscale=1.3, yscale=0.8] at (5, 5) {};
    \end{tikzpicture}`);
    assert.equal(await xscale.inputValue(), '1.3');
    assert.equal(await yscale.inputValue(), '0.8');
    await xscale.fill('-1.5');
    await xscale.press('Tab');
    assert.deepEqual((await state()).save.scale, { x: -1.5, y: 0.8 });
    assert.match((await state()).tikz, /xscale=-1.5, yscale=0.8/);
    await yscale.fill('0');
    await yscale.press('Tab');
    assert.equal(await yscale.inputValue(), '0.8');

    const edges = page.locator('.node-scale-edge');
    const midpoint = index => edges.nth(index).evaluate(edge => {
      const x = (edge.x1.baseVal.value + edge.x2.baseVal.value) / 2;
      const y = (edge.y1.baseVal.value + edge.y2.baseVal.value) / 2;
      return new DOMPoint(x, y).matrixTransform(edge.getScreenCTM()).toJSON();
    });
    async function dragEdge(index, distance = 20) {
      const before = await state();
      const edge = await midpoint(index);
      const opposite = index ^ 1;
      const anchor = await midpoint(opposite);
      const length = Math.hypot(edge.x - anchor.x, edge.y - anchor.y);
      const dx = distance * (edge.x - anchor.x) / length;
      const dy = distance * (edge.y - anchor.y) / length;
      const hitEdge = await page.evaluate(({ x, y }) => document.elementFromPoint(x, y)?.outerHTML.slice(0, 300), edge);
      assert.match(hitEdge ?? '', /node-scale-edge/, JSON.stringify({ index, edge, anchor, hitEdge }));
      await page.mouse.move(edge.x, edge.y);
      await page.mouse.down();
      await page.mouse.move(edge.x + dx, edge.y + dy, { steps: 5 });
      await page.mouse.up();
      const after = await state();
      const axis = index < 2 ? 'x' : 'y';
      const other = axis === 'x' ? 'y' : 'x';
      const sizeChange = Math.abs(after.save.scale[axis]) - Math.abs(before.save.scale[axis]);
      assert.equal(Math.sign(sizeChange), Math.sign(distance),
        JSON.stringify({ index, before, after, errors }));
      assert.equal(Math.sign(after.save.scale[axis]), Math.sign(before.save.scale[axis]));
      assert.equal(after.save.scale[other], before.save.scale[other]);
      const fixed = await midpoint(opposite);
      assert(Math.hypot(fixed.x - anchor.x, fixed.y - anchor.y) < 0.01);
      assert.equal(Number(await (axis === 'x' ? xscale : yscale).inputValue()), after.save.scale[axis]);
      await page.locator('#undoButton').click();
      assert.deepEqual((await state()).save, before.save);
      await page.locator('#redoButton').click();
      assert.deepEqual((await state()).save, after.save);
    }
    assert.equal(await edges.count(), 4);
    for (let index = 0; index < 4; index++) await dragEdge(index);
    await importTikz(String.raw`\begin{tikzpicture}[transform shape]
      \node[transformer, rotate=90, xscale=-1.3, yscale=0.8] at (5, 5) {};
    \end{tikzpicture}`);
    assert.equal(await edges.nth(0).evaluate(edge => getComputedStyle(edge).cursor), 'ns-resize');
    await dragEdge(0, -20);
    const exported = (await state()).tikz;
    await importTikz(String.raw`\begin{tikzpicture}[transform shape]
      ${exported}
    \end{tikzpicture}`);
    assert.equal((await state()).tikz, exported);
    assert.deepEqual(errors, []);
    console.log('Axis fields, four resize edges, rotated and mirrored dragging, undo, redo and TikZ round-trip passed.');
  } finally {
    await browser.close();
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(() => server.close());
