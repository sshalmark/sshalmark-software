import type { Metadata } from "next";
import {
  MasterCrudModule,
  type MasterFieldConfig,
} from "@/components/MasterCrudModule";

export const metadata: Metadata = {
  title: "City Master",
};

const CITY_FIELDS: MasterFieldConfig[] = [
  {
    key: "cityName",
    label: "City Name",
    placeholder: "e.g. Vijayawada",
    typeTag: "text",
    required: true,
    maxLength: 100,
  },
];

export default function CityMasterPage() {
  return (
    <MasterCrudModule
      pagePath="/masters/city-master"
      collectionName="cities"
      entitySingular="City"
      entityPlural="Cities"
      fields={CITY_FIELDS}
    />
  );
}
