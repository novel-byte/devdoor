import { test, expect } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// The same flow an agent uses: get a link from the CLI, open it in a real browser.
const appDir = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const cli = resolve(appDir, "../../dist/cli.js");
const BASE = process.env.BASE_URL ?? "http://localhost:3101";

function doorUrl(persona: string, to = "/dashboard") {
  return execFileSync("node", [cli, "url", "--as", persona, "--to", to, "--base", BASE, "--cwd", appDir], { encoding: "utf8" }).trim();
}

test("an agent opens the link and lands signed in", async ({ page }) => {
  await page.goto(doorUrl("admin"));
  await expect(page).toHaveURL(/\/dashboard$/);
  await expect(page.getByTestId("who")).toHaveText("Signed in as admin@devdoor.test");
});

test("signed-out checks use their own context and leave the session alone", async ({ browser, page }) => {
  await page.goto(doorUrl("admin"));
  const signedOut = await browser.newContext();
  const other = await signedOut.newPage();
  await other.goto(`${BASE}/dashboard`);
  await expect(other).toHaveURL(`${BASE}/`);
  await signedOut.close();
  await page.goto(`${BASE}/dashboard`);
  await expect(page.getByTestId("who")).toHaveText("Signed in as admin@devdoor.test");
});
