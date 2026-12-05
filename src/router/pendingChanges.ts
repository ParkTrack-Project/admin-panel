import { useEffect } from 'react';
import { useFeedbackStore } from '@/feedback/feedbackStore';

const pendingForms = new Set<symbol>();
let confirmedHash: string | undefined;

export function setConfirmedHash(hash: string) {
  if (window.location.hash === hash) return;
  confirmedHash = hash;
  window.location.hash = hash;
}

export function consumeConfirmedHash(hash: string) {
  const confirmed = confirmedHash === hash;
  confirmedHash = undefined;
  return confirmed;
}

function beforeUnload(event: BeforeUnloadEvent) {
  event.preventDefault();
}

export function usePendingChanges(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const form = Symbol();
    pendingForms.add(form);
    window.addEventListener('beforeunload', beforeUnload);
    return () => {
      pendingForms.delete(form);
      if (!pendingForms.size) window.removeEventListener('beforeunload', beforeUnload);
    };
  }, [dirty]);
}

export function hasPendingChanges() { return pendingForms.size > 0; }

export function confirmPendingChanges() {
  if (!hasPendingChanges()) return true;
  const feedback = useFeedbackStore.getState();
  if (feedback.confirmDialog) return false;
  return feedback.confirm({
    title: 'Несохранённые изменения',
    message: 'При переходе несохранённые изменения будут потеряны.',
    confirmLabel: 'Продолжить',
    cancelLabel: 'Остаться'
  });
}
