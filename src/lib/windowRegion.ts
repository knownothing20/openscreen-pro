import { MIN_REGION_SIZE, type RegionRect } from "./regionSource";

export interface WindowFrame {
	handle: string;
	pid: number;
	width: number;
	height: number;
}
export type WindowPreview = WindowFrame & { image: string; layout?: string };

export const layoutPattern = /^v1(?:,[1-9]\d{0,7}){0,8}$/;

// Keep the tolerance in sync with crop_layout.h. An old preset has no baseline.
export function layoutChanged(previous?: string, current?: string) {
	if (!previous || !current) return false;
	const before = previous.split(",").slice(1).map(Number);
	const after = current.split(",").slice(1).map(Number);
	return before.length !== after.length || before.some((x, i) => Math.abs(x - after[i]) > 6);
}

export type CropControl = "border" | "preview";

export function isWindowRegion(id?: string | null) {
	return id?.startsWith("window-region:") === true;
}

export function windowRegionId(frame: WindowFrame, rect: RegionRect, audio: boolean) {
	const { handle, pid, width, height } = frame;
	return [
		"window-region",
		handle,
		pid,
		width,
		height,
		rect.x,
		rect.y,
		rect.width,
		rect.height,
		Number(audio),
	].join(":");
}

export function parseWindowRegion(id?: string | null) {
	if (!id || !isWindowRegion(id)) return null;
	const parts = id.split(":").slice(1);
	if (parts.length !== 9 || parts.some((s) => !/^(0|[1-9]\d{0,9})$/.test(s))) return null;
	const [handle, pid, width, height, x, y, w, h, audio] = parts.map(Number);
	if (
		!handle ||
		!pid ||
		pid > 0xffffffff ||
		handle > 0xffffffff ||
		width * height > 32_000_000 ||
		w < MIN_REGION_SIZE ||
		h < MIN_REGION_SIZE ||
		w % 2 ||
		h % 2 ||
		x + w > width ||
		y + h > height ||
		audio > 1
	)
		return null;
	return {
		handle: parts[0],
		pid,
		width,
		height,
		rect: { x, y, width: w, height: h },
		audio: audio === 1,
	};
}

// The displayed image may be scaled independently of monitor DPI. Round both
// edges inward and keep only complete H.264 chroma pairs.
export function cropFromPreview(
	frame: WindowFrame,
	bounds: RegionRect,
	start: number[],
	end: number[],
) {
	const edge = (n: number, origin: number, size: number, pixels: number) =>
		Math.max(0, Math.min(pixels, ((n - origin) / size) * pixels));
	const xs = [start[0], end[0]].map((n) => edge(n, bounds.x, bounds.width, frame.width));
	const ys = [start[1], end[1]].map((n) => edge(n, bounds.y, bounds.height, frame.height));
	const x = Math.ceil(Math.min(...xs)),
		y = Math.ceil(Math.min(...ys));
	return {
		x,
		y,
		width: Math.max(0, Math.floor((Math.max(...xs) - x) / 2) * 2),
		height: Math.max(0, Math.floor((Math.max(...ys) - y) / 2) * 2),
	};
}
