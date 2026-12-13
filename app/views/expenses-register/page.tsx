import type { Metadata } from "next";
import { ExpensesRegisterModule } from "@/components/ExpensesRegisterModule";

export const metadata: Metadata = {
  title: "Expenses Register",
};

export default function ExpensesRegisterPage() {
  return <ExpensesRegisterModule />;
}
