// The pure entry: the decision chain, the codes (a card's key, a generated QR code, a plate), the
// cells of a terminal's pass file, the company's wall clock, the error class and the Turkish
// texts, and every type the sqlite entry shares. It imports neither `node:*` nor React, so it
// loads in Electron's main process, the data process, a renderer and Node alike.
import {
  cellDecision,
  cellDirection,
  cellInstant,
  cellText,
  PASS_IMPORT_FIELDS,
} from "./shared/cells";
import { checkSteps, debtVerdict, decide } from "./shared/chain";
import {
  codeKey,
  generateQrCode,
  localTimeOf,
  normalizePlate,
  plateKey,
} from "./shared/codes";
import {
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
} from "./shared/constants";
import {
  EntryControlError,
  invalidFields,
  isEntryControlError,
  reviveEntryControlError,
} from "./shared/errors";
import {
  ENTRY_CONTROL_TEXTS,
  fillText,
  mergeEntryControlTexts,
} from "./shared/texts";

export {
  cellDecision,
  cellDirection,
  cellInstant,
  cellText,
  checkSteps,
  codeKey,
  CREDENTIAL_KINDS,
  debtVerdict,
  decide,
  DECISIONS,
  DIRECTIONS,
  ENTRY_CONTROL_TEXTS,
  EntryControlError,
  fillText,
  generateQrCode,
  IMPORT_KINDS,
  INACTIVE_REASONS,
  invalidFields,
  isEntryControlError,
  LIMITS,
  localTimeOf,
  mergeEntryControlTexts,
  normalizePlate,
  PASS_IMPORT_FIELDS,
  PASS_SOURCES,
  plateKey,
  POINT_DIRECTIONS,
  POINT_KINDS,
  REASONS,
  reviveEntryControlError,
  STEP_ORDER,
};
export type {
  CredentialId,
  OverrideId,
  PassId,
  PointId,
  VisitId,
} from "./types/ids";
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
} from "./types/model";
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
} from "./types/input";
export type { DecideOptions } from "./shared/chain";
export type { EntryControlErrorCode } from "./shared/errors";
export type {
  EntryControlTextOverrides,
  EntryControlTexts,
} from "./shared/texts";
