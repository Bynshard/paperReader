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
 // Batch G8: the payload also carries the role bindings and the resolved QA
 // override (here the QA default mirrors the 1-Key endpoint because it is not
 // a DeepSeek host, so nothing silently points at api.deepseek.com).
 assert.deepEqual(calls[0].params,{
  base_url:config.base_url,model:config.model,api_key:config.api_key,qps:config.qps,babeldoc:'',provider_preset:'custom',chat_thinking:true,
  translation_preset_id:'translation-default',qa_preset_id:'qa-default',
  chat_upstream:config.base_url,chat_model:config.model,chat_api_key:config.api_key,chat_preset:'custom',
 });
 assert(!(await fs.readFile(file,'utf8')).includes(config.api_key));
 const visible=JSON.stringify(saved);
 assert.equal(visible.includes(config.api_key),false,'summary 绝不能回传 API Key');
 assert.equal(saved.presets.length,2);
 assert.deepEqual(saved.presets.map(entry=>entry.id),['translation-default','qa-default']);
 assert.equal(saved.presets[0].key_configured,true);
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

test('a saved key is only reused for the endpoint it was saved for',()=>fixture(async file=>{
 const {call,calls}=recorder({translation_probe:params=>({ok:true,model:params.model})});
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.load();await store.save(config);calls.length=0;
 // Same endpoint (a trailing slash is not a new endpoint): the stored key is reused.
 const same=await store.test({base_url:config.base_url+'/'});
 assert.equal(same.ok,true);
 assert.equal(calls[0].method,'translation_probe');
 assert.equal(calls[0].params.base_url,config.base_url);
 assert.equal(calls[0].params.api_key,config.api_key,'同一地址留空 Key 时复用已保存的 Key');
 // A different endpoint never receives the stored credential.
 const switched=await store.test({base_url:'https://attacker.example/v1'});
 assert.equal(switched.ok,false);
 assert.match(switched.error,/重新填写 API Key/);
 assert.equal(calls.length,1,'换地址且未填写 Key 时不应发起探测');
 assert(!JSON.stringify(calls).includes(config.api_key)||calls[0].params.api_key===config.api_key);
 assert(!JSON.stringify(switched).includes(config.api_key));
 // The renderer-facing handle('test') path is the same one.
 const viaHandle=await store.handle('test',{base_url:'https://attacker.example/v1'});
 assert.equal(viaHandle.ok,false);
 assert.match(viaHandle.error,/重新填写 API Key/);
 assert.equal(calls.length,1);
 // An explicitly typed key is forwarded to whatever address was typed.
 await store.test({base_url:'https://attacker.example/v1',api_key:'typed-key'});
 assert.equal(calls[1].params.api_key,'typed-key');
 assert.equal(calls[1].params.base_url,'https://attacker.example/v1');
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
 // Batch G4: 换了地址的草稿探测按新地址推断预设，绝不把旧 deepseek 预设带进 OpenAI/Ollama 端点。
 assert.deepEqual(calls[1].params,{base_url:'https://draft.example/v1',model:'draft-model',api_key:'draft-key',provider_preset:'custom'});
 const before = calls.length;
 const blocked = await store.test({base_url:'https://other.example/v1',model:'draft-model'});
 assert.equal(blocked.ok,false);
 assert.equal((await store.fetchModels({base_url:'https://other.example/v1'})).ok,false);
 assert.equal(calls.length,before,'the unrelated address must never receive a saved key');
 // Failure diagnostics are values, never throws.
 const failing=recorder({translation_probe:()=>({ok:false,error:'401 Key 无效'})});
 const probe=createTranslationSettings({file:file+'.probe',safeStorage,env:{},call:failing.call});
 assert.deepEqual(await probe.test({api_key:'draft-key'}),{ok:false,error:'401 Key 无效'});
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
 assert.deepEqual(TRANSLATION_SETTINGS_ACTIONS,['status','save','test','checkBabeldoc','fetchModels','setRolePreset']);
 const {call}=recorder();
 const store=createTranslationSettings({file,safeStorage,env:{},call});
 assert.deepEqual(store.actions(),['status','save','test','checkBabeldoc','fetchModels','setRolePreset']);
 assert.equal((await store.handle('status')).key_configured,false);
 await assert.rejects(store.handle('setRolePreset',{role:'qa',preset_id:'nope'}),/不存在/);
 await assert.rejects(store.handle('setRolePreset',{role:'admin',preset_id:'translation-default'}),/未知的角色绑定/);
 await assert.rejects(store.handle('setRolePreset',{role:'qa',preset_id:''}),/请选择要绑定的模型预设/);
 await assert.rejects(store.handle('setRolePreset',null),/未知的角色绑定/);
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

// ---------------------------------------------------------------------------
// Batch G8 Part B — multi-model presets, role binding and the QA gateway override
// ---------------------------------------------------------------------------

const deepseekConfig = {base_url: 'https://api.deepseek.com/v1', model: 'deepseek-flash', api_key: 'sk-deepseek-fixture', babeldoc: '', qps: 6};

test('a fresh 1-Key DeepSeek save materialises both default presets and routes QA to V4 Pro', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 const saved = await store.save(deepseekConfig);
 assert.equal(saved.translation_preset_id, 'translation-default');
 assert.equal(saved.qa_preset_id, 'qa-default');
 assert.deepEqual(saved.presets, [
  {id: 'translation-default', name: 'DeepSeek Flash（极速翻译）', provider_preset: 'deepseek', base_url: deepseekConfig.base_url, model: 'deepseek-flash', supports_thinking: true, key_configured: true, auto: true},
  {id: 'qa-default', name: 'DeepSeek V4 Pro（深度思考问答）', provider_preset: 'deepseek', base_url: deepseekConfig.base_url, model: 'deepseek-v4-pro', supports_thinking: true, key_configured: true, auto: true},
 ]);
 assert.equal(JSON.stringify(saved).includes(deepseekConfig.api_key), false, '预设摘要只能给出 key_configured');
 // 翻译继续用主配置的 flash；问答被解析成 V4 Pro 且继承同一个 Key（同源，不需要用户再输一次）。
 assert.equal(saved.model, 'deepseek-flash');
 const params = calls[0].params;
 assert.equal(params.chat_upstream, deepseekConfig.base_url);
 assert.equal(params.chat_model, 'deepseek-v4-pro');
 assert.equal(params.chat_api_key, deepseekConfig.api_key);
 assert.equal(params.chat_preset, 'deepseek');
 assert.equal(params.translation_preset_id, 'translation-default');
 assert.equal(params.qa_preset_id, 'qa-default');
 // 重启后仍能从加密文件恢复同样的预设与绑定（冷启动 main.cjs 可重放 gatewayParams）。
 const restored = createTranslationSettings({file, safeStorage, env: {}});
 const status = await restored.load();
 assert.deepEqual(status.presets, saved.presets);
 assert.equal(restored.gatewayParams().chat_model, 'deepseek-v4-pro');
 assert.equal(restored.gatewayParams().chat_api_key, deepseekConfig.api_key);
}));

test('editing the 1-Key model keeps the default presets in sync without duplicates', () => fixture(async (file) => {
 const {call} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 await store.save(deepseekConfig);
 const saved = await store.save({...deepseekConfig, model: 'deepseek-v4-pro'});
 assert.equal(saved.presets.length, 2, '1-Key 保存只同步两个默认预设，不会越存越多');
 const [translation, qa] = saved.presets;
 assert.equal(translation.id, 'translation-default');
 assert.equal(translation.model, 'deepseek-v4-pro', '翻译预设跟随主配置');
 assert.equal(translation.name, 'deepseek-v4-pro（文档翻译）');
 assert.equal(qa.model, 'deepseek-v4-pro');
 assert.equal(qa.key_configured, true, '同源预设继承主 Key');
}));

test('a G2 configuration without presets is synthesised losslessly on load', () => fixture(async (file) => {
 // 老用户：自定义中转 + 自己的模型 + Key，没有 presets / 角色绑定。
 await writeLegacy(file, {base_url: 'https://provider.example/v1', model: 'academic-test', api_key: 'legacy-secret', babeldoc: '', qps: 2});
 const store = createTranslationSettings({file, safeStorage, env: {}});
 const status = await store.load();
 assert.equal(status.error, '', '新增字段绝不能触发 invalid configuration');
 assert.equal(status.base_url, 'https://provider.example/v1');
 assert.equal(status.model, 'academic-test');
 assert.equal(status.translation_preset_id, 'translation-default');
 assert.equal(status.qa_preset_id, 'qa-default');
 assert.equal(status.presets.length, 2);
 assert.equal(status.presets[0].base_url, 'https://provider.example/v1', '合成预设必须复用老地址');
 assert.equal(status.presets[0].model, 'academic-test', '合成预设必须复用老模型');
 assert.equal(status.presets[0].key_configured, true, '同源预设继承已加密保存的 Key');
 // 非 DeepSeek 端点绝不把问答悄悄指到 api.deepseek.com（会 401/400）。
 assert.equal(status.presets[1].base_url, 'https://provider.example/v1');
 assert.equal(status.presets[1].model, 'academic-test');
 assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY, 'legacy-secret', 'Key 无损保留');
 assert.equal(store.gatewayParams().chat_upstream, 'https://provider.example/v1');

 // 老 DeepSeek 用户：问答默认升级到 V4 Pro，但翻译仍保留老模型别名。
 await writeLegacy(file + '.ds', {base_url: 'https://api.deepseek.com/v1', model: 'deepseek-chat', api_key: 'legacy-secret', babeldoc: '', qps: 6});
 const deepseek = createTranslationSettings({file: file + '.ds', safeStorage, env: {}});
 const ds = await deepseek.load();
 assert.equal(ds.presets[0].model, 'deepseek-chat');
 assert.equal(ds.presets[1].model, 'deepseek-v4-pro');
 assert.equal(deepseek.gatewayParams().chat_api_key, 'legacy-secret');
}));

