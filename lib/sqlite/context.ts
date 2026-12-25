import { isId, isInstant } from "@handijitcom/data";
import type { FieldIssue, Row } from "@handijitcom/data";
import { createStore, readCompany } from "@handijitcom/data/sqlite";
import type {
  DataContext,
  SqlConnection,
  SqlValue,
  Store,
} from "@handijitcom/data/sqlite";

import {
  checkSteps,
  codeKey,
  EntryControlError,
  fillText,
  invalidFields,
  LIMITS,
  mergeEntryControlTexts,
} from "@handijitcom/domain-entry-control";
import type {
  Credential,
  CredentialId,
  CredentialKind,
  DebtPort,
  DecisionStep,
  EntitlementPort,
  EntryControlErrorCode,
  EntryControlTextOverrides,
  EntryControlTexts,
  GateWarning,
  HolderClaim,
  HolderFacts,
  InactiveReason,
  OverrideId,
  Pass,
  PassId,
  PassSource,
  Point,
  PointId,
  RecordRef,
  Visit,
  VisitId,
} from "@handijitcom/domain-entry-control";

import { ENTRY_CONTROL_TABLES } from "./tables";

/** Options of `createEntryControlService`. */
type EntryControlServiceOptions = {
  /**
   * The engine's and the sector's steps of the decision chain, by order number between the
   * package's `credential` (100) and `repeat` (900).
   */
  steps?: readonly DecisionStep[];
  /** The right to enter: asked at 600, drawn when the entry is allowed. */
  entitlement?: EntitlementPort;
  /** The holder's debt: a warning at 700, or a refusal when it `blocks`. */
  debt?: DebtPort;
  /**
   * The engine's session matching: the session an allowed pass belongs to, or null. Called
   * inside the pass's transaction.
   */
  matchSession?: (facts: HolderFacts) => RecordRef | null;
  /**
   * Whether a recorded pass (`passes.record`, a pass file's row, `passes.assign`) is its
   * credential's holder's on that day. False leaves the pass with a code nobody holds: an employee
   * who left, or one whose card was somebody else's before. The gate asks its own steps instead.
   */
  holds?: (claim: HolderClaim) => boolean;
  /** The repeat window in seconds, read at each scan; default 60. */
  repeatSec?: number | (() => number);
  /**
   * How long an entry no way out followed still counts as inside, in hours (more than 0, at most
   * `LIMITS.insideHoursMax`), read at each use; default 12. After it a forgotten way out is
   * forgotten: the holder leaves the inside list, and the next scan at a two-way point is a way in.
   */
  insideHours?: number | (() => number);
  /** The company's time zone; default the file's `data_company.time_zone`, else Europe/Istanbul. */
  timeZone?: string;
  /** The program's words over `ENTRY_CONTROL_TEXTS`. */
  texts?: EntryControlTextOverrides;
};

/** What every part of the service shares. */
type Internals = {
  readonly data: DataContext;
  readonly db: SqlConnection;
  readonly texts: EntryControlTexts;
  readonly timeZone: string;
  readonly steps: readonly DecisionStep[];
  readonly repeatSec: () => number;
  /** Whether a credential read at `last` and again at `at` is one reading (the repeat window). */
  readonly isRepeat: (last: string, at: string) => boolean;
  /** The earliest entry that still counts as inside at an instant (exclusive). */
  readonly insideFrom: (at: string) => string;
  readonly entitlement: EntitlementPort | undefined;
  readonly debt: DebtPort | undefined;
  readonly matchSession: EntryControlServiceOptions["matchSession"];
  readonly holds: EntryControlServiceOptions["holds"];
  readonly stores: {
    readonly point: Store;
    readonly credential: Store;
    readonly pass: Store;
    readonly override: Store;
    readonly visit: Store;
  };
  /** One row of a query, or undefined. */
  readonly get: <T>(sql: string, ...params: SqlValue[]) => T | undefined;
  /** Every row of a query. */
  readonly all: <T>(sql: string, ...params: SqlValue[]) => T[];
  /** A refusal with its sentence. */
  readonly fail: (
    code: EntryControlErrorCode,
    message: string,
    field?: string
  ) => never;
  /** Throws the collected issues as one `INVALID`, when there are any. */
  readonly refuseAll: (issues: readonly FieldIssue[], fallback: string) => void;
  /** A version the caller gave, checked: a whole number from 1, else `INVALID`. */
  readonly versionOf: (version: unknown, field?: string) => number;
  /** An instant the caller gave, checked; the context's now when it is left out. */
  readonly instantOf: (value: unknown, field: string) => string;
  /** A reference to filter or move by, checked; `INVALID` on its field otherwise. */
  readonly refFor: (value: unknown, field: string) => RecordRef;
  /** A list limit the caller gave, checked against `max`; `fallback` when left out. */
  readonly limitOf: (value: unknown, max: number, fallback: number) => number;
  /** The live credential with a code: the active one, else the one switched off last; or null. */
  readonly credentialByCode: (code: string) => Credential | null;
  /** The same for a code a reader read: a terminal user's number is none there. */
  readonly credentialAtReader: (code: string) => Credential | null;
  /** A reason the caller gave, trimmed and checked; `required` is the sentence for a short one. */
  readonly reasonOf: (value: unknown, required: string) => string;
  readonly toPoint: (row: Row) => Point;
  readonly toCredential: (row: Row) => Credential;
  readonly toPass: (row: Row) => Pass;
  readonly toVisit: (row: Row) => Visit;
  /** A pass with its override, or undefined. */
  readonly passRow: (id: string) => Row | undefined;
};

