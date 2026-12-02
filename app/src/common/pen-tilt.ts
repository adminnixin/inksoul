import type { ResolvedBrush } from "./resolved-brush.ts";

interface PenOrientation { pointerType: string; tiltX?: number; tiltY?: number; twist?: number }

export function penTiltRotation(sample: PenOrientation, viewRotation = 0): number | undefined {
  const { tiltX, tiltY } = sample;
  if (sample.pointerType !== "pen" || tiltX == null || tiltY == null || !Number.isFinite(tiltX) || !Number.isFinite(tiltY)
      || Math.abs(tiltX) > 90 || Math.abs(tiltY) > 90 || (tiltX === 0 && tiltY === 0)) return undefined;
  const radians = Math.PI / 180;
  return Math.atan2(Math.tan(tiltY * radians), Math.tan(tiltX * radians)) - viewRotation;
}

// Tilt is screen-relative. Barrel roll is an offset from the chosen nib direction.
// A device without a twist axis reports zero, preserving the existing brush angle.
export function penNibRotation(sample: PenOrientation, brush: Pick<ResolvedBrush, "followTilt" | "followTwist" | "shapeRotation">, viewRotation = 0): number | undefined {
  if (sample.pointerType !== "pen") return undefined;
  const tilt = brush.followTilt ? penTiltRotation(sample, viewRotation) : undefined;
  const roll = sample.twist;
  if (!brush.followTwist || roll == null || !Number.isInteger(roll) || roll <= 0 || roll > 359) return tilt;
  return (tilt ?? brush.shapeRotation) + roll * Math.PI / 180;
}
