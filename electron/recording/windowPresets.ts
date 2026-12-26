import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { layoutPattern } from "../../src/lib/windowRegion";

const nameSchema = z
	.string()
	.trim()
	.min(1)
	.max(48)
	.regex(/^[\p{L}\p{N} _().-]+$/u);
const size = z.number().int().min(16).max(32000000);
const even = size.multipleOf(2);
const presetSchema = z
	.object({
		name: nameSchema,
		width: size,
		height: size,
		audio: z.boolean(),
		layout: z.string().regex(layoutPattern).optional(),
		rect: z.object({
			x: z.number().int().nonnegative(),
			y: z.number().int().nonnegative(),
			width: even,
			height: even,
		}),
	})
	.refine(
		(p) =>
			p.width * p.height <= 32000000 &&
			p.rect.x + p.rect.width <= p.width &&
			p.rect.y + p.rect.height <= p.height,
	);
export type WindowPreset = z.infer<typeof presetSchema>;
export type PresetAction =
	| { type: "list" }
	| { type: "save"; preset: WindowPreset }
	| { type: "remove"; name: string };
const catalog = z.array(presetSchema).max(100);

export function createWindowPresetStore(profile: string) {
	const file = path.join(profile, "window-presets.json");
	let previous = Promise.resolve();
	async function change(action: PresetAction) {
		let items: WindowPreset[] = [];
		try {
			items = catalog.parse(JSON.parse(await readFile(file, "utf8")));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
		}
		if (action.type === "list") return items;
		if (action.type === "save") {
			const row = presetSchema.parse(action.preset);
			if (items.some((p) => p.name === row.name)) throw new Error("Preset name already used");
			items = catalog.parse([...items, row]);
		} else if (action.type === "remove") {
			const name = nameSchema.parse(action.name);
			items = items.filter((p) => p.name !== name);
		} else throw new Error("Invalid preset action");
		await mkdir(profile, { recursive: true });
		await writeFile(file + ".tmp", JSON.stringify(items, null, 2));
		await rename(file + ".tmp", file);
		return items;
	}
	return (action: PresetAction) => {
		const task = previous.then(() => change(action));
		previous = task.then(
			() => undefined,
			() => undefined,
		);
		return task;
	};
}
