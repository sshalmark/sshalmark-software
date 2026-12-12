import type { Metadata } from "next";
import { ModuleSettingsModule } from "@/components/ModuleSettingsModule";

export const metadata: Metadata = {
  title: "Module Settings",
};

export default function ModuleSettingsPage() {
  return <ModuleSettingsModule />;
}
