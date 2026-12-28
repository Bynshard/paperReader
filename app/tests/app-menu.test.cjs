const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createMenuTemplate}=require('../electron/app-menu.cjs');

const COMMANDS=['openLibrary','quit','undo','redo','cut','copy','paste','delete','selectAll','reload','forceReload','resetZoom','zoomIn','zoomOut','toggleFullScreen','toggleDevTools','minimize','close','saveDiagnostics','saveErrors','openDiagnostics','about'];
const plain=(label)=>label.replace(/\s*\(&[A-Z]\)$/,'');
const menus=(commands={})=>createMenuTemplate(commands);
const entries=(template)=>template.flatMap(menu=>menu.submenu.filter(entry=>entry.type!=='separator'));

test('top-level menus are Chinese and keep the platform mnemonic style',()=>{
  const labels=menus().map(menu=>menu.label);
  assert.deepEqual(labels.map(plain),['文件','编辑','视图','窗口','帮助']);
  for(const label of labels)assert.match(label,/[一-龥]/);
  if(process.platform==='darwin')assert.ok(labels.every(label=>!label.includes('(&')),'macOS 系统菜单栏不显示 & 助记符');
  else assert.deepEqual(labels,['文件(&F)','编辑(&E)','视图(&V)','窗口(&W)','帮助(&H)']);
});

test('every menu item is Chinese and never falls back to an Electron role label',()=>{
  const items=entries(menus());
  assert.equal(items.length,COMMANDS.length);
  for(const item of items){
    assert.match(item.label,/[一-龥]/,`菜单项 “${item.label}” 仍是英文`);
    assert.equal(item.role,undefined,`菜单项 “${item.label}” 不能依赖 role：role 标签是 Electron 内置的英文字符串`);
    assert.equal(typeof item.click,'function',`菜单项 “${item.label}” 没有动作`);
  }
});

test('every menu item dispatches its main-process command exactly once',()=>{
  const calls=[];
  const commands=Object.fromEntries(COMMANDS.map(name=>[name,()=>calls.push(name)]));
  for(const item of entries(menus(commands)))item.click();
  assert.deepEqual([...calls].sort(),[...COMMANDS].sort());
  assert.equal(new Set(calls).size,calls.length);
});

test('a command missing from the host wiring is ignored instead of throwing',()=>{
  for(const item of entries(menus()))assert.doesNotThrow(()=>item.click());
});

test('accelerators stay unique and match the shortcuts the app already shipped',()=>{
  const items=entries(menus());
  const accelerators=items.map(item=>item.accelerator).filter(Boolean);
  assert.equal(new Set(accelerators).size,accelerators.length,'加速键不能重复');
  const byLabel=Object.fromEntries(items.map(item=>[item.label,item.accelerator]));
  assert.equal(byLabel['撤销'],'CmdOrCtrl+Z');
  assert.equal(byLabel['复制'],'CmdOrCtrl+C');
  assert.equal(byLabel['粘贴'],'CmdOrCtrl+V');
  assert.equal(byLabel['重新加载'],'CmdOrCtrl+R');
  assert.equal(byLabel['开发者工具'],process.platform==='darwin'?'Alt+Cmd+I':'Ctrl+Shift+I');
  // The renderer owns Ctrl+W for closing reader tabs, so the window-close item
  // must not steal it.
  assert.equal(byLabel['关闭窗口'],undefined);
});

test('cut/copy/paste retain native clipboard accelerators',()=>{
  const items=entries(menus());
  for(const label of ['剪切','复制','粘贴']){
    const item=items.find(candidate=>candidate.label===label);
    assert.ok(item,`缺少菜单项 ${label}`);
    assert.notEqual(item.registerAccelerator,false,`${label} 应保留系统剪贴板快捷键`);
    assert.ok(item.accelerator,`${label} 仍需显示快捷键提示`);
  }
});
