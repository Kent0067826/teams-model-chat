import { createBot } from './bot.mjs';

async function main() {
  const port = Number(process.env.PORT || 3978);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error('Invalid PORT.');
  }
  const { app, drain, transport } = createBot();
  const shutdown = async () => {
    await app.stop();
    await drain();
  };
  process.once('SIGTERM', shutdown);
  process.once('SIGINT', shutdown);
  console.log(transport === 'socket'
    ? 'Starting Teams bot in development socket mode.'
    : 'Starting Teams bot on port ' + port + ' at /api/messages.');
  await app.start(port);
}

main().catch(error => {
  const message = error.message || '';
  const isConfiguration = /^(Set CLIENT_ID|BOT_APP_ID |ALLOWED_USER_IDS |TEAMS_TRANSPORT |DEFAULT_PROVIDER |Invalid PORT)/.test(message);
  console.error(isConfiguration ? message : 'Teams startup failed. Check registration and transport.');
  process.exitCode = 1;
});
