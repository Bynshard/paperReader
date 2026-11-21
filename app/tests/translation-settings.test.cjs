const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {createTranslationSettings,TRANSLATION_SETTINGS_ACTIONS,appInfoSummary}=require('../electron/translation-settings.cjs');
const safeStorage={getSelectedStorageBackend:()=> 'gnome_libsecret',isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from('encrypted:'+Buffer.from(s).toString('base64')),decryptString:b=>Buffer.from(b.toString().slice(10),'base64').toString()};
const config={base_url:'https://provider.example/v1',model:'academic-test',api_key:'fixture-secret-value',babeldoc:'',qps:2};
async function fixture(run){const directory=await fs.mkdtemp(path.join(os.tmpdir(),'translation-settings-'));try{await run(path.join(directory,'settings.json'),directory);}finally{await fs.rm(directory,{recursive:true,force:true});}}
function recorder(handler={}){
  const calls=[];
  return {calls,call:async(method,params,timeout)=>{
    calls.push({method,params,timeout});
    const reply=handler[method];
    if(typeof reply==='function')return reply(params);
    if(reply===undefined)return method==='reload_gateway'?{ok:true,model:params.model}:{ok:true};
    return reply;
  }};
}

test('encrypted configuration round-trips into the sidecar environment without returning a key',()=>fixture(async file=>{
 const {call,calls}=recorder();
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.load();
 assert.equal(store.summary().key_configured,false);
 const saved=await store.save(config);
 assert.equal(saved.pending_restart,false);
 assert.equal(saved.error,'');
 assert.equal(saved.api_key,undefined);
 assert.deepEqual(calls.map(entry=>entry.method),['reload_gateway']);
 assert.deepEqual(calls[0].params,{base_url:config.base_url,model:config.model,api_key:config.api_key,qps:config.qps,babeldoc:'',provider_preset:'custom',chat_thinking:true});
 assert(!(await fs.readFile(file,'utf8')).includes(config.api_key));
 const restored=createTranslationSettings({file,safeStorage,env:{}});await restored.load();
 assert.equal(restored.summary().pending_restart,false);assert.equal(restored.environment().MOONLIGHT_UPSTREAM_KEY,config.api_key);
 assert.equal(restored.environment().MOONLIGHT_MODEL,config.model);
}));

test('saved configuration hot-reloads the gateway without asking for a restart',()=>fixture(async file=>{
 const {call,calls}=recorder({reload_gateway:params=>({ok:true,model:params.model,base_url:params.base_url})});
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.load();
 const saved=await store.save(config);
 assert.equal(saved.pending_restart,false);
 assert.equal(saved.error,'');
 assert.equal(calls[0].method,'reload_gateway');
 assert.equal(calls[0].params.model,config.model);
 assert.equal(typeof calls[0].timeout,'number');
 // The sidecar contract stays hot: a later save reloads again.
 const second=await store.save({...config,model:'academic-test-v2'});
 assert.equal(second.pending_restart,false);
 assert.deepEqual(calls.map(entry=>entry.method),['reload_gateway','reload_gateway']);
 assert.equal(calls[1].params.model,'academic-test-v2');
}));

test('a failed hot reload keeps pending_restart and reports a readable reason',()=>fixture(async file=>{
 const {call}=recorder({reload_gateway:()=>{throw new Error('sidecar is not running');}});
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.load();
 const saved=await store.save(config);
 assert.equal(saved.pending_restart,true);
 assert.match(saved.error,/立即生效失败/);
 assert.match(saved.error,/sidecar is not running/);
 const rejected=recorder({reload_gateway:()=>({ok:false,error:'模型网关重建失败：API 地址必须是 http(s) 地址'})});
 const other=createTranslationSettings({file:file+'.other',safeStorage,env:{},call:rejected.call});
 const failed=await other.save(config);
 assert.equal(failed.pending_restart,true);
 assert.match(failed.error,/模型网关重建失败/);
 // The configuration itself is still persisted for the next restart.
 const restored=createTranslationSettings({file,safeStorage,env:{}});await restored.load();
 assert.equal(restored.environment().MOONLIGHT_MODEL,config.model);
}));

