import type { Metadata } from "next";
import { MonthlyStatementModule } from "@/components/MonthlyStatementModule";

export const metadata: Metadata = {
  title: "Monthly Statement",
};

export default function MonthlyStatementPage() {
  return <MonthlyStatementModule />;
}
