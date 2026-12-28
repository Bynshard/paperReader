const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {isAllowedNavigation}=require('../electron/navigation.cjs');
const DEV='http://127.0.0.1:5199';
const index=path.join(path.sep==='\\'?'C:\\app':'/app','dist','index.html');
const APP=pathToFileURL(index).href;

test('navigation allows only the app page and the exact dev origin',()=>{
 const options={devUrl:DEV,appIndexPath:index};
 assert.equal(isAllowedNavigation(APP,options),true,'应用自身的 dist/index.html 必须允许');
 assert.equal(isAllowedNavigation(DEV+'/',options),true,'开发服务器 origin 必须允许');
 assert.equal(isAllowedNavigation(DEV+'/src/main.tsx',options),true,'开发服务器上的任意路径属于同一 origin');
});

test('navigation rejects prefix-matching impostors and foreign files',()=>{
 const options={devUrl:DEV,appIndexPath:index};
 // A prefix check on the raw string accepted both of these.
 assert.equal(isAllowedNavigation('http://127.0.0.1:5199@evil.example/x',options),false,'带 userinfo 的地址主机是 evil.example');
 assert.equal(isAllowedNavigation('http://127.0.0.1:5199.evil.example/',options),false,'以开发地址为前缀的外部域名');
 assert.equal(isAllowedNavigation('https://127.0.0.1:5199/',options),false,'协议不同即不同 origin');
 assert.equal(isAllowedNavigation('http://127.0.0.1:5200/',options),false,'端口不同即不同 origin');
 assert.equal(isAllowedNavigation('file:///etc/passwd',options),false,'任意其它 file:// 路径');
 assert.equal(isAllowedNavigation(pathToFileURL(path.join(path.dirname(index),'other.html')).href,options),false,'同目录的其它文件也不在名单内');
 assert.equal(isAllowedNavigation('javascript:alert(1)',options),false);
 assert.equal(isAllowedNavigation('',options),false);
});

test('navigation is closed when the app page or dev server is not configured',()=>{
 assert.equal(isAllowedNavigation(APP,{}),false,'未配置应用页面时 file:// 一律拒绝');
 assert.equal(isAllowedNavigation(APP,{devUrl:DEV}),false,'生产模式不配置 appIndexPath 也就不放行');
 assert.equal(isAllowedNavigation(DEV+'/',{appIndexPath:index}),false,'未配置 VITE_DEV_SERVER_URL 时不放行开发地址');
 assert.equal(isAllowedNavigation(APP,{appIndexPath:index}),true);
});
