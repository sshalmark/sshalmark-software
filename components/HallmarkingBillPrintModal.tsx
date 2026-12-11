"use client";

import { CloseIcon } from "@/components/Icons";
import type { AllBusinessSettings } from "@/lib/settings";

export interface HallmarkingBillItem {
  id: string;
  productId: string;
  productName: string;
  requestNo: string;
  recWeight: number;
  recPieces: number;
  rejectedPcs: number;
  rate: number;
  amount: number;
  hsnCode: string;
  c2: boolean;
}

export interface PrintableHallmarkingBill {
  billNo: string;
  billDate: string;
  partyName: string;
  partyCode: string;
  city: string;
  state: string;
  address: string;
  bisLicensee: string;
  mobileNo: string;
  gstin: string;
  stationType: "Local" | "Out Station";
  items: HallmarkingBillItem[];
  totalRecWeight: number;
  totalRecPieces: number;
  totalRejectedPcs: number;
  gstEnabled: boolean;
  cgstPercent: number;
  sgstPercent: number;
  igstPercent: number;
  amountBeforeTax: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  netAmount: number;
  inWords: string;
  narration: string;
  printOption: "with_ref_pcs" | "without_ref_pcs";
  printPdf: boolean;
}

interface HallmarkingBillPrintModalProps {
  bill: PrintableHallmarkingBill | null;
  settings: AllBusinessSettings;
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

export function HallmarkingBillPrintModal({
  bill,
  settings,
  onClose,
}: HallmarkingBillPrintModalProps) {
  if (!bill) return null;

  const showRejectedCol = bill.printOption === "with_ref_pcs";
  const { info, gst, bank } = settings;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/40 backdrop-blur-[1px] print:static print:inset-auto print:block print:bg-white print:backdrop-blur-none">
      {/* Screen-only Action Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#e6e8eb] bg-white px-4 print:hidden">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="font-medium text-[#171717]">
            A4 Print Preview · {bill.billNo}
          </span>
          <span className="rounded border border-[#bbf7d0] bg-[#ecfdf5] px-2 py-0.5 text-[11px] font-medium text-[#047857]">
            {bill.printOption === "with_ref_pcs"
              ? "With Ref Pcs"
              : "Without Ref Pcs"}
          </span>
          {bill.printPdf && (
            <span className="rounded border border-[#e4e4e7] bg-[#fafafa] px-2 py-0.5 text-[11px] text-[#52525b]">
              PDF Mode (choose &ldquo;Save as PDF&rdquo; in print dialog)
            </span>
          )}
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex h-8 cursor-pointer items-center rounded-md bg-[#18a957] px-4 text-[12.5px] font-medium text-white transition-colors hover:bg-[#14904a]"
          >
            {bill.printPdf ? "Print / Save PDF" : "Print A4"}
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

      {/* Scrollable A4 Sheet Wrapper */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0">
        <div className="mx-auto w-full max-w-[210mm] rounded-lg border border-[#d4d4d8] bg-white p-6 text-[#171717] shadow-lg print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
          {/* Top Business Header */}
          <div className="flex flex-col justify-between gap-3 border-b border-[#171717] pb-3 sm:flex-row print:flex-row">
            <div>
              <h2 className="text-[20px] font-medium tracking-[-0.01em] text-[#171717]">
                {info.companyName || "SS Halmark"}
              </h2>
              {info.tagline && (
                <p className="text-[11.5px] font-normal text-[#52525b]">
                  {info.tagline}
                </p>
              )}
              {(info.address || info.place || info.state) && (
                <p className="mt-1 text-[11px] font-normal text-[#3f3f46]">
                  {[info.address, info.place, info.state]
                    .filter(Boolean)
                    .join(", ")}
                </p>
              )}
              <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-[#3f3f46]">
                {info.phone && <span>Phone: {info.phone}</span>}
                {info.email && <span>Email: {info.email}</span>}
                {info.bisRecognitionNo && (
                  <span>BIS Reg: {info.bisRecognitionNo}</span>
                )}
              </div>
            </div>

            <div className="flex flex-col items-start justify-between sm:items-end print:items-end">
              <span className="rounded border border-[#171717] px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#171717]">
                {bill.gstEnabled ? "Tax Invoice" : "Hallmarking Bill"}
              </span>
              <div className="mt-2 text-left text-[11.5px] sm:text-right print:text-right">
                <div>
                  <span className="text-[#52525b]">GSTIN: </span>
                  <span className="font-medium text-[#171717]">
                    {gst.gstNumber || "—"}
                  </span>
                </div>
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
              </div>
            </div>
          </div>

          {/* Party & Invoice Meta Grid */}
          <div className="mt-3 grid grid-cols-1 gap-3 border-b border-[#e4e4e7] pb-3 sm:grid-cols-3 print:grid-cols-3">
            <div className="sm:col-span-2 print:col-span-2">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                Billed To (Customer / Party)
              </div>
              <div className="mt-0.5 text-[13.5px] font-medium text-[#171717]">
                {bill.partyName || "—"}
              </div>
              {bill.address && (
                <div className="mt-0.5 text-[11px] text-[#3f3f46]">
                  {bill.address}
                </div>
              )}
              <div className="mt-1 grid grid-cols-2 gap-x-4 gap-y-0.5 text-[11px] text-[#3f3f46]">
                <div>
                  <span className="text-[#6b7280]">City: </span>
                  {bill.city || "—"}
                </div>
                <div>
                  <span className="text-[#6b7280]">State: </span>
                  {bill.state || "—"}
                </div>
                <div>
                  <span className="text-[#6b7280]">Mobile: </span>
                  {bill.mobileNo || "—"}
                </div>
                <div>
                  <span className="text-[#6b7280]">BIS Licensee: </span>
                  {bill.bisLicensee || "—"}
                </div>
                <div>
                  <span className="text-[#6b7280]">GSTIN: </span>
                  {bill.gstin || "—"}
                </div>
                <div>
                  <span className="text-[#6b7280]">Code: </span>
                  {bill.partyCode || "—"}
                </div>
              </div>
            </div>

            <div className="rounded border border-[#e4e4e7] bg-[#fafafa] p-2.5 text-[11px] print:bg-white">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                Bill Summary
              </div>
              <div className="mt-1.5 space-y-1">
                <div className="flex justify-between">
                  <span className="text-[#6b7280]">Location</span>
                  <span className="font-medium text-[#171717]">
                    {bill.stationType}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6b7280]">Received Wt</span>
                  <span className="font-medium text-[#171717]">
                    {bill.totalRecWeight.toFixed(3)} g
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6b7280]">Received Pcs</span>
                  <span className="font-medium text-[#171717]">
                    {bill.totalRecPieces}
                  </span>
                </div>
                {showRejectedCol && (
                  <div className="flex justify-between">
                    <span className="text-[#6b7280]">Rejected Pcs</span>
                    <span className="font-medium text-[#171717]">
                      {bill.totalRejectedPcs}
                    </span>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Product Details Table */}
          <div className="mt-3">
            <table className="w-full border-collapse border border-[#d4d4d8] text-left text-[11px]">
              <thead>
                <tr className="bg-[#f4f4f5] text-[#171717]">
                  <th className="border border-[#d4d4d8] px-2 py-1.5 text-center font-medium">
                    S.No
                  </th>
                  <th className="border border-[#d4d4d8] px-2 py-1.5 font-medium">
                    Product Name
                  </th>
                  <th className="border border-[#d4d4d8] px-2 py-1.5 font-medium">
                    Request No
                  </th>
                  <th className="border border-[#d4d4d8] px-2 py-1.5 font-medium">
                    HSN Code
                  </th>
                  <th className="border border-[#d4d4d8] px-2 py-1.5 text-right font-medium">
                    Rec Wt (g)
                  </th>
                  <th className="border border-[#d4d4d8] px-2 py-1.5 text-right font-medium">
                    Rec Pcs
                  </th>
                  {showRejectedCol && (
                    <th className="border border-[#d4d4d8] px-2 py-1.5 text-right font-medium">
                      Rejected Pcs
                    </th>
                  )}
                  <th className="border border-[#d4d4d8] px-2 py-1.5 text-right font-medium">
                    Rate
                  </th>
                  <th className="border border-[#d4d4d8] px-2 py-1.5 text-right font-medium">
                    Amount
                  </th>
                </tr>
              </thead>
              <tbody>
                {bill.items.map((row, idx) => (
                  <tr key={row.id}>
                    <td className="border border-[#e4e4e7] px-2 py-1.5 text-center">
                      {idx + 1}
                    </td>
                    <td className="border border-[#e4e4e7] px-2 py-1.5 font-medium">
                      {row.productName}
                      {row.c2 ? " (C2)" : ""}
                    </td>
                    <td className="border border-[#e4e4e7] px-2 py-1.5">
                      {row.requestNo || "—"}
                    </td>
                    <td className="border border-[#e4e4e7] px-2 py-1.5">
                      {row.hsnCode || "—"}
                    </td>
                    <td className="border border-[#e4e4e7] px-2 py-1.5 text-right">
                      {row.recWeight.toFixed(3)}
                    </td>
                    <td className="border border-[#e4e4e7] px-2 py-1.5 text-right">
                      {row.recPieces}
                    </td>
                    {showRejectedCol && (
                      <td className="border border-[#e4e4e7] px-2 py-1.5 text-right">
                        {row.rejectedPcs}
                      </td>
                    )}
                    <td className="border border-[#e4e4e7] px-2 py-1.5 text-right">
                      {formatMoney(row.rate)}
                    </td>
                    <td className="border border-[#e4e4e7] px-2 py-1.5 text-right font-medium">
                      {formatMoney(row.amount)}
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="bg-[#fafafa] font-medium">
                  <td
                    colSpan={4}
                    className="border border-[#d4d4d8] px-2 py-1.5 text-right"
                  >
                    Total
                  </td>
                  <td className="border border-[#d4d4d8] px-2 py-1.5 text-right">
                    {bill.totalRecWeight.toFixed(3)}
                  </td>
                  <td className="border border-[#d4d4d8] px-2 py-1.5 text-right">
                    {bill.totalRecPieces}
                  </td>
                  {showRejectedCol && (
                    <td className="border border-[#d4d4d8] px-2 py-1.5 text-right">
                      {bill.totalRejectedPcs}
                    </td>
                  )}
                  <td className="border border-[#d4d4d8] px-2 py-1.5 text-right">
                    —
                  </td>
                  <td className="border border-[#d4d4d8] px-2 py-1.5 text-right">
                    {formatMoney(bill.amountBeforeTax)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Bank Details + Tax Totals */}
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 print:grid-cols-2">
            {/* Left: Words, Narration & Bank Details */}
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
                  Bank Details
                </div>
                <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[#3f3f46]">
                  <div>
                    <span className="text-[#6b7280]">Company: </span>
                    {bank.companyName || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">Place: </span>
                    {bank.place || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">Bank: </span>
                    {bank.bankName || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">Branch: </span>
                    {bank.branch || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">A/C No: </span>
                    {bank.bankAccount || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">IFSC: </span>
                    {bank.ifscCode || "—"}
                  </div>
                  <div className="col-span-2">
                    <span className="text-[#6b7280]">UPI No: </span>
                    {bank.upiNo || "—"}
                  </div>
                </div>
              </div>
            </div>

            {/* Right: Tax Breakdown & Signatory */}
            <div className="flex flex-col justify-between gap-3">
              <div className="rounded border border-[#d4d4d8] p-3 text-[11.5px]">
                <div className="space-y-1.5">
                  <div className="flex justify-between">
                    <span className="text-[#52525b]">Amount Before Tax</span>
                    <span className="font-medium">
                      {formatMoney(bill.amountBeforeTax)}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#52525b]">
                      CGST ({bill.cgstPercent}%)
                    </span>
                    <span>{formatMoney(bill.cgstAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#52525b]">
                      SGST ({bill.sgstPercent}%)
                    </span>
                    <span>{formatMoney(bill.sgstAmount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-[#52525b]">
                      IGST ({bill.igstPercent}%)
                    </span>
                    <span>{formatMoney(bill.igstAmount)}</span>
                  </div>
                  <div className="flex justify-between border-t border-[#171717] pt-2 text-[13.5px] font-medium text-[#171717]">
                    <span>Net Amount</span>
                    <span>₹ {formatMoney(bill.netAmount)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-end justify-between border-t border-[#e4e4e7] pt-6 text-[11px] text-[#52525b]">
                <span>Receiver&apos;s Signature</span>
                <div className="text-right">
                  <div className="font-medium text-[#171717]">
                    For {info.companyName || "SS Halmark"}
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
