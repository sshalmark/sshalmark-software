import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Cash Bill Register",
};

export default function CashBillRegisterPage() {
  return <ComingSoonPage path="/views/cash-bill-register" />;
}