test('presets inherit the main key on the same origin and require their own key across origins', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 const saved = await store.save({
  ...config,
  presets: [
   {id: 'main', name: '主模型', base_url: config.base_url, model: config.model},
   {id: 'relay', name: '中转站', provider_preset: 'openai', base_url: 'https://relay.example/v1', model: 'relay-x', api_key: 'relay-own-key', supports_thinking: false},
  ],
  translation_preset_id: 'main',
  qa_preset_id: 'relay',
 });
 assert.deepEqual(saved.presets.map((entry) => entry.id), ['main', 'relay']);
 assert.equal(saved.presets[0].key_configured, true, '同源预设无需重复输入 Key');
 assert.equal(saved.presets[1].key_configured, true);
 assert.equal(saved.presets[1].supports_thinking, false);
 assert.equal(saved.presets[1].provider_preset, 'openai');
 assert.equal(JSON.stringify(saved).includes('relay-own-key'), false, 'summary 绝不回传任何预设的 Key');
 const params = calls[0].params;
 assert.equal(params.chat_upstream, 'https://relay.example/v1');
 assert.equal(params.chat_model, 'relay-x');
 assert.equal(params.chat_api_key, 'relay-own-key');
 assert.equal(params.chat_preset, 'openai');
 assert.equal(params.qa_preset_id, 'relay');

 // 跨源且没有自己的 Key → 拒绝保存并给出可读中文提示（绝不静默保存一个必然 401 的配置）。
 // A brand-new cross-origin preset without its own key is rejected (an
 // existing one keeps its already-saved key instead).
 await assert.rejects(store.save({...config, presets: [{id: 'relay-new', base_url: 'https://another.example/v1', model: 'relay-x'}]}), /API Key/);
 // 地址、模型、id、角色绑定都要校验。
 await assert.rejects(store.save({...config, presets: [{id: 'a', base_url: 'file:///tmp/x', model: 'm'}]}), /HTTP/);
 await assert.rejects(store.save({...config, presets: [{id: 'a', base_url: config.base_url, model: ''}]}), /模型 ID/);
 await assert.rejects(store.save({...config, presets: [{id: 'bad id', base_url: config.base_url, model: 'm'}]}), /预设 ID/);
 await assert.rejects(store.save({...config, presets: [
  {id: 'dup', base_url: config.base_url, model: 'm'},
  {id: 'dup', base_url: config.base_url, model: 'm2'},
 ]}), /不能重复/);
 await assert.rejects(store.save({...config, presets: []}), /至少保留一个/);
 await assert.rejects(store.save({...config, presets: [{id: 'a', base_url: config.base_url, model: 'm'}], qa_preset_id: 'ghost'}), /请选择有效的AI 伴读问答预设/);
 // 校验失败时旧配置（含 Key）保持不变。
 assert.equal(store.summary().base_url, config.base_url);
 assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY, config.api_key);

 // 重新加载：预设与各自的 Key 都已加密持久化，同源继承依旧生效。
 const restored = createTranslationSettings({file, safeStorage, env: {}});
 const status = await restored.load();
 assert.deepEqual(status.presets.map((entry) => [entry.id, entry.key_configured]), [['main', true], ['relay', true]]);
 assert.equal(restored.gatewayParams().chat_api_key, 'relay-own-key');
}));

