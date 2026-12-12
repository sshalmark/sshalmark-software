import type { Metadata } from "next";
import { CityMasterModule } from "@/components/CityMasterModule";

export const metadata: Metadata = {
  title: "City Master",
};

export default function CityMasterPage() {
  return <CityMasterModule />;
}
