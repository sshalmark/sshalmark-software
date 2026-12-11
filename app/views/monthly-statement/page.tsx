import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Monthly Statement",
};

export default function MonthlyStatementPage() {
  return <ComingSoonPage path="/views/monthly-statement" />;
}
