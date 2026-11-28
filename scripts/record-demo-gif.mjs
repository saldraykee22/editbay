/**
 * Records a clean ~12s walkthrough GIF of Editbay (prompt -> validated timeline
 * edit -> live preview scrub) for the README hero.
 */
import { _electron as electron } from 'playwright';
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { electronPath as electronPathFor } from './lib/electron-path.mjs';
import { createDemoMedia, buildDemoProject } from './lib/demo.mjs';
import { seedWorkspaceProject } from './lib/workspace.mjs';

const root = resolve(import.meta.dirname, '..');
const appDir = resolve(root, 'apps/desktop');
const electronPath = electronPathFor(root);
const framesDir = resolve(root, '.demo/gif-frames');
const outGif = resolve(root, 'docs/screenshots/demo.gif');

rmSync(framesDir, { recursive: true, force: true });
mkdirSync(framesDir, { recursive: true });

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
await page.setViewportSize({ width: 1280, height: 800 });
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

let frameIndex = 0;
async function snap(repeat = 1) {
  const path = resolve(framesDir, `f_${String(frameIndex).padStart(4, '0')}.png`);
  await page.screenshot({ path });
  frameIndex += 1;
  for (let i = 1; i < repeat; i += 1) {
    const dup = resolve(framesDir, `f_${String(frameIndex).padStart(4, '0')}.png`);
    await page.screenshot({ path: dup });
    frameIndex += 1;
  }
}

// 1. Initial studio view (scrubbed slightly into the first clip)
const scrub = page.locator('.scrub');
const box = await scrub.boundingBox();
if (box) await page.mouse.click(box.x + box.width * 0.18, box.y + box.height / 2);
await page.waitForTimeout(500);
await snap(10);

// 2. Type prompt into the Agent composer
const promptText = 'tighten the intro and add a title';
const input = page.locator('.composer textarea');
await input.click();
for (let i = 4; i <= promptText.length; i += 4) {
  await input.fill(promptText.slice(0, i));
  await snap(1);
}
await input.fill(promptText);
await snap(5);

// 3. Click Send and wait for agent response + timeline update
await page.locator('.composer button', { hasText: 'Send' }).click();
await page.getByText('Trimmed the opening and added a title card.').waitFor({ timeout: 30_000 });
await page.waitForTimeout(400);
await snap(12);

// 4. Scrub across the edited timeline to show the new title & clips
if (box) {
  for (const frac of [0.05, 0.2, 0.38, 0.62, 0.78]) {
    await page.mouse.click(box.x + box.width * frac, box.y + box.height / 2);
    await page.waitForTimeout(250);
    await snap(5);
  }
}

await app.close();

// 2-pass palettegen/paletteuse for crisp, compact README GIF
const ffmpeg = resolve(root, 'apps/desktop/resources/ffmpeg/ffmpeg.exe');
const palette = resolve(framesDir, 'palette.png');
execFileSync(ffmpeg, [
  '-y', '-v', 'error',
  '-framerate', '8',
  '-i', resolve(framesDir, 'f_%04d.png'),
  '-vf', 'scale=960:-1:flags=lanczos,palettegen=stats_mode=diff',
  palette,
]);
execFileSync(ffmpeg, [
  '-y', '-v', 'error',
  '-framerate', '8',
  '-i', resolve(framesDir, 'f_%04d.png'),
  '-i', palette,
  '-lavfi', 'scale=960:-1:flags=lanczos[x];[x][1:v]paletteuse=dither=bayer:bayer_scale=3',
  outGif,
]);

rmSync(framesDir, { recursive: true, force: true });
console.log(JSON.stringify({ frames: frameIndex, outGif }));
