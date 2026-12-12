import type { Metadata } from "next";
import { StateMasterModule } from "@/components/StateMasterModule";

export const metadata: Metadata = {
  title: "State Master",
};

export default function StateMasterPage() {
  return <StateMasterModule />;
}
