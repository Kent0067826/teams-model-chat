import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { zip } from './zip.mjs';

const assets = new URL('../appPackage/', import.meta.url);

function setting(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing ${name}`);
  return value;
}

function appId(name) {
  const value = setting(name);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value)) {
    throw new Error(`${name} must be a GUID`);
  }
  return value;
}

function publicUrl(name) {
  const url = URL.parse(setting(name));
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.href.length > 2048) {
    throw new Error(`${name} must be an HTTPS URL without credentials (max 2048 characters)`);
  }
  return url.href;
}

async function manifest() {
  const botId = appId('BOT_APP_ID');
  const developer = setting('APP_DEVELOPER_NAME');
  if ([...developer].length > 32) throw new Error('APP_DEVELOPER_NAME exceeds 32 characters');
  const fields = {
    BOT_APP_ID: botId,
    TEAMS_APP_ID: process.env.TEAMS_APP_ID?.trim() ? appId('TEAMS_APP_ID') : botId,
    APP_DEVELOPER_NAME: developer,
    APP_WEBSITE_URL: publicUrl('APP_WEBSITE_URL'),
    APP_PRIVACY_URL: publicUrl('APP_PRIVACY_URL'),
    APP_TERMS_URL: publicUrl('APP_TERMS_URL'),
  };
  const template = await readFile(new URL('manifest.template.json', assets), 'utf8');
  const data = JSON.parse(template, (_, value) => {
    if (typeof value !== 'string' || !value.startsWith('${')) return value;
    const name = value.slice(2, -1);
    if (!Object.hasOwn(fields, name)) throw new Error(`Unknown manifest field: ${name}`);
    return fields[name];
  });
  return Buffer.from(JSON.stringify(data, null, 2));
}

try {
  const archive = zip([
    ['manifest.json', await manifest()],
    ['color.png', await readFile(new URL('color.png', assets))],
    ['outline.png', await readFile(new URL('outline.png', assets))],
  ]);
  await mkdir('dist', { recursive: true });
  await writeFile('dist/teams-model-chat.zip', archive);
  console.log('Created dist/teams-model-chat.zip');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
