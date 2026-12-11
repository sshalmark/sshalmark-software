import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Bank Entry Reg.",
};

export default function BankEntryRegPage() {
  return <ComingSoonPage path="/views/bank-entry-reg" />;
}
