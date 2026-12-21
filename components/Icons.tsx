import type { MenuCategoryId, SubMenuIconKey } from "@/lib/navigation";

interface IconProps {
  className?: string;
}

export function BrandMark({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M13.5 2.5L5.5 13.5H12L10.5 21.5L18.5 10.5H12L13.5 2.5Z"
        fill="#24b47e"
        stroke="#18a957"
        strokeWidth="1.2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ChevronDownIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4.5 6L8 9.5L11.5 6"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ArrowRightIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M3.5 8H12.5M12.5 8L9 4.5M12.5 8L9 11.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function SearchIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <circle
        cx="7"
        cy="7"
        r="4.5"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <path
        d="M10.5 10.5L13.5 13.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function MenuHamburgerIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M2.5 4.5H13.5M2.5 8H13.5M2.5 11.5H13.5"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CloseIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      className={className}
      aria-hidden="true"
    >
      <path
        d="M4 4L12 12M12 4L4 12"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SubMenuIcon({
  name,
  className = "h-3.5 w-3.5",
}: {
  name: SubMenuIconKey;
  className?: string;
}) {
  switch (name) {
    case "users":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <circle cx="6" cy="5.5" r="2.25" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M2.25 13C2.25 10.9 3.9 9.5 6 9.5C8.1 9.5 9.75 10.9 9.75 13"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <circle cx="11.25" cy="6.25" r="1.75" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M11.5 9.75C12.95 9.95 14 11 14 12.75"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "package":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M8 2L13.5 5V11L8 14L2.5 11V5L8 2Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M2.5 5L8 8M8 8L13.5 5M8 8V14"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "mapPin":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M8 14C8 14 12.5 10.2 12.5 6.5C12.5 4.01 10.49 2 8 2C5.51 2 3.5 4.01 3.5 6.5C3.5 10.2 8 14 8 14Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <circle cx="8" cy="6.5" r="1.5" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case "globe":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.35" />
          <ellipse cx="8" cy="8" rx="2.4" ry="5.5" stroke="currentColor" strokeWidth="1.35" />
          <path d="M2.75 8H13.25" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case "landmark":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M2.5 6L8 2.5L13.5 6H2.5Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M4 6V12M6.7 6V12M9.3 6V12M12 6V12M2.5 13.5H13.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "wallet":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <rect
            x="2.25"
            y="4"
            width="11.5"
            height="9"
            rx="1.5"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M3 4L10.5 2.5V4M10.5 8.5H13.75"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "fileText":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M4 2.25H9.5L12.5 5.25V13.75H4V2.25Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M9.5 2.25V5.25H12.5M6 8H10.5M6 10.75H9.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "award":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <circle cx="8" cy="6.25" r="3.5" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M6 9.5L5 14L8 12.5L11 14L10 9.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "receipt":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M3.5 2.25H12.5V13.75L10.5 12.5L8 13.75L5.5 12.5L3.5 13.75V2.25Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <path
            d="M5.75 6H10.25M5.75 8.75H9"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "tag":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M2.5 8.5V3H8L13.5 8.5L8 14L2.5 8.5Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
          <circle cx="5.75" cy="6" r="0.9" fill="currentColor" />
        </svg>
      );
    case "banknote":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <rect
            x="2"
            y="4"
            width="12"
            height="8"
            rx="1.25"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <circle cx="8" cy="8" r="1.75" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case "bookOpen":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M8 4C6.5 3 4 3 2.5 3.75V12.75C4 12 6.5 12 8 13C9.5 12 12 12 13.5 12.75V3.75C12 3 9.5 3 8 4ZM8 4V13"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "clock":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M8 4.75V8L10.25 9.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "barChart":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M3 13V9M6.5 13V5.5M10 13V7.5M13.5 13V3.5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
        </svg>
      );
    case "clipboardList":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <rect
            x="3.25"
            y="3"
            width="9.5"
            height="11"
            rx="1.25"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M6 2.25H10V4H6V2.25ZM5.75 7.25H10.25M5.75 10H10.25"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "shield":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M8 2.25L13 4.25V8C13 11 10.75 13.1 8 14C5.25 13.1 3 11 3 8V4.25L8 2.25Z"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "database":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <ellipse cx="8" cy="4.25" rx="4.75" ry="1.75" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M3.25 4.25V11.75C3.25 12.72 5.38 13.5 8 13.5C10.62 13.5 12.75 12.72 12.75 11.75V4.25"
            stroke="currentColor"
            strokeWidth="1.35"
          />
          <path
            d="M3.25 8C3.25 8.97 5.38 9.75 8 9.75C10.62 9.75 12.75 8.97 12.75 8"
            stroke="currentColor"
            strokeWidth="1.35"
          />
        </svg>
      );
    case "settings":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <circle cx="8" cy="8" r="2.25" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M8 2v1.3M8 12.7V14M2 8h1.3M12.7 8H14M3.76 3.76l.92.92M11.32 11.32l.92.92M12.24 3.76l-.92.92M4.68 11.32l-.92.92"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
  }
}

