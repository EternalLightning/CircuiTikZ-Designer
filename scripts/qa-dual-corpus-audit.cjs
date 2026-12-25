// Read-only source corpus audit through real MCP stdio and an isolated Edge canvas.
// Run: node scripts/qa-dual-corpus-audit.cjs [fresh evidence directory]
const fs = require('node:fs'), path = require('node:path'), http = require('node:http');
const crypto = require('node:crypto'), { pathToFileURL } = require('node:url');
const { spawn, spawnSync } = require('node:child_process');
const { chromium } = require('../.qa-tools/node_modules/playwright');
const root = path.resolve(__dirname, '..');
const out = path.resolve(process.argv[2] || path.join(root, 'qa-results/dual-corpus-20261030'));
if (fs.existsSync(out)) throw Error('Use a fresh evidence directory.');
fs.mkdirSync(out, { recursive: true });
const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const strip = s => s.replace(/(?<!\\)%[^\n]*/g, '');
const base = String.raw`\usepackage{ctex,amsmath,amssymb}
\usetikzlibrary{calc,positioning,arrows.meta,arrows,decorations.markings,shapes.geometric,bending,fit,angles,quotes,backgrounds}
\newcommand{\jj}{\mathrm{j}}
\newcommand{\ee}{\mathrm{e}}
\newcommand{\dd}{\mathrm{d}}
\newcommand{\examcircuitikzscale}{0.9}
\definecolor{amzchaptercolor}{HTML}{0984e3}
`;
const moocStyles = String.raw`\tikzset{midarrow/.style={postaction=decorate,decoration={markings,mark=at position 0.5 with {\arrow{Stealth}}}}}
\tikzset{arr/.style={postaction=decorate,decoration={markings,mark=at position #1 with {\arrow{Stealth}}}}}
`;
function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => {
    if (e.isSymbolicLink()) return [];
    if (e.isDirectory()) return /^(?:\.|node_modules|CircuiTikZ-Designer|temp|tmp|output|archive|audit|build|dist|qa-results)/i.test(e.name) ? [] : walk(path.join(dir, e.name));
    return /\.tex$/i.test(e.name) ? [path.join(dir, e.name)] : [];
  }).sort();
}
function blocks(raw) {
  // Balanced picture environments; nested environments are one outer scene.
  const clean = strip(raw), re = /\\(begin|end)\{(tikzpicture|circuitikz)\}/g;
  const stack = [], pictures = [];
  for (const m of clean.matchAll(re)) {
    if (m[1] === 'begin') stack.push({ index: m.index, env: m[2] });
    else if (stack.length && stack.at(-1).env === m[2]) {
      const start = stack.pop();
      if (!stack.length) pictures.push({ source: clean.slice(start.index, m.index + m[0].length), line: clean.slice(0, start.index).split('\n').length });
    }
  }
  return pictures;
}
const features = source => Object.entries({
  plot: /\bplot\b/, foreach: /\\foreach\b/, bezier: /\bcontrols\b|\bout\s*=/,
  opamp: /op amp|en amp/, transformer: /transformer|inductance|mutual/,
  source: /to\[[^\]]*\b(?:sV|sI|cV|cI|V|I)\b/, bounds: /use as bounding box/,
  scale: /transform shape/, scopes: /\\begin\{scope\}/,
  decorate: /decorat|midarrow|arr\s*=/, chinese: /[\u3400-\u9fff]/,
}).filter(([, re]) => re.test(source)).map(([key]) => key);
const results = { startedAt: new Date().toISOString(), method: 'Official MCP SDK stdio; isolated headless Edge; production dist (build hash recorded); snapToGrid=false; independent XeLaTeX comparisons on selected scenes.',
  limits: 'Picture extraction is not TeX expansion. Active source directories only; no archived/audit/generated copies. Standalone wrappers approximate host fonts; visual sheets independently scale columns and do not prove absolute-size or pixel equivalence.',
  roots: { sjtu: 'E:/Projects/SJTUCircuitsCamp', review: 'E:/Projects/Thesis/电机学/review' },
  hashes: { importer: sha(fs.readFileSync(path.join(root, 'src/scripts/utils/tikzImporter.ts'))), buildIndex: sha(fs.readFileSync(path.join(root, 'dist/index.html'))), server: sha(fs.readFileSync(path.join(root, 'mcp/server.mjs'))) },
  sourceFiles: [], templates: [], duplicates: [], samples: [], browserErrors: [], calls: {}, authored: [], workflow: {} };
