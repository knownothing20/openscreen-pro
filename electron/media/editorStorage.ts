import { lstat, mkdir, readdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { classifyExportTempName, probeProcessState } from "../exportTempSweep";

export type StorageCommand = { op: "inspect" | "clear" } | { op: "limit"; mb: number };
export type StorageSummary = {
	bytes: number;
	count: number;
	mb: number;
	failed: number;
	interrupted: string[];
};
type Trash = (file: string) => Promise<void>;
const MiB = 1024 * 1024;
const limits = [0, 64, 256, 512, 1024];
const config = (root: string) => path.join(root, "editor-cache-limit.json");
const recent = (root: string) => path.join(root, "editor-export-folders.json");
let serial = Promise.resolve();
function locked<T>(fn: () => Promise<T>) {
	const task = serial.then(fn);
	serial = task.then(
		() => undefined,
		() => undefined,
	);
	return task;
}
async function save(file: string, value: unknown) {
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file + ".tmp", JSON.stringify(value));
	await rename(file + ".tmp", file);
}
async function readLimit(root: string) {
	try {
		const n = JSON.parse(await readFile(config(root), "utf8"));
		return limits.includes(n) ? Number(n) : 0;
	} catch {
		return 0;
	}
}
async function recentFolders(root: string): Promise<string[]> {
	try {
		const data = JSON.parse(await readFile(recent(root), "utf8"));
		return Array.isArray(data)
			? data
					.filter((s) => typeof s === "string" && path.isAbsolute(s) && !s.startsWith("\\\\"))
					.slice(0, 5)
			: [];
	} catch {
		return [];
	}
}
// Never let a failed preference write block an export. Only remember directories
// of validated export destinations. No renderer command accepts arbitrary paths.
export function rememberExport(root: string, dir: string) {
	return locked(async () => {
		if (!path.isAbsolute(dir) || dir.startsWith("\\\\")) return;
		const previous = await recentFolders(root);
		await save(recent(root), [dir, ...previous.filter((p) => p !== dir)].slice(0, 5));
	}).catch(() => undefined);
}
export async function interruptedExports(root: string) {
	const files: string[] = [];
	for (const dir of await recentFolders(root)) {
		try {
			if (!(await lstat(dir)).isDirectory()) continue;
			for (const entry of await readdir(dir, { withFileTypes: true })) {
				if (!entry.isFile()) continue;
				const match = classifyExportTempName(entry.name);
				const pid =
					match?.pid ?? Number(/^\.openscreen-mp4-(\d+)-\d+\.partial\.mp4$/i.exec(entry.name)?.[1]);
				if (!Number.isSafeInteger(pid) || pid < 1 || probeProcessState(pid) !== "dead") continue;
				files.push(path.join(dir, entry.name));
			}
		} catch {
			/* A removable drive may be offline. */
		}
	}
	return files;
}

async function scan(root: string) {
	const dir = path.join(root, "audio-peaks");
	const files = [];
	try {
		if (!(await lstat(dir)).isDirectory()) return [];
		for (const f of await readdir(dir, { withFileTypes: true })) {
			if (!f.isFile() || !/^[a-f0-9]{32}\.f32$/.test(f.name)) continue;
			const file = path.join(dir, f.name);
			const info = await lstat(file).catch(() => null);
			if (info?.isFile() && info.nlink === 1 && info.size % 4 === 0) files.push({ file, info });
		}
	} catch (e) {
		if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
	}
	return files.sort((a, b) => a.info.mtimeMs - b.info.mtimeMs);
}

async function trim(root: string, cap: number, trash: Trash) {
	const rows = await scan(root);
	let bytes = rows.reduce((n, r) => n + r.info.size, 0),
		failed = 0;
	for (const { file, info } of rows) {
		if (cap > 0 && bytes <= cap) break;
		try {
			const now = await lstat(file);
			if (
				!now.isFile() ||
				now.nlink !== 1 ||
				now.ino !== info.ino ||
				now.size !== info.size ||
				now.mtimeMs !== info.mtimeMs ||
				!(await lstat(path.dirname(file))).isDirectory()
			) {
				failed++;
				continue;
			}
			await trash(file);
			bytes -= info.size;
		} catch {
			failed++;
		}
	}
	return failed;
}
export function enforcePeakLimit(root: string, trash: Trash) {
	return locked(async () => {
		const mb = await readLimit(root);
		if (mb > 0) await trim(root, mb * MiB, trash);
	});
}
export function manageStorage(
	root: string,
	command: StorageCommand,
	trash: Trash,
): Promise<StorageSummary> {
	return locked(async () => {
		let mb = await readLimit(root);
		let failed = 0;
		if (command.op === "limit") {
			if (!limits.includes(command.mb)) throw Error("Invalid cache limit");
			mb = command.mb;
			await save(config(root), mb);
			if (mb) failed = await trim(root, mb * MiB, trash);
		} else if (command.op === "clear") failed = await trim(root, 0, trash);
		else if (command.op !== "inspect") throw Error("Invalid cache command");
		const files = await scan(root);
		return {
			mb,
			failed,
			count: files.length,
			bytes: files.reduce((n, f) => n + f.info.size, 0),
			interrupted: await interruptedExports(root),
		};
	});
}
