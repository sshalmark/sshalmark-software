"use client";

import { useAuth } from "@/components/AuthProvider";
import { CloseIcon, EditIcon, TrashIcon } from "@/components/Icons";

export function EditActionButton({
  onClick,
  label = "Edit record",
  disabled = false,
  allowAllUsers = false,
}: {
  onClick: () => void;
  label?: string;
  disabled?: boolean;
  allowAllUsers?: boolean;
}) {
  const { isSuperAdmin } = useAuth();
  if (!allowAllUsers && !isSuperAdmin) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#bfdbfe] bg-[#eff6ff] text-[#2563eb] transition-colors hover:border-[#93c5fd] hover:bg-[#dbeafe] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <EditIcon className="h-3.5 w-3.5" />
    </button>
  );
}

export function DeleteActionButton({
  onClick,
  label = "Delete record",
  disabled = false,
  allowAllUsers = false,
}: {
  onClick: () => void;
  label?: string;
  disabled?: boolean;
  allowAllUsers?: boolean;
}) {
  const { isSuperAdmin } = useAuth();
  if (!allowAllUsers && !isSuperAdmin) return null;
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
      className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md border border-[#fecaca] bg-[#fef2f2] text-[#dc2626] transition-colors hover:border-[#fca5a5] hover:bg-[#fee2e2] disabled:cursor-not-allowed disabled:opacity-50"
    >
      <TrashIcon className="h-3.5 w-3.5" />
    </button>
  );
}

interface ConfirmDeleteModalProps {
  open: boolean;
  title: string;
  description: string;
  isDeleting: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}

export function ConfirmDeleteModal({
  open,
  title,
  description,
  isDeleting,
  onCancel,
  onConfirm,
}: ConfirmDeleteModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/25 px-4 backdrop-blur-[1px]"
      onClick={isDeleting ? undefined : onCancel}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="delete-modal-title"
        className="w-full max-w-sm overflow-hidden rounded-lg border border-[#e4e4e7] bg-white shadow-[0_20px_48px_-12px_rgba(0,0,0,0.16)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#f0f1f3] px-4 py-3">
          <h2
            id="delete-modal-title"
            className="text-[13.5px] font-medium text-[#171717]"
          >
            {title}
          </h2>
          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            aria-label="Close"
            className="flex h-6 w-6 cursor-pointer items-center justify-center rounded text-[#8b8d94] hover:bg-[#f4f4f5] hover:text-[#171717]"
          >
            <CloseIcon className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="px-4 py-3.5">
          <p className="text-[12.5px] font-normal leading-relaxed text-[#52525b]">
            {description}
          </p>
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-[#f0f1f3] bg-[#fafafa] px-4 py-2.5">
          <button
            type="button"
            onClick={onCancel}
            disabled={isDeleting}
            className="inline-flex h-7 cursor-pointer items-center rounded-md border border-[#d4d4d8] bg-white px-3 text-[12px] font-normal text-[#27272a] hover:bg-[#f4f4f5] disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isDeleting}
            className="inline-flex h-7 cursor-pointer items-center rounded-md bg-[#dc2626] px-3 text-[12px] font-medium text-white transition-colors hover:bg-[#b91c1c] disabled:opacity-60"
          >
            {isDeleting ? "Deleting..." : "Delete"}
          </button>
        </div>
      </div>
    </div>
  );
}
