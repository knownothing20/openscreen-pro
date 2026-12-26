import type { NativeImage } from "electron";
import { describe, expect, it } from "vitest";
import { resolveLiveRecordingSource } from "../recording-source-settings";
import {
	combineWindows,
	imageUrl,
	parseCatalog,
	parseThumbnail,
	pickerStates,
} from "./windowCatalog";

const empty = () => ({ isEmpty: () => true }) as NativeImage;
const source = (id: string, name = "openscreen") => ({
	id,
	name,
	display_id: "",
	appIcon: empty(),
	thumbnail: empty(),
});
const codex = { handle: "101", pid: 44, title: "", app: "Codex", minimized: false };
describe("Windows picker inventory", () => {
	it("restores missing untitled Codex, removes picker and HUD by handle or PID, and preserves other names", () => {
		const native = [
			codex,
			{ ...codex, handle: "102", title: "Codex — One" },
			{ ...codex, handle: "103", pid: 777 },
			{ ...codex, handle: "105", auxiliary: true },
		];
		const items = combineWindows(
			[
				source("screen:0:0"),
				source("window:11:1"),
				source("window:12:0"),
				source("window:103:0"),
				source("window:105:0", "tray message sink"),
				source("window:102:0", "Codex — One"),
				source("window:15:0"),
			],
			native,
			new Set(["12"]),
			777,
			empty,
		);
		expect(items.map((s) => s.id)).toEqual([
			"screen:0:0",
			"window:102:0",
			"window:15:0",
			"window:101:0",
		]);
		expect(items.at(-1)?.name).toBe("Codex");
		expect(items[1].name).toBe("Codex — One");
		expect(resolveLiveRecordingSource(items[3], items)?.id).toBe("window:101:0");
	});
	it("keeps matching Electron thumbnails and only one copy per handle", () => {
		const original = source("window:101:0", "Thread");
		const merged = combineWindows([original, original], [codex], new Set(), 1, empty);
		expect(merged).toHaveLength(1);
		expect(merged[0].thumbnail).toBe(original.thumbnail);
		expect(merged[0].nativeWindow).toEqual(codex);
	});
	it("ignores malformed rows and invalid handles without losing valid rows", () => {
		expect(
			parseCatalog(
				["not-json", JSON.stringify({ ...codex, handle: "0" }), JSON.stringify(codex)].join("\r\n"),
			),
		).toEqual([codex]);
	});
	it("rejects missing, empty, black, transparent and damaged native images", () => {
		const fake = (pixels: number[], url = "data:image/png;base64,abc") =>
			({
				isEmpty: () => false,
				toBitmap: () => Buffer.from(pixels),
				toDataURL: () => url,
			}) as NativeImage;
		for (const img of [
			null,
			empty(),
			fake([0, 0, 0, 255]),
			fake([100, 50, 10, 0]),
			fake([34, 22, 11, 255], "data:,"),
			{} as NativeImage,
		])
			expect(imageUrl(img, true)).toBeNull();
		expect(imageUrl(fake([10, 10, 10, 255]), true)).toContain("data:image/png");
	});
	it("accepts only bounded BGRA frames belonging to the requested PID", () => {
		const raw = Buffer.concat([Buffer.from("44 2 1\n"), Buffer.alloc(8)]);
		expect(parseThumbnail(raw, 44)?.width).toBe(2);
		expect(parseThumbnail(raw, 43)).toBeNull();
		expect(parseThumbnail(raw.subarray(0, -1), 44)).toBeNull();
		expect(
			parseThumbnail(Buffer.concat([Buffer.from("44 321 1\n"), Buffer.alloc(321 * 4)]), 44),
		).toBeNull();
	});
});

it("refreshes minimized status only while the same PID still owns the listed window", () => {
	const item = { ...source("window:101:0"), nativeWindow: { ...codex, minimized: true } };
	const known = new Map([[item.id, item]]);
	expect(pickerStates(known, [codex])).toEqual({ [item.id]: false });
	expect(pickerStates(known, [{ ...codex, pid: 200 }])).toEqual({});
	expect(pickerStates(known, [{ ...codex, auxiliary: true }])).toEqual({});
});