/** A pass with the override that granted it (`o_*`), as every pass read selects it. */
const PASS_SELECT = `SELECT p.*, o.id AS o_id, o.denied_pass_id AS o_denied, o.reason AS o_reason
  FROM entrycontrol_pass p LEFT JOIN entrycontrol_override o ON o.granted_pass_id = p.id
    AND o.deleted_at IS NULL`;

const REF_TYPE = /^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9_]*)+$/;

/** Whether a value is a polymorphic reference's type (`party.contact`). */
const isRefType = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length <= LIMITS.refType &&
  REF_TYPE.test(value);

/** Whether a value is a sound polymorphic reference (ORTAK §2). */
const isRecordRef = (value: unknown): value is RecordRef => {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const { type, id } = value as Record<string, unknown>;
  return isRefType(type) && isId(id);
};

/** A polymorphic reference read from its two columns; null when there is none. */
const refOf = (type: unknown, id: unknown): RecordRef | null =>
  typeof type === "string" && typeof id === "string" ? { type, id } : null;

/** A reference's two columns, null and null for none. */
const refColumns = (
  role: string,
  ref: RecordRef | null
): Record<string, string | null> => ({
  [`${role}_type`]: ref?.type ?? null,
  [`${role}_id`]: ref?.id ?? null,
});

const HOUR_MS = 3_600_000;

const toCredential = (row: Row): Credential => ({
  id: row.id as CredentialId,
  version: row.version as number,
  kind: row.kind as CredentialKind,
  code: row.code as string,
  contact: refOf(row.contact_type, row.contact_id),
  object: refOf(row.object_type, row.object_id),
  label: row.label as string,
  active: row.active === 1,
  inactiveReason: row.inactive_reason as InactiveReason | null,
  createdAt: row.created_at as string,
  updatedAt: row.updated_at as string,
});

