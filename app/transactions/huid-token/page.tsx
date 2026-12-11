import type { Metadata } from "next";
import { HuidTokenModule } from "@/components/HuidTokenModule";

export const metadata: Metadata = {
  title: "HUID Token",
};

export default function HuidTokenPage() {
  return <HuidTokenModule />;
}
