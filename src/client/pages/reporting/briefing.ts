/**
 * The sentence the dashboard opens with.
 *
 * Composed from the ledger figures the server already computed (BooksMetrics): no model call, so
 * the page reads the same with or without Vertex AI configured, and every number in it is exact.
 */
import type { BooksMetrics } from "../../../server/ai/intelligence";

export type Briefing = {
  /** One sentence: where the money is. */
  headline: string;
  /** Up to three follow-on sentences: what is late, what blocks the close, how long cash lasts. */
  lede: string[];
};

export type BriefingInput = {
  metrics: Pick<
    BooksMetrics,
    | "cashOnHand"
    | "accountsReceivable"
    | "overdueReceivable"
    | "ytdRevenue"
    | "ytdNetProfit"
    | "runwayMonths"
    | "monthlyNetCashFlow"
  >;
  /** Close checks that did not pass. */
  openChecks: number;
  /** The most overdue invoice, when there is one. */
  mostOverdue?: { clientName: string; daysOverdue: number } | null;
};

const SMALL_NUMBERS = [
  "Zero",
  "One",
  "Two",
  "Three",
  "Four",
  "Five",
  "Six",
  "Seven",
  "Eight",
  "Nine",
];

/** "Six" for 6, "12" for 12: small counts read better spelled out at the start of a sentence. */
export function countWord(n: number): string {
  return Number.isInteger(n) && n >= 0 && n < SMALL_NUMBERS.length ? SMALL_NUMBERS[n] : String(n);
}

/** Round a runway to something a person would say: "10 months", "1.5 months", "under a month". */
function runwayPhrase(months: number): string {
  if (months < 1) return "under a month";
  if (months >= 36) return "more than three years";
  const rounded = months < 3 ? Math.round(months * 2) / 2 : Math.round(months);
  return `about ${rounded} ${rounded === 1 ? "month" : "months"}`;
}

/**
 * @param whole formats an amount with no cents, e.g. "$14,090" (headline and lede figures)
 */
export function composeBriefing(input: BriefingInput, whole: (amount: number) => string): Briefing {
  const { metrics, openChecks, mostOverdue } = input;
  const cash = metrics.cashOnHand;
  const owed = metrics.accountsReceivable;
  const overdue = metrics.overdueReceivable;

  let headline: string;
  if (cash > 0 && owed > 0) headline = `${whole(cash)} in cash and ${whole(owed)} owed to you.`;
  else if (cash > 0) headline = `${whole(cash)} in cash and nothing outstanding.`;
  else if (owed > 0) headline = `${whole(owed)} is owed to you.`;
  else headline = "Nothing is outstanding today.";

  const lede: string[] = [];

  if (owed > 0 && overdue > 0) {
    const late =
      mostOverdue && mostOverdue.clientName
        ? `, led by ${mostOverdue.clientName} at ${mostOverdue.daysOverdue} ${mostOverdue.daysOverdue === 1 ? "day" : "days"}`
        : "";
    lede.push(
      overdue >= owed
        ? `All of it is overdue${late}.`
        : `${whole(overdue)} of that is overdue${late}.`,
    );
  }

  if (cash < 0) lede.push(`Cash reads ${whole(cash)}, so check the bank accounts.`);

  if (openChecks > 0) {
    lede.push(
      `${countWord(openChecks)} ${openChecks === 1 ? "item needs" : "items need"} review before the books can close.`,
    );
  } else {
    lede.push("The books are ready to close.");
  }

  if (cash > 0 && metrics.runwayMonths !== null) {
    lede.push(`At the current burn, cash lasts ${runwayPhrase(metrics.runwayMonths)}.`);
  } else if (metrics.ytdRevenue > 0 && metrics.ytdNetProfit >= 0) {
    lede.push(
      `Net profit this year is ${whole(metrics.ytdNetProfit)} on ${whole(metrics.ytdRevenue)} of revenue.`,
    );
  } else if (metrics.ytdNetProfit < 0) {
    lede.push(`The year shows a net loss of ${whole(Math.abs(metrics.ytdNetProfit))} so far.`);
  }

  return { headline, lede };
}

/** Three questions worth asking from the home page, picked by what the books look like. */
export function briefingQuestions(input: BriefingInput): string[] {
  const questions: string[] = [];
  if (input.metrics.overdueReceivable > 0)
    questions.push("Draft reminders for the overdue invoices");
  if (input.openChecks > 0) questions.push("What is blocking this month's close?");
  questions.push("How does cash look for the next 13 weeks?");
  if (questions.length < 3) questions.push("Which clients brought in the most revenue this year?");
  if (questions.length < 3) questions.push("Where did spending change most this quarter?");
  return questions.slice(0, 3);
}

/** "Good morning" by the hour (0-23) in the business timezone. */
export function greeting(hour: number): string {
  if (hour < 12) return "Good morning";
  if (hour < 18) return "Good afternoon";
  return "Good evening";
}
