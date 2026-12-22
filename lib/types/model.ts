import type { MoneyCurrency } from "@handijitcom/tr";

import type { CredentialId, OverrideId, PassId, PointId, VisitId } from "./ids";

/**
 * A record of another package (ORTAK §2): its type (`<short name>.<entity>`, `party.contact`,
 * `asset.object`, `scheduling.session`) and its UUIDv7 id. The package depends on none of them.
 */
type RecordRef = {
  readonly type: string;
  readonly id: string;
};

/**
 * What a credential is: a card with a number, a QR code the package generated, or the number its
 * holder has in a terminal (`terminal_user`: a fingerprint terminal keeps the finger and gives
 * only this number). A terminal user number is no secret, so only a terminal's file answers to it:
 * typed at a reader it is an unknown code.
 */
type CredentialKind = "card" | "qr" | "terminal_user";
/** Why a credential was switched off for good: its holder lost it, or it no longer reads. */
type InactiveReason = "lost" | "damaged";
/**
 * What a scan point is: a reader at the program's own computer (`screen`: it types like a
 * keyboard, the attendant opens the door), a `terminal` whose passes arrive as a file, a
 * `fingerprint_terminal` (the same, told apart because it needs its users' explicit consent) or
 * `manual`, the point of passes written by hand.
 */
type PointKind = "screen" | "terminal" | "fingerprint_terminal" | "manual";
/** Which way a scan point lets people through; `both` works the way out from the last pass. */
type PointDirection = "in" | "out" | "both";
/** Which way one pass went. */
type Direction = "in" | "out";
/** A scan's decision. */
type Decision = "allow" | "deny";
/**
 * Where a pass comes from: a reader at the gate (`live`), a terminal's pass file (`file`), an
 * override of a refused scan (`override`) or a person who wrote it by hand (`manual`).
 */
type PassSource = "live" | "file" | "override" | "manual";

