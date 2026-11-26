import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import ts from 'typescript';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/sound-design';
fs.mkdirSync(output, { recursive: true });
try {
  const source = ts.transpileModule(fs.readFileSync('app/lib/notificationSound.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const page = await browser.newPage();
  const rendered = await page.evaluate(async source => {
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    const api = await import(url);
    URL.revokeObjectURL(url);
    const results = [];
    for (const tone of api.notificationTones) {
      const rate = 44100;
      const duration = Math.max(...tone.notes.map(note => note.offset + note.duration)) + .12;
      const render = async volume => {
        const ctx = new OfflineAudioContext(1, Math.ceil(rate * duration), rate);
        api.scheduleNotificationTone(ctx, tone.id, volume);
        const buffer = await ctx.startRendering();
        const samples = buffer.getChannelData(0);
        let peak = 0, energy = 0, tail = 0;
        for (let i = 0; i < samples.length; i++) {
          peak = Math.max(peak, Math.abs(samples[i]));
          energy += samples[i] * samples[i];
          if (i > samples.length - rate * .025) tail = Math.max(tail, Math.abs(samples[i]));
        }
        return { samples, peak, rms: Math.sqrt(energy / samples.length), tail };
      };
      const normal = await render(api.defaultSound.volume), maximum = await render(.5);
      const wav = new ArrayBuffer(44 + normal.samples.length * 2), view = new DataView(wav);
      const write = (offset, text) => { for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i)); };
      write(0, 'RIFF'); view.setUint32(4, wav.byteLength - 8, true); write(8, 'WAVE'); write(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, rate, true); view.setUint32(28, rate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      write(36, 'data'); view.setUint32(40, normal.samples.length * 2, true);
      for (let i = 0; i < normal.samples.length; i++) view.setInt16(44 + i * 2, Math.round(normal.samples[i] * 32767), true);
      const bytes = new Uint8Array(wav);
      let binary = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      results.push({ id: tone.id, name: tone.name, duration, peak: normal.peak, rms: normal.rms, tail: normal.tail, maxVolumePeak: maximum.peak, wav: btoa(binary) });
    }
    return results;
  }, source);
  for (const tone of rendered) {
    assert(tone.peak > .04 && tone.maxVolumePeak < .5, `${tone.id}: inaudible or excessive peak`);
    assert(tone.rms > .005 && tone.tail < .00001, `${tone.id}: invalid envelope`);
    fs.writeFileSync(`${output}/${tone.id}.wav`, Buffer.from(tone.wav, 'base64'));
    delete tone.wav;
  }
  await page.close();

  const sandbox = createSandbox(), context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo' });
  await context.addInitScript(() => {
    window.__toneOscillators = [];
    const native = window.AudioContext;
    window.AudioContext = class extends native {
      createOscillator() { const node = super.createOscillator(); window.__toneOscillators.push(node); return node; }
    };
  });
  await sandbox.attach(context);
  const p = await context.newPage(), errors = [];
  p.on('pageerror', error => errors.push(error.message));
  await p.goto('http://127.0.0.1:3300/dashboard/configuracoes');
  await p.locator('.settings-sidebar').getByRole('button', { name: 'Privacidade', exact: true }).click();
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
  const select = p.getByLabel('Toque de notificação');
  assert.equal(await select.inputValue(), 'soft');
  assert.equal(await select.locator('option').count(), 5);
  assert.equal(await p.evaluate(() => window.__toneOscillators.length), 0, 'page entry played audio');
  await p.locator('.settings-sound-gallery summary').click();
  await p.getByRole('button', { name: 'Ouvir Acolher', exact: true }).click();
  await p.locator('.settings-sound-feedback').filter({ hasText: 'Acolher' }).waitFor();
  assert.equal(await select.inputValue(), 'soft', 'audition changed the preference');
  assert.equal(await p.evaluate(() => window.__toneOscillators.length), 6);
  await p.locator('.settings-tone-select').filter({ hasText: 'Madeira' }).click();
  assert.equal(await p.evaluate(() => window.__toneOscillators.length), 6, 'selection unexpectedly played audio');
  await p.reload();
  await p.locator('.settings-sidebar').getByRole('button', { name: 'Privacidade', exact: true }).click();
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}' });
  assert.equal(await select.inputValue(), 'wood', 'selected tone was lost on reload');
  await p.getByLabel('Volume das notificações').focus(); await p.keyboard.press('Home');
  await p.getByRole('button', { name: 'Ouvir toque', exact: true }).click();
  await p.locator('.settings-sound-feedback').filter({ hasText: 'O volume está em 0%' }).waitFor();
  assert.equal(await p.evaluate(() => window.__toneOscillators.length), 0, 'zero-volume preview played');
  await p.getByLabel('Volume das notificações').focus(); await p.keyboard.press('ArrowRight');
  await p.locator('.settings-sound-gallery summary').click();
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: width > 1000 ? 960 : 844 });
    await p.locator('.settings-sound-gallery').scrollIntoViewIfNeeded();
    assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Overflow at ${width}`);
    await p.screenshot({ path: `${output}/settings-${width}.png` });
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(sandbox.blocked, []);
  await context.close();
  fs.writeFileSync(`${output}/verification.json`, JSON.stringify({ rendered, browser: 'PASS: selection, audition without saving, persistence, zero volume and responsive layout.', validation: 'Real offline Web Audio rendering and local UI fixture; listening on physical speakers remains subjective.' }, null, 2) + '\n');
  console.log('PASS: five rendered WAVs, bounded audio levels, smooth endings and settings playback/selection on desktop/mobile.');
} finally {
  await browser.close();
}
