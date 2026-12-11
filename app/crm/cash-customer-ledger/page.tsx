import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Cash Customer Ledger",
};

export default function CashCustomerLedgerPage() {
  return <ComingSoonPage path="/crm/cash-customer-ledger" />;
}
