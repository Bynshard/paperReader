/**
 * Strict navigation allowlist for the desktop renderer.
 *
 * Only two documents may ever be loaded in the main window: the packaged
 * `dist/index.html` file (when configured) and URLs on the exact configured
 * development-server origin.  Everything else — including prefix-lookalike
 * hosts, different ports/protocols, userinfo tricks and arbitrary file:// URLs
 * — is rejected.
 */
const path = require('node:path');
const { pathToFileURL } = require('node:url');

function parseUrl(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

function isAllowedNavigation(raw, options = {}) {
  const current = parseUrl(raw);
  if (!current) return false;

  if (current.protocol === 'file:') {
    const appIndexPath = options && options.appIndexPath;
    if (typeof appIndexPath !== 'string' || !appIndexPath.trim()) return false;
    let expected;
    try {
      expected = new URL(pathToFileURL(path.resolve(appIndexPath)).href);
    } catch {
      return false;
    }
    return current.host === expected.host &&
      decodeURIComponent(current.pathname) === decodeURIComponent(expected.pathname);
  }

  if (current.protocol === 'http:' || current.protocol === 'https:') {
    const devUrl = options && options.devUrl;
    if (typeof devUrl !== 'string' || !devUrl.trim()) return false;
    let dev;
    try {
      dev = new URL(devUrl);
    } catch {
      return false;
    }
    if (!['http:', 'https:'].includes(dev.protocol)) return false;
    if (dev.username || dev.password) return false;
    return current.origin === dev.origin;
  }

  return false;
}

module.exports = { isAllowedNavigation };
