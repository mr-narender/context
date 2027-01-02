#!/usr/bin/env node

/**
 * Registry CLI for local testing and CI publishing.
 * Not shipped to users — used for building and publishing context packages.
 */

import { mkdirSync, mkdtempSync, renameSync, rmSync } from "node:fs";
import { basename, join, relative, resolve, sep } from "node:path";
import {
  type IngestionDiagnostic,
  IngestionError,
  type IngestionReport,
  isMissingRefError,
} from "@neuledge/context";
import { Command } from "commander";
import {
  buildFromDefinition,
  buildUnversioned,
  MissingSourceRefError,
} from "./build.js";
import { keepPackage, reusePackage } from "./cache.js";
import {
  isExplicitVersionEntry,
  isVersioned,
  listDefinitions,
  loadDefinition,
  type PackageDefinition,
} from "./definition.js";
import { formatBuilt } from "./format.js";
import {
  createIngestionReport,
  formatIngestionSummary,
  writeIngestionReport,
} from "./ingestion.js";
import { publishDefinition } from "./publication.js";
import { type AvailableVersion, discoverVersions } from "./version-check.js";

const DEFAULT_REGISTRY_DIR = resolve(
  import.meta.dirname,
  "../../..",
  "registry",
);

const program = new Command()
  .name("registry")
  .description("Build context documentation packages from definitions");

program
  .command("list")
  .description("List all package definitions")
  .option("--dir <path>", "Registry directory", DEFAULT_REGISTRY_DIR)
  .action((opts) => {
    const definitions = listDefinitions(opts.dir);
    if (definitions.length === 0) {
      console.log("No definitions found.");
      return;
    }

    for (const def of definitions) {
      if (isVersioned(def)) {
        const ranges = def.versions
          .map((v) => {
            if (isExplicitVersionEntry(v)) {
              return v.versions.join(", ");
            }
            return `${v.min_version}${v.max_version ? `-${v.max_version}` : "+"}`;
          })
          .join(", ");
        console.log(`${def.registry}/${def.name}  [${ranges}]`);
      } else {
        console.log(`${def.registry}/${def.name}  (unversioned)`);
      }
    }
  });

program
  .command("check [name]")
  .description("Discover available versions from registry APIs")
  .option("--dir <path>", "Registry directory", DEFAULT_REGISTRY_DIR)
  .option("--since <days>", "Only versions published in the last N days")
  .action(async (name, opts) => {
    const definitions = name
      ? [findDefinition(opts.dir, name)]
      : listDefinitions(opts.dir);

    for (const def of definitions) {
      const versions = await discoverVersions(def, {
        since: opts.since ? Number(opts.since) : undefined,
      });

      console.log(
        `\n${def.registry}/${def.name} (${versions.length} versions):`,
      );
      for (const v of versions.slice(0, 20)) {
        const date = v.publishedAt
          ? ` (${new Date(v.publishedAt).toISOString().slice(0, 10)})`
          : "";
        console.log(`  ${v.version}${date}`);
      }
      if (versions.length > 20) {
        console.log(`  ... and ${versions.length - 20} more`);
      }
    }
  });

program
  .command("build <name> [version]")
  .description("Build a .db package for a specific version")
  .option("--dir <path>", "Registry directory", DEFAULT_REGISTRY_DIR)
  .option("--output <path>", "Output directory", "./dist-packages")
  .option("--strict", "Fail on unreadable, unparseable, or empty documentation")
  .option(
    "--diagnostics <file>",
    "Write detailed ingestion diagnostics as JSON",
  )
  .action(async (name, version, opts) => {
    const diagnostics: IngestionDiagnostic[] = [];
    let report: IngestionReport | undefined;
    let stagingDirectory: string | undefined;
    let buildCompleted = false;
    try {
      const def = findDefinition(opts.dir, name);
      mkdirSync(opts.output, { recursive: true });
      if (isVersioned(def) && !version) {
        throw new Error(
          `Version required for versioned package "${name}". Use: registry build ${name} <version>`,
        );
      }
      console.log(
        `Building ${def.registry}/${def.name}@${version ?? "latest"}...`,
      );
      if (opts.diagnostics) {
        stagingDirectory = mkdtempSync(join(opts.output, ".registry-build-"));
      }
      const buildDirectory = stagingDirectory ?? opts.output;
      const options = { strict: opts.strict, diagnostics };
      const result = isVersioned(def)
        ? await buildFromDefinition(def, version, buildDirectory, options)
        : await buildUnversioned(def, buildDirectory, options);
      buildCompleted = true;
      report = result.diagnostics;
      if (opts.diagnostics) {
        if (!report) {
          throw new Error("Build did not produce ingestion diagnostics");
        }
        const destination = resolve(opts.output, basename(result.path));
        if (resolve(opts.diagnostics) === destination) {
          throw new Error("Diagnostics and package output paths must differ");
        }
        writeIngestionReport(opts.diagnostics, report);
        renameSync(result.path, destination);
        result.path = destination;
      }
      console.log(`Built: ${result.path} (${formatBuilt(result)})`);
    } catch (error) {
      if (error instanceof IngestionError) {
        report = error.diagnostics;
        console.error(formatIngestionSummary(report));
      }
      if (opts.diagnostics && !buildCompleted) {
        try {
          writeIngestionReport(
            opts.diagnostics,
            report ?? createIngestionReport(diagnostics),
          );
        } catch (reportError) {
          console.error(
            reportError instanceof Error ? reportError.message : reportError,
          );
        }
      }
      throw error;
    } finally {
      if (stagingDirectory)
        rmSync(stagingDirectory, { recursive: true, force: true });
    }
  });

