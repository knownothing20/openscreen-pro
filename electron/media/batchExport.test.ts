import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { batchNames } from "../../src/lib/exporter/batchNames";
import { createBatchPaths } from "./batchExport";

it("keeps Chinese labels, handles reserved devices, extensions and duplicate labels", () => {
	expect(
		batchNames([" 微信.mp4 ", "微信", "微信 (2)", "NUL", "COM1.txt", "A", "a", ""], "gif"),
	).toEqual([
		"微信.gif",
		"微信 (2).gif",
		"微信 (2) (2).gif",
		"_NUL.gif",
		"_COM1.txt.gif",
		"A.gif",
		"a (2).gif",
		"Clip-08.gif",
	]);
	expect(batchNames(["A".repeat(120), "a".repeat(120)], "mp4")[1]).toBe(
		"a".repeat(56) + " (2).mp4",
	);
	expect(() => batchNames(["clip"], "exe" as "mp4")).toThrow();
	expect(() => batchNames([], "gif")).toThrow();
});

it("confines all labels inside a fresh folder and leaves the previous batch intact", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "openscreen-batch-"));
	try {
		const labels = ["开头", "../x", String.raw`..\..\tmp.mp4`, "C:stream", "tail. ", ".."];
		const paths = await createBatchPaths(root, labels, "mp4");
		const dir = path.dirname(paths[0]);
		expect(path.dirname(dir)).toBe(root);
		for (const file of paths) {
			expect(path.dirname(file)).toBe(dir);
			expect(path.basename(file)).not.toMatch(/[\\/<>:"|?*]/);
			await writeFile(file, "kept", { flag: "wx" });
		}
		const next = await createBatchPaths(root, labels, "mp4");
		expect(path.dirname(next[0])).not.toBe(dir);
		expect(await readFile(paths[0], "utf8")).toBe("kept");
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
