"use client";

import { CloseIcon } from "@/components/Icons";
import type { BusinessInfoSettings } from "@/lib/settings";

export interface CashBillRecord {
  id: string;
  billMonthKey?: string;
  billSequence: number;
  billNo: string;
  billDate: string;
  customerId: string;
  customerName: string;
  cell: string;
  seal: string;
  paymentType: "Cash" | "Credit" | "Delivery";
  delivered?: boolean;
  noOfItems: number;
  totalWeight: number;
  cardOrPaper: string;
  noOfLogos: number;
  cardPaperType: "Card" | "Paper";
  pcsRate: number;
  cardPaperRate: number;
  boxNo: string;
  logoEnabled: boolean;
  logoLabel?: string;
  testingEnabled?: boolean;
  logoRate: number;
  totalHallmarkAmount: number;
  totalPhotoAmount: number;
  totalLogoAmount: number;
  grossAmount: number;
  discount: number;
  finalAmount: number;
  cashAmount: number;
  upiAmount: number;
  narration: string;
  inWords: string;
  createdAtMs: number;
}

interface CashBillPrintModalProps {
  bill: CashBillRecord | null;
  businessInfo: BusinessInfoSettings;
  onClose: () => void;
}

function formatMoney(n: number): string {
  return new Intl.NumberFormat("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n);
}

function formatDateReadable(isoDate: string): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  }).format(dt);
}

