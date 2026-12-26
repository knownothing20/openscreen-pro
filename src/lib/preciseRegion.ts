import { MIN_REGION_SIZE as MIN, type RegionRect } from "./regionSource";

export type FrameSize = Pick<RegionRect, "width" | "height">;
export const ratios = ["", "16:9", "9:16", "1:1", "4:3"] as const;
export type Ratio = (typeof ratios)[number];
export const grips = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
export type Grip = (typeof grips)[number] | "move" | "draw";
export type Point = { x: number; y: number };
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

// Fit in source units. A window encoder needs both extents even, not the origin.
export function fitSize(
	w: number,
	h: number,
	bounds: FrameSize,
	ratio: Ratio,
	step: number,
	axis: "width" | "height" | "both" = "both",
): FrameSize | null {
	if (bounds.width < MIN || bounds.height < MIN) return null;
	if (!ratio) {
		const fit = (n: number, max: number) =>
			step * clamp(Math.floor(n / step), MIN / step, Math.floor(max / step));
		return { width: fit(w, bounds.width), height: fit(h, bounds.height) };
	}
	const [a, b] = ratio.split(":").map(Number);
	const min = Math.ceil(MIN / (Math.min(a, b) * step));
	const max = Math.floor(Math.min(bounds.width / a, bounds.height / b) / step);
	if (max < min) return null;
	const value = axis === "width" ? w / a : axis === "height" ? h / b : Math.min(w / a, h / b);
	const k = step * clamp(Math.floor(value / step), min, max);
	return { width: k * a, height: k * b };
}

export function editRect(
	box: RegionRect,
	key: keyof RegionRect,
	value: number,
	frame: FrameSize,
	ratio: Ratio,
	step: number,
): RegionRect {
	if (!Number.isFinite(value)) return box;
	if (key === "x" || key === "y")
		return {
			...box,
			[key]: clamp(
				Math.round(value),
				0,
				key === "x" ? frame.width - box.width : frame.height - box.height,
			),
		};
	const size = fitSize(
		key === "width" ? value : box.width,
		key === "height" ? value : box.height,
		frame,
		ratio,
		step,
		key,
	);
	if (!size) return box;
	return {
		...size,
		x: Math.min(box.x, frame.width - size.width),
		y: Math.min(box.y, frame.height - size.height),
	};
}
export interface Drag {
	grip: Grip;
	anchor: Point;
	initial: RegionRect | null;
}
export function dragRegion(
	{ grip, anchor, initial: r }: Drag,
	point: Point,
	frame: FrameSize,
	ratio: Ratio,
	step: number,
): RegionRect | null {
	const dx = Math.round(point.x - anchor.x),
		dy = Math.round(point.y - anchor.y);
	if (grip === "move" && r)
		return {
			...r,
			x: clamp(r.x + dx, 0, frame.width - r.width),
			y: clamp(r.y + dy, 0, frame.height - r.height),
		};
	if (grip === "draw" || !r) {
		const x = Math.ceil(Math.min(anchor.x, point.x)),
			y = Math.ceil(Math.min(anchor.y, point.y));
		const right = Math.floor(Math.max(anchor.x, point.x)),
			bottom = Math.floor(Math.max(anchor.y, point.y));
		const size = fitSize(
			right - x,
			bottom - y,
			{ width: right - x, height: bottom - y },
			ratio,
			step,
		);
		return size
			? {
					...size,
					x: point.x < anchor.x ? right - size.width : x,
					y: point.y < anchor.y ? bottom - size.height : y,
				}
			: null;
	}
	const left = grip.includes("w"),
		top = grip.includes("n"),
		horizontal = left || grip.includes("e"),
		vertical = top || grip.includes("s");
	const bounds = {
		width: left ? r.x + r.width : frame.width - r.x,
		height: top ? r.y + r.height : frame.height - r.y,
	};
	const size = fitSize(
		r.width + (horizontal ? (left ? -dx : dx) : 0),
		r.height + (vertical ? (top ? -dy : dy) : 0),
		bounds,
		ratio,
		step,
		!horizontal ? "height" : !vertical ? "width" : "both",
	);
	return size
		? {
				...size,
				x: left ? r.x + r.width - size.width : r.x,
				y: top ? r.y + r.height - size.height : r.y,
			}
		: r;
}
