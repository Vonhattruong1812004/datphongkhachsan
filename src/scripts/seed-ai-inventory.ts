import { pool } from "../config/database";
import { ensureRichAiDemoInventory } from "../shared/pricing/demo-ai-inventory-seed";

async function main() {
  const result = await ensureRichAiDemoInventory(true);
  console.log("AI_INVENTORY_SEED_SUCCESS=1");
  console.log(JSON.stringify(result, null, 2));
}

main()
  .catch((error) => {
    console.error("AI inventory seed failed:", error);
    process.exitCode = 1;
  })
  .finally(() => pool.end());
