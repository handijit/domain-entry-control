import { isServiceError, newId } from "@handijitcom/data";
import type { Row } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import {
  debtVerdict,
  decide,
  DIRECTIONS,
  fillText,
  LIMITS,
  REASONS,
} from "@handijitcom/domain-entry-control";
import type {
  ChainOutcome,
  Credential,
  CredentialId,
  Direction,
  FeedInput,
  GateCheck,
  GateDecision,
  GateFeed,
  GateWarning,
  InsideEntry,
  InsideInput,
  Override,
  OverrideId,
  OverrideInput,
  Pass,
  PassId,
  Point,
  PointId,
  RecordRef,
  ScanFacts,
  ScanInput,
} from "@handijitcom/domain-entry-control";

import { isRecordRef, PASS_SELECT, refOf } from "./context";
import type { Internals } from "./context";
import { isHeld } from "./passes";
import type { PassLog } from "./passes";
import { effective } from "./schema";

/** The gate part of the service: the decision, the override and who is inside. */
type GatePart = {
  /** What the gate would answer to a scan now; nothing is written, nothing is drawn. */
  readonly check: (scan: ScanInput) => GateCheck;
  /**
   * One scan: the credential looked up, the way resolved, the decision chain run (the first
   * failing check is the reason), an entry's unit drawn, the session matched, and the pass
   * written, refused or not, with its warnings; all of it or nothing.
   */
  readonly scan: (scan: ScanInput) => GateDecision;
  /**
   * A reasoned one-time override of a refused scan: an allowed pass at the same point for the
   * same credential and way, and the override that ties the two. An entry's unit is drawn when
   * there is one; when there is none the pass keeps that as a warning.
   */
  readonly override: (input: OverrideInput) => {
    override: Override;
    pass: Pass;
  };
  /**
   * The people inside at an instant: each whose latest effective allowed pass since
   * `since` was a way in; the earliest entry first. A unit's cards count each on its own.
   */
  readonly inside: (input?: InsideInput) => InsideEntry[];
  /** How many people are inside (`inside`'s length, counted in SQL). */
  readonly insideCount: (input?: InsideInput) => number;
  /** The gate screen's feed: the latest passes, the inside count, the visitors inside. */
  readonly feed: (input?: FeedInput) => GateFeed;
};

/** The entries still inside between `since` (exclusive) and `at` (inclusive). */
const INSIDE_FROM = `FROM entrycontrol_pass p
  WHERE ${effective("p.")} AND p.direction = 'in' AND p.subject_id IS NOT NULL
    AND p.passed_at > ? AND p.passed_at <= ?
    AND NOT EXISTS (
      SELECT 1 FROM entrycontrol_pass q
       WHERE q.subject_type = p.subject_type AND q.subject_id = p.subject_id
         AND q.by_unit = p.by_unit AND (p.by_unit = 0 OR q.credential_id = p.credential_id)
         AND ${effective("q.")}
         AND q.passed_at >= p.passed_at AND q.passed_at <= ?
         AND (q.passed_at > p.passed_at OR q.id > p.id))`;

/** The refusals of the entitlement port that refuse the entry; anything else is a failure. */
const NOT_ENTITLED_CODES: readonly string[] = ["BLOCKED", "WRONG_STATUS"];

