import {render,screen,fireEvent,waitFor} from '@testing-library/react';
import {beforeEach,describe,it,expect,vi} from 'vitest';
import TranslationSettings from '../src/TranslationSettings';
const {action}=vi.hoisted(()=>({action:vi.fn()}));
vi.mock('../src/api',()=>({api:{translationAction:action}}));

/** 从未配置过（首次安装）：主进程会返回空地址，前端按 DeepSeek 预填。 */
const fresh={base_url:'',model:'',babeldoc:'',qps:2,key_configured:false,pending_restart:false};
/** 升级前的老配置：自定义第三方地址 + 老模型，没有 provider_preset/chat_thinking。 */
const legacy={base_url:'https://provider.example/v1',model:'qwen-mt',babeldoc:'',qps:6,key_configured:true,pending_restart:false};

beforeEach(()=>{action.mockReset();});

describe('translation API configuration',()=>{
 it('provides editable API settings, clears the key after saving and shows explicit restart',async()=>{
  action.mockImplementation(async(name:string,input:any)=>name==='status'?fresh:name==='save'?{...fresh,...input,api_key:undefined,key_configured:true,pending_restart:true}:{});
  render(<TranslationSettings/>);
  fireEvent.change(await screen.findByLabelText('翻译 API 地址'),{target:{value:'https://provider.example/v1'}});
  fireEvent.change(screen.getByLabelText('翻译 API Key'),{target:{value:'fixture-secret'}});
  fireEvent.change(screen.getByLabelText('翻译模型 ID'),{target:{value:'academic-model'}});
  fireEvent.click(screen.getByRole('button',{name:'保存翻译配置'}));
  await screen.findByRole('button',{name:'重启并应用配置'});
  await waitFor(()=>expect((screen.getByLabelText('翻译 API Key') as HTMLInputElement).value).toBe(''));
  expect(action).toHaveBeenCalledWith('save',expect.objectContaining({base_url:'https://provider.example/v1',model:'academic-model',api_key:'fixture-secret'}));
 });

 it('prefills DeepSeek for a fresh install and lets the preset pills swap provider',async()=>{
  action.mockImplementation(async(name:string)=>name==='status'?fresh:{});
  render(<TranslationSettings/>);
  const url=await screen.findByLabelText('翻译 API 地址') as HTMLInputElement;
  const model=screen.getByLabelText('翻译模型 ID') as HTMLInputElement;
  await waitFor(()=>expect(url.value).toBe('https://api.deepseek.com/v1'));
  expect(model.value).toBe('deepseek-flash');
  expect(screen.getByRole('button',{name:/DeepSeek 官方/}).getAttribute('aria-pressed')).toBe('true');
  // 1-Key 引导：DeepSeek 官方入口与模型说明必须可见。
  expect(screen.getByText(/platform\.deepseek\.com/)).toBeTruthy();
  expect(screen.getByText(/deepseek-flash/)).toBeTruthy();

  fireEvent.click(screen.getByRole('button',{name:/OpenAI 兼容接口/}));
  expect((screen.getByLabelText('翻译 API 地址') as HTMLInputElement).value).toBe('https://api.openai.com/v1');
  fireEvent.click(screen.getByRole('button',{name:/自定义中转/}));
  expect(screen.getByRole('button',{name:/自定义中转/}).getAttribute('aria-pressed')).toBe('true');
  // 切到自定义不清空已填地址，让用户在其上修改。
  expect((screen.getByLabelText('翻译 API 地址') as HTMLInputElement).value).toBe('https://api.openai.com/v1');
 });

 it('recalls the saved OpenCode Go profile when switching providers and clears the draft key',async()=>{
  const go={base_url:'https://opencode.ai/inference/go/openai/v1',model:'company-model',qps:4,key_configured:true};
  action.mockImplementation(async(name:string)=>name==='status'?{...legacy,profiles:{opencode_go:go}}:{});
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  const key=screen.getByLabelText('翻译 API Key') as HTMLInputElement;
  fireEvent.change(key,{target:{value:'previous-service-draft'}});
  fireEvent.click(screen.getByRole('button',{name:'OpenCode Go'}));
  expect((screen.getByLabelText('翻译 API 地址') as HTMLInputElement).value).toBe(go.base_url);
  expect((screen.getByLabelText('翻译模型 ID') as HTMLInputElement).value).toBe(go.model);
  expect((screen.getByLabelText('翻译 QPS') as HTMLInputElement).value).toBe('4');
  expect(key.value).toBe('');
  expect(key.placeholder).toContain('已配置');
  fireEvent.click(screen.getByRole('button',{name:'保存翻译配置'}));
  await waitFor(()=>expect(action).toHaveBeenCalledWith('save',expect.objectContaining({provider_preset:'opencode_go',api_key:''})));
 });

 it('keeps the typed API key when the Base URL is edited',async()=>{
  action.mockImplementation(async(name:string)=>name==='status'?legacy:{});
  render(<TranslationSettings/>);
  const url=await screen.findByLabelText('翻译 API 地址');
  const key=screen.getByLabelText('翻译 API Key') as HTMLInputElement;
  fireEvent.change(key,{target:{value:'draft-secret-key'}});
  fireEvent.change(url,{target:{value:'https://changed.example/v1'}});
  expect(key.value).toBe('draft-secret-key');
 });

 it('keeps a legacy third-party endpoint untouched and marks it as custom',async()=>{
  action.mockImplementation(async(name:string)=>name==='status'?legacy:{});
  render(<TranslationSettings/>);
  const url=await screen.findByLabelText('翻译 API 地址') as HTMLInputElement;
  expect(url.value).toBe('https://provider.example/v1');
  expect((screen.getByLabelText('翻译模型 ID') as HTMLInputElement).value).toBe('qwen-mt');
  expect(screen.getByRole('button',{name:/自定义中转/}).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole('button',{name:/DeepSeek 官方/}).getAttribute('aria-pressed')).toBe('false');
 });

 it('pulls the model list from the sidecar and fills the datalist',async()=>{
  action.mockImplementation(async(name:string)=>{
   if(name==='status')return legacy;
   if(name==='fetchModels')return {ok:true,models:['deepseek-v4-pro','relay-model-x']};
   return {};
  });
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.change(screen.getByLabelText('翻译 API Key'),{target:{value:'draft-key'}});
  fireEvent.click(screen.getByRole('button',{name:'拉取模型列表'}));
  await screen.findByText(/已拉取 2 个可用模型/);
  expect(action).toHaveBeenCalledWith('fetchModels',{base_url:'https://provider.example/v1',api_key:'draft-key',provider_preset:'custom'});
  const options=Array.from(document.querySelectorAll('#translation-model-options option')).map((o)=>(o as HTMLOptionElement).value);
  expect(options).toContain('relay-model-x');
  expect(options).toEqual(expect.arrayContaining(['deepseek-flash','deepseek-v4-pro','gpt-4.1-mini','qwen3-max']));
 });

 it('surfaces a model list failure as a readable value instead of throwing',async()=>{
  action.mockImplementation(async(name:string)=>{
   if(name==='status')return legacy;
   if(name==='fetchModels')return {ok:false,error:'401 Key 无效'};
   return {};
  });
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.click(screen.getByRole('button',{name:'拉取模型列表'}));
  await screen.findByText(/拉取模型失败：401 Key 无效/);
 });

 it('binds the paper-QA thinking switch and saves it with the configuration',async()=>{
  action.mockImplementation(async(name:string,input:any)=>{
   if(name==='status')return {...legacy,provider_preset:'deepseek',chat_thinking:true};
   if(name==='save')return {...legacy,...input,pending_restart:false,key_configured:true};
   return {};
  });
  const onChanged=vi.fn();
  render(<TranslationSettings onChanged={onChanged}/>);
  const toggle=await screen.findByLabelText('论文问答深度思考') as HTMLInputElement;
  expect(toggle.checked).toBe(true);
  // 路由策略卡片必须写清「翻译关思考 / 全文翻译默认关 / 问答默认开」。
  expect(screen.getByText(/翻译场景（划词翻译 \/ 划词即译）/)).toBeTruthy();
  expect(screen.getByText(/默认关闭思考（极速响应）/)).toBeTruthy();
  expect(screen.getByText(/全文翻译（BabelDOC）/)).toBeTruthy();
  expect(screen.getByText(/可在阅读器「翻译 ▾」下拉菜单中按次开启/)).toBeTruthy();

  fireEvent.click(toggle);
  expect((screen.getByLabelText('论文问答深度思考') as HTMLInputElement).checked).toBe(false);
  fireEvent.change(screen.getByLabelText('翻译 API Key'),{target:{value:'fresh-key'}});
  fireEvent.click(screen.getByRole('button',{name:'保存翻译配置'}));
  await waitFor(()=>expect(action).toHaveBeenCalledWith('save',expect.objectContaining({chat_thinking:false,provider_preset:'deepseek'})));
  // 保存后必须回调 SettingsModal，让「通用与论文库」即时刷新模型与凭据状态。
  await waitFor(()=>expect(onChanged).toHaveBeenCalled());
 });

 it('edits presets and binds translation / Q&A roles in the advanced section',async()=>{
  const withPresets={...legacy,provider_preset:'deepseek',chat_thinking:true,
   presets:[
    {id:'translation-default',name:'DeepSeek Flash（极速翻译）',provider_preset:'deepseek',base_url:'https://api.deepseek.com/v1',model:'deepseek-flash',supports_thinking:true,key_configured:true},
    {id:'qa-default',name:'DeepSeek V4 Pro（深度思考问答）',provider_preset:'deepseek',base_url:'https://api.deepseek.com/v1',model:'deepseek-v4-pro',supports_thinking:true,key_configured:true},
   ],translation_preset_id:'translation-default',qa_preset_id:'qa-default'};
  action.mockImplementation(async(name:string,input:any)=>{
   if(name==='status')return withPresets;
   if(name==='save')return {...withPresets,...input,pending_restart:false,key_configured:true};
   return {};
  });
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.click(screen.getByText('多模型预设与分角色绑定（高级）'));
  expect(screen.getByLabelText('预设模型 DeepSeek Flash（极速翻译）')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('预设名称 DeepSeek V4 Pro（深度思考问答）'),{target:{value:'V4 Pro 深度问答'}});
  fireEvent.change(screen.getByLabelText('AI 伴读问答默认使用预设'),{target:{value:'translation-default'}});
  fireEvent.change(screen.getByLabelText('翻译 API Key'),{target:{value:'fresh-key'}});
  fireEvent.click(screen.getByRole('button',{name:'保存翻译配置'}));
  await waitFor(()=>expect(action).toHaveBeenCalledWith('save',expect.objectContaining({
   qa_preset_id:'translation-default',
   presets:expect.arrayContaining([expect.objectContaining({id:'qa-default',name:'V4 Pro 深度问答'})]),
  })));
 });
});
/**
 * Batch G8 Part B — the collapsible multi-model preset manager.  The 1-Key
 * first screen must stay minimal (advanced collapsed) while the backend
 * `presets` / role bindings round-trip through one `save`.
 */
