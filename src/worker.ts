import site from 'sveltekit-worker';
import type { OAuthProvider } from '@cloudflare/workers-oauth-provider';
import { httpsRedirect, storeOrigin, type DeployedEnv, type StoreEnv } from '$lib/server/mcp/env';
import { storeProvider } from '$lib/server/mcp/provider';
import { loadSettings } from '$lib/server/settings';
import { ownerOrders } from '$lib/server/orders';
import { todayList } from '$lib/server/today';
import { sendMorningEmail } from '$lib/server/orderEmail';

const providers = new Map<string, OAuthProvider<StoreEnv>>();
const ORIGIN_KEY = 'store:origin';
let rememberedOrigin = '';

async function rememberOrigin(kv: KVNamespace, origin: string): Promise<void> {
  if ((await kv.get(ORIGIN_KEY)) !== origin) await kv.put(ORIGIN_KEY, origin);
}

export default {
  async fetch(request: Request, deployed: DeployedEnv, ctx: ExecutionContext): Promise<Response> {
    const insecure = httpsRedirect(request);
    if (insecure) return insecure;
    const env: StoreEnv = { ...deployed, PUBLIC_URL: storeOrigin(deployed, request) };
    if (!deployed.PUBLIC_URL && env.PUBLIC_URL !== rememberedOrigin) {
      rememberedOrigin = env.PUBLIC_URL;
      ctx.waitUntil(rememberOrigin(deployed.OAUTH_KV, env.PUBLIC_URL));
    }
    let provider = providers.get(env.PUBLIC_URL);
    if (!provider) {
      provider = storeProvider(env, site);
      providers.set(env.PUBLIC_URL, provider);
    }
    return provider.fetch(request, env, ctx);
  },
  async scheduled(_controller: ScheduledController, deployed: DeployedEnv): Promise<void> {
    const origin = deployed.PUBLIC_URL || (await deployed.OAUTH_KV.get(ORIGIN_KEY));
    if (!origin) return;
    const s = await loadSettings(deployed.DB);
    const today = todayList(await ownerOrders(deployed.DB, 'open', 200), new Date());
    console.log(await sendMorningEmail({ ...deployed, PUBLIC_URL: origin }, s, today));
  },
} satisfies ExportedHandler<DeployedEnv>;
