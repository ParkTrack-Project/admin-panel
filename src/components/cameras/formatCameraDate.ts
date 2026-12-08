export function formatCameraDate(value?: string) {
  const date = new Date(value ?? '');
  return Number.isFinite(date.getTime()) ? date.toLocaleString('ru-RU') : '—';
}
