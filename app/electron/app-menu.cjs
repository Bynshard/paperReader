/**
 * Chinese application menu for the Moonlight desktop shell.
 *
 * Electron installs an English default menu (File / Edit / View / Window /
 * Help) in every app that never calls `Menu.setApplicationMenu`, and that bar
 * was the last English surface left next to an entirely Chinese renderer.
 *
 * Items use plain `click` handlers instead of Electron `role`s on purpose:
 * every role label is a hard-coded English string inside Electron (the role
 * list literally reads `label: "Copy"`, `label: "Reload"`, the window menu
 * `label: "Window"`), so a role would bring the English text back no matter
 * what locale the machine runs. The real actions are injected from `main.cjs`
 * as `commands`, which also keeps this module testable without a display.
 */

const isMac = process.platform === 'darwin';

/**
 * Windows/Linux draw the menu bar inside the window, where `&` marks the Alt
 * mnemonic; macOS hides the bar behind the system menu and would print the
 * ampersand literally.
 */
function menuLabel(text, mnemonic) {
  return mnemonic && !isMac ? `${text}(&${mnemonic})` : text;
}

function item(commands, name, text, accelerator, extra = {}) {
  const click = () => {
    if (typeof commands[name] === 'function') commands[name]();
  };
  return { label: text, ...(accelerator ? { accelerator } : {}), ...extra, click };
}

/**
 * Accelerators mirror the ones the default Electron menu registered, so
 * replacing the menu does not change any shortcut the app already had.
 * Exceptions are deliberate: `关闭窗口` keeps no accelerator because the
 * renderer owns Ctrl+W for closing reader tabs.
 *
 * @param {Record<string, () => void>} commands actions defined in `main.cjs`
 * @returns {Electron.MenuItemConstructorOptions[]}
 */
function createMenuTemplate(commands = {}) {
  return [
    {
      label: menuLabel('文件', 'F'),
      submenu: [
        item(commands, 'openLibrary', '打开论文库目录…'),
        { type: 'separator' },
        item(commands, 'quit', '退出', isMac ? 'Cmd+Q' : undefined),
      ],
    },
    {
      label: menuLabel('编辑', 'E'),
      submenu: [
        item(commands, 'undo', '撤销', 'CmdOrCtrl+Z'),
        item(commands, 'redo', '重做', isMac ? 'Shift+Cmd+Z' : 'Ctrl+Y'),
        { type: 'separator' },
        item(commands, 'cut', '剪切', 'CmdOrCtrl+X'),
        item(commands, 'copy', '复制', 'CmdOrCtrl+C'),
        item(commands, 'paste', '粘贴', 'CmdOrCtrl+V'),
        item(commands, 'delete', '删除'),
        { type: 'separator' },
        item(commands, 'selectAll', '全选'),
      ],
    },
    {
      label: menuLabel('视图', 'V'),
      submenu: [
        item(commands, 'reload', '重新加载', 'CmdOrCtrl+R'),
        item(commands, 'forceReload', '强制重新加载', 'Shift+CmdOrCtrl+R'),
        { type: 'separator' },
        item(commands, 'resetZoom', '实际大小'),
        item(commands, 'zoomIn', '放大'),
        item(commands, 'zoomOut', '缩小'),
        { type: 'separator' },
        item(commands, 'toggleFullScreen', '切换全屏', isMac ? 'Ctrl+Cmd+F' : 'F11'),
        item(commands, 'toggleDevTools', '开发者工具', isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I'),
      ],
    },
    {
      label: menuLabel('窗口', 'W'),
      submenu: [
        item(commands, 'minimize', '最小化', 'CmdOrCtrl+M'),
        item(commands, 'close', '关闭窗口'),
      ],
    },
    {
      label: menuLabel('帮助', 'H'),
      submenu: [
        item(commands, 'saveDiagnostics', '保存诊断日志…'),
        item(commands, 'saveErrors', '保存错误日志…'),
        item(commands, 'openDiagnostics', '打开诊断日志目录'),
        { type: 'separator' },
        item(commands, 'about', '关于 Moonlight'),
      ],
    },
  ];
}

module.exports = { createMenuTemplate };
