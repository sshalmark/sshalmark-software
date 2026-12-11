import type { Metadata } from "next";
import { CashBillModule } from "@/components/CashBillModule";

export const metadata: Metadata = {
  title: "Cash Bill",
};

export default function CashBillPage() {
  return <CashBillModule />;
}