const createGate = (x: Internals, log: PassLog): GatePart => {
  const t = x.texts.gate;

  /** A live point, or `NOT_FOUND` on `pointId`. */
  const pointOf = (id: unknown): Point => {
    const row = typeof id === "string" ? x.stores.point.get(id) : undefined;
    return row === undefined
      ? x.fail("NOT_FOUND", t.pointNotFound, "pointId")
      : x.toPoint(row);
  };

  /** The way of a scan: the point's, the caller's, or out for a holder who is inside. */
  const directionOf = (
    point: Point,
    given: Direction | undefined,
    credential: Credential | null,
    at: string
  ): Direction => {
    if (given !== undefined && !DIRECTIONS.includes(given))
      x.fail("INVALID", t.directionInvalid, "direction");
    if (point.direction !== "both") {
      if (given !== undefined && given !== point.direction)
        x.fail(
          "INVALID",
          fillText(t.directionMismatch, {
            direction: t.direction[point.direction],
          }),
          "direction"
        );
      return point.direction;
    }
    return given ?? (log.insideSince(credential, at) === null ? "in" : "out");
  };

  /** A scan read and decided; nothing written. */
  const evaluate = (
    scan: ScanInput
  ): { code: string; facts: ScanFacts; outcome: ChainOutcome } => {
    const point = pointOf(scan.pointId);
    const code = typeof scan.code === "string" ? scan.code.trim() : "";
    if (code === "") x.fail("INVALID", t.codeRequired, "code");
    if (code.length > LIMITS.code)
      x.fail("INVALID", fillText(t.codeTooLong, { max: LIMITS.code }), "code");
    const at = x.instantOf(scan.at, "at");
    const credential = x.credentialByCode(code);
    const facts = log.factsOf({
      point,
      credential,
      subject: credential?.contact ?? credential?.object ?? null,
      direction: directionOf(point, scan.direction, credential, at),
      at,
      source: "live",
    });
    const outcome = decide(facts, x.steps, {
      repeatSec: x.repeatSec(),
      texts: x.texts,
      ...(x.entitlement === undefined ? {} : { entitlement: x.entitlement }),
      ...(x.debt === undefined ? {} : { debt: x.debt }),
    });
    return { code, facts, outcome };
  };

  /**
   * Draws an entry's unit in a transaction of its own: the consumption, or null when there is
   * nothing to draw; `refused` when the port refuses, with whatever it had begun undone.
   */
  const draw = (
    facts: ScanFacts,
    passId: PassId
  ): { consumption: RecordRef | null; refused: string | null } => {
    const port = x.entitlement;
    if (port === undefined || facts.direction !== "in" || !isHeld(facts))
      return { consumption: null, refused: null };
    try {
      const consumption = x.data.transaction(() => port.consume(facts, passId));
      if (consumption !== null && !isRecordRef(consumption))
        throw new TypeError(
          "entitlement.consume must answer a { type, id } reference or null"
        );
      return { consumption, refused: null };
    } catch (error) {
      if (isServiceError(error) && NOT_ENTITLED_CODES.includes(error.code))
        return { consumption: null, refused: error.message };
      throw error;
    }
  };

  const check = (scan: ScanInput): GateCheck => {
    if (typeof scan !== "object" || scan === null)
      throw new TypeError("gate.check: the scan must be an object");
    const { facts, outcome } = evaluate(scan);
    const { direction, credential, subject, insideSince } = facts;
    return { ...outcome, direction, credential, subject, insideSince };
  };

  const scan = (input: ScanInput): GateDecision => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("gate.scan: the scan must be an object");
    return x.data.transaction(() => {
      const { code, facts, outcome: decided } = evaluate(input);
      const { point, credential, subject, direction, insideSince } = facts;
      const id = newId<"entrycontrol.pass">();
      let outcome = decided;
      let consumption: RecordRef | null = null;
      if (decided.decision === "allow") {
        const drawn = draw(facts, id);
        consumption = drawn.consumption;
        if (drawn.refused !== null)
          outcome = {
            decision: "deny",
            step: "entitlement",
            reason: REASONS.notEntitled,
            message: drawn.refused.slice(0, LIMITS.message),
            warnings: decided.warnings,
          };
      }
      const session =
        outcome.decision === "allow" ? log.sessionFor(facts) : null;
      const pass = log.write({
        id,
        point,
        credential,
        code,
        subject,
        direction,
        passedAt: facts.at,
        decision: outcome.decision,
        reason: outcome.reason,
        message: outcome.message,
        warnings: outcome.warnings,
        source: "live",
        session,
        consumption,
      });
      return {
        ...outcome,
        direction,
        credential,
        subject,
        insideSince,
        session,
        consumption,
        pass,
      };
    });
  };

  const override = (input: OverrideInput) => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("gate.override: the input must be an object");
    return x.data.transaction(() => {
      const row =
        typeof input.passId === "string" ? x.passRow(input.passId) : undefined;
      if (row === undefined)
        return x.fail("NOT_FOUND", t.passNotFound, "passId");
      const denied = x.toPass(row);
      if (denied.decision !== "deny")
        x.fail("WRONG_STATUS", t.notDenied, "passId");
      if (denied.reversesId !== null || denied.reversedBy !== null)
        x.fail("WRONG_STATUS", t.reversed, "passId");
      if (
        x.get(
          "SELECT 1 FROM entrycontrol_override WHERE denied_pass_id = ? AND deleted_at IS NULL",
          denied.id
        ) !== undefined
      )
        x.fail("WRONG_STATUS", t.alreadyOverridden, "passId");
      const reason =
        typeof input.reason === "string" ? input.reason.trim() : "";
      if (reason.length < LIMITS.reasonMin)
        x.fail(
          "INVALID",
          fillText(t.reasonRequired, { min: LIMITS.reasonMin }),
          "reason"
        );
      if (reason.length > LIMITS.reasonMax)
        x.fail(
          "INVALID",
          fillText(t.reasonTooLong, { max: LIMITS.reasonMax }),
          "reason"
        );
      const at = x.instantOf(input.at, "at");
      const point = x.toPoint(
        x.stores.point.get(denied.pointId, { deleted: true }) as Row
      );
      const credentialRow =
        denied.credentialId === null
          ? undefined
          : x.stores.credential.get(denied.credentialId, { deleted: true });
      const credential =
        credentialRow === undefined ? null : x.toCredential(credentialRow);
      const { subject, direction, code } = denied;
      const facts = log.factsOf({
        point,
        credential,
        subject,
        direction,
        at,
        source: "override",
      });
      const id = newId<"entrycontrol.pass">();
      // What the chain did not reach before its refusal is said now: the debt, a missing unit.
      const warnings: GateWarning[] = denied.warnings.filter(
        (warning) => warning.code !== REASONS.debt
      );
      if (x.debt !== undefined && direction === "in" && isHeld(facts)) {
        const debt = debtVerdict(x.debt, facts, x.texts);
        if (debt !== null) warnings.push(debt);
      }
      const drawn = draw(facts, id);
      if (drawn.refused !== null)
        warnings.push({
          code: REASONS.notEntitled,
          message: drawn.refused.slice(0, LIMITS.message),
        });
      log.write({
        id,
        point,
        credential,
        code,
        subject,
        direction,
        passedAt: at,
        decision: "allow",
        reason: null,
        message: "",
        warnings,
        source: "override",
        session: log.sessionFor(facts),
        consumption: drawn.consumption,
      });
      const granted = x.stores.override.insert({
        denied_pass_id: denied.id,
        granted_pass_id: id,
        reason,
      });
      return {
        override: {
          id: granted.id as OverrideId,
          deniedPassId: denied.id,
          grantedPassId: id,
          reason,
          createdAt: granted.created_at as string,
        },
        pass: x.toPass(x.passRow(id) as Row),
      };
    });
  };

  /** The window an inside read covers: `(since, at]`. */
  const windowOf = (input: InsideInput = {}): [string, string] => {
    const at = x.instantOf(input.at, "at");
    const since =
      input.since === undefined
        ? x.insideFrom(at)
        : x.instantOf(input.since, "since");
    if (since > at) x.fail("INVALID", t.sinceInvalid, "since");
    return [since, at];
  };

  const inside = (input?: InsideInput): InsideEntry[] => {
    const [since, at] = windowOf(input);
    return x
      .all<Row>(
        `SELECT p.id, p.subject_type, p.subject_id, p.credential_id, p.point_id, p.passed_at ${INSIDE_FROM} ORDER BY p.passed_at, p.id`,
        since,
        at,
        at
      )
      .map((row) => ({
        subject: refOf(row.subject_type, row.subject_id) as RecordRef,
        credentialId: row.credential_id as CredentialId | null,
        pointId: row.point_id as PointId,
        passId: row.id as PassId,
        enteredAt: row.passed_at as string,
      }));
  };

  const insideCount = (input?: InsideInput): number => {
    const [since, at] = windowOf(input);
    return (
      x.get<{ n: number }>(
        `SELECT count(*) AS n ${INSIDE_FROM}`,
        since,
        at,
        at
      ) as { n: number }
    ).n;
  };

  const feed = (input: FeedInput = {}): GateFeed => {
    const at = x.instantOf(input.at, "at");
    const limit = x.limitOf(input.limit, LIMITS.feed, LIMITS.feedDefault);
    const params: SqlValue[] = [at];
    let where = "p.passed_at <= ?";
    if (input.pointId !== undefined) {
      where += " AND p.point_id = ?";
      params.push(pointOf(input.pointId).id);
    }
    const passes = x
      .all<Row>(
        `${PASS_SELECT} WHERE ${where} ORDER BY p.passed_at DESC, p.id DESC LIMIT ?`,
        ...params,
        limit
      )
      .map(x.toPass);
    const visitorsInside = (
      x.get<{ n: number }>(
        "SELECT count(*) AS n FROM entrycontrol_visit WHERE entered_at <= ? AND (left_at IS NULL OR left_at > ?) AND deleted_at IS NULL",
        at,
        at
      ) as { n: number }
    ).n;
    return {
      passes,
      insideCount: insideCount(
        input.since === undefined ? { at } : { at, since: input.since }
      ),
      visitorsInside,
    };
  };

  return { check, scan, override, inside, insideCount, feed };
};

export { createGate };
export type { GatePart };
