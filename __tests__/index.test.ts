import { expect, test } from "vitest";

import * as pure from "../lib/index";
import * as sqlite from "../lib/sqlite";

const names = (module: object): string[] => Object.keys(module).sort();

// The sentinel of the public contract: a name that appears or disappears here is a release
// decision (minor or major), never an accident.
test("sentinel: the pure entry exports exactly its documented names", () => {
  expect(names(pure)).toEqual(
    [
      "CREDENTIAL_KINDS",
      "DECISIONS",
      "DIRECTIONS",
      "ENTRY_CONTROL_TEXTS",
      "EntryControlError",
      "IMPORT_KINDS",
      "INACTIVE_REASONS",
      "LIMITS",
      "PASS_IMPORT_FIELDS",
      "PASS_SOURCES",
      "POINT_DIRECTIONS",
      "POINT_KINDS",
      "REASONS",
      "STEP_ORDER",
      "cellDecision",
      "cellDirection",
      "cellInstant",
      "cellText",
      "checkSteps",
      "codeKey",
      "debtVerdict",
      "decide",
      "fillText",
      "generateQrCode",
      "invalidFields",
      "isEntryControlError",
      "localTimeOf",
      "mergeEntryControlTexts",
      "normalizePlate",
      "plateKey",
      "reviveEntryControlError",
    ].sort()
  );
});

test("sentinel: the sqlite entry exports exactly its documented names", () => {
  expect(names(sqlite)).toEqual(
    [
      "ENTRY_CONTROL_MODULE",
      "ENTRY_CONTROL_SCHEMA_SQL",
      "ENTRY_CONTROL_SCHEMA_STEPS",
      "ENTRY_CONTROL_SCHEMA_VERSION",
      "ENTRY_CONTROL_TABLES",
      "createEntryControlService",
      "entryControlSchemaVersion",
      "migrateEntryControlSchema",
    ].sort()
  );
});

test("neither biometry nor a PIN is a credential", () => {
  expect(pure.CREDENTIAL_KINDS).toEqual(["card", "qr", "terminal_user"]);
  expect(Object.isFrozen(pure.CREDENTIAL_KINDS)).toBe(true);
});
