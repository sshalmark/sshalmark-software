import type { Metadata } from "next";
import { CashBillRegisterModule } from "@/components/CashBillRegisterModule";

export const metadata: Metadata = {
  title: "Cash Bill Register",
};

export default function CashBillRegisterPage() {
  return <CashBillRegisterModule />;
}
