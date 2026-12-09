import { useSessionStore } from '@/auth/sessionStore';
import { useFeedbackStore } from '@/feedback/feedbackStore';
import { useStore } from '@/store/useStore';
import type { Id } from '@/types';

export function canEditWorkspaceZone(id: Id | undefined) {
  return id !== undefined && useSessionStore.getState().hasPermission(Number(id) < 0 ? 'zones.create' : 'zones.update');
}

export async function saveActiveFrameZone() {
  const state = useStore.getState();
  const id = state.activeZoneId;
  if (state.loading || state.tool === 'drawZone' || id === undefined || !canEditWorkspaceZone(id)) return false;
  const saved = await state.saveZone(id);
  const feedback = useFeedbackStore.getState();
  if (saved) feedback.success('Зона сохранена.');
  else feedback.error(useStore.getState().error || 'Не удалось сохранить зону.');
  return saved;
}