test('setRolePreset rebinds a role, persists it and reloads the gateway', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 await store.save({...config, presets: [
  {id: 'fast', name: '快模型', base_url: config.base_url, model: 'fast-model'},
  {id: 'deep', name: '深思考', base_url: config.base_url, model: 'deep-model'},
 ]});
 calls.length = 0;
 const bound = await store.setRolePreset({role: 'qa', preset_id: 'deep'});
 assert.equal(bound.qa_preset_id, 'deep');
 assert.equal(calls[0].method, 'reload_gateway');
 assert.equal(calls[0].params.chat_model, 'deep-model');
 assert.equal(calls[0].params.chat_api_key, config.api_key);
 assert.equal(calls[0].params.qa_preset_id, 'deep');
 assert.equal(JSON.stringify(bound).includes(config.api_key), false);
 // 重复绑定同一个预设不会触发多余的重载。
 calls.length = 0;
 await store.setRolePreset({role: 'qa', preset_id: 'deep'});
 assert.deepEqual(calls, []);
 // 绑定被加密持久化。
 const restored = createTranslationSettings({file, safeStorage, env: {}});
 const status = await restored.load();
 assert.equal(status.qa_preset_id, 'deep');
 assert.equal(restored.gatewayParams().chat_model, 'deep-model');
 // 角色与预设都要校验。
 await assert.rejects(store.setRolePreset({role: 'translation', preset_id: 'ghost'}), /不存在/);
 await assert.rejects(store.setRolePreset({role: 'reader', preset_id: 'deep'}), /未知的角色绑定/);
 await assert.rejects(store.setRolePreset({role: 'translation'}), /请选择要绑定的模型预设/);
 // handle() 走同一条路径（主进程 translation:action 白名单直接可用）。
 const viaHandle = await store.handle('setRolePreset', {role: 'translation', preset_id: 'fast'});
 assert.equal(viaHandle.translation_preset_id, 'fast');
}));

