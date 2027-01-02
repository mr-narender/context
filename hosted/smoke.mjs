// Asks a running server real questions. Usage: node hosted/smoke.mjs http://localhost:8080/mcp
const url = process.argv[2];
let session;
async function rpc(method, params, id) {
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(session && { "mcp-session-id": session }),
    },
    body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(id && { id }) }),
  });
  if (!res.ok) throw new Error(`${method}: HTTP ${res.status}`);
  session ??= res.headers.get("mcp-session-id");
  const data = (await res.text()).split("\n").find((l) => l.startsWith("data: "));
  return data && JSON.parse(data.slice(6)).result;
}
await rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "smoke", version: "1" } }, 1);
await rpc("notifications/initialized", {});
const { tools } = await rpc("tools/list", {}, 2);
if (tools.map((t) => t.name).join() !== "get_docs") throw new Error(`unexpected tools: ${tools.map((t) => t.name)}`);
const ask = async (library, topic) => {
  const out = await rpc("tools/call", { name: "get_docs", arguments: { library, topic } }, 3);
  return JSON.parse(out.content[0].text);
};
const unknown = await ask("no-such-library", "x");
if (unknown.status !== "not_available") throw new Error(`unknown library -> ${unknown.status}`);
const libraries = unknown.available;
console.log(`${libraries.length} libraries, tool list ${JSON.stringify(tools).length} characters`);

const questions = {
  swift: "actors", kotlin: "sealed classes", "kotlinx-coroutines": "StateFlow", talos: "upgrade",
  "argo-cd": "sync waves", helm: "include function", opentofu: "state locking", openbao: "kubernetes auth",
  "cloudnative-pg": "scheduled backups", sqlalchemy: "asyncio session", alembic: "autogenerate",
  pytest: "fixtures", celery: "retry", forgejo: "runner labels", fastapi: "dependencies", kubernetes: "pod disruption budget",
  "aws-lambda": "timeout configuration", "aws-iam": "assume role policy", pagerduty: "create escalation policy",
  "elastic-stack": "index lifecycle management", "elasticsearch-reference": "ES|QL stats", airflow: "dynamic task mapping",
  cloudflare: "tunnel ingress rules", "terraform-cloudflare": "dns record", sentry: "source maps",
  "apple-storekit": "Transaction.currentEntitlements", "apple-appstoreconnectapi": "beta groups",
  "android-play-billing": "acknowledge purchase", "jetpack-compose": "remember state", firebase: "cloud messaging token",
  "stripe-docs": "webhook signature", "claude-code": "hooks PreToolUse", "openai-api": "structured outputs",
  postgresql: "create index concurrently", pgbouncer: "pool_mode transaction", nginx: "reverse proxy headers",
  tailscale: "subnet router", "cloudflare-api": "create dns record", dex: "ldap connector", "sealed-secrets": "kubeseal scope",
  alloy: "loki.write endpoint", restic: "forget prune policy", "pydantic-settings": "env nested delimiter",
  cryptography: "fernet", aiohttp: "client session timeout", websockets: "reconnect", retrofit: "converter factory",
  robolectric: "config sdk", "model-context-protocol": "streamable http transport", "gemini-cli": "mcp servers settings",
  opnsense: "firewall aliases", asyncpg: "connection pool", "google-gmail": "send message",
};
let bad = 0;
for (const [name, topic] of Object.entries(questions)) {
  if (!libraries.includes(name)) {
    // build-all --allow-failures already limits how many may be missing.
    console.log(`MISSING ${name}: its docs could not be built`);
    continue;
  }
  const { status, version, results } = await ask(name, topic);
  if (status !== "found") bad++;
  console.log(`${status === "found" ? "ok  " : "FAIL"} ${name}@${version}: ${topic} -> ${results?.[0]?.title ?? status}`);
}
process.exit(bad ? 1 : 0);
