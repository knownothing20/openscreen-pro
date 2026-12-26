import { mkdir, mkdtemp, rm, truncate, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { interruptedExports, manageStorage, rememberExport } from "./editorStorage";

it("limits only generated peaks, evicts oldest first and keeps unrelated media and working exports", async () => {
	const root = await mkdtemp(path.join(tmpdir(), "editor-cache-"));
	try {
		const cache = path.join(root, "audio-peaks");
		await mkdir(cache);
		const old = path.join(cache, "a".repeat(32) + ".f32"),
			fresh = path.join(cache, "b".repeat(32) + ".f32");
		for (const f of [old, fresh]) {
			await writeFile(f, "");
			await truncate(f, 33 * 1048576);
		}
		await utimes(old, 1, 1);
		for (const f of ["keep.mp4", "keep.f32", "project.axcut", "raw.webm"])
			await writeFile(path.join(cache, f), "x");
		const trash = vi.fn(async (file: string) => {
			if (file !== old && file !== fresh) throw Error("outside");
			await rm(file);
		});
		expect(await manageStorage(root, { op: "inspect" }, trash)).toMatchObject({ count: 2, mb: 0 });
		await expect(manageStorage(root, { op: "limit", mb: -1 }, trash)).rejects.toThrow();
		expect(trash).not.toHaveBeenCalled();
		expect(await manageStorage(root, { op: "limit", mb: 64 }, trash)).toMatchObject({
			count: 1,
			mb: 64,
		});
		expect(trash).toHaveBeenCalledWith(old);
		expect(await manageStorage(root, { op: "clear" }, trash)).toMatchObject({
			count: 0,
			failed: 0,
		});
		expect(trash).toHaveBeenCalledTimes(2);
		await rememberExport(root, root);
		await writeFile(path.join(root, ".openscreen-mp4-" + process.pid + "-2.partial.mp4"), "live");
		await writeFile(path.join(root, "movie.mp4"), "done");
		expect(await interruptedExports(root)).toEqual([]);
		const orphan = path.join(root, ".openscreen-mp4-48152-1.partial.mp4");
		await writeFile(orphan, "preserve");
		const probe = vi.spyOn(process, "kill").mockImplementation((pid, signal) => {
			if (pid === 48152 && signal === 0) throw Object.assign(new Error("gone"), { code: "ESRCH" });
			return true;
		});
		try {
			expect(await interruptedExports(root)).toEqual([orphan]);
			expect(trash).toHaveBeenCalledTimes(2);
		} finally {
			probe.mockRestore();
		}
	} finally {
		await rm(root, { recursive: true, force: true });
	}
});
