import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Cash Receipts",
};

export default function CashReceiptsPage() {
  return <ComingSoonPage path="/transactions/cash-receipts" />;
}
