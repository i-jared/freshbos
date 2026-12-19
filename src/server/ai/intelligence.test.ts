import { describe, expect, it } from "vite-plus/test";
import { bills, clients, expenses, invoices } from "../../db/schema";
import { ensureDefaultExpenseCategories } from "../repositories/expense-categories";
import { checkApiEndpointPermission, resolveMemberPermissions } from "../services/auth-service";
import { createTestApp, TEST_BUSINESS, TEST_OWNER } from "../test-utils";
import { buildLedgerSnapshot, computeCashForecast, computeCloseReadiness } from "./intelligence";

describe("AI-native accounting intelligence", () => {
  it("computes close readiness exceptions and 13-week cash forecast from live ledger rows", async () => {
    const app = createTestApp();
    ensureDefaultExpenseCategories(app.db);
    expect(
      (await app.request("POST", "/api/setup", { business: TEST_BUSINESS, owner: TEST_OWNER }))
        .status,
    ).toBe(200);

    // Seed a client, an overdue invoice, an uncategorized high-value expense without receipt, and an unpaid bill.
    app.db
      .insert(clients)
      .values({
        sourceId: "cli-1",
        organization: "Acme Corp",
        email: "billing@example.com",
        currencyCode: "USD",
        visibilityState: 0,
        rawJson: {},
      })
      .run();

    app.db
      .insert(invoices)
      .values({
        sourceId: "inv-1",
        clientSourceId: "cli-1",
        invoiceNumber: "000101",
        status: "sent",
        displayStatus: "Overdue",
        v3Status: "overdue",
        currencyCode: "USD",
        amount: "2500.00",
        paidAmount: "0.00",
        outstanding: "2500.00",
        createDate: "2026-10-01",
        dueDate: "2026-11-01",
        organization: "Acme Corp",
        visibilityState: 0,
        rawJson: {},
      })
      .run();

    app.db
      .insert(expenses)
      .values({
        sourceId: "exp-1",
        vendor: "Cloud Vendor",
        amount: "180.00",
        currencyCode: "USD",
        date: "2026-12-01",
        categorySourceId: null,
        hasReceipt: false,
        visibilityState: 0,
        rawJson: {},
      })
      .run();

    app.db
      .insert(bills)
      .values({
        sourceId: "bill-1",
        billNumber: "B-900",
        issueDate: "2026-11-15",
        dueDate: "2026-12-25",
        amount: "600.00",
        paidAmount: "0.00",
        outstandingAmount: "600.00",
        currencyCode: "USD",
        status: "unpaid",
        visibilityState: 0,
        rawJson: {},
      })
      .run();

    const close = computeCloseReadiness({ db: app.db, sqlite: app.sqlite }, "USD");
    expect(close.currency).toBe("USD");
    expect(close.score).toBeLessThan(100);
    expect(close.checks.some((c) => c.id === "uncategorized_expenses" && c.count === 1)).toBe(true);
    expect(close.checks.some((c) => c.id === "missing_receipts" && c.count === 1)).toBe(true);
    expect(close.checks.some((c) => c.id === "overdue_receivables" && c.count === 1)).toBe(true);
    expect(close.topOverdueInvoices[0]?.invoiceNumber).toBe("000101");

    // The trial balance row is [account type, debit, credit]. Reading the type column as the debit
    // total reported every balanced ledger as out of balance.
    expect(close.checks.find((c) => c.id === "trial_balance_check")?.severity).toBe("pass");
    // Amounts in a check read as money.
    expect(close.checks.find((c) => c.id === "overdue_receivables")?.amount).toBe("$2,500.00");

    const forecast = computeCashForecast({ db: app.db, sqlite: app.sqlite }, 13, "USD");
    expect(forecast.weeks).toHaveLength(13);
    expect(forecast.overdueCollectible).toBe(2500);
    expect(forecast.weeks.some((w) => w.scheduledInflows >= 2500)).toBe(true);
    expect(forecast.weeks.some((w) => w.scheduledOutflows >= 600)).toBe(true);

    const snapshot = buildLedgerSnapshot({ db: app.db, sqlite: app.sqlite }, "USD");
    expect(snapshot.closeReadiness.score).toBe(close.score);

    // HTTP routes work cleanly for signed-in owner
    const statusRes = await app.request("GET", "/api/ai/status");
    expect(statusRes.status).toBe(200);
    expect(statusRes.json).toMatchObject({
      fastModel: "gemini-helium",
      proModel: "gemini-4-neon",
    });

    const closeRes = await app.request("GET", "/api/ai/close-readiness");
    expect(closeRes.status).toBe(200);
    expect((closeRes.json as { score: number }).score).toBe(close.score);

    const forecastRes = await app.request("GET", "/api/ai/cash-forecast?weeks=13");
    expect(forecastRes.status).toBe(200);
    expect((forecastRes.json as { weeks: unknown[] }).weeks).toHaveLength(13);

    app.close();
  });

  it("enforces RBAC on /api/ai/* endpoints", () => {
    const owner = resolveMemberPermissions("owner");
    const accountant = resolveMemberPermissions("accountant");
    const contractor = resolveMemberPermissions("contractor");

    expect(checkApiEndpointPermission("GET", "/api/ai/status", contractor).allowed).toBe(true);
    expect(checkApiEndpointPermission("GET", "/api/ai/close-readiness", owner).allowed).toBe(true);
    expect(checkApiEndpointPermission("GET", "/api/ai/close-readiness", accountant).allowed).toBe(
      true,
    );
    expect(checkApiEndpointPermission("GET", "/api/ai/close-readiness", contractor).allowed).toBe(
      false,
    );
    expect(checkApiEndpointPermission("POST", "/api/ai/brief", contractor).allowed).toBe(false);
    expect(checkApiEndpointPermission("POST", "/api/ai/collection-email", contractor).allowed).toBe(
      false,
    );
  });
});
