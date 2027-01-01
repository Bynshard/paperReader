// Optional Authenticode signing for the packaged Windows app.
//
// Enabled only when MOONLIGHT_SIGN_PFX (+ password) is present. CI decodes the
// base64 PFX secret into a runner-temp file and exports these variables; a local
// unsigned build simply skips this module. HSM/EV certificates that cannot be
// exported as PFX should use SignPath/Azure Trusted Signing instead.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import fs from "node:fs/promises";
import path from "node:path";

const run = promisify(execFile);

function signingConfig() {
  const pfx = process.env.MOONLIGHT_SIGN_PFX;
  const password = process.env.MOONLIGHT_SIGN_PFX_PASSWORD || "";
  if (!pfx) return null;
  return {
    pfx,
    password,
    signtool: process.env.MOONLIGHT_SIGNTOOL || "signtool.exe",
    timestamp: process.env.MOONLIGHT_SIGN_TIMESTAMP_URL || "http://timestamp.digicert.com",
  };
}

async function signOne(config, file) {
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await run(config.signtool, [
        "sign", "/fd", "sha256", "/td", "sha256",
        "/tr", config.timestamp,
        "/f", config.pfx, "/p", config.password,
        file,
      ], { windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
      break;
    } catch {
      if (attempt === 3) throw new Error(`无法对 ${path.basename(file)} 完成带时间戳的代码签名`);
      await new Promise((resolve) => setTimeout(resolve, attempt * 1000));
    }
  }
  console.log(`[sign] ${path.basename(file)}`);
}

async function collect(targets, dir) {
  const entries = await fs.readdir(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "Code Cache") continue;
      await collect(targets, full);
    } else if (/\.(exe|dll)$/i.test(entry.name)) {
      targets.push(full);
    }
  }
  return targets;
}

/** Sign a single Windows executable when MOONLIGHT_SIGN_PFX is configured. */
export async function signWindowsFile(filePath) {
  const config = signingConfig();
  if (!config) {
    console.log(`[sign] MOONLIGHT_SIGN_PFX not set; leaving ${path.basename(filePath)} unsigned`);
    return { signed: 0, skipped: true };
  }
  await fs.access(config.pfx);
  await fs.access(filePath);
  await signOne(config, filePath);
  return { signed: 1, skipped: false };
}

/** Sign moonlight.exe + core (or every exe/dll when MOONLIGHT_SIGN_ALL=1). */
export async function signWindowsApp(appDirectory) {
  const config = signingConfig();
  if (!config) {
    console.log("[sign] MOONLIGHT_SIGN_PFX not set; leaving the Windows build unsigned");
    return { signed: 0, skipped: true };
  }
  await fs.access(config.pfx);
  const targets = [];
  if (process.env.MOONLIGHT_SIGN_ALL === "1") {
    await collect(targets, appDirectory);
  } else {
    const main = path.join(appDirectory, "moonlight.exe");
    const core = path.join(appDirectory, "resources", "bin", "moonlight-core.exe");
    const resources = path.join(appDirectory, "resources", "bin");
    for (const file of [main, core, path.join(resources, "rclone.exe"), path.join(resources, "babeldoc", "babeldoc.exe")]) {
      try { await fs.access(file); targets.push(file); } catch { /* optional */ }
    }
  }
  if (!targets.length) throw new Error("没有找到可签名的 Windows 可执行文件");
  for (const file of targets) await signOne(config, file);
  return { signed: targets.length, skipped: false };
}
