import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "Expenses Register",
};

export default function ExpensesRegisterPage() {
  return <ComingSoonPage path="/views/expenses-register" />;
}
