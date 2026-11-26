import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import playwrightPath from './playwright-path.mjs';
import { createSandbox } from './phase-3-sandbox.mjs';

const { chromium, webkit } = await import(pathToFileURL(path.join(playwrightPath, 'index.mjs')).href);
const engine = process.env.DOO_TEST_ENGINE || 'chromium';
const browser = await (engine === 'webkit' ? webkit.launch({ headless: true }) : chromium.launch({ channel: 'chrome', headless: true }));
const output = 'docs/settings-refinement';
fs.mkdirSync(output, { recursive: true });
const results = [];
async function test(name, run) {
  const sandbox = createSandbox();
  const contexts = [], errors = [];
  const open = async (user = sandbox.a, options = {}) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 }, timezoneId: 'America/Sao_Paulo', ...options });
    contexts.push(context);
    await sandbox.attach(context, user);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    page.on('pageerror', error => errors.push(error.message));
    await page.goto('http://127.0.0.1:3300/dashboard/configuracoes');
    await page.locator('#settings-profile-form').waitFor();
    await page.addStyleTag({ content: 'nextjs-portal{display:none!important}*,*::before,*::after{animation:none!important;transition:none!important}' });
    return page;
  };
  try {
    await run(sandbox, open);
    assert.deepEqual(errors, []);
    assert.deepEqual(sandbox.blocked, []);
    results.push({ name, status: 'PASS MOCK' });
    console.log('PASS', name);
  } catch (error) {
    results.push({ name, status: 'FAIL', error: error.message });
    console.log('FAIL', name, error.message);
    await contexts[0]?.pages()[0]?.screenshot({ path: `${output}/${engine}-failure-${results.length}.png` }).catch(() => {});
  } finally {
    for (const context of contexts) await context.close();
  }
}
const save = page => page.getByRole('button', { name: 'Salvar foto', exact: true });
async function tab(page, desktop, mobile = desktop) {
  const mobileView = page.viewportSize().width < 1024;
  await page.locator(mobileView ? '.settings-mobile-tabs' : '.settings-sidebar').getByRole('button', { name: mobileView ? mobile : desktop, exact: true }).click();
}

await test('theme changes persist locally without saving the profile', async (s, open) => {
  const p = await open();
  assert(await save(p).isDisabled());
  await p.locator('.settings-theme-gallery summary').click();
  await p.locator('.settings-theme-grid').getByRole('button', { name: 'Natureza', exact: true }).click();
  await p.waitForFunction(() => document.documentElement.dataset.theme === 'nature');
  assert(await save(p).isDisabled());
  await p.reload();
  await p.locator('#settings-profile-form').waitFor();
  await p.locator('.settings-theme-gallery summary').click();
  assert.equal(await p.locator('.settings-theme-grid').getByRole('button', { name: 'Natureza', exact: true }).getAttribute('aria-pressed'), 'true');
  assert(!s.requests.some(r => r.table === 'doodoo_perfis' && r.method === 'PATCH' && 'avatar_url' in (r.body || {})));
});

await test('profile validates header submission, retains failed drafts and confirms save and removal', async (s, open) => {
  const p = await open(), input = p.getByLabel('Endereço da imagem', { exact: true });
  await input.fill('invalid-image');
  await save(p).click();
  assert.equal(await input.evaluate(el => el.validity.valid), false);
  await input.fill('ftp://example.invalid/image.png');
  await save(p).click();
  await p.locator('.settings-inline-feedback[data-kind=error]').waitFor();
  assert(!s.requests.some(r => r.table === 'doodoo_perfis' && r.method === 'PATCH' && 'avatar_url' in (r.body || {})));
  await input.fill('http://127.0.0.1:3300/favicon.ico');
  s.fail('doodoo_perfis', 'PATCH');
  await save(p).click();
  await p.locator('.settings-inline-feedback[data-kind=error]').waitFor();
  assert((await input.inputValue()).includes('favicon.ico'));
  assert(await save(p).isEnabled());
  await save(p).click();
  await p.locator('.settings-inline-feedback[data-kind=success]').waitFor();
  assert(await save(p).isDisabled());
  assert(s.a.avatar_url.endsWith('/favicon.ico'));
  await p.reload();
  await input.waitFor();
  assert((await input.inputValue()).endsWith('/favicon.ico'));
  await input.fill('');
  await save(p).click();
  await p.locator('.settings-inline-feedback[data-kind=success]').waitFor();
  assert.equal(s.a.avatar_url, null);
  assert.equal(s.a.cargo, 'administrador');
});

