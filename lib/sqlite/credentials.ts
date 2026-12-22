import { searchWords } from "@handijitcom/data";
import type { FieldIssue, Row } from "@handijitcom/data";
import type { SqlValue } from "@handijitcom/data/sqlite";

import {
  codeKey,
  CREDENTIAL_KINDS,
  fillText,
  generateQrCode,
  INACTIVE_REASONS,
  LIMITS,
} from "@handijitcom/domain-entry-control";
import type {
  Credential,
  CredentialId,
  CredentialInput,
  CredentialListInput,
  CredentialReplaceInput,
  InactiveReason,
  RecordRef,
} from "@handijitcom/domain-entry-control";

import { isRecordRef, refColumns } from "./context";
import type { Internals } from "./context";

/** The credentials part of the service. */
type CredentialsPart = {
  /**
   * Adds (`id: null`) or changes a credential. A card and a terminal user have their number; a QR
   * code's text is always generated. A code belongs to one active credential at a time; the kind never changes.
   */
  readonly save: (input: CredentialInput) => Credential;
  /**
   * Gives a new credential in place of a lost or damaged one, in one transaction: the old one is
   * switched off with the reason (from then on the gate refuses it, and a copy of its QR code), the
   * new one belongs to the same person and unit.
   */
  readonly replace: (
    id: CredentialId,
    input: CredentialReplaceInput
  ) => { readonly credential: Credential; readonly replaced: Credential };
  /** A live credential, or null. */
  readonly get: (id: CredentialId) => Credential | null;
  /** The live credential with a code: the active one, else the one switched off last; or null. */
  readonly byCode: (code: string) => Credential | null;
  /** Live credentials by kind, person, unit, activity or words of the code and label. */
  readonly list: (filter?: CredentialListInput) => Credential[];
  /** Soft delete; its passes keep pointing at it. */
  readonly remove: (id: CredentialId, version: number) => void;
  /** Brings a removed credential back, unless it is active and another active one holds its code. */
  readonly restore: (id: CredentialId, version: number) => Credential;
};

