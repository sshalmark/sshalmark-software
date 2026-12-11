import type { Metadata } from "next";
import {
  MasterCrudModule,
  type MasterFieldConfig,
} from "@/components/MasterCrudModule";

export const metadata: Metadata = {
  title: "Product Master",
};

const PRODUCT_FIELDS: MasterFieldConfig[] = [
  {
    key: "productName",
    label: "Product Name",
    placeholder: "e.g. Gold Ring 22K",
    typeTag: "text",
    required: true,
    maxLength: 120,
  },
  {
    key: "hsnCode",
    label: "HSN Code",
    placeholder: "e.g. 71131910",
    typeTag: "text",
    required: true,
    maxLength: 24,
  },
];

export default function ProductMasterPage() {
  return (
    <MasterCrudModule
      pagePath="/masters/product-master"
      collectionName="products"
      entitySingular="Product"
      entityPlural="Products"
      fields={PRODUCT_FIELDS}
    />
  );
}
