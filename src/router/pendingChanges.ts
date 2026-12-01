import { useEffect } from 'react';
import { useFeedbackStore } from '@/feedback/feedbackStore';

const pendingForms = new Set<symbol>();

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

export function confirmPendingChanges() {
  if (!pendingForms.size) return true;
  const feedback = useFeedbackStore.getState();
  if (feedback.confirmDialog) return false;
  return feedback.confirm({
    title: 'Несохранённые изменения',
    message: 'При переходе несохранённые изменения будут потеряны.',
    confirmLabel: 'Продолжить',
    cancelLabel: 'Остаться'
  });
}
