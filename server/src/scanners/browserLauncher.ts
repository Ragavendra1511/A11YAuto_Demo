import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser } from 'playwright';

function findCachedChromiumExecutable(headless: boolean): string | null {
  if (process.env.PLAYWRIGHT_EXECUTABLE_PATH && fs.existsSync(process.env.PLAYWRIGHT_EXECUTABLE_PATH)) {
    return process.env.PLAYWRIGHT_EXECUTABLE_PATH;
  }

  const cacheRoots = [
    process.env.PLAYWRIGHT_BROWSERS_PATH,
    process.env.LOCALAPPDATA ? path.join(process.env.LOCALAPPDATA, 'ms-playwright') : null,
    path.join(os.homedir(), '.cache', 'ms-playwright'),
  ].filter((p): p is string => Boolean(p && fs.existsSync(p)));

  for (const root of cacheRoots) {
    const entries = fs.readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory());

    // Prefer full chrome.exe when non-headless or when headless shell isn't found
    const orderedPrefixes = headless
      ? ['chromium_headless_shell-', 'chromium-']
      : ['chromium-', 'chromium_headless_shell-'];

    for (const prefix of orderedPrefixes) {
      const matches = entries
        .filter((d) => d.name.startsWith(prefix))
        .sort((a, b) => b.name.localeCompare(a.name));

      for (const dir of matches) {
        const candidates =
          process.platform === 'win32'
            ? [
                path.join(root, dir.name, 'chrome-headless-shell-win64', 'chrome-headless-shell.exe'),
                path.join(root, dir.name, 'chrome-win64', 'chrome.exe'),
              ]
            : [
                path.join(root, dir.name, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
                path.join(root, dir.name, 'chrome-linux', 'chrome'),
                path.join(root, dir.name, 'chrome-linux64', 'chrome'),
              ];

        for (const candidate of candidates) {
          if (fs.existsSync(candidate)) {
            return candidate;
          }
        }
      }
    }
  }

  return null;
}

export async function launchChromiumBrowser(headless = true): Promise<Browser> {
  try {
    return await chromium.launch({ headless });
  } catch (primaryErr) {
    const cachedExe = findCachedChromiumExecutable(headless);
    if (cachedExe) {
      return chromium.launch({ headless, executablePath: cachedExe });
    }
    throw primaryErr;
  }
}
