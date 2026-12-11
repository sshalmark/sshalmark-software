import type { Metadata } from "next";
import { CashBookModule } from "@/components/CashBookModule";

export const metadata: Metadata = {
  title: "Cash Book",
};

export default function CashBookPage() {
  return <CashBookModule />;
}
