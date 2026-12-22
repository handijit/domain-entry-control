import {
  COMMON_COLUMNS_SQL,
  migrateModule,
  moduleSchemaVersion,
  SEARCH_COLUMN_SQL,
} from "@handijitcom/data/sqlite";
import type {
  ModuleStep,
  SqlConnection,
  Transaction,
} from "@handijitcom/data/sqlite";

import { ENTRY_CONTROL_TABLES } from "./tables";

/**
 * The passes presence is read from: allowed, neither reversed nor a reversal; `alias.` before
 * each column when the query names the table.
 */
const effective = (alias = ""): string =>
  `${alias}decision = 'allow' AND ${alias}reversed_by IS NULL AND ${alias}reverses_id IS NULL`;

const EFFECTIVE = effective();

/**
 * The module's tables (declared in `ENTRY_CONTROL_TABLES`): the first version.
 *
 * - A point's code is unique among live points. A credential's code is unique among the live
 *   **active** ones: a card switched off keeps its history with whom it belonged to, and the same
 *   card can be given to somebody else as a new record.
 * - A credential's person and unit, a pass's subject, session and consumption and a visit's host
 *   are polymorphic (`<role>_type`, `<role>_id`): the module depends on no package that owns them.
 * - The pass log is a ledger: a row is never changed but for its bond column `reversed_by`; a
 *   correction is a reversing row (`reverses_id`). Every scan is in it, refused ones too, with
 *   the warnings given (`warnings`, a JSON array of `{ code, message }`).
 * - An override ties the refused pass to the one it granted; a refused pass is overridden once.
 * - Who is inside is read from the log, never stored. The indexes over a credential's and a
 *   subject's passes answer the repeat window, the way and a member's entries from the end of
 *   their own history, and the partial one holds only the entries, so the size of the log does not
 *   slow the gate down.
 */
const ENTRY_CONTROL_SCHEMA_SQL = `
CREATE TABLE entrycontrol_point (
  ${COMMON_COLUMNS_SQL},
  code TEXT NOT NULL CHECK (length(code) BETWEEN 1 AND 32),
  code_key TEXT NOT NULL,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'both')),
  ${SEARCH_COLUMN_SQL}
);
CREATE UNIQUE INDEX entrycontrol_point_code_idx ON entrycontrol_point (code_key) WHERE deleted_at IS NULL;

CREATE TABLE entrycontrol_credential (
  ${COMMON_COLUMNS_SQL},
  kind TEXT NOT NULL,
  code TEXT NOT NULL,
  code_key TEXT NOT NULL,
  contact_type TEXT,
  contact_id TEXT,
  object_type TEXT,
  object_id TEXT,
  label TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  inactive_reason TEXT,
  ${SEARCH_COLUMN_SQL},
  CHECK ((contact_type IS NULL) = (contact_id IS NULL)),
  CHECK ((object_type IS NULL) = (object_id IS NULL))
);
CREATE UNIQUE INDEX entrycontrol_credential_active_idx ON entrycontrol_credential (code_key) WHERE deleted_at IS NULL AND active = 1;
CREATE INDEX entrycontrol_credential_code_idx ON entrycontrol_credential (code_key) WHERE deleted_at IS NULL;
CREATE INDEX entrycontrol_credential_contact_idx ON entrycontrol_credential (contact_type, contact_id) WHERE deleted_at IS NULL;
CREATE INDEX entrycontrol_credential_object_idx ON entrycontrol_credential (object_type, object_id) WHERE deleted_at IS NULL;

CREATE TABLE entrycontrol_pass (
  ${COMMON_COLUMNS_SQL},
  point_id TEXT NOT NULL REFERENCES entrycontrol_point (id),
  credential_id TEXT REFERENCES entrycontrol_credential (id),
  presented_kind TEXT,
  presented_code TEXT NOT NULL,
  subject_type TEXT,
  subject_id TEXT,
  by_unit INTEGER NOT NULL DEFAULT 0 CHECK (by_unit IN (0, 1)),
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  passed_at TEXT NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('allow', 'deny')),
  reason TEXT,
  message TEXT NOT NULL DEFAULT '',
  warnings TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(warnings)),
  source TEXT NOT NULL,
  session_type TEXT,
  session_id TEXT,
  consumption_type TEXT,
  consumption_id TEXT,
  reverses_id TEXT REFERENCES entrycontrol_pass (id),
  reversed_by TEXT,
  CHECK ((decision = 'allow') = (reason IS NULL)),
  CHECK ((subject_type IS NULL) = (subject_id IS NULL)),
  CHECK ((session_type IS NULL) = (session_id IS NULL)),
  CHECK ((consumption_type IS NULL) = (consumption_id IS NULL))
);
CREATE INDEX entrycontrol_pass_at_idx ON entrycontrol_pass (passed_at);
CREATE INDEX entrycontrol_pass_point_idx ON entrycontrol_pass (point_id, passed_at);
CREATE INDEX entrycontrol_pass_credential_idx ON entrycontrol_pass (credential_id, passed_at);
CREATE INDEX entrycontrol_pass_subject_idx ON entrycontrol_pass (subject_type, subject_id, passed_at);
CREATE INDEX entrycontrol_pass_entry_idx ON entrycontrol_pass (passed_at) WHERE ${EFFECTIVE} AND direction = 'in' AND subject_id IS NOT NULL;
CREATE INDEX entrycontrol_pass_consumption_idx ON entrycontrol_pass (consumption_id) WHERE consumption_id IS NOT NULL;

CREATE TABLE entrycontrol_override (
  ${COMMON_COLUMNS_SQL},
  denied_pass_id TEXT NOT NULL REFERENCES entrycontrol_pass (id),
  granted_pass_id TEXT NOT NULL REFERENCES entrycontrol_pass (id),
  reason TEXT NOT NULL CHECK (length(reason) >= 5)
);
CREATE UNIQUE INDEX entrycontrol_override_denied_idx ON entrycontrol_override (denied_pass_id) WHERE deleted_at IS NULL;
CREATE UNIQUE INDEX entrycontrol_override_granted_idx ON entrycontrol_override (granted_pass_id) WHERE deleted_at IS NULL;

CREATE TABLE entrycontrol_visit (
  ${COMMON_COLUMNS_SQL},
  visitor_name TEXT NOT NULL,
  relation TEXT NOT NULL DEFAULT '',
  plate TEXT,
  plate_key TEXT,
  visited_contact_type TEXT,
  visited_contact_id TEXT,
  visited_object_type TEXT,
  visited_object_id TEXT,
  entered_at TEXT NOT NULL,
  left_at TEXT CHECK (left_at IS NULL OR left_at >= entered_at),
  ${SEARCH_COLUMN_SQL},
  CHECK ((plate IS NULL) = (plate_key IS NULL)),
  CHECK ((visited_contact_type IS NULL) = (visited_contact_id IS NULL)),
  CHECK ((visited_object_type IS NULL) = (visited_object_id IS NULL))
);
CREATE INDEX entrycontrol_visit_entered_idx ON entrycontrol_visit (entered_at) WHERE deleted_at IS NULL;
CREATE INDEX entrycontrol_visit_inside_idx ON entrycontrol_visit (entered_at) WHERE left_at IS NULL AND deleted_at IS NULL;
CREATE INDEX entrycontrol_visit_plate_idx ON entrycontrol_visit (plate_key, entered_at) WHERE deleted_at IS NULL;
CREATE INDEX entrycontrol_visit_contact_idx ON entrycontrol_visit (visited_contact_type, visited_contact_id, entered_at) WHERE deleted_at IS NULL;
CREATE INDEX entrycontrol_visit_object_idx ON entrycontrol_visit (visited_object_type, visited_object_id, entered_at) WHERE deleted_at IS NULL;
`;

