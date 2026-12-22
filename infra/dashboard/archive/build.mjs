import { copyFile, mkdir, readFile } from "node:fs/promises";
import { resolve } from "node:path";
import {
  cleanBuildOutputDir, getWorkerBundleDir, writeAssets, writeWorkerConfig,
  writeRootConfig, readBuildOutput,
} from "@cloudflare/build-output-utils";

const root = import.meta.dirname;
// Workers Builds reads the Worker name from this file. Keep the config valid JSON.
const config = JSON.parse(await readFile(resolve(root, "wrangler.jsonc"), "utf8"));
const snapshot = config.vars.SNAPSHOT;
if (!/^[a-f0-9]{64}$/.test(snapshot)) throw new Error("Invalid archive snapshot");
await cleanBuildOutputDir(root);
const bundle = getWorkerBundleDir(root);
await mkdir(bundle, { recursive: true });
await copyFile(resolve(root, "worker.mjs"), resolve(bundle, "worker.mjs"));
await writeAssets({ root, sourceDirectory: resolve(root, config.assets.directory) });
await writeWorkerConfig({
  root,
  config: {
    name: config.name,
    compatibilityDate: config.compatibility_date,
    workersDev: config.workers_dev,
    previewUrls: config.preview_urls,
    assets: { notFoundHandling: config.assets.not_found_handling, runWorkerFirst: config.assets.run_worker_first },
    env: {
      RELAY_KEY: { type: "secret" },
      ASSETS: { type: "assets" },
      ARCHIVE: { type: "r2", name: config.r2_buckets[0].bucket_name },
      SNAPSHOT: { type: "text", value: snapshot },
    },
  },
  manifest: { type: "complete", mainModule: "worker.mjs", modules: { "worker.mjs": { type: "esm" } } },
});
await writeRootConfig({ root, buildContext: { isPreview: false, mode: "production" } });
await readBuildOutput(root);
