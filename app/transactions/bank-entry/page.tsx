import type { Metadata } from "next";
import { BankEntryModule } from "@/components/BankEntryModule";

export const metadata: Metadata = {
  title: "Bank Entries",
};

export default function BankEntryPage() {
  return <BankEntryModule />;
}

