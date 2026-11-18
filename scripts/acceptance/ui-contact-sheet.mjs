// Compose local acceptance captures for rendered review; never fetch remote media.
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(root, 'dashboard/package.json'));
const { chromium } = require('playwright');
const directory = path.resolve(process.argv[2]);
const items = JSON.parse(await fs.readFile(path.join(directory, 'results.json'))).captures;
const cache = path.join(os.homedir(), '.cache/ms-playwright');
const executablePath = process.env.AITOOL_ACCEPTANCE_CHROME || (await fs.readdir(cache)).filter(name => /^chromium_headless_shell-/.test(name)).sort().reverse().map(name => path.join(cache, name, 'chrome-headless-shell-linux64/chrome-headless-shell'))[0];
const browser = await chromium.launch({ executablePath });
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: Math.ceil(items.length / 4) * 300 } });
  await page.setContent('<style>body{margin:0;background:#ddd;display:grid;grid-template-columns:repeat(4,1fr)}figure{margin:0;height:300px;display:flex;flex-direction:column;align-items:center}figcaption{font:12px sans-serif;padding:8px}img{max-width:390px;max-height:260px;object-fit:contain}</style>');
  const cards = await Promise.all(items.map(async item => ({ label: `${item.name} ${item.locale} ${item.theme} ${item.width}`, image: (await fs.readFile(item.file)).toString('base64') })));
  await page.evaluate(cards => {
    for (const card of cards) {
      const figure = document.createElement('figure'), label = document.createElement('figcaption'), img = document.createElement('img');
      label.textContent = card.label; img.src = `data:image/png;base64,${card.image}`; figure.append(label, img); document.body.append(figure);
    }
  }, cards);
  await page.evaluate(() => Promise.all([...document.images].map(image => image.decode())));
  await page.screenshot({ path: path.join(directory, 'contact-sheet.png') });
} finally { await browser.close(); }