const makeInternals = (
  data: DataContext,
  options: EntryControlServiceOptions
): Internals => {
  const texts = mergeEntryControlTexts(options.texts);
  const { db } = data;
  const fail = (
    code: EntryControlErrorCode,
    message: string,
    field?: string
  ): never => {
    throw new EntryControlError(message, code, {
      fields: field === undefined ? [] : [{ field, message }],
    });
  };
  // A pass file asks the same few questions for every row: each is prepared once.
  const prepared = new Map<string, ReturnType<SqlConnection["prepare"]>>();
  const get = <T>(sql: string, ...params: SqlValue[]) => {
    let statement = prepared.get(sql);
    if (statement === undefined) {
      statement = db.prepare(sql);
      prepared.set(sql, statement);
    }
    return statement.get(...params) as T | undefined;
  };
  const all = <T>(sql: string, ...params: SqlValue[]) =>
    db.prepare(sql).all(...params) as T[];
  const byCode = (code: string, filter: string): Credential | null => {
    const row = get<Row>(
      `SELECT * FROM entrycontrol_credential WHERE code_key = ? AND deleted_at IS NULL ${filter}
        ORDER BY active DESC, updated_at DESC, id DESC LIMIT 1`,
      codeKey(code)
    );
    return row === undefined ? null : toCredential(row);
  };
  const repeat = options.repeatSec ?? LIMITS.repeatSecDefault;
  const repeatSec = typeof repeat === "function" ? repeat : () => repeat;
  const insideHours = options.insideHours ?? LIMITS.insideHoursDefault;
  return {
    data,
    db,
    texts,
    timeZone:
      options.timeZone ?? readCompany(data)?.time_zone ?? "Europe/Istanbul",
    steps: checkSteps(options.steps ?? []),
    repeatSec,
    isRepeat: (last, at) =>
      Date.parse(at) - Date.parse(last) < repeatSec() * 1000,
    insideFrom: (at) => {
      const hours =
        typeof insideHours === "function" ? insideHours() : insideHours;
      if (!(hours > 0 && hours <= LIMITS.insideHoursMax))
        throw new TypeError(
          `createEntryControlService: insideHours must be a number above 0, at most ${LIMITS.insideHoursMax}`
        );
      return new Date(Date.parse(at) - hours * HOUR_MS).toISOString();
    },
    entitlement: options.entitlement,
    debt: options.debt,
    matchSession: options.matchSession,
    holds: options.holds,
    stores: {
      point: createStore(data, ENTRY_CONTROL_TABLES.point),
      credential: createStore(data, ENTRY_CONTROL_TABLES.credential),
      pass: createStore(data, ENTRY_CONTROL_TABLES.pass),
      override: createStore(data, ENTRY_CONTROL_TABLES.override),
      visit: createStore(data, ENTRY_CONTROL_TABLES.visit),
    },
    get,
    all,
    fail,
    refuseAll: (issues, fallback) => {
      if (issues.length > 0) throw invalidFields(issues, fallback);
    },
    versionOf: (version, field = "version") => {
      if (!Number.isInteger(version) || (version as number) < 1)
        fail("INVALID", texts.common.versionRequired, field);
      return version as number;
    },
    instantOf: (value, field) => {
      if (value === undefined) return data.now();
      if (!isInstant(value))
        fail("INVALID", texts.common.instantInvalid, field);
      return value as string;
    },
    refFor: (value, field) =>
      isRecordRef(value)
        ? value
        : fail("INVALID", texts.common.refInvalid, field),
    limitOf: (value, max, fallback) => {
      const limit = value ?? fallback;
      if (
        !Number.isInteger(limit) ||
        (limit as number) < 1 ||
        (limit as number) > max
      )
        fail("INVALID", fillText(texts.common.limitInvalid, { max }), "limit");
      return limit as number;
    },
    credentialByCode: (code) => byCode(code, ""),
    credentialAtReader: (code) => byCode(code, "AND kind <> 'terminal_user'"),
    reasonOf: (value, required) => {
      const reason = typeof value === "string" ? value.trim() : "";
      if (reason.length < LIMITS.reasonMin)
        fail(
          "INVALID",
          fillText(required, { min: LIMITS.reasonMin }),
          "reason"
        );
      if (reason.length > LIMITS.reasonMax)
        fail(
          "INVALID",
          fillText(texts.gate.reasonTooLong, { max: LIMITS.reasonMax }),
          "reason"
        );
      return reason;
    },
    toPoint: (row) => ({
      id: row.id as PointId,
      version: row.version as number,
      code: row.code as string,
      name: row.name as string,
      kind: row.kind as Point["kind"],
      direction: row.direction as Point["direction"],
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }),
    toCredential,
    toPass: (row) => ({
      id: row.id as PassId,
      pointId: row.point_id as PointId,
      credentialId: row.credential_id as CredentialId | null,
      kind: row.presented_kind as CredentialKind | null,
      code: row.presented_code as string,
      subject: refOf(row.subject_type, row.subject_id),
      direction: row.direction as Pass["direction"],
      passedAt: row.passed_at as string,
      decision: row.decision as Pass["decision"],
      reason: row.reason as string | null,
      message: row.message as string,
      warnings: JSON.parse(row.warnings as string) as GateWarning[],
      source: row.source as PassSource,
      session: refOf(row.session_type, row.session_id),
      consumption: refOf(row.consumption_type, row.consumption_id),
      reversesId: row.reverses_id as PassId | null,
      reversedBy: row.reversed_by as PassId | null,
      override:
        typeof row.o_id === "string"
          ? {
              id: row.o_id as OverrideId,
              deniedPassId: row.o_denied as PassId,
              reason: row.o_reason as string,
            }
          : null,
      createdAt: row.created_at as string,
    }),
    toVisit: (row) => ({
      id: row.id as VisitId,
      version: row.version as number,
      visitorName: row.visitor_name as string,
      relation: row.relation as string,
      plate: row.plate as string | null,
      visitedContact: refOf(row.visited_contact_type, row.visited_contact_id),
      visitedObject: refOf(row.visited_object_type, row.visited_object_id),
      enteredAt: row.entered_at as string,
      leftAt: row.left_at as string | null,
      createdAt: row.created_at as string,
      updatedAt: row.updated_at as string,
    }),
    passRow: (id) => get<Row>(`${PASS_SELECT} WHERE p.id = ?`, id),
  };
};

export {
  isRecordRef,
  isRefType,
  makeInternals,
  PASS_SELECT,
  refColumns,
  refOf,
};
export type { EntryControlServiceOptions, Internals };
