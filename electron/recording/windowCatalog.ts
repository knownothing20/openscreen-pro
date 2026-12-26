import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { DesktopCapturerSource, NativeImage } from "electron";
import { z } from "zod";

const row = z.object({
	handle: z
		.string()
		.regex(/^[1-9]\d{0,9}$/)
		.refine((h) => Number(h) <= 0xffffffff),
	pid: z.number().int().positive().max(0xffffffff),
	title: z.string().max(1024),
	app: z.string().max(4096),
	minimized: z.boolean(),
	auxiliary: z.boolean().optional(),
});
export type WindowEntry = z.infer<typeof row>;
export type PickerSource = DesktopCapturerSource & { nativeWindow?: WindowEntry };

export function parseCatalog(output: string) {
	const items: WindowEntry[] = [];
	for (const line of output.split(/\r?\n/)) {
		if (!line.trim()) continue;
		try {
			const parsed = row.safeParse(JSON.parse(line));
			if (parsed.success) items.push(parsed.data);
		} catch {
			/* One unusual caption must not discard other applications. */
		}
	}
	return items;
}

export async function readCatalog(helper: string) {
	const { stdout } = await promisify(execFile)(helper, ["--window-catalog"], {
		windowsHide: true,
		timeout: 2500,
		maxBuffer: 2 * 1024 * 1024,
		encoding: "utf8",
	});
	return parseCatalog(stdout);
}

export function windowHandle(id: string) {
	return /^window:(\d+):\d+$/.exec(id)?.[1];
}

// Match by HWND, never by title. Two documents or Electron apps may have identical names.
export function combineWindows(
	sources: DesktopCapturerSource[],
	entries: WindowEntry[],
	ownHandles: Set<string>,
	ownPid: number,
	empty: () => NativeImage,
): PickerSource[] {
	const byHandle = new Map(entries.map((entry) => [entry.handle, entry]));
	const seen = new Set<string>();
	const result: PickerSource[] = [];
	for (const source of sources) {
		const handle = windowHandle(source.id);
		if (!handle) {
			result.push(source);
			continue;
		}
		const entry = byHandle.get(handle);
		if (
			ownHandles.has(handle) ||
			entry?.pid === ownPid ||
			entry?.auxiliary ||
			source.id.endsWith(":1") ||
			seen.has(handle)
		)
			continue;
		seen.add(handle);
		result.push(
			entry
				? { ...source, name: source.name.trim() || entry.title || entry.app, nativeWindow: entry }
				: source,
		);
	}
	for (const entry of byHandle.values()) {
		const { handle, pid, title, app } = entry;
		if (
			entry.auxiliary ||
			ownHandles.has(handle) ||
			pid === ownPid ||
			seen.has(handle) ||
			(!title.trim() && !app)
		)
			continue;
		result.push({
			id: "window:" + handle + ":0",
			name: title.trim() || app,
			display_id: "",
			thumbnail: empty(),
			appIcon: empty(),
			nativeWindow: entry,
		});
	}
	return result;
}

// Empty NativeImage.toDataURL() can be "data:,". Some GPU-backed apps
// instead hand Chromium a transparent or entirely black bitmap.
export function imageUrl(image: NativeImage | null, checkBlack = false) {
	try {
		if (!image || image.isEmpty()) return null;
		if (checkBlack) {
			const pixels = image.toBitmap();
			let visible = false;
			for (let i = 0; i + 3 < pixels.length; i += 4) {
				if (pixels[i + 3] && (pixels[i] > 5 || pixels[i + 1] > 5 || pixels[i + 2] > 5)) {
					visible = true;
					break;
				}
			}
			if (!visible) return null;
		}
		const url = image.toDataURL();
		return /^data:image\/[^,]+,.+/.test(url) ? url : null;
	} catch {
		return null;
	}
}

export function parseThumbnail(data: Buffer, pid: number) {
	const offset = data.indexOf(10);
	if (offset <= 0 || offset > 40) return null;
	const header = /^(\d+) (\d+) (\d+)$/.exec(data.subarray(0, offset).toString("ascii"));
	if (!header || Number(header[1]) !== pid) return null;
	const width = Number(header[2]),
		height = Number(header[3]);
	if (
		width < 1 ||
		width > 320 ||
		height < 1 ||
		height > 180 ||
		data.length !== offset + 1 + width * height * 4
	)
		return null;
	return { width, height, bitmap: data.subarray(offset + 1) };
}

export function pickerStates(known: ReadonlyMap<string, PickerSource>, entries: WindowEntry[]) {
	const byHandle = new Map(entries.map((entry) => [entry.handle, entry]));
	const states: Record<string, boolean> = {};
	for (const [id, source] of known) {
		const prev = source.nativeWindow;
		if (!prev) continue;
		const current = byHandle.get(prev.handle);
		if (current && !current.auxiliary && current.pid === prev.pid) states[id] = current.minimized;
	}
	return states;
}

export async function restorePickerWindow(helper: string, entry: WindowEntry) {
	// Only the main process supplies this previously enumerated identity.
	await promisify(execFile)(helper, ["--restore-picker-window", entry.handle, String(entry.pid)], {
		windowsHide: true,
		timeout: 3500,
		maxBuffer: 1024,
	});
}

export async function readThumbnail(helper: string, entry: WindowEntry) {
	// The catalog is a snapshot. The helper checks the live PID and iconic
	// state before capture, including when the user restored via the taskbar.
	const { stdout } = await promisify(execFile)(
		helper,
		["--window-thumbnail", entry.handle, String(entry.pid)],
		{
			windowsHide: true,
			encoding: "buffer",
			timeout: 5000,
			maxBuffer: 320 * 180 * 4 + 64,
		},
	);
	return parseThumbnail(stdout, entry.pid);
}
