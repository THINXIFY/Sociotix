import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { createDb } from "@/server/db/client";
import { exportPrices } from "@/server/catalog/price-import";
import { describeTarget, fail, loadEnvFiles, requireSafeTarget } from "./shared";

/**
 * DEP-01: writes the latest price of every standard catalog service from the LOCAL development database to a file
 * for `db:import-prices` on staging/production. Prices only: no customers, staff, orders, wallets or test data.
 * The file includes estimated costs, so it is written to the git-ignored .local/ folder: copy it to the server
 * with scp, never commit it.
 *
 *   npm run db:export-prices -- [--out .local/service-prices.json]
 */
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/db/export-prices.ts")) {
  loadEnvFiles();
  try {
    const url = requireSafeTarget("db:export-prices");
    const i = process.argv.indexOf("--out");
    const out = resolve(i > 0 && process.argv[i + 1] ? process.argv[i + 1]! : ".local/service-prices.json");
    const db = createDb(url, { max: 1 });
    exportPrices(db)
      .then((file) => {
        mkdirSync(dirname(out), { recursive: true });
        writeFileSync(out, `${JSON.stringify(file, null, 2)}\n`, { mode: 0o600 });
        console.log(`✔ Exported ${file.count} prices from ${describeTarget(url)} to ${out}`);
        console.log(`  sha256 ${file.sha256}`);
      })
      .catch(fail)
      .finally(() => db.$client.end());
  } catch (e) {
    fail(e);
  }
}
