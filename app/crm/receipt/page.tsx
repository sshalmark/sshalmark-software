import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Receipt",
};

export default function ReceiptPage() {
  return <ComingSoonPage path="/crm/receipt" />;
}