/**
 * The recorded passes nobody holds, by code: what `passes.unknown` and `passes.assign` read, small
 * however long the log is.
 */
const UNKNOWN_CODES_SQL = `
CREATE INDEX entrycontrol_pass_unknown_idx ON entrycontrol_pass (presented_code, passed_at) WHERE ${EFFECTIVE} AND subject_id IS NULL;
`;

/** The steps, in order: step `n` takes the tables from version `n - 1` to `n`. */
const ENTRY_CONTROL_SCHEMA_STEPS: readonly ModuleStep[] = Object.freeze([
  ENTRY_CONTROL_SCHEMA_SQL,
  UNKNOWN_CODES_SQL,
]);

/** The version this package's service expects. */
const ENTRY_CONTROL_SCHEMA_VERSION = ENTRY_CONTROL_SCHEMA_STEPS.length;

/** Options of `migrateEntryControlSchema`. */
type MigrateEntryControlOptions = {
  /** The host's transaction helper; default savepoints, which nest in the host's transaction. */
  transaction?: Transaction;
};

/**
 * Brings the module's tables to `ENTRY_CONTROL_SCHEMA_VERSION` with `@handijitcom/data`'s module
 * migration (`migrateModule`, version in `entrycontrol_schema`), inside one transaction.
 * Idempotent. Call it from a step of the host's migration chain after `migrateDataTables`. A
 * database newer than this package throws data's `SchemaTooNewError` instead of being changed.
 */
const migrateEntryControlSchema = (
  db: SqlConnection,
  { transaction }: MigrateEntryControlOptions = {}
): { from: number; to: number } =>
  migrateModule(db, {
    name: "entrycontrol",
    steps: ENTRY_CONTROL_SCHEMA_STEPS,
    ...(transaction === undefined ? {} : { transaction }),
  });

/**
 * The module as an engine's migration chain takes it (`@handijitcom/engine-kit`'s
 * `defineEngineModule`): its name, layer, tables and steps. It references no other module's
 * tables.
 */
const ENTRY_CONTROL_MODULE = Object.freeze({
  name: "entrycontrol",
  layer: "domain",
  tables: Object.freeze(Object.values(ENTRY_CONTROL_TABLES)),
  steps: ENTRY_CONTROL_SCHEMA_STEPS,
  after: Object.freeze([]),
} as const);

/** The version of the module's tables in `db` (0: none). Reads only. */
const entryControlSchemaVersion = (db: SqlConnection): number =>
  moduleSchemaVersion(db, "entrycontrol");

export {
  effective,
  ENTRY_CONTROL_MODULE,
  ENTRY_CONTROL_SCHEMA_SQL,
  ENTRY_CONTROL_SCHEMA_STEPS,
  ENTRY_CONTROL_SCHEMA_VERSION,
  entryControlSchemaVersion,
  migrateEntryControlSchema,
};
export type { MigrateEntryControlOptions };
