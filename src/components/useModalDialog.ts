import { useLayoutEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { keepTabFocus, tabbableElements } from '@/utils/focus';

/** Open only after the dialog's content is mounted, and return focus on close. */
export function useModalDialog(open: boolean, initialFocus: string, fallbackRoot?: RefObject<HTMLElement>) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current;
    if (!open || !dialog) return;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : undefined;
    if (!dialog.open) dialog.showModal();
    dialog.querySelector<HTMLElement>(initialFocus)?.focus({ preventScroll: true });
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Tab' && !event.defaultPrevented) keepTabFocus(event, tabbableElements(dialog));
    };
    dialog.addEventListener('keydown', onKeyDown);
    return () => {
      dialog.removeEventListener('keydown', onKeyDown);
      if (dialog.open) dialog.close();
      // Browsers normally restore the invoking control when close() runs. A
      // conditional React dialog may remove its focused child first, though.
      if (opener?.isConnected && (document.activeElement === document.body || dialog.contains(document.activeElement))) {
        opener.focus({ preventScroll: true });
      }
      if (fallbackRoot?.current && (document.activeElement === document.body || dialog.contains(document.activeElement))) {
        tabbableElements(fallbackRoot.current).find(element => !dialog.contains(element))?.focus({ preventScroll: true });
      }
    };
  }, [open, initialFocus, fallbackRoot]);
  return ref;
}
