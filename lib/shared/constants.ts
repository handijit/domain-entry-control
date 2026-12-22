import type {
  CredentialKind,
  Decision,
  Direction,
  InactiveReason,
  PassSource,
  PointDirection,
  PointKind,
} from "../types/model";

const frozen = <T>(values: readonly T[]): readonly T[] =>
  Object.freeze([...values]);

/** What a credential may be. */
const CREDENTIAL_KINDS = frozen<CredentialKind>([
  "card",
  "qr",
  "terminal_user",
]);

/** Why a credential may be switched off for good. */
const INACTIVE_REASONS = frozen<InactiveReason>(["lost", "damaged"]);

/** What a scan point may be. */
const POINT_KINDS = frozen<PointKind>([
  "screen",
  "terminal",
  "fingerprint_terminal",
  "manual",
]);

/** Which way a point lets people through. */
const POINT_DIRECTIONS = frozen<PointDirection>(["in", "out", "both"]);

/** Which way a pass went. */
const DIRECTIONS = frozen<Direction>(["in", "out"]);

/** A scan's decisions. */
const DECISIONS = frozen<Decision>(["allow", "deny"]);

/** Where a pass comes from. */
const PASS_SOURCES = frozen<PassSource>(["live", "file", "override", "manual"]);

/**
 * The order numbers of the package's own steps. Every other step stands strictly between the
 * first and the last: nothing can be checked before the credential is known, and the repeat
 * window comes last. The two ports leave room before them for the membership and its hours.
 */
const STEP_ORDER = Object.freeze({
  credential: 100,
  entitlement: 600,
  debt: 700,
  repeat: 900,
});

/** The reason codes of the package's own steps; `debt` is its warning's code too. */
const REASONS = Object.freeze({
  /** No live credential has that code. */
  unknownCredential: "unknown_credential",
  /** The credential is switched off. */
  inactiveCredential: "inactive_credential",
  /** The credential was reported lost: somebody else may be holding it. */
  lostCredential: "lost_credential",
  /** The credential belongs to neither a person nor a unit. */
  unassignedCredential: "unassigned_credential",
  /** The unit could not be drawn (also the warning on an override that drew none). */
  notEntitled: "not_entitled",
  /** The holder owes. */
  debt: "debt",
  /** The credential passed within the repeat window. */
  repeat: "repeat",
  /** A terminal's pass file says the terminal refused the scan. */
  deviceDenied: "device_denied",
  /** A warning: the pass's code was nobody's when it was read and was given to its holder later. */
  assigned: "assigned",
});

/**
 * The import kind: the `kind` of an import request and of its saved profiles
 * (`@handijitcom/data`'s `createImportProfiles`).
 */
const IMPORT_KINDS = Object.freeze({
  /** A terminal's pass file. */
  passLog: "entrycontrol.pass_log",
});

/** The bounds every input is held to. */
const LIMITS = Object.freeze({
  /** A point's code. */
  pointCode: 32,
  name: 200,
  /** A credential's code: a card number, a QR text. */
  code: 256,
  /** The characters of a generated QR code. */
  qrCode: 12,
  label: 200,
  /** A polymorphic reference's type (`party.contact`). */
  refType: 64,
  /** The reason of an override, a pass by hand or a reversal. */
  reasonMin: 5,
  reasonMax: 500,
  /** A step's sentence as the pass keeps it. */
  message: 500,
  visitorName: 200,
  relation: 100,
  plate: 15,
  /** The repeat window's default and its widest, in seconds. */
  repeatSecDefault: 60,
  repeatSecMax: 3600,
  /** How long an entry without a way out counts as inside by default, and at most, in hours. */
  insideHoursDefault: 12,
  insideHoursMax: 87_600,
  /** Rows of one list read, and its default. */
  list: 5000,
  listDefault: 500,
  /** Passes of the gate screen's feed, and its default. */
  feed: 200,
  feedDefault: 20,
});

export {
  CREDENTIAL_KINDS,
  DECISIONS,
  DIRECTIONS,
  IMPORT_KINDS,
  INACTIVE_REASONS,
  LIMITS,
  PASS_SOURCES,
  POINT_DIRECTIONS,
  POINT_KINDS,
  REASONS,
  STEP_ORDER,
};