await test('profile draft survives section changes and can be discarded independently of theme', async (s, open) => {
  const p = await open(), input = p.getByLabel('Endereço da imagem', { exact: true });
  await input.fill('http://127.0.0.1:3300/favicon.ico');
  await tab(p, 'Privacidade');
  await p.getByText('As opções abaixo são salvas automaticamente neste navegador.', { exact: true }).waitFor();
  await p.getByLabel('Mostrar quando estou digitando').uncheck();
  await tab(p, 'Meu Perfil');
  assert((await input.inputValue()).endsWith('/favicon.ico'));
  await p.getByRole('button', { name: 'Descartar alteração da foto', exact: true }).click();
  assert.equal(await input.inputValue(), '');
  assert(await save(p).isDisabled());
});

await test('failed local preference saves restore switches and explain the failure', async (s, open) => {
  const p = await open();
  await tab(p, 'Privacidade');
  await p.evaluate(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function(key, value) {
      if (key.startsWith('doodoo:sound:') || key.startsWith('doodoo:typing:')) throw new Error('Fixture storage unavailable');
      return original.call(this, key, value);
    };
  });
  const sound = p.getByLabel('Ativar som das notificações');
  const typing = p.getByLabel('Mostrar quando estou digitando');
  await sound.click();
  await p.locator('.settings-preference-feedback').getByText('Não foi possível guardar as preferências neste dispositivo.', { exact: true }).waitFor();
  assert(await sound.isChecked());
  await typing.click();
  await p.locator('.settings-preference-feedback').getByText('Não foi possível salvar esta preferência.', { exact: true }).waitFor();
  assert(await typing.isChecked());
});

await test('team search covers accents and email, combines access filters and clears empty results', async (s, open) => {
  s.b.nome = 'Brúno Teste';
  s.c.status = 'bloqueado';
  const p = await open();
  await tab(p, 'Equipe & Colaboradores', 'Colaboradores');
  const input = p.getByLabel('Pesquisar colaboradores'), table = p.locator('.settings-team-table');
  await input.fill('bruno');
  assert.equal(await table.locator('tbody > tr').count(), 1);
  await input.fill('carla@example.invalid');
  await table.getByText('Acesso bloqueado', { exact: true }).waitFor();
  await p.getByRole('button', { name: /^Acesso ativo/ }).click();
  await table.getByText('Nenhum colaborador encontrado.', { exact: true }).waitFor();
  await p.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
  assert.equal(await table.locator('tbody > tr').count(), 3);
  assert.equal(await input.inputValue(), '');
  const self = table.locator('tr').filter({ hasText: 'Ana Teste' });
  assert(await self.getByRole('button', { name: 'Bloquear Acesso', exact: true }).isDisabled());
  assert(await self.getByRole('button', { name: 'Excluir Colaborador', exact: true }).isDisabled());
});

await test('pagination and access filters stay consistent across several pages', async (s, open) => {
  for (let i = 0; i < 11; i++) s.tables.doodoo_perfis.push({ ...s.b, id: `extra-${i}`, user_id: `extra-user-${i}`, nome: `Equipe ${i}`, email: `extra-${i}@example.invalid` });
  const p = await open();
  await tab(p, 'Equipe & Colaboradores');
  await p.getByRole('button', { name: 'Próximo', exact: true }).click();
  await p.getByText('Página 2 de 2', { exact: true }).waitFor();
  await p.getByRole('button', { name: /^Bloqueados/ }).click();
  await p.getByText('Nenhum colaborador encontrado.', { exact: true }).waitFor();
  await p.getByRole('button', { name: 'Limpar filtros', exact: true }).click();
  await p.getByText('Página 1 de 2', { exact: true }).waitFor();
});

