#!/usr/bin/env node
import { main } from "./cli-lib.js";

main().catch((e) => {
  process.stderr.write(`devdoor: ${(e as Error).message}\n`);
  process.exit(1);
});
