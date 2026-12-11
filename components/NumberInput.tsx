"use client";

import type { ComponentProps } from "react";

interface NumberInputProps
  extends Omit<ComponentProps<"input">, "type" | "value" | "onChange"> {
  value: string;
  onValueChange: (nextValue: string) => void;
  allowDecimal?: boolean;
  maxDecimals?: number;
}

/**
 * Reusable numeric input without browser up/down spinner buttons,
 * without mouse-wheel scroll value changes, and empty by default.
 */
export function NumberInput({
  value,
  onValueChange,
  allowDecimal = true,
  maxDecimals,
  className = "",
  ...rest
}: NumberInputProps) {
  const handleChange = (raw: string) => {
    if (raw === "") {
      onValueChange("");
      return;
    }

    const pattern = allowDecimal ? /^\d*\.?\d*$/ : /^\d*$/;
    if (!pattern.test(raw)) return;

    if (allowDecimal && typeof maxDecimals === "number" && raw.includes(".")) {
      const [, decimals = ""] = raw.split(".");
      if (decimals.length > maxDecimals) return;
    }

    onValueChange(raw);
  };

  return (
    <input
      {...rest}
      type="text"
      inputMode={allowDecimal ? "decimal" : "numeric"}
      value={value}
      onChange={(e) => handleChange(e.target.value)}
      className={className}
    />
  );
}
