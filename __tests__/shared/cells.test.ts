import { describe, expect, test } from "vitest";

import {
  cellDecision,
  cellDirection,
  cellInstant,
  cellText,
} from "../../lib/index";

const TR = "Europe/Istanbul";

describe("cells of a terminal's pass file", () => {
  test.each([
    ["2026-11-14 08:30", undefined, "2026-11-14T05:30:00.000Z"],
    ["2026-11-14T08:30:15.000Z", null, "2026-11-14T05:30:15.000Z"],
    ["14.11.2026 08:30:15", "", "2026-11-14T05:30:15.000Z"],
    ["4/1/2026", "8:05", "2026-01-04T05:05:00.000Z"],
    ["2026-11-14", 0.5, "2026-11-14T09:00:00.000Z"],
    [
      new Date("2026-11-14T08:30:00.000Z"),
      undefined,
      "2026-11-14T05:30:00.000Z",
    ],
    [
      new Date("2026-11-14T00:00:00.000Z"),
      new Date("1899-12-30T23:59:59.000Z"),
      "2026-11-14T20:59:59.000Z",
    ],
    ["2026-11-14", undefined, null],
    ["2026-11-14 25:00", undefined, null],
    ["2026-11-14", "sabah", null],
    ["2026-11-14", "8:60", null],
    ["2026-11-14", "8:30:60", null],
    ["2026-11-14", 1, null],
    ["2026-11-14", -0.1, null],
    ["2026-02-30", "08:00", null],
    ["dün", "08:00", null],
    [undefined, "08:00", null],
    [new Date(Number.NaN), "08:00", null],
  ])("%j and %j are %j", (date, time, instant) => {
    expect(cellInstant(date, time, TR)).toBe(instant);
  });

  test("a day is written with two digits in a year before 2000 too", () => {
    expect(
      cellInstant(new Date("1999-01-02T03:04:05.000Z"), undefined, "UTC")
    ).toBe("1999-01-02T03:04:05.000Z");
  });

  test("text, direction and result", () => {
    expect([
      cellText(null),
      cellText(true),
      cellText(12),
      cellText(new Date(Number.NaN)),
    ]).toEqual(["", "", "12", ""]);
    expect([
      cellDirection("ÇIKIŞ"),
      cellDirection("Giriş"),
      cellDirection(""),
      cellDirection("yan"),
      cellDirection("constructor"),
    ]).toEqual(["out", "in", null, undefined, undefined]);
    expect([
      cellDecision("Geçti"),
      cellDecision("RET"),
      cellDecision(undefined),
      cellDecision("?!x"),
    ]).toEqual(["allow", "deny", null, undefined]);
  });
});
