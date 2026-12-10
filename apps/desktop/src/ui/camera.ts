// A camera over a flat drawing: where the drawing's top-left corner is in the view, and how
// much it is enlarged. A point (px, py) of the drawing is shown at (x + px·scale, y + py·scale).
//
// Pure: no DOM. The component measures the view and applies the camera as a transform.

export interface Camera {
  x: number;
  y: number;
  scale: number;
}

export interface Size {
  width: number;
  height: number;
}

export const MIN_SCALE = 0.3;
export const MAX_SCALE = 2.5;
/** One press of a zoom button or key. */
export const ZOOM_STEP = 1.25;
/** How much of the drawing stays in view, at the least, however far it is panned. */
const KEEP = 80;

export const clampScale = (scale: number) => Math.min(MAX_SCALE, Math.max(MIN_SCALE, scale));

/** Zooms by `factor`, keeping the drawing still under `point` (in view coordinates). */
export function zoomAt(camera: Camera, factor: number, point: { x: number; y: number }): Camera {
  const scale = clampScale(camera.scale * factor);
  const ratio = scale / camera.scale;
  return { x: point.x - (point.x - camera.x) * ratio, y: point.y - (point.y - camera.y) * ratio, scale };
}

/** Moves the camera so some of the drawing is always in view. */
export function clampCamera(camera: Camera, content: Size, view: Size): Camera {
  const along = (at: number, length: number, room: number) => {
    const keep = Math.min(KEEP, length, room);
    return Math.min(room - keep, Math.max(keep - length, at));
  };
  if (view.width <= 0 || view.height <= 0) return camera;
  return { ...camera, x: along(camera.x, content.width * camera.scale, view.width), y: along(camera.y, content.height * camera.scale, view.height) };
}

export interface Inset {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

const NO_INSET: Inset = { top: 0, right: 0, bottom: 0, left: 0 };

/**
 * The whole drawing in view, centred, never enlarged past `largest`. `inset` keeps it clear
 * of what sits over the view's edges (controls, captions).
 */
export function fitCamera(content: Size, view: Size, largest = 1, inset: Inset = NO_INSET): Camera {
  const room = { width: view.width - inset.left - inset.right, height: view.height - inset.top - inset.bottom };
  if (content.width <= 0 || content.height <= 0 || room.width <= 0 || room.height <= 0) return { x: 0, y: 0, scale: 1 };
  const scale = clampScale(Math.min(largest, room.width / content.width, room.height / content.height));
  return { x: inset.left + (room.width - content.width * scale) / 2, y: inset.top + (room.height - content.height * scale) / 2, scale };
}

/** The least panning that brings `rect` (in drawing coordinates) into view, `margin` from its edges. */
export function revealRect(camera: Camera, rect: { x: number; y: number; width: number; height: number }, view: Size, margin = 24): Camera {
  const along = (at: number, start: number, length: number, room: number) => {
    const from = at + start * camera.scale;
    const to = from + length * camera.scale;
    if (to - from > room - 2 * margin || from < margin) return at + margin - from;
    if (to > room - margin) return at - (to - (room - margin));
    return at;
  };
  if (view.width <= 0 || view.height <= 0) return camera;
  return { ...camera, x: along(camera.x, rect.x, rect.width, view.width), y: along(camera.y, rect.y, rect.height, view.height) };
}

/** How much one turn of the wheel zooms: smooth for a trackpad, a steady step for a mouse. */
export function wheelFactor(deltaY: number, deltaMode: number): number {
  const pixels = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * 400 : deltaY;
  return Math.exp(-Math.max(-100, Math.min(100, pixels)) * 0.0025);
}
