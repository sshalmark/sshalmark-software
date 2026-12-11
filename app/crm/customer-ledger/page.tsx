import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Customer Ledger",
};

export default function CustomerLedgerPage() {
  return <ComingSoonPage path="/crm/customer-ledger" />;
}
