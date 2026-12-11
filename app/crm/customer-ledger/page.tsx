import type { Metadata } from "next";
import { CustomerLedgerModule } from "@/components/CustomerLedgerModule";

export const metadata: Metadata = {
  title: "Customer Ledger",
};

export default function CustomerLedgerPage() {
  return <CustomerLedgerModule />;
}
