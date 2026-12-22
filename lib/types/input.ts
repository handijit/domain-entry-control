import type { CredentialId, PassId, PointId, VisitId } from "./ids";
import type {
  CredentialKind,
  Decision,
  Direction,
  InactiveReason,
  PassSource,
  PointDirection,
  PointKind,
  RecordRef,
} from "./model";

/** A scan point to save: `id: null` adds one; an id needs its `version`. */
type PointInput = {
  readonly id: PointId | null;
  readonly version?: number;
  readonly code: string;
  readonly name: string;
  readonly kind: PointKind;
  /** Default `both`. */
  readonly direction?: PointDirection;
};

/** A credential to save: `id: null` adds one; an id needs its `version`. */
type CredentialInput = {
  readonly id: CredentialId | null;
  readonly version?: number;
  readonly kind: CredentialKind;
  /**
   * The card's number, or the user number in the terminal. Left out for a QR code: its text is
   * always generated, so nobody can guess it. Left out on a saved credential, its code stays.
   */
  readonly code?: string;
  readonly contact?: RecordRef | null;
  readonly object?: RecordRef | null;
  readonly label?: string;
  /** Default true. */
  readonly active?: boolean;
  /** Why it is switched off; kept only while `active` is false. */
  readonly inactiveReason?: InactiveReason | null;
};

/** A credential given in place of a lost or damaged one. */
type CredentialReplaceInput = {
  /** The old credential's version. */
  readonly version: number;
  readonly reason: InactiveReason;
  /** The new card's or terminal user's number; left out for a QR code. */
  readonly code?: string;
};

/** What lists credentials. */
type CredentialListInput = {
  readonly kind?: CredentialKind;
  readonly contact?: RecordRef;
  readonly object?: RecordRef;
  readonly active?: boolean;
  /** Words matched at the start of the code's and the label's words. */
  readonly query?: string;
  readonly limit?: number;
};

/** One scan at the gate. */
type ScanInput = {
  readonly pointId: PointId;
  /** What the reader read: a card number or a QR code's text. */
  readonly code: string;
  /** The scan's instant; default the data context's now. */
  readonly at?: string;
  /** Needed only where the point lets people both ways and the way is known. */
  readonly direction?: Direction;
};

/** An override of a refused scan. */
type OverrideInput = {
  readonly passId: PassId;
  /** Why (at least 5 characters). */
  readonly reason: string;
  /** The granted pass's instant; default the data context's now. */
  readonly at?: string;
};

/** A pass written by hand: a forgotten scan. */
type ManualPassInput = {
  readonly pointId: PointId;
  /** Who passed (`party.contact`). */
  readonly subject: RecordRef;
  /** When; not after the data context's now. */
  readonly at: string;
  readonly direction: Direction;
  /** Why it is written by hand (at least 5 characters); the pass keeps it as its `message`. */
  readonly reason: string;
};

/** What reversing a pass may say. */
type ReverseInput = {
  /** Why (at least 5 characters); the reversing row keeps it as its `message`. */
  readonly reason?: string;
};

/** What lists the codes nobody holds. */
type UnknownCodesInput = {
  /** From this instant on (inclusive). */
  readonly from?: string;
  /** Before this instant (exclusive). */
  readonly to?: string;
  readonly pointId?: PointId;
  readonly limit?: number;
};

/** Which passes of a credential's code become its holder's. */
type AssignInput = {
  readonly credentialId: CredentialId;
  /** From this instant on (inclusive). */
  readonly from?: string;
  /** Before this instant (exclusive). */
  readonly to?: string;
};

/** Who is inside at an instant. */
type InsideInput = {
  /** Default the data context's now. */
  readonly at?: string;
  /** The earliest entry that still counts; default the service's `insideHours` before `at`. */
  readonly since?: string;
};

/** The gate screen's feed. */
type FeedInput = InsideInput & {
  /** Only this point's passes; default every point's. */
  readonly pointId?: PointId;
  /** Default 20, at most 200. */
  readonly limit?: number;
};

/** What lists passes. */
type PassListInput = {
  /** From this instant on (inclusive). */
  readonly from?: string;
  /** Before this instant (exclusive). */
  readonly to?: string;
  readonly pointId?: PointId;
  readonly credentialId?: CredentialId;
  readonly subject?: RecordRef;
  readonly decision?: Decision;
  readonly source?: PassSource;
  /** Only passes that carry a warning, or only those without one. */
  readonly warned?: boolean;
  readonly limit?: number;
};

/** A visit to save: `id: null` records one; an id needs its `version`. */
type VisitInput = {
  readonly id: VisitId | null;
  readonly version?: number;
  readonly visitorName: string;
  readonly relation?: string;
  /** A plate in any spacing and case; null or empty for none. */
  readonly plate?: string | null;
  readonly visitedContact?: RecordRef | null;
  readonly visitedObject?: RecordRef | null;
  /** Default the data context's now on a new visit. */
  readonly enteredAt?: string;
  readonly leftAt?: string | null;
};

/** What lists visits. */
type VisitListInput = {
  /** Entered from this instant on (inclusive). */
  readonly from?: string;
  /** Entered before this instant (exclusive). */
  readonly to?: string;
  /** Only those still inside, or only those who left. */
  readonly inside?: boolean;
  /** Part of a plate, any spacing. */
  readonly plate?: string;
  /** Words matched at the start of the visitor's name's and the plate's words. */
  readonly query?: string;
  readonly visitedContact?: RecordRef;
  readonly visitedObject?: RecordRef;
  readonly limit?: number;
};

/** What an import request carries besides its kind and file name. */
type EntryImportRequest = {
  readonly kind: string;
  readonly fileName: string;
  /** The point of every row without a point column (the terminal the file came from). */
  readonly pointId?: PointId;
  /** The sheet row of the first data row, for the messages; default 2 (under a header). */
  readonly firstRowNumber?: number;
};

export type {
  AssignInput,
  CredentialInput,
  CredentialListInput,
  CredentialReplaceInput,
  EntryImportRequest,
  FeedInput,
  InsideInput,
  ManualPassInput,
  OverrideInput,
  PassListInput,
  PointInput,
  ReverseInput,
  ScanInput,
  UnknownCodesInput,
  VisitInput,
  VisitListInput,
};
