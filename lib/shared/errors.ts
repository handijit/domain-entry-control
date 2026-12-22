import { isServiceError, ServiceError } from "@handijitcom/data";
import type {
  FieldIssue,
  ServiceErrorOptions,
  ServiceFailure,
} from "@handijitcom/data";

/**
 * Why an operation was refused, in the refusal codes every package shares (ORTAK §10): an input
 * to correct (`INVALID`, `fields` names each field), a record that does not exist any more
 * (`NOT_FOUND`), a code another record holds (`CONFLICT`), a record whose state does not take the
 * operation (`WRONG_STATUS`: a pass already reversed, a visitor who already left). A stale
 * `version` is data's `VERSION_CONFLICT`.
 */
type EntryControlErrorCode =
  "INVALID" | "NOT_FOUND" | "CONFLICT" | "WRONG_STATUS";

/**
 * A refusal with a sentence for the user (`message`, Turkish by default, from the program's
 * texts), a `code` and the fields to correct (`fields`, a form's `FieldIssue`s):
 * `@handijitcom/data`'s `ServiceError`, so the data process's bridge
 * carries it to a screen with its class, code and fields.
 */
class EntryControlError extends ServiceError<EntryControlErrorCode> {
  constructor(
    message: string,
    code: EntryControlErrorCode,
    options: ServiceErrorOptions = {}
  ) {
    super(message, code, options);
    this.name = "EntryControlError";
  }
}

/** True for an `EntryControlError`, also one from another copy of this package or another process. */
const isEntryControlError = (value: unknown): value is EntryControlError =>
  isServiceError(value, "EntryControlError");

/** An `EntryControlError` rebuilt from a failure that crossed a process (data's service client). */
const reviveEntryControlError = (failure: ServiceFailure): EntryControlError =>
  new EntryControlError(
    failure.message,
    failure.code as EntryControlErrorCode,
    {
      fields: failure.fields,
      details: failure.details,
    }
  );

/** A refusal of several fields at once: the first issue's sentence is the message. */
const invalidFields = (
  issues: readonly FieldIssue[],
  fallback: string
): EntryControlError =>
  new EntryControlError(issues[0]?.message ?? fallback, "INVALID", {
    fields: [...issues],
  });

export {
  EntryControlError,
  invalidFields,
  isEntryControlError,
  reviveEntryControlError,
};
export type { EntryControlErrorCode };
