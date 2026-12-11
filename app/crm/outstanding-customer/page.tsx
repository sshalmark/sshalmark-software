import type { Metadata } from "next";
import { OutstandingCustomerModule } from "@/components/OutstandingCustomerModule";

export const metadata: Metadata = {
  title: "Outstanding Customer",
};

export default function OutstandingCustomerPage() {
  return <OutstandingCustomerModule />;
}
