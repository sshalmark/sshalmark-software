import type { Metadata } from "next";
import { CustomerLedgerModule } from "@/components/CustomerLedgerModule";

export const metadata: Metadata = {
  title: "Cash Customer Ledger",
};

export default function CashCustomerLedgerPage() {
  return <CustomerLedgerModule mode="cash-customer" />;
}
