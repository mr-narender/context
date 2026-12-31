# Our hosted docs server

One container that holds the newest documentation of every library in `registry/`
and answers MCP requests on `/mcp`. Questions stay on the server: it has no tool
that searches or downloads elsewhere.

Every answer has a `status`, so an agent knows when to look elsewhere: `found`,
`no_match` (we have the library, not the topic) or `not_available` (we do not have the
library; it lists close names in `similar`, or all names in `available`). The last two say in `next` what to do.

- **Use it from another machine:** [CONNECT.md](CONNECT.md)
- **Add a library:** add one YAML file under `registry/` (see `registry/README.md`), then
  `pnpm --filter @neuledge/registry registry build-all --only <name>` to try it.
- **Build:** `docker build -f hosted/Dockerfile --build-arg DOCS_DATE=$(date +%F) -t docs-context .`
- **Build faster:** add `--build-arg PREVIOUS=<earlier image>`. A library is downloaded again only when it has a new
  version, its definition or the code that reads it changed, or its docs are 7 days old and its source changed (websites:
  always after 7 days). A library whose source is down keeps the docs of the earlier image (`KEPT` in the build log).
- **Check:** `docker run --rm -p 8080:8080 docs-context`, then
  `node hosted/smoke.mjs http://localhost:8080/mcp`
- **Release:** `.github/workflows/release.yml` makes a release named by date (`release-DD.MM.YYYY`)
  when a push to main changes the server or a library. A webhook then starts the build of the hosted server.
- **Upstream:** `.github/workflows/upstream-sync.yml` merges neuledge/context daily.
  Upstream's own release and publish workflows are removed here.

Not in the index because the vendor offers no Markdown pages: Google Help Center
(`support.google.com`), App Store Connect Help and the App Review Guidelines. Google
Sign-In and the Play Developer API have Markdown pages (`developers.google.com/<page>.md.txt`)
but no list of them that is small enough to read.
