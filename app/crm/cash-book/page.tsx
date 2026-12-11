import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Cash Book",
};

export default function CashBookPage() {
  return <ComingSoonPage path="/crm/cash-book" />;
}
