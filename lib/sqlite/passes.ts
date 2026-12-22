import type { Row } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import {
  DECISIONS,
  LIMITS,
  localTimeOf,
  PASS_SOURCES,
} from "@handijitcom/domain-entry-control";
import type {
  Credential,
  Decision,
  Direction,
  GateWarning,
  HolderFacts,
  Pass,
  PassId,
  PassListInput,
  PassSource,
  Point,
  RecordRef,
  ScanFacts,
} from "@handijitcom/domain-entry-control";

import { isRecordRef, PASS_SELECT, refColumns, refOf } from "./context";
import type { Internals } from "./context";
import { effective } from "./schema";

/** One pass to add to the log. */
type PassValues = {
  /** Its own new id, or a derived one (an imported row's), so the same row twice is one pass. */
  readonly id: string;
  readonly point: Point;
  readonly credential: Credential | null;
  /** What was read. */
  readonly code: string;
  readonly subject: RecordRef | null;
  readonly direction: Direction;
  readonly passedAt: string;
  readonly decision: Decision;
  readonly reason: string | null;
  readonly message: string;
  readonly warnings: readonly GateWarning[];
  readonly source: PassSource;
  readonly session: RecordRef | null;
  readonly consumption: RecordRef | null;
};

/** A holder's last allowed pass. */
type LastPass = { readonly direction: Direction; readonly passedAt: string };

/** What the gate and the imports share of the log. */
type PassLog = {
  readonly write: (values: PassValues) => Pass;
  /** Since when the holder is inside at `at` (an entry within `insideHours`), or null. */
  readonly insideSince: (
    credential: Credential | null,
    at: string
  ) => string | null;
  /** What a step and the session matching are told about a scan. */
  readonly factsOf: (values: {
    point: Point;
    credential: Credential | null;
    subject: RecordRef | null;
    direction: Direction;
    at: string;
    source: PassSource;
  }) => ScanFacts;
  /** The engine's session for an allowed pass, or null. */
  readonly sessionFor: (facts: ScanFacts) => RecordRef | null;
  /** Adds the reversing row of a pass and bonds it; refusals as `passes.reverse`. */
  readonly reverse: (id: string) => Pass;
};

/** The passes part of the service. */
type PassesPart = {
  /** A pass with the override that granted it, or null. */
  readonly get: (id: PassId) => Pass | null;
  /** Passes, the newest first, by time range, point, credential, subject, decision, source, warning. */
  readonly list: (filter?: PassListInput) => Pass[];
  /**
   * Takes a pass back: a reversing row with the same values and `reverses_id`, the pass bonded to
   * it (`reversed_by`); neither counts any more. A consumption no other pass rests on is given
   * back through the `entitlement` port, in the same transaction.
   */
  readonly reverse: (id: PassId) => Pass;
};

/** The columns a reversal does not copy from the row it reverses. */
const OWN_COLUMNS = new Set([
  "id",
  "version",
  "created_at",
  "updated_at",
  "deleted_at",
]);

/** Whether a credential is a unit's and no person's: a flat's card. */
const isUnitCard = (credential: Credential): boolean =>
  credential.contact === null && credential.object !== null;

/** Whether a scan's credential is known and somebody's. */
const isHeld = (facts: ScanFacts): facts is HolderFacts =>
  facts.credential !== null && facts.subject !== null;

