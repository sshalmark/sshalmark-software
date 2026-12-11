export function getFormEnterControls(formEl: HTMLFormElement): HTMLElement[] {
  const candidates = Array.from(
    formEl.querySelectorAll<HTMLElement>(
      'input:not([disabled]):not([type="hidden"]), textarea:not([disabled]), [data-enter-control="true"]:not([disabled])'
    )
  );
  return candidates.filter((el) => !el.closest('[data-popover-panel="true"]'));
}

export function focusNextFormControl(currentEl: HTMLElement | null): boolean {
  if (!currentEl) return false;
  const formEl = currentEl.closest("form");
  if (!formEl) return false;

  const controls = getFormEnterControls(formEl);
  const currentIndex = controls.indexOf(currentEl);
  if (currentIndex === -1) return false;

  if (currentIndex < controls.length - 1) {
    controls[currentIndex + 1]?.focus();
    return true;
  }

  formEl.requestSubmit();
  return true;
}
