import type { LogicalPageBounds } from "../../types/domain";
import { extractVectorSnapGeometry } from "./pdfVectorSnap";

interface VectorSnapWorkerRequest {
  id: number;
  fnArray: readonly number[];
  argsArray: readonly unknown[];
  viewportTransform: readonly number[];
  bounds: LogicalPageBounds;
}

addEventListener("message", (event: MessageEvent<VectorSnapWorkerRequest>) => {
  const { id, fnArray, argsArray, viewportTransform, bounds } = event.data;
  const data = extractVectorSnapGeometry(fnArray, argsArray, viewportTransform, bounds);
  postMessage({ id, data }, { transfer: [data.vertices.buffer, data.segments.buffer] });
});