test('default presets follow the new provider while retained independent keys stay private', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 const saved = await store.save(deepseekConfig);
 const added = await store.save({...saved, presets: [...saved.presets,
   {id:'relay',base_url:'https://relay.example/v1',model:'relay',api_key:'relay-private-key'},
 ]});
 const updated = await store.save({...added, provider_preset:'custom', base_url:'http://127.0.0.1:11434/v1', model:'local', api_key:''});
 assert.equal(updated.presets.find((preset) => preset.id === 'translation-default').model, 'local');
 assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY, '', 'restart clears any inherited provider credential');
 assert.equal(updated.presets.find((preset) => preset.id === 'relay').key_configured, true);
 assert.equal(JSON.stringify(updated).includes('relay-private-key'), false);
 await store.test({preset_id:'relay',base_url:'https://relay.example/v1', model:'relay'});
 assert.equal(calls.at(-1).params.api_key, 'relay-private-key');
}));
test('customised presets survive a later 1-Key save and keep their own key', () => fixture(async (file) => {
 const {call, calls} = recorder();
 const store = createTranslationSettings({file, safeStorage, env: {}, call});
 await store.load();
 await store.save({...config, presets: [
  {id: 'main', base_url: config.base_url, model: config.model},
  {id: 'relay', base_url: 'https://relay.example/v1', model: 'relay-x', api_key: 'relay-own-key'},
 ], translation_preset_id: 'main', qa_preset_id: 'relay'});
 calls.length = 0;
 // 用户之后只改 1-Key 表单（不传 presets）：默认预设重新同步，自定义中转预设及其 Key 原样保留。
 const saved = await store.save({...config, model: 'academic-test-v2'});
 const byId = new Map(saved.presets.map((entry) => [entry.id, entry]));
 assert.equal(byId.has('relay'), true, '自定义预设不能被 1-Key 保存清掉');
 assert.equal(byId.get('relay').key_configured, true);
 assert.equal(byId.get('translation-default').model, 'academic-test-v2');
 assert.equal(byId.has('main'), false, '旧的自动镜像预设被新默认值取代，不会重复堆积');
 assert.equal(saved.qa_preset_id, 'relay', '角色绑定仍指向用户选的中转预设');
 assert.equal(calls.at(-1).params.chat_upstream, 'https://relay.example/v1');
}));

