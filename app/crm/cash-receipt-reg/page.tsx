import type { Metadata } from "next";
import { CashReceiptRegisterModule } from "@/components/CashReceiptRegisterModule";

export const metadata: Metadata = {
  title: "Cash Receipt Reg.",
};

export default function CashReceiptRegPage() {
  return <CashReceiptRegisterModule />;
}
