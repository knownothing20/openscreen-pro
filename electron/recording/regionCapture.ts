import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { MIN_REGION_SIZE, parseRegionSourceId, type RegionRect } from "../../src/lib/regionSource";

type Monitor = { id: number; bounds: RegionRect; scaleFactor: number; rotation: number };

export function regionDisplayKey(display: Monitor) {
	const { x, y, width, height } = display.bounds;
	return [display.id, x, y, width, height, display.scaleFactor, display.rotation].join(":");
}

export function containsRegion(bounds: RegionRect, rect: RegionRect) {
	return (
		[rect.x, rect.y, rect.width, rect.height].every(Number.isSafeInteger) &&
		rect.width >= MIN_REGION_SIZE &&
		rect.height >= MIN_REGION_SIZE &&
		rect.x >= bounds.x &&
		rect.y >= bounds.y &&
		rect.x <= bounds.x + bounds.width - rect.width &&
		rect.y <= bounds.y + bounds.height - rect.height
	);
}

// A stored selection is valid only in the layout in which the user drew it.
// An old descriptor without a display snapshot requires one fresh selection.
export function resolveRegionDisplay(
	id: string,
	displayId: string | undefined | null,
	key: unknown,
	displays: readonly Monitor[],
) {
	const region = parseRegionSourceId(id);
	if (!region || region.displayId !== displayId) return null;
	const display = displays.find((d) => String(d.id) === displayId);
	if (!display || regionDisplayKey(display) !== key || !containsRegion(display.bounds, region.rect))
		return null;
	return { display, rect: region.rect };
}

// Convert local DIP edges inward. The virtual origin must be converted by
// Electron, never multiplied by the scale of a secondary monitor.
export function physicalRegionCrop(display: Monitor, rect: RegionRect, physicalBounds: RegionRect) {
	if (!containsRegion(display.bounds, rect)) return null;
	const left = rect.x - display.bounds.x;
	const top = rect.y - display.bounds.y;
	const scale = display.scaleFactor;
	const x = Math.ceil(left * scale);
	const y = Math.ceil(top * scale);
	const right = Math.min(physicalBounds.width, Math.floor((left + rect.width) * scale));
	const bottom = Math.min(physicalBounds.height, Math.floor((top + rect.height) * scale));
	const width = Math.floor((right - x) / 2) * 2;
	const height = Math.floor((bottom - y) / 2) * 2;
	if (width < 2 || height < 2 || ![x, y, width, height].every(Number.isSafeInteger)) return null;
	return { x, y, width, height };
}

export async function supportsRegionCapture(helperPath: string) {
	try {
		const { stdout } = await promisify(execFile)(helperPath, ["--region-capabilities"], {
			timeout: 3000,
			windowsHide: true,
		});
		return stdout.trim() === "region-physical-v1";
	} catch {
		return false;
	}
}

export function cropConfirmed(output: string, crop: RegionRect) {
	for (const line of output.split(/\r?\n/)) {
		if (!line.includes('"capture-crop"')) continue;
		try {
			const event = JSON.parse(line);
			return (
				event.event === "capture-crop" &&
				event.schemaVersion === 2 &&
				event.x === crop.x &&
				event.y === crop.y &&
				event.width === crop.width &&
				event.height === crop.height &&
				Number.isSafeInteger(event.frameWidth) &&
				Number.isSafeInteger(event.frameHeight) &&
				crop.x + crop.width <= event.frameWidth &&
				crop.y + crop.height <= event.frameHeight
			);
		} catch {
			return false;
		}
	}
	return false;
}
