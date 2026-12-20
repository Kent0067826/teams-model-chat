import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { crc32 } from 'node:zlib';

const script = fileURLToPath(new URL('../scripts/package-teams.mjs', import.meta.url));
const settings = {
  BOT_APP_ID: '15c88232-bbd2-4d32-b372-cec3b5645db3',
  APP_DEVELOPER_NAME: 'Example "Dev" 团队',
  APP_WEBSITE_URL: 'https://example.org/',
  APP_PRIVACY_URL: 'https://example.org/privacy',
  APP_TERMS_URL: 'https://example.org/terms',
  GEMINI_API_KEY: 'never-package-this',
};

function run(t, overrides = {}) {
  const cwd = mkdtempSync(join(tmpdir(), 'model-chat-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const result = spawnSync(process.execPath, [script], {
    cwd, encoding: 'utf8', env: { ...settings, ...overrides },
  });
  return { ...result, archive: join(cwd, 'dist', 'teams-model-chat.zip') };
}

test('Teams ZIP contains only the manifest and icons, with no API credentials', t => {
  const result = run(t);
  assert.equal(result.status, 0, result.stderr);
  const zip = readFileSync(result.archive);
  assert.ok(!zip.includes(settings.GEMINI_API_KEY));
  const end = zip.length - 22;
  assert.equal(zip.readUInt32LE(end), 0x06054b50);
  assert.equal(zip.readUInt16LE(end + 10), 3);
  let offset = zip.readUInt32LE(end + 16);
  const files = new Map();
  while (offset < end) {
    assert.equal(zip.readUInt32LE(offset), 0x02014b50);
    const start = zip.readUInt32LE(offset + 42);
    const nameLength = zip.readUInt16LE(offset + 28);
    const name = zip.toString('utf8', offset + 46, offset + 46 + nameLength);
    const body = start + 30 + nameLength;
    const data = zip.subarray(body, body + zip.readUInt32LE(offset + 24));
    assert.equal(crc32(data), zip.readUInt32LE(offset + 16));
    files.set(name, data);
    offset += 46 + nameLength;
  }
  assert.deepEqual([...files.keys()], ['manifest.json', 'color.png', 'outline.png']);
  const manifest = JSON.parse(files.get('manifest.json'));
  assert.equal(manifest.id, settings.BOT_APP_ID);
  assert.equal(manifest.developer.name, settings.APP_DEVELOPER_NAME);
  assert.equal(manifest.bots[0].botId, settings.BOT_APP_ID);
  assert.deepEqual(manifest.bots[0].scopes, ['personal', 'groupChat']);
  assert.equal(manifest.authorization, undefined);
  for (const [name, size] of [['color.png', 192], ['outline.png', 32]]) {
    assert.equal(files.get(name).readUInt32BE(16), size);
    assert.equal(files.get(name).readUInt32BE(20), size);
  }
});

test('Teams packaging rejects invalid app IDs and insecure developer URLs', t => {
  for (const [name, value] of [['TEAMS_APP_ID', 'bad-id'], ['APP_PRIVACY_URL', 'http://example.org']]) {
    const result = run(t, { [name]: value });
    assert.equal(result.status, 1);
    assert.ok(result.stderr.includes(name));
  }
});
