import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
import { PageGridLines } from "./PageGridLines";

const shape = vi.hoisted(() =>
  vi.fn<(props: { sceneFunc: (context: unknown, node: unknown) => void }) => null>(() => null),
);
vi.mock("react-konva", () => ({ Shape: shape }));
vi.mock("./canvasVisualRoles", () => ({ useCanvasVisualRoles: () => ({ pageGrid: "#aaa" }) }));

it("draws one noninteractive path at a constant screen thickness deep into a large page", () => {
  renderToStaticMarkup(
    <PageGridLines
      grid="fine"
      zoom={8}
      width={5000}
      height={4000}
      range={{ left: 3000, right: 3010, top: 2000, bottom: 2005 }}
    />,
  );
  expect(shape).toHaveBeenCalledOnce();
  const props = shape.mock.calls[0]![0];
  expect(props).toMatchObject({
    name: "page-grid",
    listening: false,
    strokeWidth: 0.125,
    stroke: "#aaa",
  });
  const ctx = { beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(), strokeShape: vi.fn() };
  const node = {};
  props.sceneFunc(ctx, node);
  expect(ctx.beginPath).toHaveBeenCalledOnce();
  expect(ctx.moveTo.mock.calls).toEqual([
    [3000, 0],
    [3005, 0],
    [0, 2000],
  ]);
  expect(ctx.lineTo.mock.calls).toEqual([
    [3000, 4000],
    [3005, 4000],
    [5000, 2000],
  ]);
  expect(ctx.strokeShape).toHaveBeenCalledExactlyOnceWith(node);
  shape.mockClear();
  renderToStaticMarkup(<PageGridLines grid="fine" zoom={1} width={5} height={5} />);
  expect(shape).not.toHaveBeenCalled();
});
