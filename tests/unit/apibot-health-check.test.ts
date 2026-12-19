import { afterEach, describe, expect, it } from 'bun:test';
import { ApiClient } from '../../boat/api-tester/src/api-client.ts';
import { ApiBot } from '../../boat/api-tester/src/apibot.ts';

describe('ApiBot health check', () => {
  let server: ReturnType<typeof Bun.serve>;

  afterEach(() => {
    server.stop(true);
  });

  function checkHealth(respond: () => Response): Promise<void> {
    server = Bun.serve({ port: 0, hostname: 'localhost', fetch: respond });
    const baseEndpoint = `http://localhost:${server.port}/api/v2/acme`;
    const bot = new ApiBot() as any;
    bot.config = { api: { baseEndpoint } };
    bot.apiClient = new ApiClient(baseEndpoint);
    return bot.healthCheck();
  }

  it('rejects a base endpoint that redirects to another protocol and names the right one', async () => {
    const check = checkHealth(() => Response.redirect('https://localhost:8443/api/v2/acme/', 301));
    await expect(check).rejects.toThrow('Set the base endpoint to https://localhost:8443/api/v2/acme');
  });

  it('accepts a redirect that keeps the protocol', async () => {
    await checkHealth(() => new Response(null, { status: 302, headers: { location: '/docs' } }));
  });

  it('accepts a root that redirects to another host', async () => {
    await checkHealth(() => Response.redirect('https://docs.example.com/', 302));
  });

  it('accepts a root that answers 404', async () => {
    await checkHealth(() => new Response('', { status: 404 }));
  });
});
