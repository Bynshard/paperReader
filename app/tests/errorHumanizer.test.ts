import {describe,it,expect} from 'vitest';
import {ERROR_ACTION_LABELS,humanizeError,humanizeAiError,cleanIpcError,type ErrorAction} from '../src/errorHumanizer';

type Case = { label: string; raw: string; title: string; action?: ErrorAction };

const cases: Case[] = [
  { label: '401 unauthorized', raw: 'HTTP 401 Unauthorized', title: 'API Key 无效或未配置', action: 'open-settings' },
  { label: 'invalid_api_key', raw: 'openai: invalid_api_key (check your key)', title: 'API Key 无效或未配置', action: 'open-settings' },
  { label: 'model credential not configured', raw: 'model credential is not configured', title: 'API Key 无效或未配置', action: 'open-settings' },
  { label: 'incorrect API key', raw: 'Error: Incorrect API key provided', title: 'API Key 无效或未配置', action: 'open-settings' },
  { label: '402 insufficient balance', raw: '402 Payment Required: insufficient balance', title: 'API 账户余额不足', action: 'retry' },
  { label: '429 insufficient_quota wins over rate limit', raw: '429 Too Many Requests insufficient_quota', title: 'API 账户余额不足', action: 'retry' },
  { label: '429 rate limit', raw: '429 rate limit exceeded, retry after 20s', title: '请求过于频繁', action: 'retry' },
  { label: 'timeout', raw: 'upstream request timed out after 300s', title: '网络或代理连接失败', action: 'retry' },
  { label: 'connection refused', raw: 'Error: connect ECONNREFUSED 127.0.0.1:8111', title: '网络或代理连接失败', action: 'retry' },
  { label: 'proxy', raw: 'ProxyError: cannot connect to proxy 127.0.0.1:7890', title: '网络或代理连接失败', action: 'retry' },
  { label: 'SSL', raw: 'SSL: CERTIFICATE_VERIFY_FAILED certificate has expired', title: '网络或代理连接失败', action: 'retry' },
  { label: 'DNS', raw: 'getaddrinfo ENOTFOUND api.deepseek.com', title: '网络或代理连接失败', action: 'retry' },
  { label: 'password', raw: 'PDFError: this document requires a password', title: 'PDF 已加密或受权限保护' },
  { label: 'encrypted', raw: 'Encrypted PDF cannot be parsed', title: 'PDF 已加密或受权限保护' },
  { label: 'PermissionError', raw: "PermissionError: [Errno 13] Permission denied: 'in.pdf'", title: 'PDF 已加密或受权限保护' },
  { label: 'BabelDOC missing', raw: 'BabelDOC executable not found: /opt/moonlight/babeldoc', title: '内置翻译引擎未就绪', action: 'pick-babeldoc' },
  { label: 'BabelDOC crash with shutdown noise', raw: 'engine exited with exit code: 1\nBabelDOC 日志（截断）\nImportError: sys.meta_path is None, Python is likely shutting down', title: '任务执行失败' },
  { label: 'BabelDOC network failure', raw: 'engine exited with exit code: 1\nBabelDOC 日志（截断）\nProxyError: cannot connect to proxy', title: '网络或代理连接失败', action: 'retry' },
  { label: 'unknown fallback', raw: 'ValueError: unexpected token at position 42', title: '任务执行失败' },
];

describe('humanizeError',()=>{
 it.each(cases)('classifies $label',({raw,title,action})=>{
  const human=humanizeError(raw);
  expect(human.title).toBe(title);
  expect(human.action).toBe(action);
  expect(human.hint.length).toBeGreaterThan(5);
  expect(human.raw).toBe(raw);
 });

 it('preserves the raw technical log byte for byte',()=>{
  const raw='  Traceback (most recent call last):\n  File "x.py", line 1\n    402 insufficient balance  \n';
  const human=humanizeError(raw);
  expect(human.raw).toBe(raw);
  expect(human.raw).toHaveLength(raw.length);
 });

 it('accepts Error objects and nullish input',()=>{
  expect(humanizeError(new Error('401 Unauthorized')).raw).toBe('Error: 401 Unauthorized');
  const empty=humanizeError(null);
  expect(empty.title).toBe('任务执行失败');
  expect(empty.raw).toBe('');
 });

 it('strips Electron IPC framing from renderer-visible backup errors',()=>{
  expect(cleanIpcError(new Error("Error invoking remote method 'library:backup': Error: 恢复失败"))).toBe('恢复失败');
  expect(cleanIpcError('', '默认提示')).toBe('默认提示');
 });

 it('humanizes unconfigured AI credential IPC errors into actionable Chinese guidance',()=>{
  const msg=humanizeAiError(new Error("Error invoking remote method 'ai:action': Error: model credential is not configured"));
  expect(msg).not.toContain('Error invoking remote method');
  expect(msg).not.toContain('model credential is not configured');
  expect(msg).toContain('凭据');
  expect(msg).toContain('API Key');
  expect(msg).toContain('Codex');
 });

 it('exposes a Chinese label for every suggested action',()=>{
  const actions:ErrorAction[]=['open-settings','retry-no-thinking','retry','pick-babeldoc'];
  for(const action of actions)expect(ERROR_ACTION_LABELS[action].length).toBeGreaterThan(2);
 });
});
