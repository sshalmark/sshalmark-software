"use client";

import { CloseIcon } from "@/components/Icons";
import type { BusinessInfoSettings, GstSettings } from "@/lib/settings";

export interface PrintableTestCertificateBill {
  billNo: string;
  billDate: string;
  dateTime: string;
  partyName: string;
  partyCode: string;
  city: string;
  state: string;
  address: string;
  bisLicense: string;
  mobileNo: string;
  gstin: string;
  isLocal: boolean;
  totalWeight: number;
  logoMark: string;
  lmRate: number;
  logoMarkNote: string;
  logoMarkAmount: number;
  photos: number;
  photoRate: number;
  photosAmount: number;
  bankCompanyName: string;
  bankPlace: string;
  bankName: string;
  bankBranch: string;
  bankAccount: string;
  ifscCode: string;
  upiNo: string;
  grossAmount: number;
  gstEnabled: boolean;
  cgstPercent: number;
  sgstPercent: number;
  igstPercent: number;
  cgstAmount: number;
  sgstAmount: number;
  igstAmount: number;
  finalAmount: number;
  inWords: string;
  narration: string;
  printPdf: boolean;
}

interface TestCertificateBillPrintModalProps {
  bill: PrintableTestCertificateBill | null;
  businessInfo: BusinessInfoSettings;
  gstInfo: GstSettings;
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

function formatDateTimeReadable(raw: string): string {
  if (!raw) return "—";
  const [datePart, timePart] = raw.split("T");
  const dateStr = formatDateReadable(datePart ?? "");
  if (!timePart) return dateStr;
  const [hStr, mStr] = timePart.split(":");
  const h24 = Number(hStr);
  const m = Number(mStr);
  if (Number.isNaN(h24) || Number.isNaN(m)) return dateStr;
  const meridiem = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${dateStr} · ${String(h12).padStart(2, "0")}:${String(m).padStart(
    2,
    "0"
  )} ${meridiem}`;
}

export function TestCertificateBillPrintModal({
  bill,
  businessInfo,
  gstInfo,
  onClose,
}: TestCertificateBillPrintModalProps) {
  if (!bill) return null;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black/40 backdrop-blur-[1px] print:static print:inset-auto print:block print:bg-white print:backdrop-blur-none">
      {/* Screen-only Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[#e6e8eb] bg-white px-4 print:hidden">
        <div className="flex items-center gap-3 text-[13px]">
          <span className="font-medium text-[#171717]">
            A4 Print Preview · {bill.billNo}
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

      {/* Scrollable A4 Sheet */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6 print:overflow-visible print:p-0">
        <div className="mx-auto w-full max-w-[210mm] rounded-lg border border-[#d4d4d8] bg-white p-6 text-[#171717] shadow-lg print:max-w-none print:rounded-none print:border-0 print:p-0 print:shadow-none">
          {/* Business Header */}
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
              <div className="mt-0.5 flex flex-wrap gap-x-4 gap-y-0.5 text-[11px] text-[#3f3f46]">
                {businessInfo.phone && <span>Phone: {businessInfo.phone}</span>}
                {businessInfo.email && <span>Email: {businessInfo.email}</span>}
                {businessInfo.bisRecognitionNo && (
                  <span>BIS Reg: {businessInfo.bisRecognitionNo}</span>
                )}
              </div>
            </div>

            <div className="flex flex-col items-start justify-between sm:items-end print:items-end">
              <span className="rounded border border-[#171717] px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.06em] text-[#171717]">
                Test Certificate Bill
              </span>
              <div className="mt-2 text-left text-[11.5px] sm:text-right print:text-right">
                <div>
                  <span className="text-[#52525b]">GSTIN: </span>
                  <span className="font-medium text-[#171717]">
                    {gstInfo.gstNumber || "—"}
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

          {/* Customer & Date/Time Meta */}
          <div className="mt-3 grid grid-cols-1 gap-3 border-b border-[#e4e4e7] pb-3 sm:grid-cols-3 print:grid-cols-3">
            <div className="sm:col-span-2 print:col-span-2">
              <div className="text-[10.5px] font-medium uppercase tracking-[0.04em] text-[#6b7280]">
                Billed To (Customer)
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
                  <span className="text-[#6b7280]">BIS License: </span>
                  {bill.bisLicense || "—"}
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
                Assaying Summary
              </div>
              <div className="mt-1.5 space-y-1">
                <div className="flex justify-between">
                  <span className="text-[#6b7280]">Customer Type</span>
                  <span className="font-medium text-[#171717]">
                    {bill.isLocal ? "Local" : "Out Station"}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-[#6b7280]">Total Weight</span>
                  <span className="font-medium text-[#171717]">
                    {bill.totalWeight.toFixed(3)} g
                  </span>
                </div>
                <div className="flex flex-col pt-1">
                  <span className="text-[#6b7280]">Date &amp; Time</span>
                  <span className="font-medium text-[#171717]">
                    {formatDateTimeReadable(bill.dateTime)}
                  </span>
                </div>
              </div>
            </div>
          </div>

          {/* Assaying / Service Table */}
          <div className="mt-3">
            <table className="w-full border-collapse border border-[#d4d4d8] text-left text-[11.5px]">
              <thead>
                <tr className="bg-[#f4f4f5] text-[#171717]">
                  <th className="w-12 border border-[#d4d4d8] px-2.5 py-1.5 text-center font-medium">
                    S.No
                  </th>
                  <th className="border border-[#d4d4d8] px-2.5 py-1.5 font-medium">
                    Service / Particular
                  </th>
                  <th className="border border-[#d4d4d8] px-2.5 py-1.5 font-medium">
                    Details / Note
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
                    Logo Mark / Assaying
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2">
                    {bill.logoMarkNote || "—"}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {bill.logoMark || "—"}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {formatMoney(bill.lmRate)}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right font-medium">
                    {formatMoney(bill.logoMarkAmount)}
                  </td>
                </tr>
                <tr>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-center">
                    2
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 font-medium">
                    Photos / Test Certificate
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2">
                    Total Weight: {bill.totalWeight.toFixed(3)} g
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {bill.photos}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right">
                    {formatMoney(bill.photoRate)}
                  </td>
                  <td className="border border-[#e4e4e7] px-2.5 py-2 text-right font-medium">
                    {formatMoney(bill.photosAmount)}
                  </td>
                </tr>
              </tbody>
              <tfoot>
                <tr className="bg-[#fafafa] font-medium">
                  <td
                    colSpan={5}
                    className="border border-[#d4d4d8] px-2.5 py-1.5 text-right"
                  >
                    Gross Amount
                  </td>
                  <td className="border border-[#d4d4d8] px-2.5 py-1.5 text-right">
                    {formatMoney(bill.grossAmount)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>

          {/* Bank Details + Tax & Final Amount */}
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
                  Bank Details
                </div>
                <div className="mt-1 grid grid-cols-2 gap-x-3 gap-y-0.5 text-[#3f3f46]">
                  <div>
                    <span className="text-[#6b7280]">Company: </span>
                    {bill.bankCompanyName || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">Place: </span>
                    {bill.bankPlace || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">Bank: </span>
                    {bill.bankName || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">Branch: </span>
                    {bill.bankBranch || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">A/C No: </span>
                    {bill.bankAccount || "—"}
                  </div>
                  <div>
                    <span className="text-[#6b7280]">IFSC: </span>
                    {bill.ifscCode || "—"}
                  </div>
                  <div className="col-span-2">
                    <span className="text-[#6b7280]">UPI No: </span>
                    {bill.upiNo || "—"}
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
                    <span>Final Amount</span>
                    <span>₹ {formatMoney(bill.finalAmount)}</span>
                  </div>
                </div>
              </div>

              <div className="flex items-end justify-between border-t border-[#e4e4e7] pt-6 text-[11px] text-[#52525b]">
                <span>Receiver&apos;s Signature</span>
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
