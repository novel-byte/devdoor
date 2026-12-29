import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

/** @type {import('next').NextConfig} */
export default {
  // The example links devdoor from the repo root, so Turbopack needs to see it.
  turbopack: { root: resolve(dirname(fileURLToPath(import.meta.url)), "../..") },
};
