import { App } from '@microsoft/teams.apps';
import { createDispatcher, teamsConfig } from './teams.mjs';

// Do not write request bodies, response text, user identifiers or secrets to logs.
const logger = {
  child() { return this; },
  debug() {},
  info() {},
  warn(message) {
    // This text-only bot does not request SharePoint file credentials.
    if (String(message).startsWith("There's no credential for file downloads")) return;
    console.warn('Teams SDK warning. Check configuration and incoming authentication.');
  },
  error() { console.error('Teams SDK error. Check bot registration and service connectivity.'); },
};

export function createBot({ env = process.env, generate } = {}) {
  const config = teamsConfig(env);
  const app = new App({
    clientId: config.clientId,
    clientSecret: config.clientSecret,
    tenantId: config.tenantId,
    dangerouslyAllowUnauthenticatedRequests: false,
    socketMode: config.transport === 'socket',
    logger,
  });
  const dispatcher = createDispatcher({
    config, env, generate,
    onError: () => console.error('Teams message processing or delivery failed.'),
  });
  app.on('message', async context => {
    dispatcher.enqueue(context);
  });
  return { app, drain: dispatcher.drain, transport: config.transport };
}