test('without a sidecar channel a save still requires a restart',()=>fixture(async file=>{
 const store=createTranslationSettings({file,safeStorage,env:{}});await store.load();
 const saved=await store.save(config);
 assert.equal(saved.pending_restart,true);
 assert.equal(saved.error,'');
 assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY,config.api_key);
}));

test('test action probes the connection with translation_probe',()=>fixture(async file=>{
 const {call,calls}=recorder({translation_probe:params=>({ok:true,latency_ms:37,model:params.model})});
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.save(config);calls.length=0;
 const result=await store.test({base_url:config.base_url,model:config.model,api_key:''});
 assert.equal(result.ok,true);
 assert.equal(result.latency_ms,37);
 assert.equal(result.model,config.model);
 assert.equal(calls[0].method,'translation_probe');
 assert.equal(calls[0].params.api_key,config.api_key,'留空 Key 时复用已保存的 Key');
 assert.equal(calls[0].params.base_url,config.base_url);
 // A typed (not yet saved) key and model are forwarded as-is.
 await store.test({base_url:'https://draft.example/v1',model:'draft-model',api_key:'draft-key'});
 assert.deepEqual(calls[1].params,{base_url:'https://draft.example/v1',model:'draft-model',api_key:'draft-key'});
 // Failure diagnostics are values, never throws.
 const failing=recorder({translation_probe:()=>({ok:false,error:'401 Key 无效'})});
 const probe=createTranslationSettings({file:file+'.probe',safeStorage,env:{},call:failing.call});
 assert.deepEqual(await probe.test({}),{ok:false,error:'401 Key 无效'});
 // Without a sidecar channel the action refuses instead of pretending success.
 const offline=createTranslationSettings({file:file+'.offline',safeStorage,env:{}});
 await assert.rejects(offline.test({}),/sidecar 未连接/);
}));

test('checkBabeldoc action forwards the selected executable path',()=>fixture(async(file,directory)=>{
 const binary=path.join(directory,'babeldoc');
 await fs.writeFile(binary,'#!/bin/sh\necho "babeldoc 0.6.0"\n',{mode:0o755});
 const {call,calls}=recorder({check_babeldoc:params=>({ok:true,path:params.path,version:'babeldoc 0.6.0'})});
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.load();
 await store.save({...config,babeldoc:binary});calls.length=0;
 const found=await store.checkBabeldoc({});
 assert.deepEqual(found,{ok:true,path:binary,version:'babeldoc 0.6.0'});
 assert.equal(calls[0].method,'check_babeldoc');
 assert.deepEqual(calls[0].params,{path:binary});
 // An explicit path wins over the saved one.
 await store.checkBabeldoc({path:'/opt/babeldoc/bin/babeldoc'});
 assert.deepEqual(calls[1].params,{path:'/opt/babeldoc/bin/babeldoc'});
 // Nothing configured: the sidecar decides from PATH/env.
 const bare=recorder({check_babeldoc:()=>({ok:true,path:'/usr/local/bin/babeldoc'})});
 const store2=createTranslationSettings({file:file+'.bare',safeStorage,env:{},call:bare.call});
 assert.deepEqual(await store2.checkBabeldoc({}),{ok:true,path:'/usr/local/bin/babeldoc'});
 assert.deepEqual(bare.calls[0].params,{});
}));

test('translation action whitelist covers diagnostics and rejects unknown actions',()=>fixture(async file=>{
 assert.deepEqual(TRANSLATION_SETTINGS_ACTIONS,['status','save','test','checkBabeldoc','fetchModels']);
 const {call}=recorder();
 const store=createTranslationSettings({file,safeStorage,env:{},call});
 assert.deepEqual(store.actions(),['status','save','test','checkBabeldoc','fetchModels']);
 assert.equal((await store.handle('status')).key_configured,false);
 await assert.rejects(store.handle('pickBabeldoc'),/未知翻译配置操作/);
 await assert.rejects(store.handle('restart'),/未知翻译配置操作/);
 await assert.rejects(store.handle('unknown'),/未知翻译配置操作/);
}));

