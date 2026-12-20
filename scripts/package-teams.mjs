import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { crc32 } from 'node:zlib';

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

// Three small files with ASCII names. ZIP's STORE method needs no compression tool.
function zip(entries) {
  const files = [];
  const directory = [];
  let offset = 0;
  for (const [name, data] of entries) {
    const filename = Buffer.from(name);
    const header = Buffer.alloc(30);
    header.writeUInt32LE(0x04034b50, 0);
    header.writeUInt16LE(20, 4); // ZIP 2.0
    header.writeUInt16LE(33, 12); // 1980-01-01, constant for reproducible archives
    header.writeUInt32LE(crc32(data), 14);
    header.writeUInt32LE(data.length, 18);
    header.writeUInt32LE(data.length, 22);
    header.writeUInt16LE(filename.length, 26);
    files.push(header, filename, data);

    const record = Buffer.alloc(46);
    record.writeUInt32LE(0x02014b50, 0);
    record.writeUInt16LE(20, 4);
    header.copy(record, 6, 4, 30); // Shared entry fields from version through extra length
    record.writeUInt32LE(offset, 42);
    directory.push(record, filename);
    offset += header.length + filename.length + data.length;
  }
  const index = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(index.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...files, index, end]);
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
