import { formatMoney } from "@handijitcom/tr";
import type { MoneyCurrency } from "@handijitcom/tr";

import type {
  ChainOutcome,
  DebtPort,
  DecisionStep,
  Direction,
  EntitlementPort,
  GateWarning,
  HolderFacts,
  ScanFacts,
  StepRefusal,
  StepVerdict,
} from "../types/model";
import { DIRECTIONS, LIMITS, REASONS, STEP_ORDER } from "./constants";
import { ENTRY_CONTROL_TEXTS, fillText } from "./texts";
import type { EntryControlTexts } from "./texts";

const STEP_CODE = /^[a-z][a-z0-9_]{0,31}$/;

/**
 * The engine's and a sector's steps checked and put in order (order number, then code). A step
 * that breaks the rules is the program's mistake (`TypeError`): a code that is not lower-case
 * letters, digits and underscores or that two steps share (the package's own of `STEP_ORDER`
 * included), an order that is not a whole number strictly between 100 and 900, directions that
 * are empty or not `in` and `out`, a check that is not a function.
 */
const checkSteps = (steps: readonly DecisionStep[]): DecisionStep[] => {
  if (!Array.isArray(steps))
    throw new TypeError("checkSteps: the steps must be an array");
  const seen = new Set<string>(Object.keys(STEP_ORDER));
  for (const step of steps as readonly (DecisionStep | null)[]) {
    if (typeof step !== "object" || step === null)
      throw new TypeError("checkSteps: a step must be an object");
    const where = `checkSteps: step ${JSON.stringify(step.code)}`;
    if (typeof step.code !== "string" || !STEP_CODE.test(step.code))
      throw new TypeError(
        `${where}: its code must be lower-case letters, digits and underscores`
      );
    if (seen.has(step.code)) throw new TypeError(`${where}: its code is taken`);
    seen.add(step.code);
    if (
      !Number.isInteger(step.order) ||
      step.order <= STEP_ORDER.credential ||
      step.order >= STEP_ORDER.repeat
    )
      throw new TypeError(
        `${where}: its order must be a whole number between ${STEP_ORDER.credential + 1} and ${STEP_ORDER.repeat - 1}`
      );
    if (
      step.directions !== undefined &&
      (!Array.isArray(step.directions) ||
        step.directions.length === 0 ||
        (step.directions as readonly unknown[]).some(
          (direction) => !DIRECTIONS.includes(direction as Direction)
        ))
    )
      throw new TypeError(`${where}: its directions must be "in" and/or "out"`);
    if (typeof step.check !== "function")
      throw new TypeError(`${where}: its check must be a function`);
  }
  return [...steps].sort(
    (a, b) => a.order - b.order || (a.code < b.code ? -1 : 1)
  );
};

/** A step's sentence as the pass keeps it. */
const sentence = (message: unknown): string =>
  typeof message === "string" ? message.slice(0, LIMITS.message) : "";

/** The package's first step: is the credential known, switched on, and someone's? */
const credentialRefusal = (
  facts: ScanFacts,
  { decisions }: EntryControlTexts
): StepRefusal | null => {
  if (facts.credential === null)
    return {
      reason: REASONS.unknownCredential,
      message: decisions.unknownCredential,
    };
  if (!facts.credential.active)
    return facts.credential.inactiveReason === "lost"
      ? { reason: REASONS.lostCredential, message: decisions.lostCredential }
      : {
          reason: REASONS.inactiveCredential,
          message: decisions.inactiveCredential,
        };
  if (facts.subject === null)
    return {
      reason: REASONS.unassignedCredential,
      message: decisions.unassignedCredential,
    };
  return null;
};

/** An amount as the screens write it: "1.250,50 TL", "5,00 EUR". */
const amountOf = (minor: number, currency: MoneyCurrency): string =>
  `${formatMoney(minor, { currency, symbol: false })} ${currency === "TRY" ? "TL" : currency}`;

/** What the gate says of the holder's debt, or null without one. */
const debtVerdict = (
  port: DebtPort,
  facts: HolderFacts,
  texts: EntryControlTexts
): GateWarning | null => {
  const debt = port.of(facts);
  if (debt === null) return null;
  if (!Number.isSafeInteger(debt.amount))
    throw new TypeError(
      "debt.of: the amount must be a whole number of the currency's minor unit"
    );
  if (debt.amount <= 0) return null;
  return {
    code: REASONS.debt,
    message: fillText(texts.decisions.debt, {
      amount: amountOf(debt.amount, debt.currency ?? "TRY"),
    }),
  };
};

