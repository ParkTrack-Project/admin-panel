export function ignoreViewerShortcut(event: KeyboardEvent) {
  return event.defaultPrevented || event.ctrlKey || event.altKey || event.metaKey
    || Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]:not([hidden])'))
    || (event.target instanceof HTMLElement && (event.target.isContentEditable
      || Boolean(event.target.closest('input, textarea, select, [role="textbox"], .detection-viewport-frame'))));
}