const createCredentials = (x: Internals): CredentialsPart => {
  const t = x.texts.credentials;

  /** Whether another live, active credential holds a key. */
  const isTaken = (key: string, except: string | null): boolean =>
    x.get(
      "SELECT 1 FROM entrycontrol_credential WHERE code_key = ? AND active = 1 AND deleted_at IS NULL AND id IS NOT ?",
      key,
      except
    ) !== undefined;

  /** A card's or a terminal user's number checked: its trimmed form, or an issue. */
  const numberOf = (
    kind: unknown,
    raw: unknown
  ): { code: string } | { issue: string } => {
    const code = typeof raw === "string" ? raw.trim() : "";
    if (code === "")
      return {
        issue: kind === "terminal_user" ? t.userNoRequired : t.codeRequired,
      };
    if (code.length > LIMITS.code)
      return { issue: fillText(t.codeTooLong, { max: LIMITS.code }) };
    return { code };
  };

  const live = (id: unknown): Row =>
    (typeof id === "string" ? x.stores.credential.get(id) : undefined) ??
    x.fail("NOT_FOUND", t.notFound, "id");

  const save = (input: CredentialInput): Credential => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("credentials.save: the input must be an object");
    return x.data.transaction(() => {
      const existing = input.id === null ? undefined : live(input.id);
      const version = existing === undefined ? 0 : x.versionOf(input.version);
      const issues: FieldIssue[] = [];
      const issue = (field: string, message: string): void => {
        issues.push({ field, message });
      };
      const kind = input.kind;
      if (!CREDENTIAL_KINDS.includes(kind))
        return x.fail("INVALID", t.kindInvalid, "kind");
      if (existing !== undefined && existing.kind !== kind)
        issue("kind", t.kindLocked);
      let code = existing?.code as string | undefined;
      if (kind === "qr") {
        if (
          input.code !== undefined &&
          (code === undefined || codeKey(String(input.code)) !== codeKey(code))
        )
          issue("code", t.qrGenerated);
        code ??= generateQrCode();
      } else if (code === undefined || input.code !== undefined) {
        const checked = numberOf(kind, input.code);
        if ("issue" in checked) issue("code", checked.issue);
        else code = checked.code;
      }
      const active =
        input.active ?? (existing === undefined || existing.active === 1);
      if (typeof active !== "boolean") issue("active", t.activeInvalid);
      const inactiveReason =
        input.inactiveReason === undefined
          ? ((existing?.inactive_reason as InactiveReason | null | undefined) ??
            null)
          : input.inactiveReason;
      if (inactiveReason !== null && !INACTIVE_REASONS.includes(inactiveReason))
        issue("inactiveReason", t.reasonInvalid);
      if (
        code !== undefined &&
        active &&
        isTaken(codeKey(code), (existing?.id as string | undefined) ?? null)
      )
        issue("code", t.codeTaken);
      const pick = (
        field: "contact" | "object"
      ): RecordRef | null | undefined => {
        const value = input[field];
        if (value === undefined)
          return existing === undefined ? null : undefined;
        if (value !== null && !isRecordRef(value)) {
          issue(field, x.texts.common.refInvalid);
          return undefined;
        }
        return value;
      };
      const contact = pick("contact");
      const object = pick("object");
      const label = input.label === undefined ? undefined : input.label;
      if (
        label !== undefined &&
        (typeof label !== "string" || label.trim().length > LIMITS.label)
      )
        issue("label", fillText(t.labelTooLong, { max: LIMITS.label }));
      x.refuseAll(issues, t.saveFailed);
      const values: Record<string, unknown> = {
        kind,
        code: code as string,
        code_key: codeKey(code as string),
        active: active ? 1 : 0,
        inactive_reason: active ? null : inactiveReason,
        ...(contact === undefined ? {} : refColumns("contact", contact)),
        ...(object === undefined ? {} : refColumns("object", object)),
        ...(label === undefined ? {} : { label: label.trim() }),
      };
      return x.toCredential(
        existing === undefined
          ? x.stores.credential.insert({ label: "", ...values })
          : x.stores.credential.update(existing.id as string, version, values)
      );
    });
  };

  const get = (id: CredentialId): Credential | null => {
    const row =
      typeof id === "string" ? x.stores.credential.get(id) : undefined;
    return row === undefined ? null : x.toCredential(row);
  };

  const byCode = (code: string): Credential | null =>
    typeof code === "string" ? x.credentialByCode(code) : null;

  const replace = (
    id: CredentialId,
    input: CredentialReplaceInput
  ): { credential: Credential; replaced: Credential } => {
    if (typeof input !== "object" || input === null)
      throw new TypeError("credentials.replace: the input must be an object");
    return x.data.transaction(() => {
      const old = live(id);
      const version = x.versionOf(input.version);
      const issues: FieldIssue[] = [];
      if (!INACTIVE_REASONS.includes(input.reason))
        issues.push({ field: "reason", message: t.reasonInvalid });
      let code = "";
      if (old.kind === "qr") {
        if (input.code !== undefined)
          issues.push({ field: "code", message: t.qrGenerated });
        code = generateQrCode();
      } else {
        const checked = numberOf(old.kind, input.code);
        if ("issue" in checked)
          issues.push({ field: "code", message: checked.issue });
        else {
          code = checked.code;
          if (codeKey(code) === old.code_key)
            issues.push({ field: "code", message: t.sameCode });
          else if (isTaken(codeKey(code), null))
            issues.push({ field: "code", message: t.codeTaken });
        }
      }
      x.refuseAll(issues, t.saveFailed);
      const replaced = x.stores.credential.update(id, version, {
        active: 0,
        inactive_reason: input.reason,
      });
      return {
        credential: x.toCredential(
          x.stores.credential.insert({
            kind: old.kind,
            code,
            code_key: codeKey(code),
            contact_type: old.contact_type,
            contact_id: old.contact_id,
            object_type: old.object_type,
            object_id: old.object_id,
            label: old.label,
            active: 1,
            inactive_reason: null,
          })
        ),
        replaced: x.toCredential(replaced),
      };
    });
  };

  const list = (filter: CredentialListInput = {}): Credential[] => {
    const where: string[] = [];
    const params: SqlValue[] = [];
    if (filter.kind !== undefined) {
      where.push("kind = ?");
      params.push(filter.kind);
    }
    for (const role of ["contact", "object"] as const)
      if (filter[role] !== undefined) {
        const { type, id } = x.refFor(filter[role], role);
        where.push(`${role}_type = ? AND ${role}_id = ?`);
        params.push(type, id);
      }
    if (filter.active !== undefined) {
      where.push("active = ?");
      params.push(filter.active ? 1 : 0);
    }
    for (const word of searchWords(filter.query ?? "", 8)) {
      where.push("(' ' || search) LIKE ?");
      params.push(`% ${word}%`);
    }
    const limit = x.limitOf(filter.limit, LIMITS.list, LIMITS.listDefault);
    return x.stores.credential
      .list({
        ...(where.length === 0 ? {} : { where: where.join(" AND "), params }),
        orderBy: "kind, code_key, id",
        limit,
      })
      .map(x.toCredential);
  };

  const remove = (id: CredentialId, version: number): void => {
    x.data.transaction(() => {
      live(id);
      x.stores.credential.remove(id, x.versionOf(version));
    });
  };

  const restore = (id: CredentialId, version: number): Credential =>
    x.data.transaction(() => {
      const row =
        typeof id === "string"
          ? x.stores.credential.get(id, { deleted: true })
          : undefined;
      if (row === undefined) return x.fail("NOT_FOUND", t.notFound, "id");
      if (row.active === 1 && isTaken(row.code_key as string, row.id as string))
        x.fail("CONFLICT", t.codeTaken, "code");
      return x.toCredential(
        x.stores.credential.restore(id, x.versionOf(version))
      );
    });

  return { save, replace, get, byCode, list, remove, restore };
};

export { createCredentials };
export type { CredentialsPart };
