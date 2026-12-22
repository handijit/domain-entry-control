// The data process's entry: the module's tables (`ENTRY_CONTROL_TABLES`, their SQL,
// `ENTRY_CONTROL_MODULE` for an engine's chain and the migration) and the service over the host's
// data context.
import {
  ENTRY_CONTROL_MODULE,
  ENTRY_CONTROL_SCHEMA_SQL,
  ENTRY_CONTROL_SCHEMA_STEPS,
  ENTRY_CONTROL_SCHEMA_VERSION,
  entryControlSchemaVersion,
  migrateEntryControlSchema,
} from "./sqlite/schema";
import { createEntryControlService } from "./sqlite/service";
import { ENTRY_CONTROL_TABLES } from "./sqlite/tables";

export {
  createEntryControlService,
  ENTRY_CONTROL_MODULE,
  ENTRY_CONTROL_SCHEMA_SQL,
  ENTRY_CONTROL_SCHEMA_STEPS,
  ENTRY_CONTROL_SCHEMA_VERSION,
  ENTRY_CONTROL_TABLES,
  entryControlSchemaVersion,
  migrateEntryControlSchema,
};
export type { CredentialsPart } from "./sqlite/credentials";
export type { GatePart } from "./sqlite/gate";
export type {
  EntryImport,
  EntryImportReport,
  EntryUndoEntry,
  EntryUndoOutcome,
  ImportIssue,
  ImportRow,
  ImportsPart,
} from "./sqlite/imports";
export type { PassesPart } from "./sqlite/passes";
export type { PointsPart } from "./sqlite/points";
export type { MigrateEntryControlOptions } from "./sqlite/schema";
export type {
  EntryControlService,
  EntryControlServiceOptions,
} from "./sqlite/service";
export type { MoveSubject, SubjectMove } from "./sqlite/subjects";
export type { VisitsPart } from "./sqlite/visits";
