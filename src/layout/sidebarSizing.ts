export const SIDEBAR_DEFAULT_WIDTH = 192;
export const SIDEBAR_MIN_WIDTH = 176;
export const SIDEBAR_MAX_WIDTH = 384;
export const SIDEBAR_MOBILE_BREAKPOINT = 760;
const workspaceReserve = 768;

export function sidebarWidthLimit(workspaceWidth: number) {
  return Math.max(SIDEBAR_DEFAULT_WIDTH, Math.min(SIDEBAR_MAX_WIDTH, Math.floor(workspaceWidth - workspaceReserve)));
}

export function constrainSidebarWidth(width: number, limit = SIDEBAR_MAX_WIDTH) {
  const value = Number.isFinite(width) ? Math.round(width) : SIDEBAR_DEFAULT_WIDTH;
  return Math.max(SIDEBAR_MIN_WIDTH, Math.min(limit, value));
}

export function readSidebarWidth(value: string | null) {
  return value?.trim() ? constrainSidebarWidth(Number(value)) : SIDEBAR_DEFAULT_WIDTH;
}

export function sidebarKeyboardWidth(key: string, current: number, limit: number, fast = false) {
  const step = fast ? 32 : 16;
  if (key === 'Home') return SIDEBAR_MIN_WIDTH;
  if (key === 'End') return limit;
  if (key === 'ArrowLeft') return constrainSidebarWidth(current - step, limit);
  if (key === 'ArrowRight') return constrainSidebarWidth(current + step, limit);
  return undefined;
}
