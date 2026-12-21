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
// Route overlay on (engine reads corridor from the active race world).
await page.click('[data-route-overlay]');
await page.waitForTimeout(500);
// Chase camera at the touge hairpin apex area on the grand-tour route.
await page.evaluate(() => window.__dbg.teleportPx(1210, 372));
await page.mouse.click(400, 400);
for (let attempt = 0; attempt < 3; attempt += 1) {
  const mode = await page.evaluate(() => document.querySelector('canvas')?.dataset.cameraMode);
  if (mode === 'chase') break;
  await page.keyboard.press('KeyV');
  await page.waitForTimeout(900);
}
await page.waitForTimeout(1800);
await page.evaluate(() => {
  const panel = document.querySelector('.world-debug');
  if (panel) panel.style.display = 'none';
});
await page.waitForTimeout(300);
await page.screenshot({ path: 'docs/world/verify/v31-corridor-hairpin.png' });
console.log('shot done');
await browser.close();
