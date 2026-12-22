import { describe, expect, test, vi } from "vitest";

import {
  checkSteps,
  decide,
  LIMITS,
  mergeEntryControlTexts,
} from "../../lib/index";
import type {
  Credential,
  DecisionStep,
  Point,
  ScanFacts,
  StepVerdict,
} from "../../lib/index";
import { person } from "../support/gate";

const credential = {
  active: true,
  inactiveReason: null,
  contact: person(1),
} as unknown as Credential;
const facts = (patch: Partial<ScanFacts> = {}): ScanFacts => ({
  at: "2026-11-12T07:00:00.000Z",
  local: { date: "2026-11-12", time: "10:00", weekday: 4 },
  direction: "in",
  source: "live",
  point: {} as Point,
  credential,
  subject: person(1),
  lastPassAt: null,
  insideSince: null,
  ...patch,
});
const step = (
  code: string,
  order: number,
  answer: StepVerdict = { reason: code, message: `${code}.` },
  directions?: DecisionStep["directions"]
): DecisionStep => ({
  code,
  order,
  check: () => answer,
  ...(directions === undefined ? {} : { directions }),
});

describe("checkSteps", () => {
  test("orders by number, then by code, and leaves the given array alone", () => {
    const steps = [step("b", 300), step("c", 200), step("a", 300)];
    expect(checkSteps(steps).map((each) => each.code)).toEqual(["c", "a", "b"]);
    expect(checkSteps([step("a", 300), step("b", 300)])[0]?.code).toBe("a");
    expect(steps[0]?.code).toBe("b");
  });

  test.each([
    ["not an array", {}, "must be an array"],
    ["null", [null], "must be an object"],
    ["a text", ["x"], "must be an object"],
    ["no code", [{}], "lower-case"],
    ["an upper-case code", [step("Debt", 200)], "lower-case"],
    ["a package's own code", [step("repeat", 200)], "is taken"],
    ["a port's code", [step("debt", 200)], "is taken"],
    ["the same code twice", [step("a", 200), step("a", 300)], "is taken"],
    ["order 100", [step("a", 100)], "between 101 and 899"],
    ["order 900", [step("a", 900)], "between 101 and 899"],
    ["a half order", [step("a", 200.5)], "between 101 and 899"],
    ["no direction", [step("a", 200, null, [])], "directions"],
    ["a wrong direction", [step("a", 200, null, ["up" as "in"])], "directions"],
    [
      "directions as a text",
      [{ ...step("a", 200), directions: "in" }],
      "directions",
    ],
    ["no check", [{ code: "a", order: 200 }], "function"],
  ])("refuses %s", (_, steps, message) => {
    expect(() => checkSteps(steps as DecisionStep[])).toThrow(message);
  });
});

