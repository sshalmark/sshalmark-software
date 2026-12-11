import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Expenses",
};

export default function ExpensesPage() {
  return <ComingSoonPage path="/transactions/expenses" />;
}
