import type { Metadata } from "next";
import { CashReceiptsModule } from "@/components/CashReceiptsModule";

export const metadata: Metadata = {
  title: "Cash Receipt",
};

export default function CashReceiptsPage() {
  return <CashReceiptsModule />;
}
