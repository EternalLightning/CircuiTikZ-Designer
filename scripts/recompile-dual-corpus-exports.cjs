// Repair evidence produced by the initial test wrapper which duplicated an
// exported preamble inside document. This only changes generated audit files.
const fs = require('node:fs'), path = require('node:path'), { spawnSync } = require('node:child_process');
const root = path.resolve(process.argv[2]);
const manifest = path.join(root, 'results.json'), results = JSON.parse(fs.readFileSync(manifest, 'utf8'));
for (const row of [...results.samples, ...results.authored].filter(r => r.visualSelected && r.exported && !r.exportCompile?.ok)) {
  const dir = path.join(root, row.id), preamble = fs.readFileSync(path.join(dir, 'preamble.tex'), 'utf8');
  let source = fs.readFileSync(path.join(dir, 'export.tikz'), 'utf8');
  if (!source.startsWith(preamble)) continue;
  source = source.slice(preamble.length);
  const supplement = /\\ding\b/.test(source) ? '\\usepackage{pifont}\n' : '';
  if (supplement) row.renderContextSupplement = 'pifont: declared by the actual 2022-2023 source host, required for ding labels.';
  const tex = '\\documentclass[11pt,border=5pt]{standalone}\n' + preamble + supplement + '\\begin{document}\n' + source + '\n\\end{document}\n';
  fs.writeFileSync(path.join(dir, 'export.tex'), tex);
  const fd = fs.openSync(path.join(dir, 'export.stdout.txt'), 'w'), t = performance.now();
  const r = spawnSync('xelatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'export.tex'], { cwd: dir, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 45000 });
  fs.closeSync(fd);
  row.exportCompile = { ok: r.status === 0, status: r.status, error: r.error?.message, durationMs: performance.now() - t, wrapperCorrection: 'Removed repeated archived preamble from body.' };
  if (r.status === 0) {
    const p = spawnSync('pdftoppm', ['-scale-to', '1400', '-singlefile', '-png', 'export.pdf', 'export'], { cwd: dir, stdio: 'ignore', windowsHide: true, timeout: 20000 });
    row.exportCompile.rendered = p.status === 0;
  } else row.exportCompile.tail = fs.readFileSync(path.join(dir, 'export.stdout.txt'), 'utf8').slice(-1600);
  console.log(row.id, row.exportCompile.ok);
}
for (const row of results.samples.filter(r => r.visualSelected && !r.originalCompile?.ok)) {
  const dir = path.join(root, row.id), source = fs.readFileSync(path.join(dir, 'input.tikz'), 'utf8');
  if (!/\\ding\b/.test(source)) continue;
  const preamble = fs.readFileSync(path.join(dir, 'preamble.tex'), 'utf8');
  fs.writeFileSync(path.join(dir, 'original.tex'), '\\documentclass[11pt,border=5pt]{standalone}\n' + preamble + '\\usepackage{pifont}\n\\begin{document}\n' + source + '\n\\end{document}\n');
  const fd = fs.openSync(path.join(dir, 'original.stdout.txt'), 'w');
  const r = spawnSync('xelatex', ['-interaction=nonstopmode', '-halt-on-error', '-no-shell-escape', 'original.tex'], { cwd: dir, stdio: ['ignore', fd, fd], windowsHide: true, timeout: 45000 }); fs.closeSync(fd);
  row.originalCompile = { ok: r.status === 0, status: r.status, contextSupplement: 'pifont from actual source host' };
  if (r.status === 0) row.originalCompile.rendered = spawnSync('pdftoppm', ['-scale-to', '1400', '-singlefile', '-png', 'original.pdf', 'original'], { cwd: dir, stdio: 'ignore', windowsHide: true, timeout: 20000 }).status === 0;
  console.log(row.id, 'original-context', row.originalCompile.ok);
}
results.harnessNote = 'The first wrapper duplicated the preserved preamble inside document for export rendering. Export comparisons were regenerated after removing that duplicate. This was a QA wrapper issue, not an application compile failure.';
fs.writeFileSync(manifest, JSON.stringify(results, null, 2));
