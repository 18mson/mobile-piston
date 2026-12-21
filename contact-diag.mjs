import { chromium } from 'playwright-core';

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
const out = await page.evaluate(async () => {
  const checks = await window.__dbg.checks();
  return checks
    .filter((c) => ['car-contact', 'road-wall-steps', 'deck-ramp'].includes(c.id))
    .map((c) => ({ id: c.id, label: c.label, violations: c.violations, examples: c.examples }));
});
console.log(JSON.stringify(out, null, 1));
await browser.close();