/** Build the newest version; it may have no Git tag yet, so fall back to older ones. */
async function buildNewest(
  def: PackageDefinition,
  output: string,
  previous?: string,
): Promise<void> {
  let lastError: unknown = new Error("no version found");
  for (const { version } of await discoverVersions(def, { latest: 3 })) {
    try {
      if (previous && (await reusePackage(def, version, previous, output))) {
        console.log(`Unchanged ${def.registry}/${def.name}@${version}`);
        return;
      }
      const result = isVersioned(def)
        ? await buildFromDefinition(def, version, output)
        : await buildUnversioned(def, output);
      console.log(
        `Built ${def.registry}/${def.name}@${version} (${formatBuilt(result)})`,
      );
      return;
    } catch (error) {
      lastError = error;
    }
  }
  throw lastError;
}

program
  .command("build-all")
  .description("Build the newest version of every definition into one folder")
  .option("--dir <path>", "Registry directory", DEFAULT_REGISTRY_DIR)
  .option("--output <path>", "Output directory", "./dist-packages")
  .option("--only <text>", "Only definitions whose registry/name contains this")
  .option("--files <paths...>", "Only these definition files (absolute)")
  .option("--allow-failures <count>", "Failed definitions to tolerate", "0")
  .option(
    "--previous <path>",
    "Packages of an earlier build: unchanged ones are used again, and one is kept when its source is down",
  )
  .action(async (opts) => {
    mkdirSync(opts.output, { recursive: true });
    const definitions: PackageDefinition[] = opts.files
      ? opts.files.map((file: string) => {
          const [manager = ""] = relative(opts.dir, file).split(sep);
          return loadDefinition(file, join(opts.dir, manager));
        })
      : listDefinitions(opts.dir).filter(
          (d) => !opts.only || `${d.registry}/${d.name}`.includes(opts.only),
        );
    // One folder is mostly one vendor, and pages of one vendor are paced. Taking
    // the folders in turn keeps all workers from waiting for the same site.
    const taken = new Map<string, number>();
    const queue = definitions
      .map((def) => {
        const turn = taken.get(def.registry) ?? 0;
        taken.set(def.registry, turn + 1);
        return { def, turn };
      })
      .sort((a, b) => a.turn - b.turn)
      .map(({ def }) => def);
    const buildAll = async (pending: PackageDefinition[]) => {
      const failed: PackageDefinition[] = [];
      const worker = async () => {
        for (let def = pending.shift(); def; def = pending.shift()) {
          try {
            await buildNewest(def, opts.output, opts.previous);
          } catch (error) {
            failed.push(def);
            console.error(
              `FAILED ${def.registry}/${def.name}: ${error instanceof Error ? error.message : error}`,
            );
          }
        }
      };
      await Promise.all(Array.from({ length: 8 }, worker));
      return failed;
    };
    let failures = await buildAll(queue);
    if (failures.length > 0) {
      // A site that was down at the start is often back once the rest is built.
      console.log(`Trying ${failures.length} failed definitions again`);
      failures = await buildAll(failures);
    }
    // A kept package still counts as failed: many at once mean something is wrong here.
    for (const def of opts.previous ? failures : []) {
      const file = keepPackage(def, opts.previous, opts.output);
      if (file) console.log(`KEPT the docs of the earlier build: ${file}`);
    }
    console.log(
      `Built ${definitions.length - failures.length} of ${definitions.length}`,
    );
    if (failures.length > Number(opts.allowFailures)) process.exitCode = 1;
  });

