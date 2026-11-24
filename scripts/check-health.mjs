import { setTimeout } from "node:timers/promises";
import { unstable_readConfig as readConfig } from "wrangler";

import { healthEndpoint, selectConfig } from "./deployment-config.mjs";

const { config, forwarded } = selectConfig(process.argv.slice(2));
if (forwarded.length) throw new Error("Usage: npm run health -- [--config <path>]");
const endpoint = healthEndpoint(readConfig({ config }));
for (let attempt = 1; ; attempt++) {
  try {
    const result = await fetch(endpoint, { signal: AbortSignal.timeout(10_000) });
    if (!result.ok || (await result.json()).ok !== true) throw new Error("Unhealthy response");
    console.log(`Healthy: ${endpoint.origin}`);
    break;
  } catch (error) {
    if (attempt === 6) throw error;
    await setTimeout(10_000);
  }
}
