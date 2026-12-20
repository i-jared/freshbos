import { readFileSync } from "node:fs";
import { describe, expect, it } from "vite-plus/test";
import { formatPageTitle } from "../client/lib/page-title";
import { APP_NAME } from "./app-info";

describe("LIT Accounting branding", () => {
  it("keeps the installed name, tab title and notification fallback in sync", () => {
    const manifest = JSON.parse(readFileSync("public/manifest.webmanifest", "utf-8"));
    expect(manifest).toMatchObject({ name: APP_NAME, short_name: APP_NAME });
    expect(formatPageTitle("Invoices")).toBe("Invoices · LIT Accounting");
    expect(readFileSync("public/sw.js", "utf-8")).toContain(JSON.stringify(APP_NAME));
  });
});
