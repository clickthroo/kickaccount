// Reconciling the Stripe balance: what moved in and out over a period,
// the balance at each end, whether that agrees with the balance Stripe
// reports, and what each payout to the bank was made of.
//
// Pure functions only. Inputs are synced balance transactions, payouts and
// balance snapshots. Money is pence; only GBP is reconciled (Kickio's Stripe
// balance is in pounds).

export type ReconTxn = {
  id: string;
  type: string;
  reporting_category: string;
  amount_pence: number | string;
  fee_pence: number | string;
  net_pence: number | string;
  currency: string;
  created_at: Date;
  source_id?: string | null;
  payout_id?: string | null;
};

export type MovementLine =
  | "payments"
  | "refunds"
  | "disputes"
  | "processing_fees"
  | "stripe_fees"
  | "seller_transfers"
  | "reserves"
  | "payouts"
  | "other";

export const MOVEMENT_LABELS: Record<MovementLine, string> = {
  payments: "Payments received",
  refunds: "Refunds to buyers",
  disputes: "Disputes & chargebacks",
  processing_fees: "Card processing fees",
  stripe_fees: "Stripe account fees",
  seller_transfers: "Transfers to marketplace sellers",
  reserves: "Held back by Stripe for sellers",
  payouts: "Paid out to the bank",
  other: "Other adjustments",
};

export const MOVEMENT_ORDER: MovementLine[] = [
  "payments",
  "refunds",
  "disputes",
  "processing_fees",
  "stripe_fees",
  "seller_transfers",
  "reserves",
  "other",
  "payouts",
];

function n(v: number | string | null | undefined): number {
  if (v === null || v === undefined || v === "") return 0;
  const x = typeof v === "number" ? v : Number(v);
  return Number.isFinite(x) ? x : 0;
}

// Stripe's reporting categories, grouped the way the books need them.
export function lineFor(reportingCategory: string): Exclude<MovementLine, "processing_fees"> {
  switch (reportingCategory) {
    case "charge":
    case "payment":
      return "payments";
    case "refund":
    case "refund_failure":
    case "payment_refund":
      return "refunds";
    case "dispute":
    case "dispute_reversal":
      return "disputes";
    case "fee":
      return "stripe_fees";
    case "transfer":
    case "transfer_reversal":
      return "seller_transfers";
    case "connect_reserved_funds":
    case "risk_reserved_funds":
      return "reserves";
    case "payout":
    case "payout_reversal":
      return "payouts";
    default:
      return "other";
  }
}

export type Movements = {
  lines: Record<MovementLine, number>;
  netPence: number;
  count: number;
  /** Transactions in another currency, left out. */
  otherCurrency: number;
};

// Each transaction's amount goes to its line; the fee Stripe took on it goes
// to processing fees. The lines add up to the change in the balance.
export function movements(txns: ReconTxn[]): Movements {
  const lines = Object.fromEntries(MOVEMENT_ORDER.map((l) => [l, 0])) as Record<MovementLine, number>;
  let netPence = 0;
  let count = 0;
  let otherCurrency = 0;
  for (const t of txns) {
    if (t.currency.toUpperCase() !== "GBP") {
      otherCurrency += 1;
      continue;
    }
    lines[lineFor(t.reporting_category)] += n(t.amount_pence);
    lines.processing_fees -= n(t.fee_pence);
    netPence += n(t.net_pence);
    count += 1;
  }
  return { lines, netPence, count, otherCurrency };
}

export type Snapshot = { takenAt: Date; totalPence: number };

// The balance just before `at`, worked back (or forward) from a snapshot.
// A snapshot holds every transaction created before it was taken.
export function balanceBefore(at: Date, anchor: Snapshot, txns: ReconTxn[]): number {
  let b = anchor.totalPence;
  for (const t of txns) {
    if (t.currency.toUpperCase() !== "GBP") continue;
    const c = t.created_at.getTime();
    if (c >= at.getTime() && c < anchor.takenAt.getTime()) b -= n(t.net_pence);
    else if (c >= anchor.takenAt.getTime() && c < at.getTime()) b += n(t.net_pence);
  }
  return b;
}

export type SnapshotCheck =
  | { kind: "none" }
  | { kind: "single"; at: Date }
  | { kind: "checked"; from: Date; to: Date; expectedPence: number; actualPence: number; differencePence: number };

// Does the synced history explain how the balance moved between the first
// and latest snapshots? A difference means transactions are missing.
export function checkSnapshots(snapshots: Snapshot[], txns: ReconTxn[]): SnapshotCheck {
  if (snapshots.length === 0) return { kind: "none" };
  const sorted = [...snapshots].sort((a, b) => a.takenAt.getTime() - b.takenAt.getTime());
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  if (sorted.length === 1) return { kind: "single", at: first.takenAt };
  const expectedPence = balanceBefore(last.takenAt, first, txns);
  return {
    kind: "checked",
    from: first.takenAt,
    to: last.takenAt,
    expectedPence,
    actualPence: last.totalPence,
    differencePence: last.totalPence - expectedPence,
  };
}

export type PayoutRow = {
  id: string;
  amount_pence: number | string;
  currency: string;
  status: string;
  automatic: boolean;
  arrival_date: string;
  created_at: Date;
  balance_transaction_id: string | null;
  contents_count: number | null;
  contents_missing: number | null;
};

export type PayoutContents = {
  movements: Movements;
  /** What the contents add up to, as a positive amount paid out. */
  contentsPence: number;
  /** Payout amount less contents: 0 when every transaction is accounted for. */
  differencePence: number;
};

// A payout carries the net of the transactions listed in it (less the
// payout's own transaction).
export function payoutContents(p: PayoutRow, txns: ReconTxn[]): PayoutContents {
  const inside = txns.filter((t) => t.id !== p.balance_transaction_id && lineFor(t.reporting_category) !== "payouts");
  const m = movements(inside);
  return { movements: m, contentsPence: m.netPence, differencePence: n(p.amount_pence) - m.netPence };
}

export type XeroLine = { date: string; amountPence: number; payee: string; description: string; reference: string };

const TYPE_LABELS: Record<string, string> = {
  payments: "Card payment",
  refunds: "Refund",
  disputes: "Dispute",
  stripe_fees: "Stripe fee",
  seller_transfers: "Seller transfer",
  reserves: "Stripe reserve",
  payouts: "Payout to bank",
  other: "Adjustment",
};

function ukDate(d: Date): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London" }).format(d);
}

// Lines for a Xero bank statement import of a "Stripe" clearing account:
// each transaction at its gross amount, and the fee Stripe took on it as a
// separate line, so payments, fees and payouts can be coded separately.
export function xeroLines(txns: ReconTxn[]): XeroLine[] {
  const out: XeroLine[] = [];
  const sorted = [...txns]
    .filter((t) => t.currency.toUpperCase() === "GBP")
    .sort((a, b) => a.created_at.getTime() - b.created_at.getTime() || a.id.localeCompare(b.id));
  for (const t of sorted) {
    const date = ukDate(t.created_at);
    const line = lineFor(t.reporting_category);
    out.push({
      date,
      amountPence: n(t.amount_pence),
      payee: "Stripe",
      description: TYPE_LABELS[line] ?? t.type,
      reference: t.source_id ?? t.id,
    });
    if (n(t.fee_pence) !== 0) {
      out.push({ date, amountPence: -n(t.fee_pence), payee: "Stripe", description: "Stripe processing fee", reference: t.id });
    }
  }
  return out;
}
