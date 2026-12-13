import type { Metadata } from "next";
import { ExpensesModule } from "@/components/ExpensesModule";

export const metadata: Metadata = {
  title: "Journal Entry (Expenses)",
};

export default function ExpensesPage() {
  return <ExpensesModule />;
}
