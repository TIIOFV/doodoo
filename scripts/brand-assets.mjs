import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { DOO_DOO_FOLD, DOO_DOO_RIBBON, DOO_DOO_ICON_START, DOO_DOO_ICON_END } from '../app/lib/brand.ts';

// Maskable icons keep the entire ribbon inside the central safe circle.
const icon = (maskable = false) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" fill="none"><defs><linearGradient id="brand" x2="1" y2="1"><stop stop-color="${DOO_DOO_ICON_START}"/><stop offset="1" stop-color="${DOO_DOO_ICON_END}"/></linearGradient></defs><rect width="64" height="64" rx="${maskable ? 0 : 15}" fill="url(#brand)"/><g transform="translate(${maskable ? 13.44 : 6.4} ${maskable ? 13.44 : 6.4}) scale(${maskable ? 0.58 : 0.8})" fill="white"><path d="${DOO_DOO_FOLD}" opacity=".24"/><path d="${DOO_DOO_RIBBON}"/></g></svg>`;

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
try {
  const page = await browser.newPage({ deviceScaleFactor: 1 });
  await page.route('**/*', route => route.abort());
  const render = async (size, maskable, target) => {
    await page.setViewportSize({ width: size, height: size });
    await page.setContent(`<html><body style="margin:0">${icon(maskable).replace('viewBox=', `width="${size}" height="${size}" viewBox=`)}</body></html>`);
    return page.locator('svg').screenshot({ ...(target ? { path: target } : {}), omitBackground: true });
  };
  for (const size of [192, 512]) {
    await render(size, false, `public/icon-${size}.png`);
    await render(size, true, `public/icon-maskable-${size}.png`);
  }
  await render(180, true, 'public/apple-touch-icon.png');
  const png = await render(32, false);
  // An ICO container with one PNG entry covers modern browser tabs.
  const header = Buffer.alloc(22);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  header[6] = 32;
  header[7] = 32;
  header.writeUInt16LE(1, 10);
  header.writeUInt16LE(32, 12);
  header.writeUInt32LE(png.length, 14);
  header.writeUInt32LE(22, 18);
  fs.writeFileSync('app/favicon.ico', Buffer.concat([header, png]));
  fs.writeFileSync('public/icon.svg', icon());
  for (const target of ['public/manifest.json', 'public/mainfest.json']) {
    const manifest = JSON.parse(fs.readFileSync(target, 'utf8'));
    manifest.theme_color = DOO_DOO_ICON_START;
    fs.writeFileSync(target, `${JSON.stringify(manifest, null, 2)}\n`);
  }
  console.log('Doo Doo icons generated locally: browser, iOS, Android and maskable variants.');
} finally {
  await browser.close();
}
