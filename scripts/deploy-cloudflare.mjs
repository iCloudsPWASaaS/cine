import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { parseEnv } from "node:util";

const root = process.cwd();
const localEnvPath = path.join(root, ".env.local");
const localEnv = fs.existsSync(localEnvPath) ? parseEnv(fs.readFileSync(localEnvPath, "utf8")) : {};
const preloadHref = pathToFileURL(path.join(root, "scripts", "cf-ipv4-preload.mjs")).href;
const args = process.argv.slice(2);

function run(cmdArgs, extraEnv = {}, execArgv = []) {
  const result = spawnSync(process.execPath, [...execArgv, ...cmdArgs], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, ...localEnv, ...extraEnv },
  });
  if (result.status !== 0) process.exit(result.status ?? 1);
}

if (args.includes("--preview")) {
  const hyperdriveLocal = localEnv.DATABASE_URL || process.env.CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE || "";
  run(["node_modules/@opennextjs/cloudflare/dist/cli/index.js", "build"], {
    NEXT_PUBLIC_SITE_URL: localEnv.NEXT_PUBLIC_SITE_URL || "https://cinewood.co.uk",
    NEXT_TELEMETRY_DISABLED: "1",
  }, ["--dns-result-order=ipv4first"]);
  run(["node_modules/wrangler/bin/wrangler.js", "dev"], {
    OPEN_NEXT_DEPLOY: "true",
    CLOUDFLARE_HYPERDRIVE_LOCAL_CONNECTION_STRING_HYPERDRIVE: hyperdriveLocal,
  }, ["--import", preloadHref]);
} else {
  if (!args.includes("--deploy-only")) {
    run(["node_modules/@opennextjs/cloudflare/dist/cli/index.js", "build"], {
      NEXT_PUBLIC_SITE_URL: localEnv.NEXT_PUBLIC_SITE_URL || "https://cinewood.co.uk",
      NEXT_TELEMETRY_DISABLED: "1",
    }, ["--dns-result-order=ipv4first"]);
  }
  run(["node_modules/wrangler/bin/wrangler.js", "deploy"], {
    OPEN_NEXT_DEPLOY: "true",
    WRANGLER_HIDE_BANNER: "true",
    WRANGLER_SEND_METRICS: "false",
  }, ["--import", preloadHref]);
}