test('empty key retains only the same endpoint; invalid addresses and rates are rejected',()=>fixture(async file=>{
 const {call}=recorder();
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.save(config);
 await store.save({...config,api_key:''});assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY,config.api_key);
 await assert.rejects(store.save({...config,base_url:'https://other.example/v1',api_key:''}),/Key/);
 for(const base_url of ['file:///tmp/a','https://user:password@example.test/v1','https://example.test/v1?key=bad','https://example.test/v1/chat/completions'])await assert.rejects(store.save({...config,base_url}));
 await assert.rejects(store.save({...config,qps:0}));assert.equal(store.summary().base_url,config.base_url);
}));

test('unavailable keychain never writes plaintext or mutates current configuration',()=>fixture(async file=>{
 const {call,calls}=recorder();
 const store=createTranslationSettings({file,safeStorage:{getSelectedStorageBackend:()=> 'basic_text',isEncryptionAvailable:()=>false},env:{},call});
 await assert.rejects(store.save(config),/凭据存储/);assert.equal(store.summary().key_configured,false);await assert.rejects(fs.access(file));
 assert.deepEqual(calls,[]);
}));

test('a fresh install defaults to DeepSeek so one API key is enough', () => fixture(async (file) => {
 const store = createTranslationSettings({file, safeStorage, env: {}});
 const status = await store.load();
 assert.equal(status.provider_preset, 'deepseek');
 assert.equal(status.base_url, 'https://api.deepseek.com/v1');
 assert.equal(status.model, 'deepseek-flash');
 assert.equal(status.chat_thinking, true);
 assert.equal(status.key_configured, false);
 assert.equal(store.environment().MOONLIGHT_UPSTREAM, 'https://api.deepseek.com/v1');
 assert.equal(store.environment().MOONLIGHT_MODEL, 'deepseek-flash');
 assert.equal(store.environment().MOONLIGHT_PRESET, 'deepseek', 'sidecar environment must carry the preset');
}));

test('the sidecar environment carries the saved preset so a restart keeps the dialect', () => fixture(async (file) => {
 const {call} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 // 老用户/中转站保存后重启：若环境不导出 MOONLIGHT_PRESET，library.rs 会回退
 // deepseek 并给 OpenAI 端点注入 thinking 字段（G4 修复的回归点）。
 await store.save({...config, provider_preset: 'custom'});
 assert.equal(store.environment().MOONLIGHT_PRESET, 'custom');
 const restored = createTranslationSettings({file, safeStorage, env: {}});
 await restored.load();
 assert.equal(restored.environment().MOONLIGHT_PRESET, 'custom');
 assert.equal(restored.summary().provider_preset, 'custom');
}));

test('a connection probe forwards the preset being edited and infers it when absent', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 await store.save({...config, provider_preset: 'deepseek'});
 await store.test({base_url: 'https://api.openai.com/v1', model: 'gpt-test', api_key: 'draft-key', provider_preset: 'openai'});
 assert.equal(calls.at(-1).method, 'translation_probe');
 assert.equal(calls.at(-1).params.provider_preset, 'openai', 'the preset shown in the dialog wins');
 // 未显式传 preset 但换了地址：按新地址推断，绝不继承旧 deepseek。
 await store.test({base_url: 'https://api.openai.com/v1', model: 'gpt-test', api_key: 'draft-key'});
 assert.equal(calls.at(-1).params.provider_preset, 'custom');
 await store.test({base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', api_key: 'draft-key'});
 assert.equal(calls.at(-1).params.provider_preset, 'deepseek');
 // 地址没变时保持不传，由 sidecar 复用已保存的预设。
 await store.test({model: config.model, api_key: 'draft-key'});
 assert.equal(calls.at(-1).params.provider_preset, undefined);
}));

