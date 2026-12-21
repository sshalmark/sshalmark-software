"use client";

import Image from "next/image";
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
  partyStateCode?: string;
  businessStateCode?: string;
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
    useGrouping: false,
  }).format(n);
}

function formatDateReadable(isoDate: string): string {
  if (!isoDate) return "—";
  const parts = isoDate.split("-").map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate;
  const dt = new Date(parts[0], parts[1] - 1, parts[2]);
  const day = String(dt.getDate()).padStart(2, "0");
  const month = new Intl.DateTimeFormat("en-US", { month: "short" }).format(
    dt
  );
  const year = dt.getFullYear();
  return `${day}-${month}-${year}`;
}

export function InvoiceA5Sheet({
  bill,
  settings,
  copyLabel,
}: {
  bill: PrintableHallmarkingBill;
  settings: AllBusinessSettings;
  copyLabel: "ORIGINAL" | "DUPLICATE";
}) {
  const showRejectedCol = bill.printOption === "with_ref_pcs";
  const { info, gst, bank } = settings;
  const totalGstAmount =
    bill.cgstAmount + bill.sgstAmount + bill.igstAmount;
  const effectiveBusinessStateCode =
    bill.businessStateCode?.trim() || info.stateCode?.trim() || "";
  const effectivePartyStateCode = bill.partyStateCode?.trim() || "";
  const addressLine = [info.address, info.place].filter(Boolean).join(", ");
  const companyDisplayName = (
    info.companyName || "SS ASSAYING & HALLMARKING CENTRE"
  ).toUpperCase();

  return (
    <div className="mx-auto flex w-full max-w-[210mm] min-h-[136mm] flex-col justify-between rounded border border-[#171717] bg-white p-3.5 text-[#171717] shadow-md print:m-0 print:min-h-[136mm] print:max-w-none print:rounded-none print:border print:border-[#171717] print:p-2.5 print:shadow-none">
      <div>
        {/* Top Header: Top-Left Logo + GSTIN/State, Center Business Name, Top-Right Tax Invoice + Copy */}
        <div className="grid grid-cols-12 items-start gap-2 pb-1.5">
          {/* Top-Left Corner: Logo + GSTIN + State/Code */}
          <div className="col-span-4 flex items-start gap-2">
            {info.logoUrl ? (
              <div className="flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded border border-[#e4e4e7] bg-white p-0.5">
                <Image
                  src={info.logoUrl}
                  alt={`${companyDisplayName} logo`}
                  width={48}
                  height={48}
                  unoptimized
                  className="max-h-11 w-auto object-contain"
                />
              </div>
            ) : null}

            <div className="min-w-0 text-[9.5px] leading-tight">
              <div>
                <span className="font-medium">GSTIN:</span>{" "}
                <span>{gst.gstNumber || "—"}</span>
              </div>
              <div className="mt-1 flex flex-wrap gap-x-2.5">
                <span>
                  STATE : {(info.state || "—").toUpperCase()}
                </span>
                <span>CODE : {effectiveBusinessStateCode || "—"}</span>
              </div>
            </div>
          </div>

          {/* Top Center: Business Name, Address, BIS Reg No */}
          <div className="col-span-5 text-center leading-tight">
            <h2 className="text-[13.5px] font-medium tracking-[0.01em] text-[#171717]">
              {companyDisplayName}
            </h2>
            {addressLine && (
              <p className="mt-0.5 text-[9.5px] text-[#27272a]">
                {addressLine.toUpperCase()}
              </p>
            )}
            {info.bisRecognitionNo && (
              <p className="mt-0.5 text-[10px] font-medium text-[#171717]">
                {info.bisRecognitionNo}
              </p>
            )}
          </div>

          {/* Top Right: TAX INVOICE + ORIGINAL/DUPLICATE + Contact */}
          <div className="col-span-3 flex flex-col items-end text-right leading-tight">
            <div className="border-b border-[#171717] pb-0.5 text-[11px] font-medium uppercase tracking-[0.03em]">
              {bill.gstEnabled ? "TAX INVOICE" : "HALLMARKING BILL"}
            </div>
            <div className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.05em]">
              {copyLabel}
            </div>
            {info.phone && (
              <div className="mt-1 text-[9.5px]">
                Contact : {info.phone}
              </div>
            )}
          </div>
        </div>

        {/* Party & Invoice Metadata Box */}
        <div className="grid grid-cols-12 border border-[#171717] text-[9.5px] leading-snug">
          {/* Left: Retailer / Party Info */}
          <div className="col-span-7 space-y-0.5 p-1.5">
            <div className="flex gap-1">
              <span className="w-24 shrink-0">Retailer Name :</span>
              <span className="font-medium uppercase">
                {bill.partyName || "—"}
              </span>
            </div>
            <div className="flex gap-1">
              <span className="w-24 shrink-0">Address :</span>
              <span className="uppercase">
                {[bill.address, bill.city].filter(Boolean).join(", ") || "—"}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5">
              <div className="flex gap-1">
                <span className="w-24 shrink-0">Mobile No :</span>
                <span>{bill.mobileNo || "—"}</span>
              </div>
              <div>
                <span className="font-medium">GST NO:</span>{" "}
                <span>{bill.gstin || "—"}</span>
              </div>
            </div>
            <div className="flex flex-wrap gap-x-4 gap-y-0.5">
              <div className="flex gap-1">
                <span className="w-24 shrink-0">State :</span>
                <span className="uppercase">{bill.state || "—"}</span>
              </div>
              <div>
                <span>Code: </span>
                <span className="font-medium">
                  {effectivePartyStateCode || "—"}
                </span>
              </div>
            </div>
          </div>

          {/* Right: Invoice Info */}
          <div className="col-span-5 flex flex-col justify-between border-l border-[#171717]">
            <div className="space-y-0.5 p-1.5">
              <div className="flex gap-1">
                <span className="w-24 shrink-0">Invoice No :</span>
                <span className="font-medium">{bill.billNo}</span>
              </div>
              <div className="flex gap-1">
                <span className="w-24 shrink-0">Invoice Date :</span>
                <span>{formatDateReadable(bill.billDate)}</span>
              </div>
              <div className="flex gap-1">
                <span className="w-24 shrink-0">BIS Licensee :</span>
                <span>{bill.bisLicensee || "—"}</span>
              </div>
            </div>

            <div className="border-t border-[#171717] px-1.5 py-1">
              <div className="flex gap-1">
                <span className="w-24 shrink-0">Bill Type :</span>
                <span className="font-medium uppercase">
                  CASH/CREDIT INVOICE
                </span>
              </div>
            </div>
          </div>
        </div>

        {/* Items Table */}
        <div className="mt-1 border border-[#171717]">
          <table className="w-full border-collapse text-left text-[9.5px]">
            <thead>
              <tr className="border-b border-[#171717] bg-[#e5e7eb]/70 print:bg-[#e5e7eb]">
                <th className="w-10 border-r border-[#171717] px-1.5 py-1 text-center font-medium">
                  SNo
                </th>
                <th className="border-r border-[#171717] px-1.5 py-1 font-medium">
                  Description of Goods
                </th>
                <th className="w-20 border-r border-[#171717] px-1.5 py-1 font-medium">
                  HSN Code
                </th>
                <th className="w-24 border-r border-[#171717] px-1.5 py-1 font-medium">
                  Request No
                </th>
                <th className="w-20 border-r border-[#171717] px-1.5 py-1 text-right font-medium">
                  Received Wt
                </th>
                <th className="w-20 border-r border-[#171717] px-1.5 py-1 text-right font-medium">
                  Received Pcs
                </th>
                {showRejectedCol && (
                  <th className="w-18 border-r border-[#171717] px-1.5 py-1 text-right font-medium">
                    Rejected Pcs
                  </th>
                )}
                <th className="w-16 border-r border-[#171717] px-1.5 py-1 text-right font-medium">
                  Rate
                </th>
                <th className="w-22 px-1.5 py-1 text-right font-medium">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {bill.items.map((row, idx) => (
                <tr key={row.id} className="align-top">
                  <td className="border-r border-[#171717] px-1.5 py-1 text-center">
                    {idx + 1}
                  </td>
                  <td className="border-r border-[#171717] px-1.5 py-1 font-medium uppercase">
                    {row.productName}
                    {row.c2 ? " (C2)" : ""}
                  </td>
                  <td className="border-r border-[#171717] px-1.5 py-1">
                    {row.hsnCode || "—"}
                  </td>
                  <td className="border-r border-[#171717] px-1.5 py-1">
                    {row.requestNo || "—"}
                  </td>
                  <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                    {row.recWeight.toFixed(3)}
                  </td>
                  <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                    {row.recPieces}
                  </td>
                  {showRejectedCol && (
                    <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                      {row.rejectedPcs}
                    </td>
                  )}
                  <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                    {formatMoney(row.rate)}
                  </td>
                  <td className="px-1.5 py-1 text-right font-medium">
                    {formatMoney(row.amount)}
                  </td>
                </tr>
              ))}
              {/* Spacer rows to maintain crisp A5 invoice grid proportions */}
              {Array.from({ length: Math.max(0, 4 - bill.items.length) }).map(
                (_, sIdx) => (
                  <tr key={`spacer-${copyLabel}-${sIdx}`} className="h-5">
                    <td className="border-r border-[#171717]" />
                    <td className="border-r border-[#171717]" />
                    <td className="border-r border-[#171717]" />
                    <td className="border-r border-[#171717]" />
                    <td className="border-r border-[#171717]" />
                    <td className="border-r border-[#171717]" />
                    {showRejectedCol && (
                      <td className="border-r border-[#171717]" />
                    )}
                    <td className="border-r border-[#171717]" />
                    <td />
                  </tr>
                )
              )}
            </tbody>
            <tfoot>
              <tr className="border-t border-[#171717] font-medium">
                <td
                  colSpan={4}
                  className="border-r border-[#171717] px-2 py-1 text-center"
                >
                  Total :
                </td>
                <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                  {bill.totalRecWeight.toFixed(3)}
                </td>
                <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                  {bill.totalRecPieces}
                </td>
                {showRejectedCol && (
                  <td className="border-r border-[#171717] px-1.5 py-1 text-right">
                    {bill.totalRejectedPcs}
                  </td>
                )}
                <td className="border-r border-[#171717] px-1.5 py-1 text-right" />
                <td className="px-1.5 py-1 text-right">
                  {formatMoney(bill.amountBeforeTax)}
                </td>
              </tr>
            </tfoot>
          </table>
        </div>
      </div>

      {/* Bottom Footer: Words, Bank Details, Tax Breakup Box & Authorised Signatory */}
      <div className="mt-1 grid grid-cols-12 items-start gap-2 text-[9.5px] leading-tight">
        {/* Left Side: In Words + Tax Line + Bank Details + Cornet Note */}
        <div className="col-span-8 space-y-1.5">
          <div className="border-b border-[#d4d4d8] pb-1 font-medium">
            {bill.inWords}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="border-b border-[#171717] font-medium uppercase">
              BANK DETAILS
            </span>
            {bill.gstEnabled && (
              <span className="font-medium">
                {bill.stationType === "Local"
                  ? `CGST ${bill.cgstPercent}% =${formatMoney(bill.cgstAmount)}   SGST ${bill.sgstPercent}% =${formatMoney(bill.sgstAmount)}`
                  : `IGST ${bill.igstPercent}% =${formatMoney(bill.igstAmount)}`}
              </span>
            )}
          </div>

          <div className="grid grid-cols-12 items-center gap-2 pt-0.5">
            <div className="col-span-7 space-y-0.5 text-[9px]">
              <div className="flex">
                <span className="w-20 shrink-0">A/C NAME:</span>
                <span className="font-medium uppercase">
                  {bank.companyName || info.companyName || "—"}
                </span>
              </div>
              <div className="flex">
                <span className="w-20 shrink-0">BANK NAME:</span>
                <span className="uppercase">{bank.bankName || "—"}</span>
              </div>
              <div className="flex">
                <span className="w-20 shrink-0">A/C NO:</span>
                <span>{bank.bankAccount || "—"}</span>
              </div>
              <div className="flex">
                <span className="w-20 shrink-0">IFSC CODE:</span>
                <span className="uppercase">{bank.ifscCode || "—"}</span>
              </div>
              <div className="flex">
                <span className="w-20 shrink-0">BRANCH:</span>
                <span className="uppercase">{bank.branch || "—"}</span>
              </div>
              <div className="flex">
                <span className="w-20 shrink-0">CITY:</span>
                <span className="uppercase">
                  {bank.place || info.place || "—"}
                </span>
              </div>
            </div>

            <div className="col-span-5 text-center text-[9.5px] font-medium uppercase leading-snug">
              {bill.narration ? bill.narration : "INCLUDING CORNET WEIGHT RETURN"}
            </div>
          </div>
        </div>

        {/* Right Side: Tax Summary Box + Signatory */}
        <div className="col-span-4 flex flex-col justify-between gap-3">
          <div className="border border-[#171717] text-[9.5px]">
            <div className="flex items-center justify-between border-b border-[#171717] px-1.5 py-1">
              <span>Total Amount before Tax :</span>
              <span className="font-medium">
                {formatMoney(bill.amountBeforeTax)}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-[#171717] px-1.5 py-1">
              <span>Gst Amount :</span>
              <span className="font-medium">
                {formatMoney(totalGstAmount)}
              </span>
            </div>
            <div className="flex items-center justify-between px-1.5 py-1 font-medium">
              <span>Total amount After Tax :</span>
              <span>{formatMoney(bill.netAmount)}</span>
            </div>
          </div>

          <div className="pt-2 text-right text-[9.5px]">
            <div className="font-medium uppercase">
              For {companyDisplayName}
            </div>
            <div className="mt-6">Authorised Signatory</div>
          </div>
        </div>
      </div>
    </div>
  );
}

export function HallmarkingBillPrintModal({
  bill,
  settings,
  onClose,
}: HallmarkingBillPrintModalProps) {
  if (!bill) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/40 backdrop-blur-[1px] print:static print:inset-auto print:block print:bg-white print:backdrop-blur-none">
      {/* A5 Landscape page configuration for Hallmarking Bill print */}
      <style>{`
        @media print {
          @page {
            size: A5 landscape;
            margin: 6mm;
          }
        }
      `}</style>

      {/* Screen-only Action Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#e6e8eb] bg-white px-4 print:hidden">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="font-medium text-[#171717]">
            A5 Print Preview (Original + Duplicate) · {bill.billNo}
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
            {bill.printPdf ? "Print A5 / Save PDF" : "Print A5 (2 Copies)"}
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

      {/* Scrollable A5 Dual-Copy Preview & Print Pages */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0">
        <div className="space-y-6 print:space-y-0">
          <InvoiceA5Sheet bill={bill} settings={settings} copyLabel="ORIGINAL" />
          <div className="hidden print:block print:break-before-page" />
          <InvoiceA5Sheet bill={bill} settings={settings} copyLabel="DUPLICATE" />
        </div>
      </div>
    </div>
  );
}