/**
 * The package's last step: has the credential passed within `repeatSec` seconds? A pass exactly
 * `repeatSec` seconds later goes through; 0 switches the window off.
 */
const repeatVerdict = (
  facts: ScanFacts,
  repeatSec: number,
  texts: EntryControlTexts
): StepVerdict =>
  facts.lastPassAt !== null &&
  Date.parse(facts.at) - Date.parse(facts.lastPassAt) < repeatSec * 1000
    ? {
        reason: REASONS.repeat,
        message: fillText(texts.decisions.repeat, { sec: repeatSec }),
      }
    : null;

/** Options of `decide`. */
type DecideOptions = {
  /** The repeat window in seconds (0 … 3600); default 60. */
  readonly repeatSec?: number;
  /** The right to enter; without it the chain has no `entitlement` step. */
  readonly entitlement?: Pick<EntitlementPort, "check">;
  /** The holder's debt; without it the chain has no `debt` step. */
  readonly debt?: DebtPort;
  readonly texts?: EntryControlTexts;
};

/**
 * The decision chain: the `credential` check, then the given steps (checked with `checkSteps`)
 * and the two ports in order, then the `repeat` check, each only for the directions it names. The
 * first refusal is the decision's reason; a scan no step refuses is allowed. A warning stops
 * nothing: the outcome lists the ones given before the decision.
 */
const decide = (
  facts: ScanFacts,
  steps: readonly DecisionStep[] = [],
  options: DecideOptions = {}
): ChainOutcome => {
  const { entitlement, debt, texts = ENTRY_CONTROL_TEXTS } = options;
  const repeatSec = options.repeatSec ?? LIMITS.repeatSecDefault;
  if (
    !Number.isInteger(repeatSec) ||
    repeatSec < 0 ||
    repeatSec > LIMITS.repeatSecMax
  )
    throw new TypeError(
      `decide: repeatSec must be a whole number from 0 to ${LIMITS.repeatSecMax}`
    );
  const chain: DecisionStep[] = checkSteps(steps);
  if (entitlement !== undefined)
    chain.push({
      code: "entitlement",
      order: STEP_ORDER.entitlement,
      check: (holder) => entitlement.check(holder),
    });
  if (debt !== undefined)
    chain.push({
      code: "debt",
      order: STEP_ORDER.debt,
      check: (holder) => {
        const owed = debtVerdict(debt, holder, texts);
        if (owed === null) return null;
        const { code, message } = owed;
        const blocks =
          typeof debt.blocks === "function" ? debt.blocks() : debt.blocks;
        return blocks === true
          ? { reason: code, message }
          : { warning: code, message };
      },
    });
  chain.sort((a, b) => a.order - b.order);
  chain.push({
    code: "repeat",
    order: STEP_ORDER.repeat,
    directions: DIRECTIONS,
    check: (holder) => repeatVerdict(holder, repeatSec, texts),
  });

  const warnings: GateWarning[] = [];
  const deny = (step: string, refusal: StepRefusal): ChainOutcome => ({
    decision: "deny",
    step,
    reason: refusal.reason,
    message: sentence(refusal.message),
    warnings,
  });
  const unknown = credentialRefusal(facts, texts);
  if (unknown !== null) return deny("credential", unknown);
  const holder = facts as HolderFacts;
  for (const step of chain) {
    if (!(step.directions ?? ["in"]).includes(facts.direction)) continue;
    const verdict = step.check(holder) ?? null;
    if (verdict === null) continue;
    const code = "warning" in verdict ? verdict.warning : verdict.reason;
    if (typeof code !== "string" || code === "")
      throw new TypeError(
        `step ${JSON.stringify(step.code)} must answer null, { reason, message } or { warning, message }`
      );
    if ("reason" in verdict) return deny(step.code, verdict);
    warnings.push({ code, message: sentence(verdict.message) });
  }
  return {
    decision: "allow",
    step: null,
    reason: null,
    message: "",
    warnings,
  };
};

export { checkSteps, debtVerdict, decide };
export type { DecideOptions };
