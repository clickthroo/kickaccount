import { describe, expect, it } from "vitest";
import {
  balanceBefore,
  checkSnapshots,
  lineFor,
  movements,
  payoutContents,
  type PayoutRow,
  type ReconTxn,
  xeroLines,
} from "./stripe-recon";

let seq = 0;
function txn(category: string, amount: number, fee: number, at: string, over: Partial<ReconTxn> = {}): ReconTxn {
  seq += 1;
  return {
    id: `txn_${seq}`,
    type: category,
    reporting_category: category,
    amount_pence: String(amount),
    fee_pence: String(fee),
    net_pence: String(amount - fee),
    currency: "GBP",
    created_at: new Date(at),
    source_id: `src_${seq}`,
    payout_id: null,
    ...over,
  };
}

const history = [
  txn("charge", 5000, 95, "2026-11-01T10:00:00Z"),
  txn("charge", 3000, 70, "2026-11-15T10:00:00Z"),
  txn("refund", -3000, 0, "2026-11-16T10:00:00Z"),
  txn("transfer", -2000, 0, "2026-11-20T10:00:00Z"),
  txn("fee", -1441, 0, "2026-12-01T10:00:00Z", { type: "stripe_fee" }),
  txn("charge", 1000, 50, "2026-12-03T10:00:00Z", { currency: "EUR" }),
];

describe("lineFor", () => {
  it("groups Stripe's reporting categories", () => {
    expect(lineFor("charge")).toBe("payments");
    expect(lineFor("transfer_reversal")).toBe("seller_transfers");
    expect(lineFor("connect_reserved_funds")).toBe("reserves");
    expect(lineFor("dispute")).toBe("disputes");
    expect(lineFor("payout")).toBe("payouts");
    expect(lineFor("something_new")).toBe("other");
  });
});

describe("movements", () => {
  it("splits amounts by line and fees out separately, adding to the net change", () => {
    const m = movements(history);
    expect(m.lines.payments).toBe(8000);
    expect(m.lines.processing_fees).toBe(-165);
    expect(m.lines.refunds).toBe(-3000);
    expect(m.lines.seller_transfers).toBe(-2000);
    expect(m.lines.stripe_fees).toBe(-1441);
    expect(m.otherCurrency).toBe(1);
    const sum = Object.values(m.lines).reduce((a, b) => a + b, 0);
    expect(sum).toBe(m.netPence);
    expect(m.netPence).toBe(8000 - 165 - 3000 - 2000 - 1441);
  });
});

describe("balanceBefore", () => {
  const anchor = { takenAt: new Date("2026-12-08T03:00:00Z"), totalPence: 1394 };
  it("works back from a later snapshot", () => {
    expect(balanceBefore(new Date("2026-11-01T00:00:00Z"), anchor, history)).toBe(0);
    expect(balanceBefore(new Date("2026-11-16T00:00:00Z"), anchor, history)).toBe(4905 + 2930);
  });
  it("works forward from an earlier snapshot", () => {
    const early = { takenAt: new Date("2026-11-10T00:00:00Z"), totalPence: 4905 };
    expect(balanceBefore(new Date("2026-12-08T03:00:00Z"), early, history)).toBe(1394);
  });
});

describe("checkSnapshots", () => {
  it("needs two readings", () => {
    expect(checkSnapshots([], history).kind).toBe("none");
    expect(checkSnapshots([{ takenAt: new Date(), totalPence: 0 }], history).kind).toBe("single");
  });
  it("finds no difference when the history explains the change", () => {
    const c = checkSnapshots(
      [
        { takenAt: new Date("2026-12-08T03:00:00Z"), totalPence: 1394 },
        { takenAt: new Date("2026-11-10T00:00:00Z"), totalPence: 4905 },
      ],
      history,
    );
    expect(c).toMatchObject({ kind: "checked", differencePence: 0 });
  });
  it("reports a gap when transactions are missing", () => {
    const c = checkSnapshots(
      [
        { takenAt: new Date("2026-11-10T00:00:00Z"), totalPence: 4905 },
        { takenAt: new Date("2026-12-08T03:00:00Z"), totalPence: 1000 },
      ],
      history,
    );
    expect(c).toMatchObject({ kind: "checked", expectedPence: 1394, differencePence: -394 });
  });
});

describe("payoutContents", () => {
  const payout: PayoutRow = {
    id: "po_1",
    amount_pence: "4835",
    currency: "GBP",
    status: "paid",
    automatic: true,
    arrival_date: "2026-11-20",
    created_at: new Date("2026-11-18T00:00:00Z"),
    balance_transaction_id: "txn_po",
    contents_count: 3,
    contents_missing: 0,
  };
  const inside = [
    txn("charge", 5000, 95, "2026-11-01T10:00:00Z"),
    txn("refund", -70, 0, "2026-11-02T10:00:00Z"),
    txn("payout", -4835, 0, "2026-11-18T00:00:00Z", { id: "txn_po" }),
  ];
  it("adds up to the payout", () => {
    const c = payoutContents(payout, inside);
    expect(c.contentsPence).toBe(4835);
    expect(c.differencePence).toBe(0);
  });
  it("shows what's unexplained", () => {
    expect(payoutContents(payout, inside.slice(1)).differencePence).toBe(4905);
  });
});

describe("xeroLines", () => {
  it("gives each transaction at gross and its fee as a separate line, in date order, GBP only", () => {
    const lines = xeroLines(history);
    expect(lines.map((l) => [l.date, l.amountPence, l.description])).toEqual([
      ["01/11/2026", 5000, "Card payment"],
      ["01/11/2026", -95, "Stripe processing fee"],
      ["15/11/2026", 3000, "Card payment"],
      ["15/11/2026", -70, "Stripe processing fee"],
      ["16/11/2026", -3000, "Refund"],
      ["20/11/2026", -2000, "Seller transfer"],
      ["01/12/2026", -1441, "Stripe fee"],
    ]);
    expect(lines.reduce((a, l) => a + l.amountPence, 0)).toBe(movements(history).netPence);
  });
});
