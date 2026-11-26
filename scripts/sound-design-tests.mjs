import fs from 'node:fs';
import ts from 'typescript';
import assert from 'node:assert/strict';

const values = new Map(), oscillators = [], gains = [], contexts = [];
let now = 100000;
Date.now = () => now;
globalThis.localStorage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
globalThis.window = { dispatchEvent() {} };
globalThis.document = { documentElement: { dataset: { userPresence: 'online' } } };
globalThis.AudioContext = class {
  constructor() { contexts.push(this); this.state = 'suspended'; this.currentTime = 0; this.destination = {}; }
  async resume() { this.state = 'running'; }
  createOscillator() {
    const oscillator = { frequency: {}, type: '', starts: [], stops: [], connect() {}, disconnect() { this.disconnected = true; }, start(t) { this.starts.push(t); }, stop(t) { this.stops.push(t); } };
    oscillators.push(oscillator); return oscillator;
  }
  createGain() {
    const node = { gain: { value: 0, setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {}, cancelScheduledValues() {} }, connect() {}, disconnect() { this.disconnected = true; } };
    gains.push(node); return node;
  }
};
const js = ts.transpileModule(fs.readFileSync('app/lib/notificationSound.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
}).outputText;
const api = await import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
const { playPortalSound, readSoundPreference, saveSoundPreference, unlockPortalAudio, notificationTones } = api;
assert.equal(playPortalSound('user'), false);
assert.equal(contexts.length, 0, 'no audio context without a user gesture');
await unlockPortalAudio();
assert.equal(oscillators.length, 0, 'blocked notifications must not queue for later');
assert.equal(playPortalSound('user'), true);
assert.equal(playPortalSound('user'), false, 'bursts must be throttled');
assert.equal(oscillators.length, 4);
assert(oscillators.every(node => node.type === 'sine'));

saveSoundPreference('user', { enabled: false, volume: .2, tone: 'soft' });
now += 6000;
assert.equal(playPortalSound('user'), false, 'mute ignored');
assert.equal(playPortalSound('user', true, 'bloom'), true, 'manual preview unavailable');
assert.equal(readSoundPreference('user').tone, 'soft', 'preview changed the selected tone');
const previous = oscillators.at(-1);
assert.equal(playPortalSound('user', true, 'wood'), true);
assert.equal(previous.stops.at(-1), .03, 'previous preview was not faded/stopped');

saveSoundPreference('user', { enabled: true, volume: .2, tone: 'soft' });
assert.equal(playPortalSound('user'), true, 'preview consumed the automatic notification cooldown');
now += 6000;
document.documentElement.dataset.userPresence = 'ocupado';
assert.equal(playPortalSound('user'), false, 'busy mode ignored');
assert.equal(playPortalSound('user', true), true, 'explicit preview should work in busy mode');
document.documentElement.dataset.userPresence = 'online';
saveSoundPreference('user', { enabled: true, volume: 0, tone: 'chime' });
assert.equal(playPortalSound('user'), false);
assert.equal(playPortalSound('user', true), false, 'preview ignored zero volume');

for (const tone of notificationTones) {
  saveSoundPreference('user', { enabled: true, volume: .2, tone: tone.id });
  assert.equal(readSoundPreference('user').tone, tone.id);
  now += 6000;
  assert.equal(playPortalSound('user'), true);
}
values.set('doodoo:sound:user', '{"volume":999,"tone":"unknown"}');
assert.equal(readSoundPreference('user').volume, .5);
assert.equal(readSoundPreference('user').tone, 'soft');
values.set('doodoo:sound:user', '{"volume":-1}');
assert.equal(readSoundPreference('user').volume, 0);
values.set('doodoo:sound:user', '{"volume":0.35,"tone":"chime"}');
assert.equal(readSoundPreference('user').volume, .35, 'existing user volume was reset');
assert.equal(readSoundPreference('user').tone, 'chime', 'existing tone was reset');
values.set('doodoo:sound:user', 'invalid-json');
assert.deepEqual(readSoundPreference('user'), api.defaultSound);
assert.equal(readSoundPreference('other').volume, .2);
for (const oscillator of oscillators) oscillator.onended?.();
assert(gains.every(node => node.disconnected), 'audio nodes were not disconnected');
await unlockPortalAudio();
assert.equal(contexts.length, 1, 'audio context leaked');
console.log('PASS sound: five presets, no autoplay, mute, busy mode, independent previews, cancellation, burst limit, volume bounds, legacy preferences and cleanup.');