const all = [], seen = new Map();
for (const [corpus, dir] of Object.entries(results.roots)) {
  const files = corpus === 'review' ? ['figures', 'contents'].flatMap(folder => walk(path.join(dir, folder))) : walk(dir);
  for (const file of files) {
    const raw = fs.readFileSync(file, 'utf8'), relative = path.relative(dir, file).replaceAll('\\', '/');
    results.sourceFiles.push({ corpus, file: relative, sha256: sha(raw) });
    let ordinal = 0;
    for (const b of blocks(raw)) {
      ordinal++;
      if (corpus === 'review' && relative === 'figures/assignment_phasors.tex') { results.templates.push({ corpus, file: relative, ordinal }); continue; }
      let source = corpus === 'review' && relative.startsWith('figures/') ? raw : b.source;
      const opts = corpus === 'review' ? 'european resistors' : relative.startsWith('mooc/') ? '' :
        (/\\usepackage\s*\[([^\]]*)\]\s*\{circuitikz\}/.exec(strip(raw))?.[1] || 'europeanresistors,americanvoltages,europeancurrents,americaninductor');
      const preamble = `\\usepackage${opts ? '[' + opts + ']' : ''}{circuitikz}\n` + base + (relative.startsWith('mooc/') ? moocStyles : '');
      const key = sha(preamble + source);
      const row = { corpus, file: relative, ordinal, line: b.line, source, preamble, sourceSha256: sha(source), features: features(source) };
      if (seen.has(key)) { results.duplicates.push({ corpus, file: relative, ordinal, sameAs: seen.get(key) }); continue; }
      row.id = corpus + '-' + String(all.filter(s => s.corpus === corpus).length + 1).padStart(3, '0');
      seen.set(key, row.id); all.push(row);
    }
  }
}
// Select diverse examples, including silent substitutions and previous omissions.
const selected = new Set();
['sjtu-001','sjtu-002','sjtu-020','sjtu-089','sjtu-293','review-001','review-024','review-028','review-041'].forEach(id=>selected.add(id));
for (const file of ['synchronous_circuit', 'shunt_dc_generator', 'dc_armature_distribution', 'adjustment_characteristic', 'lap_winding', 'dc_excitation', 'power_angle', 'synchronous_phasor']) {
  const s = all.find(s => s.corpus === 'review' && s.file.includes('/' + file + '.tex')); if (s) selected.add(s.id);
}
all.filter(s => s.corpus === 'review' && s.file.startsWith('contents/')).slice(-1).forEach(s => selected.add(s.id));
const sjtu = all.filter(s => s.corpus === 'sjtu');
for (const group of [...new Set(sjtu.map(s => s.file.split('/')[0]))]) {
  sjtu.filter(s => s.file.startsWith(group + '/')).slice(0, 1).forEach(s => selected.add(s.id));
}
for (const feature of ['plot', 'foreach', 'bezier', 'opamp', 'transformer', 'decorate', 'scale']) {
  sjtu.filter(s => s.features.includes(feature)).slice(0, 2).forEach(s => selected.add(s.id));
}
for (const chapter of ['ch07', 'ch10', 'ch14', 'ch16']) {
  const s = sjtu.find(s => s.file === `mooc/chapters/${chapter}.tex` || s.file.includes(`mooc/figures/${chapter}/`)); if (s) selected.add(s.id);
}
fs.writeFileSync(path.join(out, 'inventory.json'), JSON.stringify({ sourceFiles: results.sourceFiles, templates: results.templates, duplicates: results.duplicates, scenes: all.map(({ source, preamble, ...s }) => ({ ...s, visualSelected: selected.has(s.id) })) }, null, 2));
const persist = () => fs.writeFileSync(path.join(out, 'results.json'), JSON.stringify(results, null, 2));
function compile(dir, name, source, preamble) {
  // Designer exports include the archived preamble. Do not put it in document body.
  if (source.startsWith(preamble)) source = source.slice(preamble.length);
  const renderSupplement = /\\ding\b/.test(source) ? '\\usepackage{pifont}\n' : '';
  const tex = '\\documentclass[11pt,border=5pt]{standalone}\n' + preamble + renderSupplement + '\\begin{document}\n' + source + '\n\\end{document}\n';
  fs.writeFileSync(path.join(dir, name + '.tex'), tex);
  // File descriptors avoid Windows named-pipe creation failures in this host.
  const log = path.join(dir, name + '.stdout.txt'), fd = fs.openSync(log, 'w');
  const t = performance.now(), run = spawnSync('xelatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', name + '.tex'], { cwd: dir, stdio: ['ignore', fd, fd], timeout: 45000, windowsHide: true });
  fs.closeSync(fd);
  if (run.status !== 0) return { ok: false, status: run.status, error: run.error?.message, tail: fs.readFileSync(log, 'utf8').slice(-1500), durationMs: performance.now() - t };
  const render = spawnSync('pdftoppm', ['-scale-to', '1400', '-singlefile', '-png', name + '.pdf', name], { cwd: dir, stdio: 'ignore', timeout: 20000, windowsHide: true });
  return { ok: true, rendered: render.status === 0, renderError: render.error?.message || render.stderr, durationMs: performance.now() - t };
}
const load = file => import(pathToFileURL(path.join(root, 'mcp', file)).href);
const server = http.createServer((req, res) => {
  const base = path.join(root, 'dist'), file = path.resolve(base, '.' + new URL(req.url, 'http://localhost').pathname.replace(/\/$/, '/index.html'));
  if (!file.startsWith(base + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end(); return; }
  res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.json': 'application/json' })[path.extname(file)] || 'application/octet-stream');
  res.end(fs.readFileSync(file));
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const { Client } = await load('node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js');
  const { StdioClientTransport } = await load('node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js');
  const client = new Client({ name: 'dual-corpus-audit', version: '1.0' });
  let transport, bridge, mcpServer, edge;
  const appUrl = `http://127.0.0.1:${server.address().port}/`;
  if (process.env.QA_IN_MEMORY === '1') {
    const { InMemoryTransport } = await load('node_modules/@modelcontextprotocol/sdk/dist/esm/inMemory.js');
    const { createBridge } = await load('bridge.mjs'); const { createDesignerServer } = await load('server.mjs');
    bridge = await createBridge({ port: 0, appUrl }); mcpServer = createDesignerServer(bridge);
    const pair = InMemoryTransport.createLinkedPair(); transport = pair[0]; await mcpServer.connect(pair[1]);
    results.method = results.method.replace('stdio', 'InMemoryTransport (stdio blocked by Windows pipe EPERM)');
  } else {
    transport = new StdioClientTransport({ command: process.execPath, args: [path.join(root, 'mcp/server.mjs')], env: { ...process.env, MCP_BRIDGE_PORT: '0', MCP_APP_URL: appUrl }, stderr: 'pipe' });
    transport.stderr.on('data', () => {});
  }
  let browser;
  try {
    await client.connect(transport);
    async function call(name, args = {}) {
      const t = performance.now(), response = await client.callTool({ name, arguments: args }, undefined, { timeout: 120000 });
      const message = response.content.filter(c => c.type === 'text').map(c => c.text).join('\n');
      const stat = results.calls[name] ||= { count: 0, durationMs: 0, textBytes: 0, maxTextBytes: 0, errors: 0 };
      const bytes = Buffer.byteLength(message); stat.count++; stat.durationMs += performance.now() - t; stat.textBytes += bytes; stat.maxTextBytes = Math.max(stat.maxTextBytes, bytes); stat.errors += !!response.isError;
      let data; try { data = JSON.parse(message); } catch { data = null; }
      return { error: !!response.isError, message, data, response };
    }
    const status = (await call('designer_status')).data;
    if (process.env.QA_IN_MEMORY === '1') {
      const profile = path.join(out, 'isolated-edge-profile'); fs.mkdirSync(profile);
      edge = spawn('C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', ['--headless=new', '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', '--no-first-run', '--no-default-browser-check', '--disable-extensions', '--user-data-dir=' + profile, 'about:blank'], { stdio: 'ignore', windowsHide: true });
      let launchError; edge.on('error', e => { launchError = e; });
      const marker = path.join(profile, 'DevToolsActivePort');
      for (let i = 0; !fs.existsSync(marker) && i < 300; i++) { if (launchError) throw launchError; await new Promise(r => setTimeout(r, 100)); }
      if (!fs.existsSync(marker)) throw Error('Isolated Edge did not open a debugging endpoint.');
      const port = fs.readFileSync(marker, 'utf8').split('\n')[0];
      browser = await chromium.connectOverCDP('http://127.0.0.1:' + port);
    } else browser = await chromium.launch({ channel: 'msedge', headless: true });
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    page.on('pageerror', e => results.browserErrors.push(e.message));
    await page.route('**/www.googletagmanager.com/**', r => r.abort());
    await page.route('**/fonts.googleapis.com/**', r => r.abort());
    await page.goto(status.connectUrl, { waitUntil: 'commit', timeout: 60000 });
    await page.waitForFunction(() => document.getElementById('mcpButton')?.textContent.includes('已连接'), null, { timeout: 90000 });
    const sessions = (await call('designer_status')).data.sessions;
    if (sessions.length !== 1) throw Error('Expected one isolated session.');
    const sessionId = sessions[0].sessionId;
    const read = async () => (await call('designer_get_document', { sessionId, includeComponents: false, includeSaveFile: false })).data;
    async function undoToEmpty() {
      const doc = await read();
      if (doc.componentCount || doc.sourceStatus?.available) {
        const r = await call('designer_history', { sessionId, expectedRevision: doc.revision, action: 'undo' });
        if (r.error) throw Error(r.message);
      }
      const after = await read(); if (after.componentCount !== 0) throw Error('Isolated canvas reset failed.');
    }
    async function inspect(sample, visual) {
      const { source, preamble, ...row } = sample;
      const dir = path.join(out, row.id); fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'input.tikz'), source); fs.writeFileSync(path.join(dir, 'preamble.tex'), preamble);
      const before = await read(); if (before.componentCount !== 0) throw Error('Require an empty isolated scene.');
      const args = { sessionId, expectedRevision: before.revision, source, preamble, replace: false, snapToGrid: false };
      let imported = await call('designer_import_tikz', args); row.strictAccepted = !imported.error; row.strictError = imported.error ? imported.message : null;
      if (imported.error) {
        const now = await read(); if (now.componentCount !== 0) throw Error('Failed strict import mutated the scene.');
        imported = await call('designer_import_tikz', { ...args, expectedRevision: now.revision, allowWarnings: true });
      }
      row.imported = !imported.error; row.visualSelected = visual;
      if (imported.error) row.importError = imported.message;
      else {
        row.componentCount = imported.data.componentCount; row.warnings = imported.data.warnings || [];
        fs.writeFileSync(path.join(dir, 'document.json'), JSON.stringify(imported.data, null, 2));
        const components = imported.data.components || [];
        row.types = components.reduce((r, c) => { const t = c.save?.type || c.type; r[t] = (r[t] || 0) + 1; return r; }, {});
        const exp = await call('designer_export', { sessionId, expectedRevision: imported.data.revision, format: 'tikz' });
        row.exported = !exp.error;
        if (exp.error) row.exportError = exp.message;
        else {
          fs.writeFileSync(path.join(dir, 'export.tikz'), exp.data.content);
          if (visual) row.exportCompile = compile(dir, 'export', exp.data.content, preamble);
        }
        if (visual) {
          const preview = await call('designer_preview', { sessionId, showGrid: false, maxDimension: 1400 });
          if (preview.error) row.previewError = preview.message;
          else fs.writeFileSync(path.join(dir, 'preview.png'), Buffer.from(preview.response.content.find(c => c.type === 'image').data, 'base64'));
          const sourceExp = await call('designer_export', { sessionId, format: 'source' });
          row.sourcePreserved = !sourceExp.error && sourceExp.data.content.includes(source);
        }
      }
      if (visual) row.originalCompile = compile(dir, 'original', source, preamble);
      await undoToEmpty();
      return row;
    }
    results.regressions = await require('./qa-dual-corpus-regressions.cjs')({call,read,undoToEmpty,sessionId,out});
    console.log(`Inventory: ${all.length} unique scenes; ${results.duplicates.length} duplicate occurrences; ${selected.size} selected visual comparisons.`);
    for (const s of (process.env.QA_SKIP_CORPUS === '1' ? [] : all)) {
      const row = await inspect(s, selected.has(s.id)); results.samples.push(row); persist();
      if (results.samples.length % 20 === 0 || row.visualSelected || !row.imported) console.log(`${row.id} ${row.file} #${row.ordinal}: strict=${row.strictAccepted} imported=${row.imported} objects=${row.componentCount} original=${row.originalCompile?.ok} export=${row.exportCompile?.ok}`);
    }
    await require('./qa-dual-corpus-authored.cjs')({ call, read, inspect, undoToEmpty, sessionId, out, base, results });
    results.sourceDrift = results.sourceFiles.filter(f => sha(fs.readFileSync(path.join(results.roots[f.corpus], f.file), 'utf8')) !== f.sha256);
    results.sourcesUnchanged = results.sourceDrift.length === 0;
    results.testedFigureSourcesUnchanged = !results.sourceDrift.some(f => results.samples.some(s => s.corpus === f.corpus && s.file === f.file));
    results.completedAt = new Date().toISOString(); persist();
    console.log('Completed:', out);
  } finally { persist(); await browser?.close(); edge?.kill(); await client.close(); await mcpServer?.close(); await bridge?.close(); await new Promise(r => server.close(r)); }
})().catch(e => { results.fatalError = e.message.replace(/#mcpToken=[^\s"]+/g, '#mcpToken=[redacted]'); persist(); console.error((e.stack || e.message).replace(/#mcpToken=[^\s"]+/g, '#mcpToken=[redacted]')); server.close(); process.exitCode = 1; });
