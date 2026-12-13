import type { Metadata } from "next";
import { BankEntryRegisterModule } from "@/components/BankEntryRegisterModule";

export const metadata: Metadata = {
  title: "Bank Entry Reg.",
};

export default function BankEntryRegPage() {
  return <BankEntryRegisterModule />;
}