describe("decide", () => {
  test("the first refusal in order is the reason, and nothing after it runs", () => {
    const late = vi.fn(() => null);
    expect(
      decide(facts(), [
        { code: "late", order: 500, check: late },
        step("window", 300),
        step("membership", 200),
      ])
    ).toEqual({
      decision: "deny",
      step: "membership",
      reason: "membership",
      message: "membership.",
      warnings: [],
    });
    expect(late).not.toHaveBeenCalled();
    expect(decide(facts()).decision).toBe("allow");
    expect(decide(facts(), [step("a", 200, null)]).decision).toBe("allow");
  });

  test("kural 10's order: credential, membership, hours, units, debt, repeat", () => {
    const seen: string[] = [];
    const saw = (code: string) => () => {
      seen.push(code);
      return null;
    };
    const outcome = decide(
      facts({ lastPassAt: "2026-11-12T06:59:59.000Z" }),
      [
        { code: "window", order: 300, check: saw("window") },
        { code: "membership", order: 200, check: saw("membership") },
        { code: "after_debt", order: 800, check: saw("after_debt") },
      ],
      { entitlement: { check: saw("entitlement") }, debt: { of: saw("debt") } }
    );
    expect(seen).toEqual([
      "membership",
      "window",
      "entitlement",
      "debt",
      "after_debt",
    ]);
    expect(outcome.reason).toBe("repeat");
  });

  test("a way out meets only the steps that ask for it, and no port", () => {
    const port = vi.fn(() => ({ reason: "x", message: "" }));
    const out = facts({ direction: "out" });
    expect(
      decide(out, [step("window", 300)], {
        entitlement: { check: port },
        debt: { of: () => ({ amount: 100 }), blocks: true },
      }).decision
    ).toBe("allow");
    expect(port).not.toHaveBeenCalled();
    expect(decide(out, [step("dorm", 300, null, ["out"])]).step).toBe(null);
    expect(
      decide(out, [
        step("dorm", 300, { reason: "leave", message: "İzin yok." }, ["out"]),
      ]).reason
    ).toBe("leave");
  });

  test("a warning lets the scan go on and stays with a later refusal", () => {
    const steps = [step("docs", 250, { warning: "docs", message: "Eksik." })];
    const warnings = [{ code: "docs", message: "Eksik." }];
    expect(decide(facts(), steps)).toMatchObject({
      decision: "allow",
      message: "",
      warnings,
    });
    expect(decide(facts(), [...steps, step("window", 300)])).toMatchObject({
      reason: "window",
      warnings,
    });
  });

  test("a debt warns, or refuses when it blocks; none, zero and a credit say nothing", () => {
    const of = (amount: number) => () => ({ amount });
    const warned = decide(facts(), [], { debt: { of: of(125_050) } });
    expect(warned.decision).toBe("allow");
    expect(warned.warnings).toEqual([
      { code: "debt", message: "Borcu var: 1.250,50 TL." },
    ]);
    for (const blocks of [true, () => true])
      expect(
        decide(facts(), [], { debt: { of: of(1), blocks } })
      ).toMatchObject({
        step: "debt",
        reason: "debt",
        message: "Borcu var: 0,01 TL.",
        warnings: [],
      });
    expect(
      decide(facts(), [], {
        debt: { of: () => ({ amount: 500, currency: "EUR" }) },
        texts: mergeEntryControlTexts({ decisions: { debt: "Borç {amount}" } }),
      }).warnings[0]?.message
    ).toBe("Borç 5,00 EUR");
    for (const none of [of(0), of(-500), () => null])
      expect(decide(facts(), [], { debt: { of: none } }).warnings).toEqual([]);
    expect(() => decide(facts(), [], { debt: { of: of(1.5) } })).toThrow(
      "minor unit"
    );
  });

  test("the credential comes first: unknown, lost, switched off, nobody's", () => {
    const reason = (patch: Partial<ScanFacts>) =>
      decide(facts(patch), [step("a", 200)]);
    expect(reason({ credential: null, subject: null }).reason).toBe(
      "unknown_credential"
    );
    const off = { ...credential, active: false };
    expect(reason({ credential: off }).reason).toBe("inactive_credential");
    expect(
      reason({ credential: { ...off, inactiveReason: "damaged" } }).reason
    ).toBe("inactive_credential");
    expect(
      reason({ credential: { ...off, inactiveReason: "lost" } })
    ).toMatchObject({
      step: "credential",
      reason: "lost_credential",
      message: "Bu kart kayıp bildirilmiş.",
    });
    expect(reason({ subject: null }).reason).toBe("unassigned_credential");
  });

  test("the repeat window ends exactly at its last second; 0 switches it off", () => {
    const after = (seconds: number, repeatSec?: number) =>
      decide(
        facts({
          lastPassAt: new Date(
            Date.parse("2026-11-12T07:00:00.000Z") - seconds * 1000
          ).toISOString(),
        }),
        [],
        repeatSec === undefined ? {} : { repeatSec }
      ).reason;
    expect([after(0), after(59.999), after(60)]).toEqual([
      "repeat",
      "repeat",
      null,
    ]);
    expect([after(0, 0), after(9, 10), after(10, 10)]).toEqual([
      null,
      "repeat",
      null,
    ]);
    for (const wrong of [-1, 1.5, LIMITS.repeatSecMax + 1, Number.NaN])
      expect(() => decide(facts(), [], { repeatSec: wrong })).toThrow(
        "repeatSec"
      );
  });

  test("a step that answers nonsense is the program's mistake; a long sentence is cut", () => {
    for (const answer of [
      {},
      { reason: "" },
      { warning: 5, message: "" },
    ] as unknown as StepVerdict[])
      expect(() => decide(facts(), [step("a", 200, answer)])).toThrow(
        "must answer null"
      );
    const long = decide(facts(), [
      step("a", 200, { reason: "a", message: "x".repeat(900) }),
    ]);
    expect(long.message).toHaveLength(LIMITS.message);
    expect(
      decide(facts(), [
        step("a", 200, { reason: "a" } as unknown as StepVerdict),
      ]).message
    ).toBe("");
  });
});