/** A scan point. */
type Point = {
  readonly id: PointId;
  readonly version: number;
  /** The point's code, also the terminal's code in its pass files. */
  readonly code: string;
  readonly name: string;
  readonly kind: PointKind;
  readonly direction: PointDirection;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** A credential. */
type Credential = {
  readonly id: CredentialId;
  readonly version: number;
  readonly kind: CredentialKind;
  /** The card number or the QR code's text. */
  readonly code: string;
  /** The person it belongs to (`party.contact`). */
  readonly contact: RecordRef | null;
  /** The unit it belongs to (`asset.object`: a flat). */
  readonly object: RecordRef | null;
  readonly label: string;
  readonly active: boolean;
  /** Why it is switched off, when that was said; null while it is active. */
  readonly inactiveReason: InactiveReason | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** Something the attendant should know about a scan that goes on: a code and its sentence. */
type GateWarning = {
  readonly code: string;
  readonly message: string;
};

/** The override that granted a pass, on the pass it granted. */
type OverrideRef = {
  readonly id: OverrideId;
  readonly deniedPassId: PassId;
  readonly reason: string;
};

/** One row of the pass log. */
type Pass = {
  readonly id: PassId;
  readonly pointId: PointId;
  /** The credential the scan matched, or null for an unknown one. */
  readonly credentialId: CredentialId | null;
  /** The credential's kind, or null for an unknown one. */
  readonly kind: CredentialKind | null;
  /** What was read. */
  readonly code: string;
  /** Who passed: the credential's person, else its unit; null for an unknown credential. */
  readonly subject: RecordRef | null;
  readonly direction: Direction;
  readonly passedAt: string;
  readonly decision: Decision;
  /** The first failing check's reason code; null when allowed. */
  readonly reason: string | null;
  /**
   * The reason's sentence as the gate showed it. On a pass written by hand and on a reversing row
   * the words given for it; empty otherwise.
   */
  readonly message: string;
  /**
   * What the gate warned of while deciding (a debt), as it was shown; `assigned` on a pass whose
   * code was given to its holder later (`passes.assign`).
   */
  readonly warnings: readonly GateWarning[];
  readonly source: PassSource;
  /** The session the pass was matched to (the engine's `matchSession`), or null. */
  readonly session: RecordRef | null;
  /** The consumption the entry drew or found drawn (the `entitlement` port's answer), or null. */
  readonly consumption: RecordRef | null;
  /** On a reversing row, the pass it reverses. */
  readonly reversesId: PassId | null;
  /** On a reversed pass, the row that reverses it. */
  readonly reversedBy: PassId | null;
  /** On a pass an override granted, the override. */
  readonly override: OverrideRef | null;
  readonly createdAt: string;
};

/** A reasoned one-time override. */
type Override = OverrideRef & {
  readonly grantedPassId: PassId;
  readonly createdAt: string;
};

/** A visit. */
type Visit = {
  readonly id: VisitId;
  readonly version: number;
  readonly visitorName: string;
  /** How the visitor is related to whom they visit (`annesi`, `kurye`); empty when not given. */
  readonly relation: string;
  /** The visitor's plate (`34 ABC 123`), or null. */
  readonly plate: string | null;
  readonly visitedContact: RecordRef | null;
  readonly visitedObject: RecordRef | null;
  readonly enteredAt: string;
  readonly leftAt: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
};

/** The company's wall clock at a scan's instant. */
type LocalTime = {
  /** `YYYY-MM-DD`. */
  readonly date: string;
  /** `HH:MM`. */
  readonly time: string;
  /** ISO weekday: 1 Monday … 7 Sunday. */
  readonly weekday: number;
};

/** What the gate knows about one scan. */
type ScanFacts = {
  /** The scan's instant (ISO 8601 UTC). */
  readonly at: string;
  /** The same instant on the company's wall clock (its time zone). */
  readonly local: LocalTime;
  readonly direction: Direction;
  readonly source: PassSource;
  readonly point: Point;
  /** The credential the scan matched (active or not), or null. */
  readonly credential: Credential | null;
  /** The credential's person, else its unit; null when there is none. */
  readonly subject: RecordRef | null;
  /** The instant of the credential's last allowed pass before this scan, or null. */
  readonly lastPassAt: string | null;
  /**
   * Since when the holder is inside (an entry no way out followed, not older than the service's
   * `insideHours`), or null. On a way in it says the holder is inside already: a forgotten way
   * out, or a card or a copied QR code somebody else is using.
   */
  readonly insideSince: string | null;
};
/** The facts of a scan whose credential is known and somebody's: what every step is given. */
type HolderFacts = ScanFacts & {
  readonly credential: Credential;
  readonly subject: RecordRef;
};

/** A step's refusal: a reason code and the sentence the gate shows. */
type StepRefusal = {
  readonly reason: string;
  readonly message: string;
};
/** A step's warning: the scan goes on, and the pass keeps the warning. */
type StepWarning = {
  readonly warning: string;
  readonly message: string;
};
/** What a step answers: null (or undefined) when it has nothing to say. */
type StepVerdict = StepRefusal | StepWarning | null | undefined;

/**
 * One check of the decision chain. The package's own four frame it (`STEP_ORDER`): `credential`,
 * the `entitlement` and `debt` ports, `repeat`; the engine's and a sector's steps stand between
 * the first and the last by their order number. A check only reads, synchronously.
 */
type DecisionStep = {
  /** A lower-case code (`membership`, `window`), unique in the chain. */
  readonly code: string;
  /** A whole number between 101 and 899; ties are taken in code order. */
  readonly order: number;
  /** The directions the step checks; default `["in"]` (a way out is never closed by a rule). */
  readonly directions?: readonly Direction[];
  readonly check: (facts: HolderFacts) => StepVerdict;
};

/**
 * The right to enter, kept elsewhere (`@handijitcom/domain-entitlement`'s ledger): the gate asks,
 * draws and gives back through this port and counts nothing itself.
 */
type EntitlementPort = {
  /**
   * Whether the holder may enter on `facts.local.date`: a refusal when nothing is left. Reads
   * only. A unit drawn earlier the same day is a right to enter again; answer null for it, or a
   * member who used the last unit is refused at the second scan with the wrong reason.
   */
  readonly check: (facts: HolderFacts) => StepVerdict;
  /**
   * Draws the entry's unit inside the pass's transaction and answers the consumption's record, or
   * null when the membership counts no entries. Drawing is once per source: put the day in the
   * source id and every later entry of the day answers the same consumption. A refusal
   * (`BLOCKED`, `WRONG_STATUS`) refuses the entry; anything else undoes the whole scan.
   */
  readonly consume: (facts: HolderFacts, passId: PassId) => RecordRef | null;
  /** Gives a consumption back when the last pass that rests on it is reversed. */
  readonly giveBack: (consumption: RecordRef, passId: PassId) => void;
};

/** What a holder owes now. */
type Debt = {
  /** In the currency's minor unit (kuruş); zero or less is no debt. */
  readonly amount: number;
  /** Default `TRY`. */
  readonly currency?: MoneyCurrency;
};
/** The holder's debt, kept elsewhere: a warning at the way in, or a refusal when it `blocks`. */
type DebtPort = {
  /** What the holder owes, or null. Reads only. */
  readonly of: (facts: HolderFacts) => Debt | null;
  /** Whether a debt refuses the entry instead of warning; read at each scan. Default false. */
  readonly blocks?: boolean | (() => boolean);
};

/** The chain's answer: the first failing check, or none, and what was warned of on the way. */
type ChainOutcome = {
  readonly decision: Decision;
  /** The code of the step that refused, or null. */
  readonly step: string | null;
  readonly reason: string | null;
  readonly message: string;
  readonly warnings: readonly GateWarning[];
};

/** What the gate would answer to a scan: nothing is written. */
type GateCheck = ChainOutcome & {
  readonly direction: Direction;
  readonly credential: Credential | null;
  readonly subject: RecordRef | null;
  readonly insideSince: string | null;
};
/** The gate's answer to one scan. */
type GateDecision = GateCheck & {
  readonly session: RecordRef | null;
  readonly consumption: RecordRef | null;
  /** The pass written for the scan, refused or not. */
  readonly pass: Pass;
};

/** Whose a recorded pass would be, for the service's `holds`. */
type HolderClaim = {
  readonly credential: Credential;
  /** The credential's person, else its unit. */
  readonly subject: RecordRef;
  readonly point: Point;
  /** The pass's instant (ISO 8601 UTC). */
  readonly at: string;
  /** The same instant on the company's wall clock. */
  readonly local: LocalTime;
};

/** A code nobody holds, as the recorded passes know it. */
type UnknownCode = {
  /** The code as it was read last. */
  readonly code: string;
  readonly count: number;
  readonly firstAt: string;
  readonly lastAt: string;
};

/** What `passes.assign` did. */
type AssignOutcome = {
  /** Passes that are the holder's now. */
  readonly assigned: number;
  /** Passes of the code the service's `holds` did not give the holder; they stay unknown. */
  readonly skipped: number;
};

/** One person inside. */
type InsideEntry = {
  readonly subject: RecordRef;
  readonly credentialId: CredentialId | null;
  readonly pointId: PointId;
  readonly passId: PassId;
  readonly enteredAt: string;
};

/** The gate screen's feed. */
type GateFeed = {
  /** The latest passes, the newest first. */
  readonly passes: Pass[];
  readonly insideCount: number;
  readonly visitorsInside: number;
};

export type {
  AssignOutcome,
  ChainOutcome,
  Credential,
  CredentialKind,
  Debt,
  DebtPort,
  Decision,
  DecisionStep,
  Direction,
  EntitlementPort,
  GateCheck,
  GateDecision,
  GateFeed,
  GateWarning,
  HolderClaim,
  HolderFacts,
  InactiveReason,
  InsideEntry,
  LocalTime,
  Override,
  OverrideRef,
  Pass,
  PassSource,
  Point,
  PointDirection,
  PointKind,
  RecordRef,
  ScanFacts,
  StepRefusal,
  StepVerdict,
  StepWarning,
  UnknownCode,
  Visit,
};