export function PanelLeftCloseIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M6 2.5V13.5" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M11 6.25L9 8L11 9.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function PanelLeftOpenIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect x="2" y="2.5" width="12" height="11" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
      <path d="M6 2.5V13.5" stroke="currentColor" strokeWidth="1.35" />
      <path
        d="M9.5 6.25L11.5 8L9.5 9.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CategoryIcon({
  id,
  className = "h-4 w-4",
}: {
  id: MenuCategoryId;
  className?: string;
}) {
  switch (id) {
    case "masters":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <rect x="2.25" y="2.25" width="4.75" height="4.75" rx="1" stroke="currentColor" strokeWidth="1.35" />
          <rect x="9" y="2.25" width="4.75" height="4.75" rx="1" stroke="currentColor" strokeWidth="1.35" />
          <rect x="2.25" y="9" width="4.75" height="4.75" rx="1" stroke="currentColor" strokeWidth="1.35" />
          <rect x="9" y="9" width="4.75" height="4.75" rx="1" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
    case "transactions":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M3 5.5H13M13 5.5L10.5 3M13 5.5L10.5 8"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M13 10.5H3M3 10.5L5.5 8M3 10.5L5.5 13"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );
    case "crm":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <circle cx="6" cy="5.5" r="2.25" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M2.25 13C2.25 10.9 3.9 9.5 6 9.5C8.1 9.5 9.75 10.9 9.75 13"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <circle cx="11.25" cy="6.25" r="1.75" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M11.5 9.75C12.95 9.95 14 11 14 12.75"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
        </svg>
      );
    case "views":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <rect x="2.25" y="2.75" width="11.5" height="10.5" rx="1.5" stroke="currentColor" strokeWidth="1.35" />
          <path
            d="M2.25 6.25H13.75M6.5 6.25V13.25"
            stroke="currentColor"
            strokeWidth="1.35"
          />
        </svg>
      );
    case "utilities":
      return (
        <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
          <path
            d="M4.25 3.5V12.5M8 3.5V12.5M11.75 3.5V12.5"
            stroke="currentColor"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <circle cx="4.25" cy="6" r="1.35" fill="white" stroke="currentColor" strokeWidth="1.35" />
          <circle cx="8" cy="10" r="1.35" fill="white" stroke="currentColor" strokeWidth="1.35" />
          <circle cx="11.75" cy="6.5" r="1.35" fill="white" stroke="currentColor" strokeWidth="1.35" />
        </svg>
      );
  }
}

export function EditIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M11.35 2.65a1.25 1.25 0 0 1 1.77 1.77L5.6 11.94l-2.6.65.65-2.6 7.7-7.34Z"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M9.9 4.1 11.9 6.1"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function TrashIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M2.75 4.25h10.5M6 4.25V2.75a.75.75 0 0 1 .75-.75h2.5a.75.75 0 0 1 .75.75v1.5M4.25 4.25l.65 8.5a1 1 0 0 0 1 .92h4.2a1 1 0 0 0 1-.92l.65-8.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M6.75 7v4M9.25 7v4"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CalendarIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <rect
        x="2.25"
        y="3"
        width="11.5"
        height="10.75"
        rx="1.5"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <path
        d="M5.25 1.75V4M10.75 1.75V4M2.25 6.25H13.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function CheckIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M3.5 8.5L6.5 11.5L12.5 5"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ChevronLeftIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M9.75 4.25L6 8L9.75 11.75"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function ChevronRightIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M6.25 4.25L10 8L6.25 11.75"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function CheckCircleIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M5.5 8.2L7.1 9.8L10.75 6.2"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function AlertCircleIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 5.25V8.5M8 10.75H8.01"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function InfoCircleIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.4" />
      <path
        d="M8 7.25V10.75M8 5.25H8.01"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function PrintIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.5 5.5V2.5H11.5V5.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinejoin="round"
      />
      <rect
        x="2.25"
        y="5.5"
        width="11.5"
        height="5.5"
        rx="1.25"
        stroke="currentColor"
        strokeWidth="1.35"
      />
      <rect
        x="4.5"
        y="9"
        width="7"
        height="4.5"
        rx="0.75"
        fill="white"
        stroke="currentColor"
        strokeWidth="1.35"
      />
    </svg>
  );
}

export function UsbIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M8 13.5V3M8 3L6.25 4.75M8 3L9.75 4.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 9.5L4.5 7.75V6"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M8 8L11.5 6.25V4.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx="8" cy="13.5" r="1.25" fill="currentColor" />
      <rect x="3.5" y="4.25" width="2" height="2" rx="0.4" fill="currentColor" />
      <circle cx="11.5" cy="4.25" r="1" fill="currentColor" />
    </svg>
  );
}

export function BluetoothIcon({ className = "h-4 w-4" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M4.5 5L11.5 10.75L7.75 14V2L11.5 5.25L4.5 11"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

export function InstallAppIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M8 2.25V10.25M8 10.25L5.25 7.5M8 10.25L10.75 7.5"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <path
        d="M3 10.75V12.5C3 13.0523 3.44772 13.5 4 13.5H12C12.5523 13.5 13 13.0523 13 12.5V10.75"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function ReloadIcon({ className = "h-3.5 w-3.5" }: IconProps) {
  return (
    <svg viewBox="0 0 16 16" fill="none" className={className} aria-hidden="true">
      <path
        d="M13.25 8A5.25 5.25 0 1 1 11.7 4.28L13.5 6M13.5 2.75V6H10.25"
        stroke="currentColor"
        strokeWidth="1.35"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
