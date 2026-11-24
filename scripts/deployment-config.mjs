// npm's command-line config overrides the deployment selected by CI or the shell.
export function selectConfig(args, environmentConfig = process.env.FEEDBACK_CONFIG) {
  const forwarded = [];
  let explicit;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === "--config" || arg === "-c" || arg.startsWith("--config=")) {
      if (explicit !== undefined) throw new Error("Pass exactly one Wrangler config.");
      explicit = arg.startsWith("--config=") ? arg.slice("--config=".length) : args[++index];
      if (!explicit || explicit.startsWith("-")) throw new Error("Pass a path after --config.");
    } else {
      forwarded.push(arg);
    }
  }
  return { config: explicit || environmentConfig || "wrangler.jsonc", forwarded };
}

export function healthEndpoint(config) {
  const domain = config.routes?.find(route => typeof route === "object" && route.custom_domain)?.pattern;
  const origin = config.vars?.PUBLIC_ORIGIN || (domain && `https://${domain}`);
  if (!origin) throw new Error("Configure the deployed relay's custom domain or PUBLIC_ORIGIN for the health check.");
  return new URL("/v1/health", origin);
}
