'use strict';

const $ = (id) => document.getElementById(id);
const tokenInput = $('token');
const portInput = $('port');
const status = $('status');
const captureButton = $('capture');
const saveButton = $('save');
let currentPaper = null;

function setStatus(text, isError) {
  status.textContent = text || '';
  status.className = isError ? 'status error' : 'status';
}

function send(message) {
  return new Promise((resolve) => {
    chrome.runtime.sendMessage(message, (reply) => {
      const error = chrome.runtime.lastError;
      if (error) resolve({ ok: false, error: error.message });
      else resolve(reply || { ok: false, error: '扩展没有返回结果' });
    });
  });
}

async function loadState() {
  const reply = await send({ action: 'state' });
  if (!reply.ok) return;
  const state = reply.result || {};
  tokenInput.value = state.token || '';
  portInput.value = String(state.port || 23129);
  if (state.lastCapture && state.lastCapture.ok) setStatus('上次采集成功');
  else if (state.lastCapture && state.lastCapture.error) setStatus('上次采集失败：' + state.lastCapture.error, true);
}

async function readActivePage() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.id) throw new Error('没有可采集的当前标签页');
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['extract.js'] });
  const results = await chrome.scripting.executeScript({
    target: { tabId: tab.id },
    func: () => (typeof globalThis.moonlightExtract === 'function' ? globalThis.moonlightExtract() : []),
  });
  const papers = results && results[0] && Array.isArray(results[0].result) ? results[0].result : [];
  return papers;
}

async function refreshPage() {
  try {
    const papers = await readActivePage();
    currentPaper = papers[0] || null;
    $('page-title').textContent = currentPaper && currentPaper.title ? currentPaper.title : '未识别到论文信息';
    captureButton.disabled = !currentPaper;
  } catch (error) {
    $('page-title').textContent = error && error.message ? error.message : '无法读取当前页面';
    captureButton.disabled = true;
  }
}

saveButton.addEventListener('click', async () => {
  const token = tokenInput.value.trim();
  const port = Number(portInput.value);
  if (!token) { setStatus('请填写插件连接码', true); return; }
  if (!Number.isInteger(port) || port < 1 || port > 65535) { setStatus('端口无效', true); return; }
  const reply = await send({ action: 'configure', token, port });
  setStatus(reply.ok ? '连接码已保存' : (reply.error || '保存失败'), !reply.ok);
});

captureButton.addEventListener('click', async () => {
  if (!currentPaper) return;
  captureButton.disabled = true;
  setStatus('正在采集…');
  const withPdf = !!currentPaper.pdf_url && confirm('同时下载并保存当前页面的 PDF？选择“取消”则只导入题录。');
  const reply = await send({ action: 'capture', paper: currentPaper, withPdf });
  if (reply.ok) {
    const result = reply.result || {};
    setStatus(result.status === 'duplicate' ? '论文已存在，已更新题录信息' : '已导入到 Moonlight 论文库');
  } else {
    setStatus(reply.error || '采集失败', true);
  }
  captureButton.disabled = false;
});

loadState().then(refreshPage);
