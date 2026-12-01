import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const output = 'docs/task-session-fix';
fs.mkdirSync(output, { recursive: true });
const results = [];
async function poll(check, message) {
  for (let i = 0; i < 150; i++) { if (await check()) return; await new Promise(resolve => setTimeout(resolve, 60)); }
  throw new Error(message);
}
async function test(name, run) {
  if (process.env.DOO_TEST_FILTER && !name.includes(process.env.DOO_TEST_FILTER)) return;
  const s = createSandbox(), contexts = [], errors = [];
  const open = async (user = s.a, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo', ...options });
    contexts.push(context); await s.attach(context, user);
    const p = await context.newPage(); p.setDefaultTimeout(12000); p.setDefaultNavigationTimeout(60000);
    p.on('pageerror', e => errors.push(e.message));
    return p;
  };
  try {
    await run(s, open); assert.deepEqual(errors, []); assert.deepEqual(s.blocked, []);
    results.push({ name, status: 'PASS MOCK' }); console.log('PASS', name);
  } catch (e) {
    results.push({ name, status: 'FAIL', error: e.message }); console.log('FAIL', name, e.message);
    await contexts[0]?.pages()[0]?.screenshot({ path: output + '/failure-' + results.length + '.png' }).catch(() => {});
  } finally { for (const ctx of contexts) await ctx.close(); }
}
async function go(p) {
  await p.goto('http://127.0.0.1:3300/dashboard/tarefas');
  await p.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
}
async function create(p) {
  await p.getByRole('button', { name: 'Nova Tarefa', exact: true }).first().click();
  await p.getByLabel('Título da Demanda *').waitFor();
}

await test('dragging a title selection outside the modal preserves the open form', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  const title = p.getByLabel('Título da Demanda *');
  await title.fill('Texto que precisa sobreviver à seleção');
  const box = await title.boundingBox();
  await p.mouse.move(box.x + box.width - 25, box.y + box.height / 2);
  await p.mouse.down(); await p.mouse.move(6, box.y + box.height / 2, { steps: 16 }); await p.mouse.up();
  assert(await p.getByRole('dialog').isVisible(), 'Selection drag dismissed the form');
  assert.equal(await title.inputValue(), 'Texto que precisa sobreviver à seleção');
  assert(!s.requests.some(r => r.table === 'doodoo_tarefas' && r.method === 'POST'));
});

await test('closing and reloading restores the user-scoped task draft', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  await p.getByLabel('Título da Demanda *').fill('Rascunho preservado');
  await p.getByLabel('Observações (opcional)').fill('Contexto que também deve permanecer');
  await p.getByLabel('Prioridade', { exact: true }).selectOption('Urgente');
  await p.getByRole('button', { name: 'Fechar janela' }).click();
  await create(p); assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Rascunho preservado');
  await p.reload(); await create(p);
  assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Rascunho preservado');
  assert.equal(await p.getByLabel('Observações (opcional)').inputValue(), 'Contexto que também deve permanecer');
  assert.equal(await p.getByLabel('Prioridade', { exact: true }).inputValue(), 'Urgente');
  // Switch account in this tab: the previous user's draft must stay inaccessible.
  await p.evaluate(session => localStorage.setItem('sb-doodoo-test-auth-token', JSON.stringify(session)), s.session(s.b));
  await p.reload(); await create(p);
  assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), '');
});

await test('explicit cancel and confirmed save clear the task draft', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  await p.getByLabel('Título da Demanda *').fill('Descartar este rascunho');
  await p.getByRole('dialog').getByRole('button', { name: 'Cancelar', exact: true }).click();
  await create(p); assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), '');
  await p.getByLabel('Título da Demanda *').fill('Gravação confirmada');
  await p.getByRole('button', { name: 'Salvar Tarefa', exact: true }).click();
  await p.getByRole('dialog').waitFor({ state: 'detached' });
  assert.equal(s.tables.doodoo_tarefas.filter(t => t.titulo === 'Gravação confirmada').length, 1);
  await p.reload(); await create(p); assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), '');
});

await test('failed task reads offer retry without requiring login', async (s, open) => {
  s.fail('doodoo_tarefas', 'GET');
  const p = await open(); await go(p);
  await p.getByText('Não foi possível carregar as tarefas.', { exact: true }).waitFor();
  assert.equal(await p.getByText('Sessão Expirada', { exact: true }).count(), 0);
  await p.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await create(p); assert(!s.auth.some(a => a.action === 'logout'));
});

await test('transient profile failure recovers without an expired-session screen', async (s, open) => {
  s.fail('doodoo_perfis', 'GET');
  const p = await open(); await go(p);
  await p.getByText('Não foi possível verificar seu acesso.', { exact: true }).waitFor();
  assert.equal(await p.getByText('Sessão Expirada', { exact: true }).count(), 0);
  await p.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await create(p); assert(!s.auth.some(a => a.action === 'logout'));
});