const presetSettings={
 base_url:'https://api.deepseek.com/v1',model:'deepseek-flash',babeldoc:'',qps:6,key_configured:true,pending_restart:false,
 provider_preset:'deepseek' as const,chat_thinking:true,
 presets:[
  {id:'translation-default',name:'DeepSeek Flash（极速翻译）',provider_preset:'deepseek' as const,base_url:'https://api.deepseek.com/v1',model:'deepseek-flash',supports_thinking:true,key_configured:true},
  {id:'qa-default',name:'DeepSeek V4 Pro（深度思考问答）',provider_preset:'deepseek' as const,base_url:'https://api.deepseek.com/v1',model:'deepseek-v4-pro',supports_thinking:true,key_configured:true},
 ],
 translation_preset_id:'translation-default',qa_preset_id:'qa-default',
};
const rowOf=(id:string)=>document.querySelector(`[data-preset-id="${id}"]`) as HTMLElement;

describe('multi-model presets and role binding (advanced)',()=>{
 it('keeps the 1-Key first screen minimal and hides the advanced manager behind a collapsed section',async()=>{
  action.mockImplementation(async(name:string)=>name==='status'?presetSettings:{});
  const {container}=render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  // 首屏仍只有 1 个 Key 的表单：三个服务商胶囊 + 主表单。
  expect(screen.getByRole('group',{name:'服务商预设'})).toBeTruthy();
  expect(screen.getByLabelText('翻译 API Key')).toBeTruthy();
  const manager=container.querySelector('details.preset-manager') as HTMLDetailsElement;
  expect(manager).toBeTruthy();
  expect(manager.open).toBe(false);
  expect(manager.textContent).toContain('多模型预设与分角色绑定（高级）');
  expect(manager.getAttribute('aria-label')).toBe('多模型预设与分角色绑定（高级）');
  // 两个预设行（含地址/模型/支持思考）与两个角色选择器都已渲染，但默认折叠。
  expect(rowOf('translation-default')).toBeTruthy();
  expect(rowOf('qa-default')).toBeTruthy();
  expect(screen.getByLabelText(/文档翻译使用/)).toBeTruthy();
  expect(screen.getByLabelText(/AI 伴读问答默认使用/)).toBeTruthy();
 });

 it('saves edited presets and both role bindings from one 1-Key save',async()=>{
  action.mockImplementation(async(name:string,input:any)=>name==='status'?presetSettings:name==='save'?{...presetSettings,...input,pending_restart:false,key_configured:true}:{});
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.change(screen.getByLabelText('预设模型 DeepSeek V4 Pro（深度思考问答）'),{target:{value:'deepseek-v4-pro-0712'}});
  fireEvent.change(screen.getByLabelText('预设名称 DeepSeek Flash（极速翻译）'),{target:{value:'翻译专用 Flash'}});
  fireEvent.click(rowOf('translation-default').querySelector('input[type="checkbox"]')!);
  fireEvent.change(screen.getByLabelText(/文档翻译使用/),{target:{value:'qa-default'}});
  fireEvent.change(screen.getByLabelText(/AI 伴读问答默认使用/),{target:{value:'translation-default'}});
  fireEvent.change(screen.getByLabelText('翻译 API Key'),{target:{value:'fixture-secret'}});
  fireEvent.click(screen.getByRole('button',{name:'保存翻译配置'}));
  await waitFor(()=>expect(action).toHaveBeenCalledWith('save',expect.objectContaining({
   translation_preset_id:'qa-default',qa_preset_id:'translation-default',api_key:'fixture-secret',
   presets:expect.arrayContaining([
    expect.objectContaining({id:'translation-default',name:'翻译专用 Flash',supports_thinking:false}),
    expect.objectContaining({id:'qa-default',model:'deepseek-v4-pro-0712'}),
   ]),
  })));
  await screen.findByText('配置已保存并即时生效（无需重启）');
 });

 it('adds and deletes preset rows and never allows deleting the last one',async()=>{
  action.mockImplementation(async(name:string,input:any)=>name==='status'?presetSettings:name==='save'?{...presetSettings,...input}:{});
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.click(screen.getByRole('button',{name:'新增模型预设'}));
  expect(document.querySelectorAll('[data-preset-id]').length).toBe(3);
  expect(screen.getByLabelText('预设名称 新模型预设')).toBeTruthy();
  // 删除当前绑定的问答预设后，角色选择回退到剩下的第一个预设，不留下悬空绑定。
  fireEvent.click(screen.getByRole('button',{name:'删除预设 DeepSeek V4 Pro（深度思考问答）'}));
  expect(document.querySelectorAll('[data-preset-id]').length).toBe(2);
  expect(rowOf('qa-default')).toBeNull();
  fireEvent.click(screen.getByRole('button',{name:'删除预设 DeepSeek Flash（极速翻译）'}));
  // 只剩一个预设时删除按钮禁用，后端「至少保留一个预设」的约束不会被打穿。
  const remaining=document.querySelectorAll('[data-preset-id]');
  expect(remaining.length).toBe(1);
  expect((remaining[0].querySelector('button.btn.danger') as HTMLButtonElement).disabled).toBe(true);
 });

 it('tests one preset connection and pulls its own model list',async()=>{
  action.mockImplementation(async(name:string,input:any)=>{
   if(name==='status')return presetSettings;
   if(name==='test')return {ok:true,model:input.model,latency_ms:42};
   if(name==='fetchModels')return {ok:true,models:['deepseek-v4-pro','deepseek-flash-0712']};
   return {};
  });
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.click(screen.getByRole('button',{name:'测试连接 DeepSeek V4 Pro（深度思考问答）'}));
  await screen.findByText('连接成功 · deepseek-v4-pro');
  expect(action).toHaveBeenCalledWith('test',expect.objectContaining({
   base_url:'https://api.deepseek.com/v1',model:'deepseek-v4-pro',provider_preset:'deepseek',api_key:'',
  }));
  fireEvent.click(screen.getByRole('button',{name:'拉取模型列表 DeepSeek Flash（极速翻译）'}));
  await screen.findByText(/已拉取 2 个模型/);
  // 每行独立拉取：只发该预设的地址，绝不带 Key（同源继承由主进程完成）。
  expect(action).toHaveBeenCalledWith('fetchModels',{base_url:'https://api.deepseek.com/v1',api_key:'',preset_id:'translation-default'});
  const options=Array.from(rowOf('translation-default').querySelectorAll('datalist option')).map((option)=>(option as HTMLOptionElement).value);
  expect(options).toEqual(['deepseek-v4-pro','deepseek-flash-0712']);
 });

 it('surfaces a per-preset model list failure as a readable alert',async()=>{
  action.mockImplementation(async(name:string)=>{
   if(name==='status')return presetSettings;
   if(name==='fetchModels')return {ok:false,error:'401 Key 无效'};
   return {};
  });
  render(<TranslationSettings/>);
  await screen.findByLabelText('翻译 API 地址');
  fireEvent.click(screen.getByRole('button',{name:'拉取模型列表 DeepSeek V4 Pro（深度思考问答）'}));
  const alert=await screen.findByText('拉取模型失败：401 Key 无效');
  expect(alert.getAttribute('role')).toBe('alert');
 });
});
