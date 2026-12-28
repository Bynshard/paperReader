const {test}=require('node:test');
const assert=require('node:assert/strict');
const {sanitizeIpcError}=require('../electron/user-errors.cjs');
test('backup RPC errors hide channel names, stacks and credentials',()=>{
  const raw=new Error("Error invoking remote method 'library:backup': Error: 备份文件校验失败: Bearer secret-token-123 api_key=sk-abcdefgh12345678\n    at ipcMain (/app/electron/main.cjs:913:5)");
  const message=sanitizeIpcError(raw);
  assert.match(message,/备份文件校验失败/);
  assert.doesNotMatch(message,/library:backup/);
  assert.doesNotMatch(message,/ipcMain|main\.cjs/);
  assert.doesNotMatch(message,/secret-token-123|sk-abcdefgh/);
  assert.match(message,/已隐藏/);
});