program
  .command("publish <name> [version]")
  .description("Build and publish a package to the registry server")
  .option("--dir <path>", "Registry directory", DEFAULT_REGISTRY_DIR)
  .option(
    "--output <path>",
    "Output directory for build artifacts",
    "./dist-packages",
  )
  .option(
    "--force",
    "Rebuild and upload even when already published or unchanged",
  )
  .action(async (name, version, opts) => {
    const def = findDefinition(opts.dir, name);
    mkdirSync(opts.output, { recursive: true });

    if (isVersioned(def) && !version) {
      throw new Error(
        `Version required for versioned package "${name}". Use: registry publish ${name} <version>`,
      );
    }
    await publishDefinition(
      def,
      isVersioned(def) ? version : "latest",
      opts.output,
      {
        force: opts.force,
      },
    );
  });

program
  .command("publish-all")
  .description(
    "Check all definitions, build and publish missing or stale versions",
  )
  .option("--dir <path>", "Registry directory", DEFAULT_REGISTRY_DIR)
  .option(
    "--output <path>",
    "Output directory for build artifacts",
    "./dist-packages",
  )
  .option(
    "--since <days>",
    "Only versions published on registry in last N days (omit to include all)",
  )
  .option(
    "--latest <count>",
    "Only the N most recent minor versions per package",
  )
  .option(
    "--force",
    "Rebuild and upload even when already published or unchanged",
  )
  .action(async (opts) => {
    const definitions = listDefinitions(opts.dir);
    mkdirSync(opts.output, { recursive: true });

    let succeeded = 0;
    let skipped = 0;
    const skipReasons = new Map<string, number>();
    const recordSkip = (reason: string) => {
      skipped++;
      skipReasons.set(reason, (skipReasons.get(reason) ?? 0) + 1);
    };
    const failures: { id: string; error: string }[] = [];

    for (const def of definitions) {
      // Discovery talks to a third-party registry API, so it can fail for
      // reasons that have nothing to do with this package — a 404 for a renamed
      // module, a 429, an upstream outage. Record it like a build failure
      // instead of letting it throw out of the loop: definitions are processed
      // in sorted order, so an unguarded throw here silently abandons every
      // package after this one and prints no summary at all.
      let versions: AvailableVersion[];
      try {
        versions = await discoverVersions(def, {
          since: opts.since ? Number(opts.since) : undefined,
          latest: opts.latest ? Number(opts.latest) : undefined,
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const id = `${def.registry}/${def.name}`;
        console.error(`  FAILED ${id} (version discovery): ${message}`);
        failures.push({ id, error: message });
        continue;
      }

      for (const ver of versions) {
        const id = `${def.registry}/${def.name}@${ver.version}`;
        try {
          const result = await publishDefinition(
            def,
            ver.version,
            opts.output,
            {
              force: opts.force,
              quietSkips: true,
              onSkip: recordSkip,
            },
          );
          if (!result) {
            continue;
          }
          // Keep failed uploads on disk for recovery; remove successful artifacts.
          rmSync(result.path, { force: true });

          succeeded++;
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          // Tags can disappear after publication or not have been pushed yet.
          if (
            err instanceof MissingSourceRefError ||
            isMissingRefError(message)
          ) {
            console.warn(
              `  WARNING ${id}: source tag unavailable; skipping (${message})`,
            );
            recordSkip("source tag unavailable");
            continue;
          }
          console.error(`  FAILED ${id}: ${message}`);
          failures.push({ id, error: message });
        }
      }
    }

    // Summary
    console.log(`\n--- Summary ---`);
    console.log(`Succeeded: ${succeeded}`);
    console.log(`Skipped: ${skipped}`);
    for (const [reason, count] of skipReasons) {
      console.log(`  ${reason}: ${count}`);
    }
    console.log(`Failed: ${failures.length}`);

    if (failures.length > 0) {
      console.log(`\nFailures:`);
      for (const f of failures) {
        console.log(`  ${f.id}: ${f.error}`);
      }
      process.exit(1);
    }
  });

function findDefinition(dir: string, name: string) {
  const definitions = listDefinitions(dir);
  const def = definitions.find((d) => d.name === name);
  if (!def) {
    const available = definitions.map((d) => d.name).join(", ");
    throw new Error(
      `Definition "${name}" not found. Available: ${available || "none"}`,
    );
  }
  return def;
}

await program.parseAsync();
