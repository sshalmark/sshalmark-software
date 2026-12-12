import type { Metadata } from "next";
import {
  MasterCrudModule,
  type MasterFieldConfig,
} from "@/components/MasterCrudModule";

export const metadata: Metadata = {
  title: "State Master",
};

const STATE_FIELDS: MasterFieldConfig[] = [
  {
    key: "stateName",
    label: "State Name",
    placeholder: "e.g. Andhra Pradesh",
    typeTag: "text",
    required: true,
    maxLength: 100,
  },
  {
    key: "stateCode",
    label: "State Code",
    placeholder: "e.g. 37",
    typeTag: "text",
    required: true,
    maxLength: 10,
  },
];

export default function StateMasterPage() {
  return (
    <MasterCrudModule
      pagePath="/masters/state-master"
      collectionName="states"
      entitySingular="State"
      entityPlural="States"
      fields={STATE_FIELDS}
    />
  );
}
