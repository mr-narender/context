import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildUnversioned } from "./build.js";
import { keepPackage, reusePackage } from "./cache.js";
import type { UnversionedDefinition } from "./definition.js";

const DAY = 24 * 60 * 60 * 1000;
let root: string;
let previous: string;
let output: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cache-"));
  previous = join(root, "previous");
  output = join(root, "output");
  mkdirSync(previous);
  mkdirSync(output);
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("git source", () => {
  let repo: string;
  let def: UnversionedDefinition;
  const commit = (text: string) => {
    writeFileSync(join(repo, "docs", "a.md"), `# Title\n\n${text}\n`);
    const git = (...args: string[]) =>
      execFileSync(
        "git",
        [
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@t",
          "-c",
          "commit.gpgsign=false",
          ...args,
        ],
        { cwd: repo, stdio: "pipe" },
      );
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", text);
  };

  beforeEach(async () => {
    repo = join(root, "repo");
    mkdirSync(join(repo, "docs"), { recursive: true });
    commit("The first text of the documentation.");
    def = {
      registry: "test",
      name: "@scope/lib",
      description: "test",
      source: { type: "git", url: `file://${repo}`, docs_path: "docs" },
    } as UnversionedDefinition;
    await buildUnversioned(def, previous);
  });

  const makeOld = (file: string) => {
    const old = new Date(Date.now() - 20 * DAY);
    utimesSync(join(previous, file), old, old);
    return old;
  };

  it("is used again for a week, then until the source changes", async () => {
    const [file = ""] = readdirSync(previous);
    const other = { ...def, description: "changed" };
    expect(await reusePackage(other, "latest", previous, output)).toBe(false);

    makeOld(file);
    expect(await reusePackage(def, "latest", previous, output)).toBe(true);
    expect(readdirSync(output)).toEqual([file]);
    commit("A newer text of the documentation.");
    expect(await reusePackage(def, "latest", previous, output)).toBe(false);
    utimesSync(join(previous, file), new Date(), new Date());
    expect(await reusePackage(def, "latest", previous, output)).toBe(true);
  });

  it("is kept with its old date when the source is down", async () => {
    const [file = ""] = readdirSync(previous);
    const old = makeOld(file);
    rmSync(repo, { recursive: true });
    expect(await reusePackage(def, "latest", previous, output)).toBe(false);
    expect(keepPackage(def, previous, output)).toBe(file);
    expect(statSync(join(output, file)).mtime).toEqual(old);
  });

  it("does not take the package of a library with a longer name", () => {
    const short = { ...def, name: "@scope/li" };
    expect(keepPackage(short, previous, output)).toBeUndefined();
    expect(keepPackage(def, join(root, "none"), output)).toBeUndefined();
  });
});

describe("website source", () => {
  let server: Server;
  let requests = 0;
  let def: UnversionedDefinition;

  beforeEach(async () => {
    requests = 0;
    server = createServer((req, res) => {
      requests++;
      res.end(
        req.url === "/llms.txt"
          ? "[a](/a.md)"
          : "# Title\n\nText of the page.\n",
      );
    });
    await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
    const { port } = server.address() as AddressInfo;
    def = {
      registry: "test",
      name: "site",
      description: "test",
      source: {
        type: "page-list",
        url: `http://127.0.0.1:${port}/llms.txt`,
        max_pages: 10,
        concurrency: 1,
      },
    } as UnversionedDefinition;
    await buildUnversioned(def, previous);
  });
  afterEach(() => server.close());

  it("is used again without a request, for a week", async () => {
    const before = requests;
    expect(await reusePackage(def, "latest", previous, output)).toBe(true);
    expect(requests).toBe(before);

    const path = join(previous, "test-site@latest.db");
    expect(existsSync(path)).toBe(true);
    const old = new Date(Date.now() - 8 * DAY);
    utimesSync(path, old, old);
    expect(await reusePackage(def, "latest", previous, output)).toBe(false);
  });
});
