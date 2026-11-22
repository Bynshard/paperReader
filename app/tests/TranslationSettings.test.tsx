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
  expect(action).toHaveBeenCalledWith('fetchModels',{base_url:'https://provider.example/v1',api_key:'draft-key'});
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
