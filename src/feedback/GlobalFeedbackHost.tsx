import { useEffect, useRef } from 'react';
import { Button } from '@/components/UiKit';
import { useModalDialog } from '@/components/useModalDialog';
import { UiIcon } from '@/components/UiIcon';
import { useFeedbackStore } from './feedbackStore';

const AUTO_DISMISS_MS = 4200;

export default function GlobalFeedbackHost() {
  const notices = useFeedbackStore(state => state.notices);
  const statusAnnouncement = useFeedbackStore(state => state.statusAnnouncement);
  const errorAnnouncement = useFeedbackStore(state => state.errorAnnouncement);
  const confirmDialog = useFeedbackStore(state => state.confirmDialog);
  const dismiss = useFeedbackStore(state => state.dismiss);
  const resolveConfirm = useFeedbackStore(state => state.resolveConfirm);
  const dialogRef = useModalDialog(Boolean(confirmDialog), 'button');
  const stack = useRef<HTMLDivElement>(null);
  const returnFocus = useRef<HTMLElement>();

  useEffect(() => {
    if (!notices.length) return;

    const timers = new Map<number, number>();
    function schedule(id: number) {
      timers.set(id, window.setTimeout(() => {
        const toast = stack.current?.querySelector(`[data-notice-id="${id}"]`);
        if (toast?.matches(':hover, :focus-within')) schedule(id);
        else dismiss(id);
      }, AUTO_DISMISS_MS));
    }
    for (const notice of notices) schedule(notice.id);

    return () => {
      timers.forEach(timer => window.clearTimeout(timer));
    };
  }, [notices, dismiss]);

  return (
    <>
      <div className="visually-hidden" aria-live="polite" aria-atomic="true" data-feedback-announcer="status">
        {statusAnnouncement && <span key={statusAnnouncement.id}>{statusAnnouncement.message}</span>}
      </div>
      <div className="visually-hidden" aria-live="assertive" aria-atomic="true" data-feedback-announcer="error">
        {errorAnnouncement && <span key={errorAnnouncement.id}>{errorAnnouncement.message}</span>}
      </div>
      <div className="feedback-toast-stack" ref={stack} onFocus={event => {
        if (event.relatedTarget instanceof HTMLElement && !event.currentTarget.contains(event.relatedTarget)) returnFocus.current = event.relatedTarget;
      }}>
        {notices.map(notice => (
          <div key={notice.id} className={`feedback-toast ${notice.tone}`} data-notice-id={notice.id}>
            <div className="feedback-toast-message">{notice.message}</div>
            <button
              type="button"
              className="feedback-toast-close"
              onClick={event => {
                if (document.activeElement === event.currentTarget) {
                  const other = [...(stack.current?.querySelectorAll<HTMLButtonElement>('.feedback-toast-close') ?? [])]
                    .find(button => button !== event.currentTarget);
                  const target = other ?? returnFocus.current;
                  if (target?.isConnected) target.focus();
                }
                dismiss(notice.id);
              }}
              aria-label="Закрыть уведомление"
            >
              <UiIcon name="x" />
            </button>
          </div>
        ))}
      </div>

      {confirmDialog && (
        <dialog
          ref={dialogRef}
          className="feedback-dialog"
          aria-labelledby="feedback-dialog-title"
          aria-describedby="feedback-dialog-message"
          onCancel={event => {
            event.preventDefault();
            resolveConfirm(false);
          }}
        >
          <h2 id="feedback-dialog-title">{confirmDialog.title}</h2>
          <p id="feedback-dialog-message">{confirmDialog.message}</p>
          <div className="feedback-dialog-actions">
            <Button variant="ghost" onClick={() => resolveConfirm(false)}>
              {confirmDialog.cancelLabel ?? 'Отмена'}
            </Button>
            <Button
              variant={confirmDialog.tone === 'danger' ? 'danger' : 'primary'}
              onClick={() => resolveConfirm(true)}
            >
              {confirmDialog.confirmLabel ?? 'Подтвердить'}
            </Button>
          </div>
        </dialog>
      )}
    </>
  );
}