const createPassLog = (x: Internals): PassLog => {
  const t = x.texts.passes;

  const write = (values: PassValues): Pass => {
    const row = x.stores.pass.insert({
      id: values.id,
      point_id: values.point.id,
      credential_id: values.credential?.id ?? null,
      presented_kind: values.credential?.kind ?? null,
      presented_code: values.code,
      ...refColumns("subject", values.subject),
      by_unit:
        values.credential !== null && isUnitCard(values.credential) ? 1 : 0,
      direction: values.direction,
      passed_at: values.passedAt,
      decision: values.decision,
      reason: values.reason,
      message: values.message,
      warnings: JSON.stringify(values.warnings),
      source: values.source,
      ...refColumns("session", values.session),
      ...refColumns("consumption", values.consumption),
      reverses_id: null,
      reversed_by: null,
    });
    return x.toPass(x.passRow(row.id as string) as Row);
  };

  /**
   * The holder's last effective allowed pass at or before `at`, or null: the person's, whichever
   * credential they used; a unit's by the credential, since each of a flat's cards is another
   * person.
   */
  const lastPass = (credential: Credential, at: string): LastPass | null => {
    const { contact } = credential;
    const row =
      contact === null
        ? x.get<Row>(
            `SELECT direction, passed_at FROM entrycontrol_pass
              WHERE credential_id = ? AND by_unit = 1 AND ${effective()} AND passed_at <= ?
              ORDER BY passed_at DESC, id DESC LIMIT 1`,
            credential.id,
            at
          )
        : x.get<Row>(
            `SELECT direction, passed_at FROM entrycontrol_pass
              WHERE subject_type = ? AND subject_id = ? AND by_unit = 0 AND ${effective()} AND passed_at <= ?
              ORDER BY passed_at DESC, id DESC LIMIT 1`,
            contact.type,
            contact.id,
            at
          );
    return row === undefined
      ? null
      : {
          direction: row.direction as Direction,
          passedAt: row.passed_at as string,
        };
  };

  const insideSince: PassLog["insideSince"] = (credential, at) => {
    const last = credential === null ? null : lastPass(credential, at);
    return last !== null &&
      last.direction === "in" &&
      last.passedAt > x.insideFrom(at)
      ? last.passedAt
      : null;
  };

  const factsOf: PassLog["factsOf"] = (values) => ({
    at: values.at,
    local: localTimeOf(values.at, x.timeZone),
    direction: values.direction,
    source: values.source,
    point: values.point,
    credential: values.credential,
    subject: values.subject,
    // The credential's own last pass, not the holder's: the window is about one card read twice.
    lastPassAt:
      values.credential === null
        ? null
        : (x.get<{ passed_at: string }>(
            `SELECT passed_at FROM entrycontrol_pass
              WHERE credential_id = ? AND ${effective()} AND passed_at <= ?
              ORDER BY passed_at DESC LIMIT 1`,
            values.credential.id,
            values.at
          )?.passed_at ?? null),
    insideSince: insideSince(values.credential, values.at),
  });

  const sessionFor = (facts: ScanFacts): RecordRef | null => {
    if (x.matchSession === undefined || !isHeld(facts)) return null;
    const session = x.matchSession(facts) ?? null;
    if (session !== null && !isRecordRef(session))
      throw new TypeError(
        "matchSession must answer a { type, id } reference or null"
      );
    return session === null ? null : { type: session.type, id: session.id };
  };

  /**
   * Gives a reversed pass's consumption back, unless another pass that still counts rests on it:
   * the second entry of a day found the first one's unit already drawn.
   */
  const giveBack = (row: Row): void => {
    const consumption = refOf(row.consumption_type, row.consumption_id);
    if (
      consumption === null ||
      x.get(
        `SELECT 1 FROM entrycontrol_pass
          WHERE consumption_id = ? AND consumption_type = ? AND ${effective()} LIMIT 1`,
        consumption.id,
        consumption.type
      ) !== undefined
    )
      return;
    if (x.entitlement === undefined)
      throw new TypeError(
        "passes.reverse: the pass drew a consumption; the service needs the entitlement port to give it back"
      );
    x.entitlement.giveBack(consumption, row.id as PassId);
  };

  const reverse = (id: string): Pass =>
    x.data.transaction(() => {
      const row = x.stores.pass.get(id);
      if (row === undefined) return x.fail("NOT_FOUND", t.notFound);
      if (row.reverses_id !== null) x.fail("WRONG_STATUS", t.reversal);
      if (row.reversed_by !== null) x.fail("WRONG_STATUS", t.alreadyReversed);
      const reversal = x.stores.pass.insert({
        ...Object.fromEntries(
          Object.entries(row).filter(([column]) => !OWN_COLUMNS.has(column))
        ),
        reverses_id: row.id,
        reversed_by: null,
      });
      x.stores.pass.link(id, "reversed_by", reversal.id as string);
      giveBack(row);
      return x.toPass(x.passRow(reversal.id as string) as Row);
    });

  return { write, insideSince, factsOf, sessionFor, reverse };
};

const createPasses = (x: Internals, log: PassLog): PassesPart => {
  const get = (id: PassId): Pass | null => {
    const row = typeof id === "string" ? x.passRow(id) : undefined;
    return row === undefined ? null : x.toPass(row);
  };

  const list = (filter: PassListInput = {}): Pass[] => {
    const where: string[] = [];
    const params: SqlValue[] = [];
    const add = (condition: string, ...values: SqlValue[]): void => {
      where.push(condition);
      params.push(...values);
    };
    if (filter.from !== undefined)
      add("p.passed_at >= ?", x.instantOf(filter.from, "from"));
    if (filter.to !== undefined)
      add("p.passed_at < ?", x.instantOf(filter.to, "to"));
    if (filter.pointId !== undefined) add("p.point_id = ?", filter.pointId);
    if (filter.credentialId !== undefined)
      add("p.credential_id = ?", filter.credentialId);
    if (filter.subject !== undefined) {
      const { type, id } = x.refFor(filter.subject, "subject");
      add("p.subject_type = ? AND p.subject_id = ?", type, id);
    }
    if (filter.warned !== undefined)
      add(filter.warned ? "p.warnings <> '[]'" : "p.warnings = '[]'");
    if (filter.decision !== undefined) {
      if (!DECISIONS.includes(filter.decision))
        x.fail("INVALID", x.texts.common.invalid, "decision");
      add("p.decision = ?", filter.decision);
    }
    if (filter.source !== undefined) {
      if (!PASS_SOURCES.includes(filter.source))
        x.fail("INVALID", x.texts.common.invalid, "source");
      add("p.source = ?", filter.source);
    }
    const limit = x.limitOf(filter.limit, LIMITS.list, LIMITS.listDefault);
    return x
      .all<Row>(
        `${PASS_SELECT}${where.length === 0 ? "" : ` WHERE ${where.join(" AND ")}`} ORDER BY p.passed_at DESC, p.id DESC LIMIT ?`,
        ...params,
        limit
      )
      .map(x.toPass);
  };

  const reverse = (id: PassId): Pass =>
    typeof id === "string"
      ? log.reverse(id)
      : x.fail("NOT_FOUND", x.texts.passes.notFound);

  return { get, list, reverse };
};

export { createPasses, createPassLog, isHeld };
export type { PassesPart, PassLog, PassValues };