test('AI-01: two endpoints — environment carries only the translation endpoint and chat_* stays a separate override',()=>fixture(async file=>{
 const {call,calls}=recorder();
 const store=createTranslationSettings({file,safeStorage,env:{},call});await store.load();
 const input={
  base_url:'https://translate.example/v1',model:'translate-model',api_key:'translate-key',babeldoc:'',qps:3,
  presets:[
   {id:'tr',name:'翻译端点',provider_preset:'custom',base_url:'https://translate.example/v1',model:'translate-model'},
   {id:'qa',name:'问答端点',provider_preset:'custom',base_url:'https://qa.example/v1',model:'qa-model',api_key:'qa-key'},
  ],
  translation_preset_id:'tr',qa_preset_id:'qa',
 };
 const saved=await store.save(input);
 assert.equal(saved.translation_preset_id,'tr');
 assert.equal(saved.qa_preset_id,'qa');
 // 子进程环境只描述翻译端点；问答覆盖绝不能混进 MOONLIGHT_UPSTREAM。
 const env=store.environment();
 assert.equal(env.MOONLIGHT_UPSTREAM,'https://translate.example/v1');
 assert.equal(env.MOONLIGHT_MODEL,'translate-model');
 assert.equal(env.MOONLIGHT_UPSTREAM_KEY,'translate-key');
 assert.equal(Object.keys(env).some(key=>/chat/i.test(key)),false,'environment 不得携带任何 chat_* 变量');
 assert.equal(JSON.stringify(env).includes('qa-key'),false,'问答端点的 Key 不得进入子进程环境');
 // reload_gateway 把翻译端点作为主上游，问答端点只走 chat_*。
 assert.equal(calls.at(-1).method,'reload_gateway');
 const params=store.gatewayParams();
 assert.equal(params.base_url,'https://translate.example/v1');
 assert.equal(params.model,'translate-model');
 assert.equal(params.api_key,'translate-key');
 assert.equal(params.provider_preset,'custom');
 assert.equal(params.chat_upstream,'https://qa.example/v1');
 assert.equal(params.chat_model,'qa-model');
 assert.equal(params.chat_api_key,'qa-key');
 assert.equal(calls.at(-1).params.chat_upstream,'https://qa.example/v1');
 // 冷启动从加密文件恢复后仍是同一套划分，不会互换。
 const restored=createTranslationSettings({file,safeStorage,env:{}});await restored.load();
 assert.equal(restored.environment().MOONLIGHT_UPSTREAM,'https://translate.example/v1');
 assert.equal(restored.environment().MOONLIGHT_MODEL,'translate-model');
 assert.equal(restored.environment().MOONLIGHT_UPSTREAM_KEY,'translate-key');
 assert.equal(restored.gatewayParams().base_url,'https://translate.example/v1');
 assert.equal(restored.gatewayParams().chat_upstream,'https://qa.example/v1');
 assert.equal(restored.gatewayParams().chat_api_key,'qa-key');
}));

