/** Packages of an earlier build: unchanged ones are used again instead of downloaded. */

import {
  copyFileSync,
  existsSync,
  readdirSync,
  statSync,
  utimesSync,
} from "node:fs";
import { join } from "node:path";
import { initDatabase, openDatabase } from "@neuledge/context";
import { getHeadCommit } from "./build.js";
import { isVersioned, type PackageDefinition } from "./definition.js";
import { createBuildFingerprint, sha256Hex } from "./fingerprint.js";
import { resolveBuildSource } from "./source.js";
import { downloadZipBuffer } from "./zip.js";

/** Younger docs without a version are used as they are: busy projects have new commits every hour. */
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const filePrefix = (def: PackageDefinition) =>
  `${def.registry}-${def.name.replace(/\//g, "-")}@`;

/** The file date is the date of the download, so it must survive the copy. */
function copyPackage(from: string, output: string, file: string): void {
  const { atime, mtime } = statSync(join(from, file));
  copyFileSync(join(from, file), join(output, file));
  utimesSync(join(output, file), atime, mtime);
}

async function readMeta(path: string): Promise<Map<string, string>> {
  await initDatabase();
  const db = openDatabase(path, { readonly: true });
  try {
    const rows = db.prepare("SELECT key, value FROM meta").all() as Array<{
      key: string;
      value: string;
    }>;
    return new Map(rows.map(({ key, value }) => [key, value]));
  } finally {
    db.close();
  }
}

async function isCurrent(
  def: PackageDefinition,
  version: string,
  path: string,
): Promise<boolean> {
  const meta = await readMeta(path);
  const source = resolveBuildSource(def, version);
  // Only an archive's bytes tell if a released version was replaced.
  const isArchive = source.type === "zip" && isVersioned(def);
  const digest = isArchive
    ? sha256Hex(await downloadZipBuffer(source.url))
    : undefined;
  const commit = meta.get("source_commit");
  const fingerprint = createBuildFingerprint(
    def,
    version,
    commit,
    undefined,
    digest,
  );
  // The definition or the code that reads the docs changed.
  if (meta.get("build_fingerprint") !== fingerprint) return false;
  if (isVersioned(def)) return true;
  if (Date.now() - statSync(path).mtimeMs < MAX_AGE_MS) return true;
  return (
    source.type === "git" && getHeadCommit(source.url, source.ref) === commit
  );
}

/** Copy this version from the earlier build if building it again would give the same. */
export async function reusePackage(
  def: PackageDefinition,
  version: string,
  previous: string,
  output: string,
): Promise<boolean> {
  const file = `${filePrefix(def)}${version}.db`;
  const path = join(previous, file);
  if (!existsSync(path)) return false;
  // A failed check must not end this version: the build tries again and reports the real error.
  if (!(await isCurrent(def, version, path).catch(() => false))) return false;
  copyPackage(previous, output, file);
  return true;
}

/** Copy whatever the earlier build had, for a source that is down now. Returns the file name. */
export function keepPackage(
  def: PackageDefinition,
  previous: string,
  output: string,
): string | undefined {
  if (!existsSync(previous)) return;
  const file = readdirSync(previous).find(
    (name) => name.startsWith(filePrefix(def)) && name.endsWith(".db"),
  );
  if (file) copyPackage(previous, output, file);
  return file;
}
