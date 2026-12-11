import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Bank Master",
};

export default function BankMasterPage() {
  return <ComingSoonPage path="/masters/bank-master" />;
}
