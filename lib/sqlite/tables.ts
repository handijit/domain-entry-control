import { defineTable, schemaTable } from "@handijitcom/data";

const PREFIX = "entrycontrol_";

// The module's tables as `@handijitcom/data`'s table registry knows them (ORTAK §2): each one's
// class, its columns with their types, its business keys, its bond columns and the fields folded
// into `search`. The store, the sync and the export archive read these declarations;
// `ENTRY_CONTROL_SCHEMA_SQL` makes the same tables.

const point = defineTable({
  name: "entrycontrol_point",
  prefix: PREFIX,
  class: "main",
  columns: {
    code: { type: "text" },
    code_key: { type: "text", businessKey: "code" },
    name: { type: "text" },
    kind: { type: "text" },
    direction: { type: "text" },
  },
  search: ["code", "name"],
  description:
    "A scan point: the reader at the program's own computer or a terminal, which way it lets people through, its code (the terminal's code in its pass files).",
});

const credential = defineTable({
  name: "entrycontrol_credential",
  prefix: PREFIX,
  class: "main",
  columns: {
    kind: { type: "text" },
    code: { type: "text" },
    code_key: { type: "text", businessKey: "code" },
    contact_type: { type: "text", nullable: true },
    contact_id: { type: "id", nullable: true },
    object_type: { type: "text", nullable: true },
    object_id: { type: "id", nullable: true },
    label: { type: "text" },
    active: { type: "boolean" },
    inactive_reason: { type: "text", nullable: true },
  },
  search: ["code", "label"],
  description:
    "A credential: a card or a generated QR code, with its person and unit, a label, whether it is active and why not.",
});

const pass = defineTable({
  name: "entrycontrol_pass",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    point_id: { type: "id", references: "entrycontrol_point" },
    credential_id: {
      type: "id",
      nullable: true,
      references: "entrycontrol_credential",
    },
    presented_kind: { type: "text", nullable: true },
    presented_code: { type: "text" },
    subject_type: { type: "text", nullable: true },
    subject_id: { type: "id", nullable: true },
    // Whether the subject is the credential's unit: a flat's cards come and go each on its own.
    by_unit: { type: "boolean" },
    direction: { type: "text" },
    passed_at: { type: "instant" },
    decision: { type: "text" },
    reason: { type: "text", nullable: true },
    message: { type: "text" },
    warnings: { type: "json" },
    source: { type: "text" },
    session_type: { type: "text", nullable: true },
    session_id: { type: "id", nullable: true },
    consumption_type: { type: "text", nullable: true },
    consumption_id: { type: "id", nullable: true },
    reverses_id: {
      type: "id",
      nullable: true,
      references: "entrycontrol_pass",
    },
    reversed_by: { type: "id", nullable: true, link: true },
  },
  description:
    "The pass log: every scan, allowed or refused with the first failing check's reason, what the gate warned of, its point, credential, subject, way, instant, source, matched session and drawn consumption; only added, a correction is a reversing row.",
});

const override = defineTable({
  name: "entrycontrol_override",
  prefix: PREFIX,
  class: "ledger",
  columns: {
    denied_pass_id: { type: "id", references: "entrycontrol_pass" },
    granted_pass_id: { type: "id", references: "entrycontrol_pass" },
    reason: { type: "text" },
  },
  description:
    "A reasoned one-time override: the refused pass, the pass it granted and the reason.",
});

const visit = defineTable({
  name: "entrycontrol_visit",
  prefix: PREFIX,
  class: "main",
  columns: {
    visitor_name: { type: "text" },
    relation: { type: "text" },
    plate: { type: "text", nullable: true },
    plate_key: { type: "text", nullable: true },
    visited_contact_type: { type: "text", nullable: true },
    visited_contact_id: { type: "id", nullable: true },
    visited_object_type: { type: "text", nullable: true },
    visited_object_id: { type: "id", nullable: true },
    entered_at: { type: "instant" },
    left_at: { type: "instant", nullable: true },
  },
  search: ["visitor_name", "plate"],
  description:
    "A visit: the visitor's name, relation and plate, whom or which unit they visit, when they entered and left.",
});

/** Every table of the module, in sync order (a referenced table before its referrers). */
const ENTRY_CONTROL_TABLES = Object.freeze({
  point,
  credential,
  pass,
  override,
  visit,
  schema: schemaTable(PREFIX),
});

export { ENTRY_CONTROL_TABLES };
