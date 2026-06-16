import "dotenv/config";
import { readFileSync } from "node:fs";
import { basename } from "node:path";
import { recognize, estimateCostUsd, PRICING } from "../src/recognizer.js";

// Run the same photo(s) through each model and print latency, cost, and results
// side by side, so you can pick the cheapest model that clears your accuracy bar.
const MODELS = Object.keys(PRICING);

async function main() {
  const paths = process.argv.slice(2);
  if (paths.length === 0) {
    console.error("Usage: npm run compare -- <image1.jpg> [image2.jpg ...]");
    process.exit(1);
  }

  for (const path of paths) {
    const jpeg = readFileSync(path);
    console.log(`\n=== ${basename(path)} ===`);
    for (const model of MODELS) {
      try {
        const t0 = Date.now();
        const { data, usage } = await recognize(jpeg, model);
        const ms = Date.now() - t0;
        const cost = estimateCostUsd(model, usage);
        const totalKcal = data.items.reduce((s, it) => s + (it.per100g.kcal * it.grams) / 100, 0);
        console.log(
          `${model.padEnd(20)} ${String(ms).padStart(5)}ms  $${cost.toFixed(4)}  conf=${data.overallConfidence.toFixed(2)}  ~${Math.round(totalKcal)} kcal`,
        );
        for (const it of data.items) {
          console.log(`    • ${it.name} — ${Math.round(it.grams)}g (${Math.round(it.confidence * 100)}%)`);
        }
      } catch (e) {
        console.log(`${model.padEnd(20)} ERROR: ${(e as Error).message}`);
      }
    }
  }
}

main();