test('environment overrides win and a non-DeepSeek endpoint is a custom preset', () => fixture(async (file) => {
 const relay = createTranslationSettings({file, safeStorage, env: {
   MOONLIGHT_UPSTREAM: 'https://relay.example/v1', MOONLIGHT_MODEL: 'relay-model', MOONLIGHT_UPSTREAM_KEY: 'env-key',
 }});
 assert.equal(relay.summary().provider_preset, 'custom');
 assert.equal(relay.summary().base_url, 'https://relay.example/v1');
 assert.equal(relay.summary().model, 'relay-model');
 const deepseek = createTranslationSettings({file: file + '.ds', safeStorage, env: {MOONLIGHT_UPSTREAM: 'https://api.deepseek.com/v1'}});
 assert.equal(deepseek.summary().provider_preset, 'deepseek');
 assert.equal(deepseek.summary().model, 'deepseek-flash');
}));

async function writeLegacy(file, legacy) {
 await fs.writeFile(file, JSON.stringify({encrypted: safeStorage.encryptString(JSON.stringify(legacy)).toString('base64')}), {mode: 0o600});
}

test('legacy encrypted settings without the new fields load losslessly', () => fixture(async (file) => {
 // 升级前的老文件：有 Key 与自定义地址，但没有 provider_preset / chat_thinking。
 await writeLegacy(file, {base_url: 'https://provider.example/v1', model: 'academic-test', api_key: 'legacy-secret', babeldoc: '', qps: 2});
 const store = createTranslationSettings({file, safeStorage, env: {}});
 const status = await store.load();
 assert.equal(status.base_url, 'https://provider.example/v1', '绝不能篡改老用户的 Base URL');
 assert.equal(status.model, 'academic-test', '绝不能篡改老用户的模型');
 assert.equal(status.provider_preset, 'custom');
 assert.equal(status.chat_thinking, true, '缺失 chat_thinking 时补 true');
 assert.equal(status.error, '', '新增字段绝不能导致 invalid configuration');
 assert.equal(status.key_configured, true);

 // 老版本的 DeepSeek 地址 → 推断 deepseek 预设，但保留老模型别名不升级。
 await writeLegacy(file + '.ds', {base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: 'legacy-secret', babeldoc: '', qps: 2});
 const deepseek = createTranslationSettings({file: file + '.ds', safeStorage, env: {}});
 await deepseek.load();
 assert.equal(deepseek.summary().provider_preset, 'deepseek');
 assert.equal(deepseek.summary().model, 'deepseek-chat');

 // 新字段是垃圾值也不报错，按地址重新推断。
 await writeLegacy(file + '.junk', {base_url: 'https://provider.example/v1', model: 'legacy-model', api_key: 'legacy-secret', babeldoc: '', qps: 2, provider_preset: 'weird', chat_thinking: 'yes'});
 const junk = createTranslationSettings({file: file + '.junk', safeStorage, env: {}});
 await junk.load();
 assert.equal(junk.summary().provider_preset, 'custom');
 assert.equal(junk.summary().chat_thinking, true);
}));

test('chat_thinking and provider_preset survive save, hot reload and a reload', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 const saved = await store.save({...config, provider_preset: 'openai', chat_thinking: false});
 assert.equal(saved.chat_thinking, false);
 assert.equal(saved.provider_preset, 'openai');
 assert.equal(calls[0].method, 'reload_gateway');
 assert.equal(calls[0].params.chat_thinking, false);
 assert.equal(calls[0].params.provider_preset, 'openai');
 const restored = createTranslationSettings({file, safeStorage, env: {}});
 await restored.load();
 assert.equal(restored.summary().chat_thinking, false);
 assert.equal(restored.summary().provider_preset, 'openai');
 // 非布尔输入不会覆盖已保存的偏好。
 await store.save({...config, provider_preset: 'custom', chat_thinking: 'yes'});
 assert.equal(store.summary().chat_thinking, false);
}));