export function CashBillPrintModal({
  bill,
  businessInfo,
  onClose,
}: CashBillPrintModalProps) {
  if (!bill) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/40 backdrop-blur-[1px] print:static print:inset-auto print:block print:bg-white print:backdrop-blur-none">
      {/* Screen-only Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#e6e8eb] bg-white px-4 print:hidden">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="font-medium text-[#171717]">
            A4 Print Preview · {bill.billNo}
          </span>
          <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
            {bill.paymentType}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a]"
          >
            Print A4
          </button>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-md border border-[#d4d4d8] bg-white px-3 text-[12.5px] font-normal text-[#27272a] hover:bg-[#f4f4f5]"
          >
            <CloseIcon className="h-3.5 w-3.5" />
            <span>Close</span>
          </button>
        </div>
      </div>

      {/* Scrollable A4 Sheet */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0">
        <div className="mx-auto w-full max-w-[210mm] rounded-lg border border-[#d4d4d8] bg-white p-6 text-[#171717] shadow-lg print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
          {/* Header */}
          <div className="flex flex-col justify-between gap-3 border-b border-[#171717] pb-3 sm:flex-row print:flex-row">
            <div>
              <h2 className="text-[20px] font-medium tracking-[-0.01em] text-[#171717]">
                {businessInfo.companyName || "SS Halmark"}
              </h2>
              {businessInfo.tagline && (
                <p className="text-[11.5px] font-normal text-[#52525b]">
                  {businessInfo.tagline}
                </p>
              )}
              {(businessInfo.address ||
                businessInfo.place ||
                businessInfo.state) && (
                <p className="mt-1 text-[11px] font-normal text-[#3f3f46]">
                  {[
                    businessInfo.address,
                    businessInfo.place,
                    businessInfo.state,
                  ]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              )}
              {businessInfo.phone && (
                <p className="mt-0.5 text-[11px] text-[#3f3f46]">
                  Phone: {businessInfo.phone}
                </p>
              )}
            </div>

            <div className="flex flex-col items-start justify-between sm:items-end print:items-end">
              <div className="flex items-center gap-1.5">
                {bill.testingEnabled && (
                  <span className="rounded border border-[#171717] bg-[#f4f4f5] px-2 py-0.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#171717]">
                    Testing
                  </span>
                )}
                <span className="rounded border border-[#171717] px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#171717]">
                  Cash Bill
                </span>
              </div>
              <div className="mt-2 text-left text-[11.5px] sm:text-right print:text-right">
                <div>
                  <span className="text-[#52525b]">Bill No: </span>
                  <span className="font-medium text-[#171717]">
                    {bill.billNo}
                  </span>
                </div>
                <div>
                  <span className="text-[#52525b]">Date: </span>
                  <span className="font-medium text-[#171717]">
                    {formatDateReadable(bill.billDate)}
                  </span>
                </div>
                <div>
                  <span className="text-[#52525b]">Payment Type: </span>
                  <span className="font-medium text-[#171717]">
                    {bill.paymentType}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Customer & Item Summary */}
          <div className="mt-3 grid grid-cols-1 gap-3 border-b border-[#e4e4e7] pb-3 sm:grid-cols-2 print:grid-cols-2">
            <div className="text-[11.5px]">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                Customer Details
              </div>
              <div className="mt-0.5 text-[13.5px] font-medium text-[#171717]">
                {bill.customerName || "—"}
              </div>
              <div className="mt-1 space-y-0.5 text-[#3f3f46]">
                <div>
                  <span className="text-[#6b7280]">Cell: </span>
                  {bill.cell || "—"}
                </div>
                <div>
                  <span className="text-[#6b7280]">SEAL: </span>
                  {bill.seal || "—"}
                </div>
              </div>
            </div>

            <div className="rounded border border-[#e4e4e7] bg-[#fafafa] p-2.5 text-[11px] print:bg-white">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                Item Summary
              </div>
              <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1 text-[#3f3f46]">
                <div>
                  <span className="text-[#6b7280]">No of Items: </span>
                  <span className="font-medium text-[#171717]">
                    {bill.noOfItems}
                  </span>
                </div>
                <div>
                  <span className="text-[#6b7280]">Total Weight: </span>
                  <span className="font-medium text-[#171717]">
                    {bill.totalWeight.toFixed(3)} g
                  </span>
                </div>
                <div>
                  <span className="text-[#6b7280]">{bill.cardPaperType}: </span>
                  <span className="font-medium text-[#171717]">
                    {bill.cardOrPaper || "—"}
                  </span>
                </div>
                <div>
                  <span className="text-[#6b7280]">Box No: </span>
                  <span className="font-medium text-[#171717]">
                    {bill.boxNo || "—"}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Charges Breakdown Table */}
          <div className="mt-3">
            <table className="w-full border-collapse border border-[#d4d4d8] text-left text-[11.5px]">
              <thead>
                <tr className="bg-[#f4f4f5] text-[#171717]">
                  <th className="w-12 border border-[#d4d4d8] px-2.5 py-1.5 text-center font-medium">
                    S.No
                  </th>
                  <th className="border border-[#d4d4d8] px-2.5 py-1.5 font-medium">
                    Particular
                  </th>
                  <th className="border border-[#d4d4d8] px-2.5 py-1.5 text-right font-medium">
                    Qty / Count
                  </th>
                  <th className="border border-[#d4d4d8] px-2.5 py-1.5 text-right font-medium">
                    Rate
                  </th>
                  <th className="border border-[#d4d4d8] px-2.5 py-1.5 text-right font-medium">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-center">
                    1
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 font-medium">
                    Hallmark Charges
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {bill.noOfItems}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {formatMoney(bill.pcsRate)}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right font-medium">
                    {formatMoney(bill.totalHallmarkAmount)}
                  </td>
                </tr>
                <tr>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-center">
                    2
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 font-medium">
                    {bill.cardPaperType} / Photo Charges
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {bill.cardOrPaper || "0"}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {formatMoney(bill.cardPaperRate)}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right font-medium">
                    {formatMoney(bill.totalPhotoAmount)}
                  </td>
                </tr>
                <tr>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-center">
                    3
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 font-medium">
                    Logo Charges {bill.logoEnabled ? "" : "(Not Applied)"}
                    {bill.logoLabel ? ` — ${bill.logoLabel}` : ""}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {bill.noOfLogos}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {formatMoney(bill.logoRate)}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right font-medium">
                    {formatMoney(bill.totalLogoAmount)}
                  </td>
                </tr>
              </tbody>
            </table>
          </div>

          {/* Bottom Totals & Payment Info */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
            <div className="space-y-3 text-[11px]">
              <div className="rounded border border-[#e4e4e7] p-2.5">
                <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                  Amount in Words
                </div>
                <div className="mt-0.5 font-medium text-[#171717]">
                  {bill.inWords}
                </div>
                {bill.narration && (
                  <div className="mt-1.5 border-t border-[#f0f1f3] pt-1.5 text-[#3f3f46]">
                    <span className="text-[#6b7280]">Narration: </span>
                    {bill.narration}
                  </div>
                )}
              </div>

              <div className="rounded border border-[#e4e4e7] p-2.5">
                <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                  Payment Breakdown
                </div>
                <div className="mt-1 grid grid-cols-2 gap-2 text-[#3f3f46]">
                  <div>
                    <span className="text-[#6b7280]">Cash Paid: </span>
                    <span className="font-medium text-[#171717]">
                      ₹ {formatMoney(bill.cashAmount)}
                    </span>
                  </div>
                  <div>
                    <span className="text-[#6b7280]">UPI Paid: </span>
                    <span className="font-medium text-[#171717]">
                      ₹ {formatMoney(bill.upiAmount)}
                    </span>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col justify-between gap-3">
              <div className="rounded border border-[#d4d4d8] p-3 text-[11.5px]">
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[#52525b]">Gross Amount</span>
                    <span className="font-medium">
                      {formatMoney(bill.grossAmount)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#52525b]">Discount</span>
                    <span>- {formatMoney(bill.discount)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#171717] pt-2 text-[13.5px] font-medium text-[#171717]">
                    <span>Final Amount</span>
                    <span>₹ {formatMoney(bill.finalAmount)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-end justify-between border-t border-[#e4e4e7] pt-6 text-[11px] text-[#52525b]">
                <span>Customer Signature</span>
                <div className="text-right">
                  <div className="font-medium text-[#171717]">
                    For {businessInfo.companyName || "SS Halmark"}
                  </div>
                  <div className="mt-4">Authorised Signatory</div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
