import { _electron as electron } from 'playwright';
import { electronPath as electronPathFor } from './lib/electron-path.mjs';
import { resolve } from 'node:path';
import { createDemoMedia, buildDemoProject } from './lib/demo.mjs';
import { seedWorkspaceProject } from './lib/workspace.mjs';

const root = resolve(import.meta.dirname, '..');
const appDir = resolve(root, 'apps/desktop');
const electronPath = electronPathFor(root);

const media = createDemoMedia(resolve(root, '.demo'));
const project = buildDemoProject(media);
seedWorkspaceProject(project);

const app = await electron.launch({
  executablePath: electronPath,
  args: [appDir],
  cwd: appDir,
  env: { ...process.env, EDITBAY_FAKE_LLM: '1' },
});
const page = await app.firstWindow();
await page.waitForSelector('.composer');
await page.evaluate(() => {
  localStorage.setItem(
    'editbay.settings.v1',
    JSON.stringify({
      providerId: 'claude-cli',
      model: 'claude-sonnet-4-6',
      baseUrl: '',
      autoApply: true,
      temperature: 0.4,
      showSafeArea: false,
    }),
  );
});
await page.reload();
await page.waitForSelector('.composer');
await page.waitForTimeout(1400);

const before = await page.evaluate(() => document.body.innerText);

await page.locator('.composer textarea').fill('tighten the intro and add a title');
await page.locator('.composer button', { hasText: 'Send' }).click();

await page.getByText('Trimmed the opening and added a title card.').waitFor({ timeout: 60_000 });
await page.waitForTimeout(700);
const after = await page.evaluate(() => document.body.innerText);
await page.screenshot({ path: resolve(root, 'docs/screenshots/app-agent.png') });

const addedText = after.includes('Editbay made this');
const textCount = /text\n(\d+)/.exec(after)?.[1];
console.log(
  JSON.stringify(
    {
      message: after.includes('Trimmed the opening'),
      addedText,
      textCount,
      beforeTextCount: /text\n(\d+)/.exec(before)?.[1],
      toolLine: /apply_commands[^\n]*/.exec(after)?.[0] ?? null,
    },
    null,
    2,
  ),
);
await app.close();