test('fetchModels pulls the sidecar model list with the saved or draft key', () => fixture(async (file) => {
 const {call, calls} = recorder({fetch_models: () => ({models: ['deepseek-v4-pro', 'deepseek-flash', 'deepseek-flash', '  ']})});
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 await store.save({...config});
 calls.length = 0;
 const listed = await store.fetchModels({base_url: config.base_url, api_key: ''});
 assert.deepEqual(listed, {ok: true, models: ['deepseek-v4-pro', 'deepseek-flash']});
 assert.equal(calls[0].method, 'fetch_models');
 assert.deepEqual(calls[0].params, {base_url: config.base_url, api_key: config.api_key}, '留空 Key 时复用已保存的 Key');
 assert.equal(calls[0].timeout, 15000, '拉取模型使用 15s 超时');
 // 草稿 Key 优先：尚未保存也能拉取。
 await store.fetchModels({base_url: 'https://draft.example/v1', api_key: 'draft-key'});
 assert.deepEqual(calls[1].params, {base_url: 'https://draft.example/v1', api_key: 'draft-key'});
 // 失败是值而不是抛出，并且绝不把 Key 拼进错误信息。
 const denied = recorder({fetch_models: () => { throw new Error('401 unauthorized: Bearer sk-live-secret-value'); }});
 const failing = createTranslationSettings({file: file + '.denied', safeStorage, env: {}, call: denied.call});
 const failure = await failing.fetchModels({base_url: 'https://relay.example/v1', api_key: 'sk-live-secret-value'});
 assert.equal(failure.ok, false);
 assert.equal(failure.error.includes('sk-live-secret-value'), false, 'Key 不能进入错误信息');
 assert.match(failure.error, /401/);
 // 缺少 Key 时是可读中文值（地址缺失同样走中文提示，见上一分支）。
 assert.match((await failing.fetchModels({base_url: 'https://relay.example/v1'})).error, /API Key/);
 assert.match((await failing.fetchModels({base_url: 'https://relay.example/v1', api_key: '   '})).error, /API Key/);
 const offline = createTranslationSettings({file: file + '.offline', safeStorage, env: {MOONLIGHT_UPSTREAM: 'https://relay.example/v1'}});
 assert.match((await offline.fetchModels({api_key: 'draft-secret'})).error, /sidecar 未连接/);
 // handle() 走了同一条路径（IPC 白名单不会与实现漂移）。
 assert.deepEqual(await store.handle('fetchModels', {base_url: config.base_url}), {ok: true, models: ['deepseek-v4-pro', 'deepseek-flash']});
}));

test('app:info prefers the live saved settings over the boot-time environment', () => {
 // 设置已加载：实时值必须压过启动时的环境变量（C03 修复的核心）。
 const env = {MOONLIGHT_MODEL: 'stale-model', MOONLIGHT_UPSTREAM_KEY: 'stale-env-key', MOONLIGHT_UPSTREAM: 'https://stale.example/v1'};
 assert.deepEqual(
  appInfoSummary({base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', provider_preset: 'deepseek', key_configured: true, chat_thinking: false}, env),
  {model: 'deepseek-flash', credentialConfigured: true, providerPreset: 'deepseek', chatThinking: false},
 );
 // 设置尚未加载（sidecar 启动前）：回退环境变量，并按地址推断预设。
 assert.deepEqual(
  appInfoSummary(null, {MOONLIGHT_MODEL: 'env-model', MOONLIGHT_UPSTREAM_KEY: 'env-key', MOONLIGHT_UPSTREAM: 'https://relay.example/v1'}),
  {model: 'env-model', credentialConfigured: true, providerPreset: 'custom', chatThinking: true},
 );
 // 全新安装：没有 env 也必须是 DeepSeek 默认 + 未配置 + 默认开思考。
 assert.deepEqual(appInfoSummary(null, {}), {model: 'deepseek-flash', credentialConfigured: false, providerPreset: 'deepseek', chatThinking: true});
 // 保存后清空 Key 之外的变化也要实时反映（这里模型改成新值）。
 assert.deepEqual(appInfoSummary({base_url: 'https://relay.example/v1', model: 'relay-v2', key_configured: false, chat_thinking: true}, env), {
  model: 'relay-v2', credentialConfigured: false, providerPreset: 'custom', chatThinking: true,
 });
});
