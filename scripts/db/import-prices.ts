import { readFileSync } from "node:fs";
import { createDb } from "@/server/db/client";
import { importPrices, parsePriceFile } from "@/server/catalog/price-import";
import { getEnv } from "@/server/env";
import { describeTarget, fail, loadEnvFiles, requireDatabaseUrl, requireSafeTarget } from "./shared";

/**
 * DEP-01: imports a file from `db:export-prices` as new price versions. All-or-nothing, safe to repeat (identical
 * prices are skipped), never touches the six launch checks, and refuses the file if it would change how many
 * services are purchasable. Staging/production need `--deployed`, like db:seed.
 *
 *   npm run db:import-prices -- --file <path> [--deployed] [--dry-run]
 */
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/db/import-prices.ts")) {
  loadEnvFiles();
  try {
    const i = process.argv.indexOf("--file");
    const path = i > 0 ? process.argv[i + 1] : undefined;
    if (!path) throw new Error("Pass the exported file: npm run db:import-prices -- --file <path> [--deployed] [--dry-run]");
    const dryRun = process.argv.includes("--dry-run");
    let url: string;
    if (process.argv.includes("--deployed")) {
      const { APP_ENV } = getEnv();
      if (APP_ENV !== "preview" && APP_ENV !== "production") throw new Error(`--deployed is only for APP_ENV preview or production (current: ${APP_ENV}).`);
      url = requireDatabaseUrl();
    } else url = requireSafeTarget("db:import-prices");

    const file = parsePriceFile(readFileSync(path, "utf8"));
    console.log(`${dryRun ? "Checking" : "Importing"} ${file.count} prices (sha256 ${file.sha256.slice(0, 12)}…, exported ${file.exportedAt}) into ${describeTarget(url)} …`);
    const db = createDb(url, { max: 1 });
    importPrices(db, file, { dryRun })
      .then((r) => {
        console.log(`✔ ${dryRun ? "Would add" : "Added"} ${r.created.length} price versions; ${r.unchanged.length} already current.`);
        if (r.created.length) console.log(`  ${r.created.join(", ")}`);
        console.log(`  Purchasable services: ${r.purchasableAfter} (unchanged). Launch checks were not touched.`);
      })
      .catch(fail)
      .finally(() => db.$client.end());
  } catch (e) {
    fail(e);
  }
}
