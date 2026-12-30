import { afterEach, describe, expect, it, vi } from "vitest";
import type { PageListSource } from "./definition.js";
import { downloadPageList } from "./page-list.js";

const site = (pages: Record<string, string>) =>
  vi.stubGlobal("fetch", async (url: string) =>
    url in pages
      ? new Response(pages[url])
      : new Response("gone", { status: 404 }),
  );
const source = (over: Partial<PageListSource>): PageListSource => ({
  type: "page-list",
  url: "https://docs.test/llms.txt",
  concurrency: 2,
  max_pages: 100,
  ...over,
});
const paths = async (over: Partial<PageListSource>) =>
  (await downloadPageList(source(over))).map((file) => file.path);

afterEach(() => vi.unstubAllGlobals());

describe("downloadPageList", () => {
  it("reads Markdown links of llms.txt from its own host, once each", async () => {
    site({
      "https://docs.test/llms.txt":
        "[A](https://docs.test/a.md) [A2](/a.md#part) [B](/en/b.md) [web](/c) [other](https://evil.test/x.md)",
      "https://docs.test/a.md": "# A",
      "https://docs.test/en/b.md": "# B",
    });
    expect(await paths({})).toEqual(["a.md", "en/b.md"]);
    expect(await paths({ exclude_paths: ["en/**"] })).toEqual(["a.md"]);
  });

  it("follows a sitemap with a missing part and adds the suffix", async () => {
    site({
      "https://docs.test/sitemap.xml":
        "<loc>https://docs.test/1.xml</loc><loc>https://docs.test/2.xml</loc>",
      "https://docs.test/1.xml":
        "<loc>https://docs.test/guide/x</loc><loc>https://docs.test/guide/x?hl=de</loc><loc>https://docs.test/blog/y</loc>",
      "https://docs.test/guide/x.md.txt": "# X",
    });
    const over = { url: "https://docs.test/sitemap.xml", suffix: ".md.txt" };
    expect(await paths({ ...over, include_paths: ["guide/**"] })).toEqual([
      "guide/x.md",
    ]);
  });

  it("skips Apple members, which their type's page already lists", async () => {
    const member = { path: "/documentation/kit/item/name", type: "property" };
    const item = { path: "/documentation/kit/item", type: "struct" };
    site({
      "https://docs.test/index/kit": JSON.stringify({
        interfaceLanguages: { swift: [{ ...item, children: [member] }] },
      }),
      "https://docs.test/documentation/kit/item.md": "# Item",
    });
    expect(
      await paths({ url: "https://docs.test/index/kit", suffix: ".md" }),
    ).toEqual(["documentation/kit/item.md"]);
  });

  it("tolerates a dead page but not a broken site or too many pages", async () => {
    const pages = Object.fromEntries(
      Array.from({ length: 30 }, (_, i) => [`https://docs.test/${i}.md`, "#"]),
    );
    const index = (count: number) =>
      Array.from({ length: count }, (_, i) => `[p](/${i}.md)`).join(" ");
    site({ ...pages, "https://docs.test/llms.txt": index(31) });
    expect(await paths({})).toHaveLength(30);
    await expect(paths({ max_pages: 10 })).rejects.toThrow("max_pages");
    site({ ...pages, "https://docs.test/llms.txt": index(60) });
    await expect(paths({})).rejects.toThrow("Too many failed pages");
    site({
      "https://docs.test/llms.txt": "[A](/a.md)",
      "https://docs.test/a.md": "<!DOCTYPE html>",
    });
    await expect(paths({})).rejects.toThrow("received HTML");
  });
});
