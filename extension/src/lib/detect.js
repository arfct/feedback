// Which project or product a page is about, and what to preselect. Pure: the service
// worker fetches the answers and the overlay draws the result.
// docs/protocols/local-agent.md, sections 3 and 4.

/**
 * @typedef {{ root: string, product: string, repo?: string, link?: string, registered: boolean,
 *   listening: number, signals: string[] }} Project a folder on this computer
 * @typedef {{ id: string, name?: string, repo?: string, destinations?: string[], keepQuery?: boolean, matched?: boolean }} Product
 *   a product on the hosted relay
 * @typedef {{ local?: string, hosted?: string, adapter?: string }} Choice a project's root, a product's id, or both
 * @typedef {{ product?: string, embeds?: { relay: string, product?: string }[] }} Hints what the page says about itself
 */

/**
 * The local relay's candidates, then every other registered project.
 * @param {any[]} candidates from GET /v2/products/resolve
 * @param {any[]} registered from GET /local/v1/projects
 * @returns {Project[]}
 */
export function projectList(candidates, registered) {
  const byRoot = new Map(registered.map((p) => [p.root, p]));
  const found = candidates.filter((c) => typeof c.root === "string").map((c) => ({
    root: c.root, product: c.product, repo: c.repo ?? undefined, link: byRoot.get(c.root)?.product,
    registered: c.registered !== false, listening: c.listening || 0,
    signals: (c.evidence ?? []).map((/** @type {any} */ e) => e.signal),
  }));
  const seen = new Set(found.map((p) => p.root));
  return [...found, ...registered.filter((p) => !seen.has(p.root)).map((p) => ({
    root: p.root, product: p.id, repo: p.repo ?? undefined, link: p.product, registered: true, listening: p.listening || 0, signals: [],
  }))];
}

/** Whether a folder is a checkout of a hosted product. @param {Project} project @param {Product} product */
export const linked = (project, product) => (project.link ?? project.product) === product.id || (Boolean(project.repo) && project.repo === product.repo);

const only = (/** @type {any[]} */ list) => (list.length === 1 ? list[0] : undefined);

/**
 * @param {{ projects?: Project[], matches?: Product[], readable?: Product[], relay?: string | null,
 *   hints?: Hints, remembered?: Choice, last?: Choice }} input
 *   `matches` are the hosted products that list the origin, `readable` all the person can read
 */
export function detect({ projects = [], matches = [], readable = [], relay, hints = {}, remembered, last }) {
  // The page's own claims come last: an embed script counts only when it names the
  // signed-in relay and that relay lists the origin, and a meta tag only orders the list.
  const embed = hints.embeds?.find((e) => e.relay === relay);
  const named = embed?.product ? matches.filter((p) => p.id === embed.product) : [];
  const hosted = only(named.length ? named : matches);

  const strongest = ["port", "origin"].map((s) => projects.filter((p) => p.signals.includes(s))).find((list) => list.length) ?? [];
  const checkouts = strongest.length || !hosted ? [] : projects.filter((p) => linked(p, hosted));
  const local = only(strongest) ?? only(checkouts);

  const claimed = (/** @type {string} */ id) => Number(id === hints.product);
  const products = [...matches.map((p) => ({ ...p, matched: true })), ...readable.filter((p) => !matches.some((m) => m.id === p.id))]
    .sort((a, b) => Number(b.matched ?? 0) - Number(a.matched ?? 0) || claimed(b.id) - claimed(a.id));
  const listed = [...projects].sort((a, b) => Number(b.signals.length > 0) - Number(a.signals.length > 0) || claimed(b.product) - claimed(a.product));

  /** Only what is still there. @param {Choice | undefined} choice @returns {Choice | null} */
  const still = (choice) => {
    if (!choice) return null;
    const root = projects.find((p) => p.root === choice.local)?.root;
    const product = products.find((p) => p.id === choice.hosted);
    const adapter = product?.destinations?.includes(choice.adapter ?? "") ? choice.adapter : undefined;
    const kept = { ...(root && { local: root }), ...(product && { hosted: product.id }), ...(adapter && { adapter }) };
    // An empty choice is the person's "nowhere". A choice that lost everything is not.
    return root || product || (!choice.local && !choice.hosted) ? kept : null;
  };

  /** @type {Choice | null} */
  let choice = still(remembered);
  let why = choice ? "remembered" : "";
  if (!choice && strongest.length > 1) why = "several";
  else if (!choice) {
    if (local?.listening) choice = { local: local.root };
    else if (hosted) choice = { hosted: hosted.id };
    else if (local) choice = { local: local.root };
    else if (matches.length > 1) why = "several";
    else if ((choice = still(last))) why = "last";
    if (choice && !why) why = "detected";
  }
  return { projects: listed, products, choice, why, detected: { local: local?.root, hosted: hosted?.id } };
}

/**
 * The other half of a pair, for "Also send to": the product a folder is a checkout of, or
 * the folder of a product, else what was detected on this page.
 * @param {ReturnType<typeof detect>} state
 * @param {Choice} choice with one side set
 * @returns {Choice}
 */
export function partner({ projects, products, detected }, choice) {
  if (choice.local) {
    const project = projects.find((p) => p.root === choice.local);
    const pairs = project ? products.filter((p) => linked(project, p)) : [];
    return { hosted: only(pairs)?.id ?? detected.hosted };
  }
  if (!choice.hosted) return {};
  const product = products.find((p) => p.id === choice.hosted);
  const pairs = product ? projects.filter((p) => linked(p, product)) : [];
  return { local: (only(pairs) ?? pairs.find((p) => p.root === detected.local))?.root ?? detected.local };
}
