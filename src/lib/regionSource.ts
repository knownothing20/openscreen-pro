/**
 * Region ("record just this part of the screen") sources.
 *
 * A region is not a capturer source of its own: it is a rectangle cut out of a
 * display. It is carried through the same selection pipeline as screens and
 * windows by encoding the display id and the rectangle into the source id, so
 * `lastSource` persistence, broadcast to the HUD and the instant-record path
 * all work without a second channel.
 *
 * Coordinates in the id are DIPs in Electron's virtual-screen space (the same
 * space `screen.getAllDisplays()` reports). The main process converts them to
 * physical pixels right before handing them to the Windows capture helper.
 */
export interface RegionRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export const MIN_REGION_SIZE = 16;
export const REGION_SOURCE_PREFIX = "region:";

export function isRegionSourceId(id?: string | null): id is string {
	return typeof id === "string" && id.startsWith(REGION_SOURCE_PREFIX);
}

export function buildRegionSourceId(displayId: string | number, rect: RegionRect): string {
	const x = Math.round(rect.x);
	const y = Math.round(rect.y);
	const width = Math.max(1, Math.round(rect.width));
	const height = Math.max(1, Math.round(rect.height));
	return `${REGION_SOURCE_PREFIX}${displayId}:${x}:${y}:${width}:${height}`;
}

export function parseRegionSourceId(
	id?: string | null,
): { displayId: string; rect: RegionRect } | null {
	if (!isRegionSourceId(id)) return null;
	const parts = id.slice(REGION_SOURCE_PREFIX.length).split(":");
	if (parts.length !== 5) return null;
	const [displayId, rawX, rawY, rawWidth, rawHeight] = parts;
	if (![displayId, rawX, rawY, rawWidth, rawHeight].every((part) => /^-?\d+$/.test(part)))
		return null;
	const [x, y, width, height] = [rawX, rawY, rawWidth, rawHeight].map(Number);
	if (![Number(displayId), x, y, width, height].every(Number.isSafeInteger)) return null;
	if (width < MIN_REGION_SIZE || height < MIN_REGION_SIZE) return null;
	return { displayId, rect: { x, y, width, height } };
}
