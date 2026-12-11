import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Receipt Register",
};

export default function ReceiptRegisterPage() {
  return <ComingSoonPage path="/crm/receipt-register" />;
}
