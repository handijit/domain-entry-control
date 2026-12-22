import { describe, expect, test } from "vitest";

import {
  codeKey,
  EntryControlError,
  fillText,
  generateQrCode,
  invalidFields,
  isEntryControlError,
  localTimeOf,
  mergeEntryControlTexts,
  normalizePlate,
  plateKey,
  reviveEntryControlError,
} from "../../lib/index";

describe("a generated QR code", () => {
  test("12 characters a reader types the same on every layout, none of them alike", () => {
    const codes = Array.from({ length: 5000 }, generateQrCode);
    expect(new Set(codes).size).toBe(5000);
    for (const code of codes) expect(code).toMatch(/^[0-9A-HJKMNP-TV-Z]{12}$/);
    // Every character is drawn, so none of the 60 bits is lost.
    expect(new Set(codes.join("")).size).toBe(32);
  });

  test("its key is itself, read in lower case too", () => {
    const code = generateQrCode();
    expect(codeKey(code)).toBe(code);
    expect(codeKey(` ${code.toLowerCase()} `)).toBe(code);
  });
});

describe("a plate", () => {
  test.each([
    ["34abc123", "34 ABC 123"],
    [" 06  a 1234 ", "06 A 1234"],
    ["b-ab 1234", "B-AB 1234"],
    ["99 zz 99", "99 ZZ 99"],
    ["", null],
    ["34*1", null],
    ["şok 1", null],
    ["ABCDEFGHIJKLMNOP", null],
    [34, null],
  ])("%j is kept as %j", (value, kept) => {
    expect(normalizePlate(value)).toBe(kept);
  });

  test("its key has no spaces", () => {
    expect(plateKey("34 abc 123")).toBe("34ABC123");
  });
});

test("the wall clock is the company's, past midnight too", () => {
  const at = "2026-11-12T22:30:00.000Z";
  expect(localTimeOf(at, "Europe/Istanbul")).toEqual({
    date: "2026-11-13",
    time: "01:30",
    weekday: 5,
  });
  expect(localTimeOf(at, "UTC")).toEqual({
    date: "2026-11-12",
    time: "22:30",
    weekday: 4,
  });
});

describe("texts and errors", () => {
  test("a program's words replace the package's, sentence by sentence", () => {
    const texts = mergeEntryControlTexts({ decisions: { repeat: "Tekrar." } });
    expect(texts.decisions.repeat).toBe("Tekrar.");
    expect(texts.decisions.unknownCredential).toBe(
      "Bu kart ya da kod tanımlı değil."
    );
    expect(fillText("{a} {b} {constructor}", { a: 1 })).toBe(
      "1 {b} {constructor}"
    );
  });

  test("an error crosses a process with its fields", () => {
    const issues = [{ field: "code", message: "Kod." }];
    const error = invalidFields(issues, "Olmadı.");
    expect([error.message, error.code]).toEqual(["Kod.", "INVALID"]);
    expect(invalidFields([], "Olmadı.").message).toBe("Olmadı.");
    const revived = reviveEntryControlError({
      name: "EntryControlError",
      code: "INVALID",
      message: "Kod.",
      fields: issues,
      details: {},
    });
    expect(revived).toBeInstanceOf(EntryControlError);
    expect(isEntryControlError(revived)).toBe(true);
    expect(revived.fields).toEqual(issues);
    expect(isEntryControlError(new Error("x"))).toBe(false);
  });
});