test('keyless local settings survive restart without the OS keyring', () => fixture(async file => {
  const locked = {getSelectedStorageBackend: () => 'basic_text', isEncryptionAvailable: () => false};
  const make = () => createTranslationSettings({file, safeStorage: locked, env: {}});
  const local = {...config, base_url: 'http://localhost:11434/v1', api_key: ''};
  await make().save(local);
  const restored = make();
  assert.equal((await restored.load()).model, local.model);
  const contents = await fs.readFile(file, 'utf8');
  await assert.rejects(restored.save({...local, api_key: 'keep-this-secret'}), /凭据存储/);
  assert.equal(await fs.readFile(file, 'utf8'), contents);

  const encrypted = createTranslationSettings({file, safeStorage, env: {}});
  await encrypted.save(config);
  const protectedContents = await fs.readFile(file, 'utf8');
  const unavailable = make();
  assert.ok((await unavailable.load()).error);
  await assert.rejects(unavailable.save(local), /凭据存储/);
  assert.equal(await fs.readFile(file, 'utf8'), protectedContents);
}));

test('company v2 provider credentials survive migration, switching services and restart', () => fixture(async file => {
  const profiles = {
    deepseek: {base_url:'https://api.deepseek.com', model:'deepseek-flash', qps:3, api_key:'company-deepseek-key'},
    opencode_go: {base_url:'https://opencode.ai/inference/go/openai/v1', model:'company-go-model', qps:2, api_key:'company-go-key'},
    custom: {base_url:'https://relay.example/v1', model:'company-relay', qps:5, api_key:'company-relay-key'},
  };
  const old = {version:2, provider:'opencode_go', babeldoc:'', profiles};
  await fs.writeFile(file, JSON.stringify({encrypted:safeStorage.encryptString(JSON.stringify(old)).toString('base64')}));
  const {call,calls} = recorder();
  const store = createTranslationSettings({file,safeStorage,env:{},call});
  const status = await store.load();
  assert.equal(status.provider_preset, 'opencode_go');
  assert.equal(store.gatewayParams().chat_model, profiles.opencode_go.model);
  assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY, profiles.opencode_go.api_key);
  for (const p of Object.values(profiles)) assert(!JSON.stringify(status).includes(p.api_key));
  await store.test({...status.profiles.deepseek, provider_preset:'deepseek'});
  assert.equal(calls.at(-1).params.api_key, profiles.deepseek.api_key);
  await store.save({...status.profiles.custom, provider_preset:'custom', babeldoc:''});
  assert.equal(store.environment().MOONLIGHT_UPSTREAM_KEY, profiles.custom.api_key);
  const restored = createTranslationSettings({file,safeStorage,env:{},call});
  await restored.load();
  await restored.save({...status.profiles.opencode_go, provider_preset:'opencode_go', babeldoc:''});
  assert.equal(restored.gatewayParams().api_key, profiles.opencode_go.api_key);
  const changed = {...status.profiles.opencode_go, provider_preset:'opencode_go', base_url:'https://other.example/v1'};
  await assert.rejects(restored.save(changed), /API Key/);
  assert.equal((await restored.test(changed)).ok, false);
  assert.equal((await restored.fetchModels(changed)).ok, false);
  const locked = createTranslationSettings({file,safeStorage:{...safeStorage, isEncryptionAvailable:()=>false},env:{}});
  await locked.load();
  await assert.rejects(locked.save({base_url:'http://localhost:11434/v1',model:'local',qps:1}), /凭据存储/);
}));
