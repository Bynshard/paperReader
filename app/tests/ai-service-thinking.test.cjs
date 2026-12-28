const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const {EventEmitter}=require('node:events');
const {createAiService}=require('../electron/ai-service.cjs');

/** Codex transport is only needed for its event surface in these tests. */
class FakeCodex extends EventEmitter{
  constructor(){super();this.cancelled=[];}
  async start(){} async stop(){} async cancel(id){this.cancelled.push(id);}
  async run(){return {answer:'codex answer',model:'codex-mini'};}
  async account(){return null;} async models(){return [];}
  async login(){throw new Error('unused');} async request(){return {};}
}

async function fixture(run){
  const directory=await fs.mkdtemp(path.join(os.tmpdir(),'ai-service-'));
  try{await run(directory);}
  finally{await fs.rm(directory,{recursive:true,force:true});}
}

test('Codex questions and text translations use their own routes',()=>fixture(async(directory)=>{
  const calls=[];
  const service=createAiService({directory,openExternal:async()=>{},emit:()=>{},client:new FakeCodex(),call:async(method,params)=>{
    calls.push([method,params]);
    if(method==='translate_text')return {text:'译文'};
    if(method==='ai_prepare')return {prompt:'paper context',sources:[]};
    if(method==='ai_history')return [];
    return {};
  }});
  await service.load();
  await service.configure({provider:'codex',model:'codex-mini'});
  const translation=await service.run({paper_id:'p',question:'selected text',kind:'translate',request_id:'translation'});
  const question=await service.run({paper_id:'p',question:'question',kind:'ask',request_id:'question'});
  assert.equal(translation.answer,'译文');
  assert.equal(question.answer,'codex answer');
  assert.deepEqual(calls.find(([method])=>method==='translate_text'),['translate_text',{text:'selected text',request_id:'translation'}]);
  assert.equal(calls.some(([method])=>method==='explain'),false);
  service.stop();
}));

test('thinking is forwarded to the sidecar even when a chat-only model is set',()=>fixture(async(directory)=>{
  const calls=[];
  const call=async(method,params)=>{
    calls.push({method,params});
    return method==='explain'?{answer:'a',sources:[],reasoning:'chain'}:{ok:true};
  };
  const service=createAiService({directory,call,openExternal:async()=>{},emit:()=>{},client:new FakeCodex()});
  await service.load();
  await service.configure({provider:'api',model:'deepseek-flash',chat_model:'deepseek-v4-pro'});
  calls.length=0;
  const result=await service.run({paper_id:'p',question:'q',kind:'ask',request_id:'r-1',thinking:true});
  assert.equal(result.answer,'a');
  assert.equal(result.reasoning,'chain','回答里的思考过程要原样回传');
  const explain=calls.find((entry)=>entry.method==='explain');
  assert.equal(explain.params.thinking,true,'thinking 不能被 chat_model 覆盖逻辑吃掉');
  assert.equal(explain.params.model, undefined, '预设与旧模型回退由 sidecar 解析');

  // 未指定 thinking 时不额外注入：由 sidecar 读取已保存的 chat_thinking。
  calls.length=0;
  await service.run({paper_id:'p',question:'q',kind:'ask',request_id:'r-2'});
  assert.equal('thinking' in calls.find((entry)=>entry.method==='explain').params,false);
  service.stop();
}));

test('reasoning deltas are throttled into ai_delta without dropping the field',()=>fixture(async(directory)=>{
  const emitted=[];
  const codex=new FakeCodex();
  const service=createAiService({directory,call:async()=>({ok:true}),openExternal:async()=>{},emit:(message)=>emitted.push(message),client:codex});
  // Rust 用 reasoning；兼容旧传输层可能叫 reasoning_content。
  codex.emit('delta',{request_id:'r-9',answer:'',reasoning_content:'先计算梯度'});
  await new Promise((resolve)=>setTimeout(resolve,120));
  const first=emitted.find((message)=>message.event==='ai_delta');
  assert.ok(first,'思考增量必须立即转发，不能让前端干等');
  assert.equal(first.reasoning,'先计算梯度');
  assert.equal(first.reasoning_content,undefined,'统一使用 reasoning 字段');
  assert.equal(first.answer,'');

  codex.emit('delta',{request_id:'r-9',answer:'结论',reasoning:'先计算梯度'});
  await new Promise((resolve)=>setTimeout(resolve,120));
  const last=emitted.filter((message)=>message.event==='ai_delta').at(-1);
  assert.equal(last.answer,'结论');
  assert.equal(last.reasoning,'先计算梯度');
  service.stop();
}));

test('coalesced answer deltas do not drop the buffered reasoning field',()=>fixture(async(directory)=>{
  const emitted=[];
  const codex=new FakeCodex();
  const service=createAiService({directory,call:async()=>({ok:true}),openExternal:async()=>{},emit:(message)=>emitted.push(message),client:codex});
  // Both deltas land inside the 50 ms throttle window; the answer-only payload
  // must not silently erase the reasoning that was buffered first.
  codex.emit('delta',{request_id:'r-10',answer:'',reasoning_content:'先想一步'});
  codex.emit('delta',{request_id:'r-10',answer:'结论'});
  await new Promise((resolve)=>setTimeout(resolve,120));
  const delta=emitted.filter((message)=>message.event==='ai_delta').at(-1);
  assert.ok(delta);
  assert.equal(delta.answer,'结论');
  assert.equal(delta.reasoning,'先想一步','合并节流不能丢掉思考字段');
  service.stop();
}));

test('cancels sidecar-owned lookups even while chat is configured for Codex', () => fixture(async (directory) => {
  const methods = [];
  const call = async (method, params) => { methods.push([method, params]); return {}; };
  const client = new FakeCodex();
  const service = createAiService({directory, call, client, emit: () => {}, openExternal: async () => {}});
  await service.configure({provider:'codex',model:''});
  await service.cancel({request_id:'claim-lookup'});
  assert.deepEqual(methods.at(-1), ['ai_cancel', {request_id:'claim-lookup'}]);
  assert.deepEqual(client.cancelled, []);
}));
