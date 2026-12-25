// Semantic regressions found in the two real TeX repositories, through the live MCP.
const assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path');
module.exports = async ({call, read, sessionId, out}) => {
  const checks = [], metrics = {};
  async function undoToEmpty() {
    for(let step=0;step<20;step++) {
      const doc=await read(); if(!doc.componentCount && !doc.sourceStatus.available) return;
      const undone=await call('designer_history',{sessionId,expectedRevision:doc.revision,action:'undo'});
      assert(!undone.error,undone.message);
    }
    throw Error('Regression history did not return to its empty baseline.');
  }
  const picture = (body, options = '') => `\\begin{circuitikz}[${options}]\n${body}\n\\end{circuitikz}`;
  async function imported(source, extra = {}) {
    const before = await read(); assert.equal(before.componentCount, 0);
    const result = await call('designer_import_tikz', {sessionId, expectedRevision: before.revision, source, replace: false, snapToGrid: false, ...extra});
    assert(!result.error, result.message);
    assert.deepEqual(result.response.structuredContent, result.data);
    return result.data;
  }
  const exported = async () => (await call('designer_export', {sessionId, format:'tikz'})).data.content;
  const saves = d => d.components.map(c => c.save);
  async function test(name, run) { await run(); checks.push(name); await undoToEmpty(); }

  await test('Independent voltage/current conventions and variable resistor/potentiometer aliases', async () => {
    let doc = await imported(picture(String.raw`\draw (0,0) to[I] (2,0) to[vR] (4,0) to[pR] (6,0);`, 'american voltages,european currents,european resistors'));
    assert.deepEqual(saves(doc).map(c=>c.id), ['european current source','variable european resistor','european potentiometer']);
    await undoToEmpty();
    doc = await imported(picture(String.raw`\draw (0,0) to[I] (2,0);`, 'european voltages,american currents'));
    assert.equal(saves(doc)[0].id, 'american current source');
  });
  await test('Sinusoidal sources remain distinct from controlled sources after export/reimport', async () => {
    let doc = await imported(picture(String.raw`\draw (0,0) to[sV] (2,0) to[sI] (4,0) to[cV] (6,0) to[cI] (8,0);`));
    const expected = ['sinusoidal voltage source','sinusoidal current source','european controlled voltage source','european controlled current source'];
    assert.deepEqual(saves(doc).map(c=>c.id), expected);
    const text = await exported(); await undoToEmpty(); doc = await imported(text);
    assert.deepEqual(saves(doc).map(c=>c.id), expected);
  });
  await test('Labels on path poles and standalone nodes preserve host symbols and all text', async () => {
    let doc = await imported(picture(String.raw`\draw (0,0) node[ocirc,label=left:\(a\)] {} to[short] (2,0) node[ocirc,label=right:\(b\)] {};
\node[circ,label=above:{$c$}] at (1,1) {};`));
    const text = saves(doc).filter(c=>c.type==='simpleText').map(c=>c.text).sort();
    assert.deepEqual(text, ['{$c$}',String.raw`\(a\)`,String.raw`\(b\)`].sort());
    assert.equal(saves(doc).filter(c=>c.type==='node' && c.id==='circ').length, 1);
    assert(saves(doc).some(c=>c.poles?.start==='ocirc' && c.poles?.end==='ocirc'));
    const code = await exported(); await undoToEmpty(); doc = await imported(code);
    assert.equal(saves(doc).filter(c=>c.type==='simpleText').length, 3);
  });
  await test('Meter t text is editable native state, follows its component, survives export/reimport and undo', async () => {
    let doc = await imported(picture(String.raw`\draw (0,0) to[rmeter,t={A},o-] (3,0) to[rmeter,t={V}] (6,0) to[rmeter,t={W}] (9,0);`, '/tikz/circuitikz/bipoles/length=1.1cm'));
    assert.deepEqual(saves(doc).map(c=>c.innerText), ['A','V','W']);
    assert(saves(doc).every(c=>Math.abs(c.scale.x-1.1/1.4)<1e-8));
    let text = await exported(); for(const label of ['A','V','W']) assert(text.includes(`t={${label}}`));
    const id = doc.components[0].id;
    const detail = await call('designer_get_component', {sessionId,id});
    assert(JSON.stringify(detail.data.editableProperties).includes('symbol:innerText'));
    const moved = await call('designer_apply_operations', {sessionId,expectedRevision:doc.revision,responseDetail:'summary',operations:[{op:'move',ids:[id],dx:1,dy:0,unit:'cm',connections:'detach'},{op:'set_properties',ids:[id],values:{'symbol:innerText':'mA'},connections:'detach'}]});
    assert(!moved.error,moved.message); assert(!('components' in moved.data));
    doc = (await call('designer_get_document',{sessionId})).data; assert.equal(saves(doc)[0].innerText,'mA');
    text = await exported(); await undoToEmpty(); doc = await imported(text);
    assert.deepEqual(saves(doc).map(c=>c.innerText), ['mA','V','W']);
  });
  await test('Plot trailing labels preserve three complete curves and labels including positions', async () => {
    const doc = await imported(picture(String.raw`\draw[blue,domain=0.7:4.7,samples=60] plot (\x,{3.0/sqrt(\x)+0.4}) node[right,black] {$R_{\mathrm j}=0$};
\draw[domain=0:4,samples=20] plot (\x,{\x/2}) node[midway,above] {$R_1$} node[right] {$R_2$};`));
    assert.equal(saves(doc).filter(c=>c.type==='plot').length,2);
    assert.equal(saves(doc).filter(c=>c.type==='simpleText').length,3);
    const first = saves(doc).find(c=>c.type==='plot'); assert.equal(first.points.length,60);
    const label = saves(doc).find(c=>c.text?.includes('mathrm'));
    assert(Math.abs(label.position.x-first.points.at(-1).x)<0.001,JSON.stringify({label,end:first.points.at(-1)}));
    assert(Math.abs(label.position.y-first.points.at(-1).y)<0.001,JSON.stringify({label,end:first.points.at(-1)}));
  });
  await test('Invisible bounding boxes never paint a frame and report the remaining layout limitation', async () => {
    const source = picture(String.raw`\path[use as bounding box] (-1,-1) rectangle (4,2);\draw (0,0)--(2,0);`);
    const before = await read();
    const rejected = await call('designer_import_tikz',{sessionId,expectedRevision:before.revision,source,snapToGrid:false});
    assert(rejected.error); assert.equal(rejected.response.structuredContent.error.code,'IMPORT_WARNINGS');
    assert.equal((await read()).componentCount,0);
    const doc = await imported(source,{allowWarnings:true});
    assert(!saves(doc).some(c=>c.type==='rect'));
    assert.equal(doc.sourceStatus.fidelity.status,'partial');
    assert.equal(doc.sourceStatus.fidelity.diagnostics[0].code,'LAYOUT_BOUNDS_NOT_CONVERTED');
  });
  await test('Text background and natural Chinese label width survive model/export/reimport', async () => {
    let doc = await imported(picture(String.raw`\node[draw,fill=yellow!30] at (0,0) {Control};\node at (2,0) {感性};\node at (2,-1) {负载};`, '/tikz/circuitikz/bipoles/length=1.1cm'));
    assert.equal(saves(doc).find(c=>c.type==='rect').fill.color.toLowerCase(),'#ffffb3');
    assert.deepEqual(saves(doc).filter(c=>c.type==='simpleText').map(c=>c.text),['感性','负载']);
    const text = await exported(); await undoToEmpty(); doc = await imported(text);
    assert(saves(doc).some(c=>c.fill?.color?.toLowerCase()==='#ffffb3'));
    assert.equal(saves(doc).filter(c=>c.type==='simpleText').length,2);
  });
  await test('Summary results retain changes and honest fidelity, dry-run stays unchanged, errors have stable codes', async () => {
    const source = picture(String.raw`\draw[domain=0:4,samples=120] plot (\x,{\x^2});`);
    const full = await imported(source); metrics.fullBytes=Buffer.byteLength(JSON.stringify(full));
    assert(full.sourceStatus.canvasUnchangedSinceImport); assert(full.sourceStatus.matchesCanvas);
    assert.equal(full.sourceStatus.fidelity.status,'unverified');
    await undoToEmpty(); const compact = await imported(source,{responseDetail:'summary'}); metrics.summaryBytes=Buffer.byteLength(JSON.stringify(compact));
    assert(!('components' in compact)); assert(!('saveFile' in compact));
    assert.equal(compact.componentCount,1); assert.equal(compact.changes.createdIds.length,1);
    assert(metrics.summaryBytes < metrics.fullBytes/3, JSON.stringify(metrics));
    const id=compact.changes.createdIds[0], operations=[{op:'move',ids:[id],dx:1,dy:0,unit:'cm',connections:'detach'}];
    const dry=await call('designer_apply_operations',{sessionId,expectedRevision:compact.revision,operations,dryRun:true,includePreview:false,responseDetail:'summary'});
    assert(!dry.error,dry.message); assert(!('components' in dry.data.proposed)); assert(!('saveFile' in dry.data.proposed));
    assert.equal((await read()).revision,compact.revision);
    const edit=await call('designer_apply_operations',{sessionId,expectedRevision:compact.revision,operations,responseDetail:'summary'}); assert(!edit.error,edit.message);
    assert.equal(edit.data.sourceStatus.canvasUnchangedSinceImport,false);
    const stale=await call('designer_apply_operations',{sessionId,expectedRevision:compact.revision,operations});
    assert(stale.error); assert.equal(stale.response.structuredContent.error.code,'REVISION_CONFLICT');
    assert.equal((await read()).revision,edit.data.revision);
  });
  fs.writeFileSync(path.join(out,'regressions.json'),JSON.stringify({checks,metrics},null,2));
  console.log('Semantic regressions:',checks.length,JSON.stringify(metrics));
  return {checks,metrics};
};
