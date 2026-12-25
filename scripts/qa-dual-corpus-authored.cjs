const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict');
module.exports = async ({ call, read, inspect, undoToEmpty, sessionId, out, base, results }) => {
  const preamble = '\\usepackage[european resistors]{circuitikz}\n' + base;
  const examples = [
    ['rc-filter', String.raw`\begin{circuitikz}[european resistors]
\draw (0,0) to[V,l={$u_s$}] (0,3) to[R,l={$R$}] (3,3) to[C,l={$C$}] (3,0)--(0,0);
\draw (3,3)--(4,3) node[ocirc]{};\draw (3,0)--(4,0) node[ocirc]{};
\node[right] at (4,1.5) {$u_o$};\end{circuitikz}`],
    ['noninverting-amplifier', String.raw`\begin{circuitikz}[european resistors]
\node[op amp] (A) at (4,2) {};
\draw (A.+)--++(-1,0) node[ocirc]{} node[left] {$u_i$};
\draw (A.out)--++(1,0) coordinate(O) node[ocirc]{} node[right] {$u_o$};
\draw (A.-)--++(-.7,0) coordinate(F)--++(0,1.5) to[R,l={$R_f$}] (5,3.99)--(O);
\draw (F) to[R,l={$R_g$}] ++(-1.7,0) node[ground]{};\end{circuitikz}`],
    ['phasor-loop', String.raw`\begin{tikzpicture}[>=Stealth]
\draw[->] (0,0)--(4,0) node[right] {Re};\draw[->] (0,0)--(0,3) node[above] {Im};
\foreach \a in {0,60,120}{\draw[->,blue,thick] (0,0)--(\a:2);}
\draw[->,red] (1,0) arc (0:60:1);\node at (1.2,.5) {$\varphi$};\end{tikzpicture}`],
    ['response-curve', String.raw`\begin{tikzpicture}
\draw[->] (0,0)--(5,0) node[right] {$t$};\draw[->] (0,0)--(0,2.5) node[above] {$u_C$};
\draw[blue,thick,domain=0:4.5,samples=120] plot ({\x},{2*(1-exp(-\x))});
\draw[dashed] (0,2)--(4.5,2);\end{tikzpicture}`],
    ['styles-bezier', String.raw`\tikzset{flow/.style={->,blue,thick}}
\begin{tikzpicture}\begin{scope}[shift={(1,1)},rotate=15]
\draw[flow] (0,0) .. controls (1,2) and (3,2) .. (4,0);
\node[draw,fill=yellow!30] at (2,0) {Control};\end{scope}\end{tikzpicture}`],
    ['invisible-bounds', String.raw`\begin{tikzpicture}
\path[use as bounding box] (-1,-1) rectangle (4,2);
\draw[->] (0,0)--(3,0);\node[above] at (1.5,0) {Signal};\end{tikzpicture}`],
  ];
  for (const [name, source] of examples.filter(([name]) => !process.env.QA_AUTHORED_FILTER || name === process.env.QA_AUTHORED_FILTER)) {
    const s = { id: 'authored-' + name, corpus: 'authored', file: name, ordinal: 1, line: 1, source, preamble };
    const row = await inspect(s, true); results.authored.push(row);
    console.log(`${s.id}: strict=${row.strictAccepted} original=${row.originalCompile?.ok} export=${row.exportCompile?.ok}`);
  }
  if (process.env.QA_AUTHORED_FILTER) return;
  // Exercise native creation and revision/preview/history behavior as a complete AI task.
  const wf = results.workflow, dir = path.join(out, 'native-task'); fs.mkdirSync(dir, { recursive: true });
  const catalog = await call('designer_list_symbols', { sessionId, limit: 1 }); assert(!catalog.error, catalog.message);
  fs.writeFileSync(path.join(dir, 'catalog.json'), JSON.stringify(catalog.data, null, 2));
  const shapes = catalog.data.shapeExamples.filter(c => ['arc', 'bezier', 'plot'].includes(c.type));
  assert.equal(shapes.length, 3);
  let doc = await read();
  const operations = shapes.map(component => ({ op: 'create', component }));
  const dry = await call('designer_apply_operations', { sessionId, expectedRevision: doc.revision, operations, dryRun: true, includePreview: true });
  assert(!dry.error, dry.message); assert.equal((await read()).revision, doc.revision); wf.dryRunUnchanged = true;
  const png = dry.response.content.find(c => c.type === 'image'); if (png) fs.writeFileSync(path.join(dir, 'dry-run.png'), Buffer.from(png.data, 'base64'));
  const create = await call('designer_apply_operations', { sessionId, expectedRevision: doc.revision, operations });
  assert(!create.error, create.message); wf.batchCreated = (await read()).componentCount; assert.equal(wf.batchCreated, 3);
  const stale = await call('designer_apply_operations', { sessionId, expectedRevision: doc.revision, operations });
  assert(stale.error && /revision/i.test(stale.message)); assert.equal((await read()).componentCount, 3); wf.staleRejectedWithoutMutation = true;
  doc = await read();
  const undo = await call('designer_history', { sessionId, expectedRevision: doc.revision, action: 'undo' });
  assert(!undo.error, undo.message); assert.equal((await read()).componentCount, 0); wf.batchIsOneUndoStep = true;
  doc = await read(); const redo = await call('designer_history', { sessionId, expectedRevision: doc.revision, action: 'redo' });
  assert(!redo.error, redo.message); assert.equal((await read()).componentCount, 3); wf.redoRestoresBatch = true;
  const full = await call('designer_get_document', { sessionId }); const compact = await call('designer_get_document', { sessionId, includeComponents: false, includeSaveFile: false });
  wf.fullTextBytes = Buffer.byteLength(full.message); wf.compactTextBytes = Buffer.byteLength(compact.message);
  fs.writeFileSync(path.join(dir, 'document.json'), JSON.stringify(full.data, null, 2));
  const plot = full.data.components.find(c => c.save.type === 'plot');
  const detail = await call('designer_get_component', { sessionId, id: plot.id }); assert(!detail.error, detail.message);
  fs.writeFileSync(path.join(dir, 'plot-detail.json'), JSON.stringify(detail.data, null, 2));
  const moved = await call('designer_apply_operations', { sessionId, expectedRevision: compact.data.revision, operations: [{ op: 'move', ids: [plot.id], dx: 1, dy: 0, unit: 'cm', connections: 'detach' }] });
  assert(!moved.error, moved.message); wf.nativeMove = true;
  const preview = await call('designer_preview', { sessionId, showGrid: false, annotate: true }); assert(!preview.error, preview.message);
  fs.writeFileSync(path.join(dir, 'preview.png'), Buffer.from(preview.response.content.find(c => c.type === 'image').data, 'base64'));
  const exp = await call('designer_export', { sessionId, format: 'tikz' }); assert(!exp.error, exp.message);
  fs.writeFileSync(path.join(dir, 'export.tikz'), exp.data.content);
  const compilation = await call('designer_compile', { sessionId, representation: 'canvas', includePreview: true, outputPath: path.join(dir, 'canvas.pdf') });
  wf.compilation = compilation.data || { error: compilation.message };
  const compiledPng = compilation.response.content.find(c => c.type === 'image'); if (compiledPng) fs.writeFileSync(path.join(dir, 'canvas.png'), Buffer.from(compiledPng.data, 'base64'));
  fs.writeFileSync(path.join(dir, 'workflow.json'), JSON.stringify(wf, null, 2));
  console.log('Native batch task:', JSON.stringify(wf));
};
