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

export function screenToImage(x: number, y: number, v: View) {
  return { x: (x - v.offsetX)/v.scale, y: (y - v.offsetY)/v.scale };
}

export function imageToScreen(x: number, y: number, v: View) {
  return { x: x*v.scale + v.offsetX, y: y*v.scale + v.offsetY };
}
