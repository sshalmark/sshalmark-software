import type { Metadata } from "next";
import { BackupModule } from "@/components/BackupModule";

export const metadata: Metadata = {
  title: "BackUp",
};

export default function BackUpPage() {
  return <BackupModule />;
}
