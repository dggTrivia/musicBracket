import type { ResultView } from "./share";
export function imageModes(count: number): ResultView[] {
  return [
    "full",
    ...(count > 16 ? ["top" as const] : []),
    ...(count > 8 ? ["top8" as const] : []),
  ];
}

export function imageShareLabel(mode: ResultView) {
  return mode === "top8"
    ? "Final 8 image"
    : mode === "top"
      ? "Final 16 image"
      : "full result image";
}
