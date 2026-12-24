/** Where a model's points appear on its picture. Kept apart from the drawing, which needs WebGL. */
import type { Point } from '../canvas/geometry';

export interface ModelView {
  yaw: number;
  pitch: number;
  /** Relative to the distance that fits the model exactly. */
  distance: number;
}

export interface Vector extends Point {
  z: number;
}

/** A sphere around the model. The camera looks at its middle. */
export interface ModelBounds {
  center: Vector;
  radius: number;
}

export const FIELD_OF_VIEW = 40;
const HALF = Math.tan((FIELD_OF_VIEW * Math.PI) / 360);

/** The camera's place, relative to the middle of the model. */
export function cameraAt({ yaw, pitch, distance }: ModelView, radius: number, aspect: number) {
  const fit = radius / Math.sin((FIELD_OF_VIEW * Math.PI) / 360);
  const length = fit * distance * Math.max(1, 1 / aspect);
  const flat = Math.cos(pitch) * length;
  return {
    x: Math.sin(yaw) * flat,
    y: Math.sin(pitch) * length,
    z: Math.cos(yaw) * flat,
    length,
  };
}

/** From 0 to 1 across and down the picture. Null for what is behind the camera. */
export function project(
  spot: Vector,
  { center, radius }: ModelBounds,
  view: ModelView,
  aspect: number,
): Point | null {
  const camera = cameraAt(view, radius, aspect);
  const [sinYaw, cosYaw] = [Math.sin(view.yaw), Math.cos(view.yaw)];
  const [sinPitch, cosPitch] = [Math.sin(view.pitch), Math.cos(view.pitch)];
  const dx = spot.x - center.x - camera.x;
  const dy = spot.y - center.y - camera.y;
  const dz = spot.z - center.z - camera.z;
  const right = dx * cosYaw - dz * sinYaw;
  const up = -dx * sinPitch * sinYaw + dy * cosPitch - dz * sinPitch * cosYaw;
  const depth = -(dx * cosPitch * sinYaw + dy * sinPitch + dz * cosPitch * cosYaw);
  if (depth <= 0) return null;
  return {
    x: (1 + right / (depth * HALF * aspect)) / 2,
    y: (1 - up / (depth * HALF)) / 2,
  };
}
