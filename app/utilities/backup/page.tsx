import type { Metadata } from "next";
import { ComingSoonPage } from "@/components/ComingSoonPage";

export const metadata: Metadata = {
  title: "BackUp",
};

export default function BackUpPage() {
  return <ComingSoonPage path="/utilities/backup" />;
}
