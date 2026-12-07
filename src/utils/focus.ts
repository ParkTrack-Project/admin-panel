import type { KeyboardEvent as ReactKeyboardEvent } from 'react';

const tabSelector = 'a[href], button, input, select, textarea, summary, [tabindex], [contenteditable="true"]';

export function tabbableElements(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(tabSelector)].filter(element =>
    element.tabIndex >= 0 && !element.matches(':disabled, input[type="hidden"]')
    && !element.closest('[inert]') && element.getClientRects().length > 0
    && getComputedStyle(element).visibility === 'visible');
}

type TabEvent = Pick<KeyboardEvent, 'key' | 'shiftKey' | 'defaultPrevented' | 'preventDefault'>;

/** Keep a modal or open drawer's keyboard focus inside its visible controls. */
export function keepTabFocus(event: TabEvent, controls: HTMLElement[]) {
  if (event.key !== 'Tab' || event.defaultPrevented || !controls.length) return;
  const active = document.activeElement;
  const first = controls[0];
  const last = controls[controls.length - 1];
  if (!controls.includes(active as HTMLElement) || (event.shiftKey ? active === first : active === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first).focus();
  }
}

/** Native details retain their normal Tab/Enter behavior; Escape closes a menu. */
export function closeDisclosureOnEscape(event: ReactKeyboardEvent<HTMLDetailsElement>) {
  if (event.key !== 'Escape' || event.defaultPrevented || !event.currentTarget.open) return;
  event.preventDefault();
  event.stopPropagation();
  event.currentTarget.open = false;
  event.currentTarget.querySelector('summary')?.focus();
}
