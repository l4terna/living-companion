import { loadConfig } from './config.js';
import { CompanionStore } from './db/store.js';
import { buildHttpApp } from './http/app.js';
import { LlmClient } from './integrations/llm-client.js';
import { NewsService } from './integrations/news-service.js';
import { CompanionService } from './services/companion-service.js';

async function main() {
  const config = loadConfig();
  const store = new CompanionStore(config.resolvedDatabasePath);
  const llmClient = new LlmClient(config);
  const newsService = new NewsService(config, store);
  const service = new CompanionService(store, llmClient, newsService);

  const app = await buildHttpApp({ service });

  let shuttingDown = false;
  const shutdown = async () => {
    if (shuttingDown) return;
    shuttingDown = true;
    try {
      await app.close();
    } finally {
      store.close();
    }
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());

  await app.listen({ port: config.PORT, host: config.HOST });
  const engine = llmClient.getEngineInfo();
  console.log(
    `[living-companion] Server listening on http://${config.HOST}:${config.PORT} (engine: ${engine.mode}, db: ${config.resolvedDatabasePath})`,
  );
}

main().catch((err) => {
  console.error('[living-companion] Fatal startup error:', err);
  process.exit(1);
});