await test('failed permission revalidation retains the task draft across retry', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  await p.getByLabel('Título da Demanda *').fill('Rascunho durante a reconexão');
  s.fail('doodoo_permissoes', 'GET');
  const permission = s.tables.doodoo_permissoes[0];
  s.broadcast('doodoo_permissoes', 'UPDATE', { ...permission }, permission);
  await p.getByText('Não foi possível verificar seu acesso.', { exact: true }).waitFor();
  await p.getByRole('button', { name: 'Tentar novamente', exact: true }).click();
  await create(p);
  assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Rascunho durante a reconexão');
  assert(!s.auth.some(a => a.action === 'logout'));
});

await test('a role change revalidates access and preserves the unfinished task draft', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  await p.getByLabel('Título da Demanda *').fill('Rascunho durante mudança de perfil');
  const before = { ...s.a };
  s.a.cargo = 'colaborador';
  s.broadcast('doodoo_perfis', 'UPDATE', { ...s.a }, before);
  await p.getByRole('dialog').waitFor({ state: 'detached' });
  await create(p);
  assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Rascunho durante mudança de perfil');
  assert(!s.auth.some(a => a.action === 'logout'));
});

await test('expired access tokens refresh while a valid refresh token keeps access', async (s, open) => {
  const p = await open();
  await p.addInitScript(() => {
    const key = 'sb-doodoo-test-auth-token';
    const session = JSON.parse(localStorage.getItem(key));
    session.expires_at = Math.floor(Date.now() / 1000) - 30;
    localStorage.setItem(key, JSON.stringify(session));
  });
  await go(p); await create(p);
  assert(s.auth.some(a => a.action === 'token'), 'Token was not refreshed');
  assert(!s.auth.some(a => a.action === 'logout'));
});

await test('blocked profiles are denied without mislabeling the session as expired', async (s, open) => {
  s.a.status = 'bloqueado';
  const p = await open(); await go(p);
  await p.getByText('Acesso não permitido', { exact: true }).waitFor();
  assert.equal(await p.getByText('Sessão Expirada', { exact: true }).count(), 0);
  assert.equal(await p.getByRole('button', { name: 'Nova Tarefa', exact: true }).count(), 0);
});

await test('401 access reads refresh once and recover without signing out', async (s, open) => {
  s.fail('doodoo_perfis', 'GET', 401);
  const p = await open(); await go(p); await create(p);
  assert.equal(s.auth.filter(a => a.action === 'token').length, 1);
  assert(!s.auth.some(a => a.action === 'logout'));
});

await test('real backdrop clicks and Escape still close dialogs', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  await p.getByLabel('Título da Demanda *').fill('Fechar sem perder');
  await p.mouse.move(6, 300); await p.mouse.down(); await p.mouse.move(6, 700, { steps: 10 }); await p.mouse.up();
  assert(await p.getByRole('dialog').isVisible(), 'Backdrop drag dismissed the form');
  await p.mouse.click(6, 300);
  await p.getByRole('dialog').waitFor({ state: 'detached' });
  await create(p); assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Fechar sem perder');
  await p.keyboard.press('Escape'); await p.getByRole('dialog').waitFor({ state: 'detached' });
});

await test('a failed task save retains the form and draft for retry', async (s, open) => {
  const p = await open(); await go(p); await create(p);
  await p.getByLabel('Título da Demanda *').fill('Não perder com erro de gravação');
  s.fail('doodoo_tarefas', 'POST');
  await p.getByRole('button', { name: 'Salvar Tarefa', exact: true }).click();
  await p.getByRole('status').filter({ hasText: 'Não foi possível gravar.' }).waitFor();
  assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Não perder com erro de gravação');
  await p.reload(); await create(p);
  assert.equal(await p.getByLabel('Título da Demanda *').inputValue(), 'Não perder com erro de gravação');
  await p.getByRole('button', { name: 'Salvar Tarefa', exact: true }).click();
  await poll(() => s.tables.doodoo_tarefas.some(t => t.titulo === 'Não perder com erro de gravação'), 'Retry did not save');
});

await test('sign-out revokes only the current session', async (s, open) => {
  const p = await open(), scopes = [];
  p.on('request', request => { const url = new URL(request.url()); if (url.pathname === '/auth/v1/logout') scopes.push(url.searchParams.get('scope')); });
  await go(p); await p.getByRole('button', { name: 'Sair do sistema', exact: true }).click();
  await p.waitForURL('http://127.0.0.1:3300/');
  assert.deepEqual(scopes, ['local']);
});

await test('a genuinely missing session requires login', async (s, open) => {
  const p = await open(null); await go(p);
  await p.getByText('Sessão Expirada', { exact: true }).waitFor();
  assert.equal(await p.getByRole('button', { name: 'Nova Tarefa', exact: true }).count(), 0);
});

await browser.close();
fs.writeFileSync(output + '/' + (process.env.DOO_TEST_FILTER ? 'filtered-' : '') + 'results.json', JSON.stringify({ results, productionAccess: false }, null, 2) + '\n');
if (results.some(r => r.status === 'FAIL')) process.exitCode = 1;