await test('failed team queries offer retry instead of false empty counts', async (s, open) => {
  const contextPage = await open();
  await contextPage.context().route('**/rest/v1/doodoo_perfis*', route => {
    const url = new URL(route.request().url());
    if (!url.searchParams.has('user_id') && route.request().method() === 'GET') {
      return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ message: 'Fixture denied' }) });
    }
    return route.fallback();
  });
  await contextPage.reload();
  await contextPage.locator('#settings-profile-form').waitFor();
  await tab(contextPage, 'Equipe & Colaboradores');
  await contextPage.getByRole('heading', { name: 'Não foi possível carregar a equipe', exact: true }).waitFor();
  assert.equal(await contextPage.locator('.settings-team-summary').count(), 0);
  await contextPage.context().unroute('**/rest/v1/doodoo_perfis*');
  await contextPage.getByRole('button', { name: 'Tentar carregar equipe novamente', exact: true }).click();
  await contextPage.locator('.settings-team-table').waitFor();
  assert.equal(await contextPage.locator('.settings-team-table tbody > tr').count(), 3);
});

await test('mobile sections remain discoverable and team controls fit cards in light and dark', async (s, open) => {
  s.c.status = 'bloqueado';
  const p = await open();
  for (const width of [1440, 1024, 390, 320]) {
    await p.setViewportSize({ width, height: width > 1000 ? 960 : 844 });
    for (const theme of ['light', 'dark']) {
      await p.evaluate(theme => { localStorage.setItem('doodoo_theme', theme); window.dispatchEvent(new Event('doodoo:theme')); }, theme);
      await p.waitForFunction(theme => document.documentElement.dataset.theme === theme, theme);
      for (const [desktop, mobile, name] of [['Meu Perfil', 'Meu Perfil', 'profile'], ['Equipe & Colaboradores', 'Colaboradores', 'team'], ['Privacidade', 'Privacidade', 'privacy'], ['Permissões de Abas', 'Permissões', 'permissions'], ['Auditoria & Dados', 'Auditoria', 'audit']]) {
        await tab(p, desktop, mobile);
        await p.locator('.settings-content').evaluate(el => { el.scrollTop = 0; });
        await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `Page overflow ${width} ${name}`);
        assert(await p.locator('.settings-content').evaluate(el => el.clientHeight > 150), `Content collapsed ${width} ${name}`);
        if (width < 640 && name === 'team') {
          assert(await p.locator('.settings-team-table').evaluate(el => el.scrollWidth <= el.clientWidth + 1), 'Team requires horizontal scrolling');
          assert(await p.getByLabel('Cargo de Ana Teste').isVisible());
        }
        if ((width === 1440 && theme === 'light') || (width === 390 && theme === 'dark') || (width === 320 && theme === 'light')) {
          await p.screenshot({ path: `${output}/${engine}-${name}-${theme}-${width}.png` });
          if (name === 'profile') {
            await p.locator('.settings-theme-gallery summary').click();
            await p.screenshot({ path: `${output}/${engine}-themes-${theme}-${width}.png` });
            await p.locator('.settings-theme-gallery summary').click();
          }
        }
      }
    }
  }
});

await test('collaborators only see personal sections and managers cannot edit their own access', async (s, open) => {
  const p = await open(s.b);
  assert.equal(await p.locator('.settings-sidebar').getByRole('button', { name: 'Equipe & Colaboradores', exact: true }).count(), 0);
  assert.equal(await p.locator('.settings-sidebar').getByRole('button', { name: 'Auditoria & Dados', exact: true }).count(), 0);
  s.b.cargo = 'gestor';
  const q = await open(s.b);
  await tab(q, 'Equipe & Colaboradores');
  assert(await q.getByLabel('Cargo de Bruno Teste').isDisabled());
  const admin = q.locator('.settings-team-table tr').filter({ hasText: 'Ana Teste' });
  assert(await admin.getByRole('button', { name: 'Excluir Colaborador', exact: true }).isDisabled());
});

await browser.close();
fs.writeFileSync(`${output}/${engine}-results.json`, `${JSON.stringify(results, null, 2)}\n`);
if (results.some(result => result.status === 'FAIL')) process.exitCode = 1;
