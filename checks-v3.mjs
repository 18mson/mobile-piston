import { chromium } from 'playwright-core';

const profile = process.env.PROFILE || 'L';
const browser = await chromium.launch({
  executablePath: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  headless: true,
  args: ['--enable-unsafe-swiftshader', '--disable-gpu-sandbox', '--no-first-run'],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto('http://127.0.0.1:3000/?debug=1', { waitUntil: 'load', timeout: 60000 });
await page.waitForFunction(() => window.__dbg && document.querySelector('.world-debug'), null, { timeout: 30000 });
await page.getByText('JELAJAH DUNIA').click();
await page.waitForTimeout(2500);
if (profile !== 'L') {
  await page.evaluate(async (p) => window.__dbg.rebuildWorld(p), profile);
  await page.waitForTimeout(3000);
}
const results = await page.evaluate(async () => {
  const btn = document.querySelector('[data-action="checks"]');
  btn?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await new Promise((r) => setTimeout(r, 12000));
  return document.querySelector('[data-check-results]')?.textContent ?? '(no results)';
});
console.log(results.slice(0, 4000));
await browser.close();
