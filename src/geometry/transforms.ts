export type View = { scale: number; offsetX: number; offsetY: number };
type ViewportSize = { w: number; h: number };
type ImageSize = { naturalWidth: number; naturalHeight: number };

export function fitImageView(image: ImageSize, viewport: ViewportSize, nativeScale = false): View {
  const scale = nativeScale ? 1 : Math.min(viewport.w / image.naturalWidth, viewport.h / image.naturalHeight, 1);
  return {
    scale,
    offsetX: (viewport.w - image.naturalWidth * scale) / 2,
    offsetY: (viewport.h - image.naturalHeight * scale) / 2
  };
}

export function resizeImageView(view: View, image: ImageSize, previous: ViewportSize, next: ViewportSize): View {
  const fitted = fitImageView(image, previous);
  if (Math.abs(view.scale - fitted.scale) < 1e-6 && Math.abs(view.offsetX - fitted.offsetX) <= 1 && Math.abs(view.offsetY - fitted.offsetY) <= 1) {
    return fitImageView(image, next);
  }
  // Keep the image point at the center of a manually positioned or zoomed view.
  return { scale: view.scale, offsetX: view.offsetX + (next.w - previous.w) / 2, offsetY: view.offsetY + (next.h - previous.h) / 2 };
}

type ScreenPoint = { x: number; y: number };

// Keep the image point beneath the previous gesture center beneath the new
// center. This applies to both anchored wheel zoom and moving pinch gestures.
export function zoomImageView(view: View, factor: number, from: ScreenPoint, to = from): View {
  const scale = factor < 1
    ? Math.min(view.scale, Math.max(0.01, view.scale * factor))
    : Math.max(view.scale, Math.min(12, view.scale * factor));
  return {
    scale,
    offsetX: to.x - (from.x - view.offsetX) * scale / view.scale,
    offsetY: to.y - (from.y - view.offsetY) * scale / view.scale
  };
}

export function screenToImage(x: number, y: number, v: View) {
  return { x: (x - v.offsetX)/v.scale, y: (y - v.offsetY)/v.scale };
}

export function imageToScreen(x: number, y: number, v: View) {
  return { x: x*v.scale + v.offsetX, y: y*v.scale + v.offsetY };
}

// Move only as far as necessary to keep the keyboard cursor/selected vertex
// visible. Do not change the user's chosen zoom.
export function revealImagePoint(view: View, point: ScreenPoint, viewport: ViewportSize, margin = 24): View {
  const screen = imageToScreen(point.x, point.y, view);
  const mx = Math.min(margin, viewport.w / 2), my = Math.min(margin, viewport.h / 2);
  const x = Math.max(mx, Math.min(viewport.w - mx, screen.x));
  const y = Math.max(my, Math.min(viewport.h - my, screen.y));
  return { scale: view.scale, offsetX: view.offsetX + x - screen.x, offsetY: view.offsetY + y - screen.y };
}
