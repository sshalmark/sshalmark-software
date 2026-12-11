import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Bank Entry",
};

export default function BankEntryPage() {
  return <ComingSoonPage path="/transactions/bank-entry" />;
}
