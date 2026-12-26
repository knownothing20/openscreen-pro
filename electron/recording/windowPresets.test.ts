import { execFileSync } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { createWindowPresetStore } from "./windowPresets";

it("serializes saves, rejects mismatches and exposes the preview profile to the CLI", async () => {
	const root = await mkdtemp(join(tmpdir(), "openscreen-presets-"));
	try {
		const store = createWindowPresetStore(join(root, "OpenScreen-2.5-Preview"));
		const preset = {
			name: "微信 课堂",
			layout: "v1,150,620",
			width: 800,
			height: 601,
			audio: true,
			rect: { x: 17, y: 20, width: 640, height: 360 },
		};
		const save = (name: string) => store({ type: "save", preset: { ...preset, name } });
		await Promise.all([save(preset.name), save("Second")]);
		await expect(save("Second")).rejects.toThrow();
		await expect(
			store({
				type: "save",
				preset: { ...preset, name: "invalid layout", layout: "not a divider" },
			}),
		).rejects.toThrow();
		await store({ type: "save", preset: { ...preset, name: "legacy", layout: undefined } });
		expect((await store({ type: "list" })).at(-1)?.layout).toBeUndefined();
		await store({ type: "remove", name: "legacy" });
		await expect(save("../x")).rejects.toThrow();
		for (const width of [801, 800, 15, 21])
			await expect(
				store({
					type: "save",
					preset: { ...preset, name: "bad", rect: { ...preset.rect, width } },
				}),
			).rejects.toThrow();
		expect(await store({ type: "remove", name: "Second" })).toEqual([preset]);
		const result = JSON.parse(
			execFileSync(process.execPath, ["scripts/openscreen-window.mjs", "presets"], {
				env: { ...process.env, LOCALAPPDATA: root },
				windowsHide: true,
				encoding: "utf8",
			}),
		);
		expect(result.items).toEqual([
			{ name: preset.name, width: 800, height: 601, crop: "17,20,640,360", audio: "app" },
		]);
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
