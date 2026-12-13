import type { Metadata } from "next";
import { BankMasterModule } from "@/components/BankMasterModule";

export const metadata: Metadata = {
  title: "Bank Master",
};

export default function BankMasterPage() {
  return <BankMasterModule />;
}
