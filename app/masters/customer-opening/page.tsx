import type { Metadata } from "next";
import { CustomerOpeningModule } from "@/components/CustomerOpeningModule";

export const metadata: Metadata = {
  title: "Customer Opening",
};

export default function CustomerOpeningPage() {
  return <CustomerOpeningModule />;
}
