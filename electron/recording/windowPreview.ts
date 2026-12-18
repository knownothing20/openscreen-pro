import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { nativeImage } from "electron";
import type { WindowFrame } from "../../src/lib/windowRegion";

export async function readWindowFrame(helper: string, handle: string, pixels = false) {
	if (!/^[1-9]\d{0,9}$/.test(handle)) throw new Error("Invalid window handle");
	const { stdout } = await promisify(execFile)(
		helper,
		[pixels ? "--window-preview" : "--window-info", handle],
		{
			encoding: "buffer",
			windowsHide: true,
			timeout: 6500,
			maxBuffer: pixels ? 128_000_128 : 1024,
		},
	);
	const offset = stdout.indexOf(10);
	if (offset < 0 || offset > 48) throw new Error("Missing WGC frame metadata");
	const [pid, width, height] = stdout.subarray(0, offset).toString("ascii").split(" ").map(Number);
	if (
		![pid, width, height].every((n) => Number.isSafeInteger(n) && n > 0) ||
		width * height > 32_000_000 ||
		stdout.length !== offset + 1 + (pixels ? width * height * 4 : 0)
	)
		throw new Error("Invalid WGC frame");
	const frame: WindowFrame = { handle, pid, width, height };
	const image = pixels
		? nativeImage.createFromBitmap(stdout.subarray(offset + 1), { width, height }).toDataURL()
		: "";
	return { ...frame, image };
}
