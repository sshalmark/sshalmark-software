import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Cash Receipt Reg.",
};

export default function CashReceiptRegPage() {
  return <ComingSoonPage path="/crm/cash-receipt-reg" />;
}
