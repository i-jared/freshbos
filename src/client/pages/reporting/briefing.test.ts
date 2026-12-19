import { describe, expect, it } from "vite-plus/test";
import { briefingQuestions, composeBriefing, countWord, greeting } from "./briefing";
import type { BriefingInput } from "./briefing";

const whole = (n: number) => `$${Math.round(n).toLocaleString("en-US")}`;

function input(
  overrides: Partial<BriefingInput["metrics"]> = {},
  rest: Partial<BriefingInput> = {},
) {
  return {
    metrics: {
      cashOnHand: 14090.2,
      accountsReceivable: 8952.6,
      overdueReceivable: 5654.2,
      ytdRevenue: 34580,
      ytdNetProfit: 20392.5,
      runwayMonths: 10.29,
      monthlyNetCashFlow: -1200,
      ...overrides,
    },
    openChecks: 6,
    mostOverdue: { clientName: "Acme Inc.", daysOverdue: 48 },
    ...rest,
  } satisfies BriefingInput;
}

describe("composeBriefing", () => {
  it("leads with cash and receivables, then what is late, the close and the runway", () => {
    const brief = composeBriefing(input(), whole);
    expect(brief.headline).toBe("$14,090 in cash and $8,953 owed to you.");
    expect(brief.lede).toEqual([
      "$5,654 of that is overdue, led by Acme Inc. at 48 days.",
      "Six items need review before the books can close.",
      "At the current burn, cash lasts about 10 months.",
    ]);
  });

  it("says so when nothing is owed", () => {
    const brief = composeBriefing(
      input({ accountsReceivable: 0, overdueReceivable: 0 }, { openChecks: 0, mostOverdue: null }),
      whole,
    );
    expect(brief.headline).toBe("$14,090 in cash and nothing outstanding.");
    expect(brief.lede[0]).toBe("The books are ready to close.");
  });

  it("drops cash from the headline when there is none on the books", () => {
    const brief = composeBriefing(input({ cashOnHand: 0, runwayMonths: null }), whole);
    expect(brief.headline).toBe("$8,953 is owed to you.");
    expect(brief.lede.at(-1)).toBe("Net profit this year is $20,393 on $34,580 of revenue.");
  });

  it("has a headline for empty books", () => {
    const brief = composeBriefing(
      input(
        {
          cashOnHand: 0,
          accountsReceivable: 0,
          overdueReceivable: 0,
          ytdRevenue: 0,
          ytdNetProfit: 0,
          runwayMonths: null,
        },
        { openChecks: 0, mostOverdue: null },
      ),
      whole,
    );
    expect(brief).toEqual({
      headline: "Nothing is outstanding today.",
      lede: ["The books are ready to close."],
    });
  });

  it("handles a single open check, a fully overdue balance and a loss", () => {
    const brief = composeBriefing(
      input(
        { overdueReceivable: 8952.6, ytdNetProfit: -1200, cashOnHand: -300, runwayMonths: null },
        { openChecks: 1, mostOverdue: { clientName: "Acme Inc.", daysOverdue: 1 } },
      ),
      whole,
    );
    expect(brief.headline).toBe("$8,953 is owed to you.");
    expect(brief.lede).toEqual([
      "All of it is overdue, led by Acme Inc. at 1 day.",
      "Cash reads $-300, so check the bank accounts.",
      "One item needs review before the books can close.",
      "The year shows a net loss of $1,200 so far.",
    ]);
  });

  it("words short and long runways", () => {
    expect(composeBriefing(input({ runwayMonths: 0.4 }), whole).lede.at(-1)).toBe(
      "At the current burn, cash lasts under a month.",
    );
    expect(composeBriefing(input({ runwayMonths: 1.4 }), whole).lede.at(-1)).toBe(
      "At the current burn, cash lasts about 1.5 months.",
    );
    expect(composeBriefing(input({ runwayMonths: 80 }), whole).lede.at(-1)).toBe(
      "At the current burn, cash lasts more than three years.",
    );
  });
});

describe("briefingQuestions", () => {
  it("offers three questions, starting with what needs doing", () => {
    expect(briefingQuestions(input())).toEqual([
      "Draft reminders for the overdue invoices",
      "What is blocking this month's close?",
      "How does cash look for the next 13 weeks?",
    ]);
  });

  it("fills in with general questions when the books are clean", () => {
    const quiet = input({ overdueReceivable: 0 }, { openChecks: 0 });
    expect(briefingQuestions(quiet)).toHaveLength(3);
    expect(briefingQuestions(quiet)[0]).toBe("How does cash look for the next 13 weeks?");
  });
});

describe("countWord and greeting", () => {
  it("spells out counts below ten", () => {
    expect(countWord(1)).toBe("One");
    expect(countWord(9)).toBe("Nine");
    expect(countWord(12)).toBe("12");
  });

  it("greets by the hour", () => {
    expect(greeting(8)).toBe("Good morning");
    expect(greeting(13)).toBe("Good afternoon");
    expect(greeting(21)).toBe("Good evening");
  });
});
