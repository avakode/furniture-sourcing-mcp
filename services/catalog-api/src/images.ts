import type { ImageView } from "./contract";
import type { RawPiece } from "./catalog";

export function renderImage(p: RawPiece, view: ImageView): string {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 900"><rect width="1200" height="900" fill="#eee"/><text x="600" y="450" text-anchor="middle">${p.id} ${view}</text></svg>`;
}
