import { execFile } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, rename, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import {
	type EffectFile,
	type EffectRequest,
	freezeLimit,
	type Sound,
	sounds,
} from "../../src/lib/ai-edition/effectMedia";

const run = promisify(execFile);
const rate = 48000;
const tau = 2 * Math.PI;

// Deterministic short PCM samples. No recording or text input is involved.
export function synthesize(sound: Sound, burst: boolean) {
	const wind = sound === "push" || sound === "pull";
	const duration = wind ? 0.48 : burst ? 1.2 : 0.15;
	const count = Math.round(rate * duration);
	const bytes = Buffer.alloc(44 + count * 2);
	bytes.write("RIFF");
	bytes.writeUInt32LE(bytes.length - 8, 4);
	bytes.write("WAVEfmt ", 8);
	bytes.writeUInt32LE(16, 16);
	bytes.writeUInt16LE(1, 20);
	bytes.writeUInt16LE(1, 22);
	bytes.writeUInt32LE(rate, 24);
	bytes.writeUInt32LE(rate * 2, 28);
	bytes.writeUInt16LE(2, 32);
	bytes.writeUInt16LE(16, 34);
	bytes.write("data", 36);
	bytes.writeUInt32LE(count * 2, 40);
	let seed = 73017;
	const noise = () => {
		seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
		return seed / 2147483648 - 1;
	};
	const samples = new Float64Array(count);
	if (wind) {
		let low = 0,
			bass = 0;
		for (let i = 0; i < count; i++) {
			const u = i / count;
			const p = sound === "push" ? u : 1 - u;
			low += (noise() - low) * (0.035 + 0.32 * p * p);
			bass += (low - bass) * 0.018;
			samples[i] = (low - bass) * Math.sin(Math.PI * u) ** 2 * 1.25;
		}
	} else {
		const [tone, decay, attack] =
			sound === "soft"
				? [410, 95, 0.18]
				: sound === "mechanical"
					? [780, 65, 0.35]
					: [1340, 40, 0.48];
		for (const start of burst ? [0, 0.103, 0.192, 0.333, 0.56, 0.652, 0.799, 0.907, 1.04] : [0]) {
			const hz = tone * (1 + noise() * 0.1);
			for (const offset of [0, 0.054]) {
				const first = Math.floor((start + offset) * rate);
				for (let i = first; i < Math.min(count, first + rate * 0.092); i++) {
					const t = (i - first) / rate;
					const body = Math.sin(tau * hz * t) + 0.45 * Math.sin(tau * 1.73 * hz * t);
					samples[i] +=
						(offset ? 0.4 : 1) *
						Math.min(1, t * 3000) *
						(attack * noise() * Math.exp(-t * 145) + 0.32 * body * Math.exp(-t * decay));
				}
			}
		}
	}
	for (let i = 0; i < count; i++)
		bytes.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 31000), 44 + 2 * i);
	return { bytes, duration };
}

// These are durable project assets. The renderer cannot choose the destination
// or hand the encoder command-line arguments. Publish only complete files.
export async function createEffectFile(
	root: string,
	request: EffectRequest,
	approve: (s: string) => string | null,
	ffmpeg: string | null,
): Promise<EffectFile> {
	const dir = path.join(root, "EditorMedia");
	if (request?.kind === "sound") {
		if (!sounds.includes(request.sound) || typeof request.burst !== "boolean")
			throw Error("Invalid sound");
		const { bytes, duration } = synthesize(request.sound, request.burst);
		const file = path.join(dir, createHash("sha256").update(bytes).digest("hex") + ".wav");
		await mkdir(dir, { recursive: true });
		try {
			await writeFile(file, bytes, { flag: "wx" });
		} catch (err) {
			if (
				(err as NodeJS.ErrnoException).code !== "EEXIST" ||
				(await stat(file)).size !== bytes.length
			)
				throw err;
		}
		return { path: file, duration };
	}
	if (
		request?.kind !== "freeze" ||
		!ffmpeg ||
		typeof request.path !== "string" ||
		!Number.isFinite(request.at) ||
		request.at < 0
	)
		throw Error("Invalid freeze request");
	const input = approve(request.path);
	if (!input) throw Error("Source unavailable");
	const info = await stat(input);
	if (!info.isFile()) throw Error("Source unavailable");
	const time = request.at.toFixed(6);
	const key = createHash("sha256")
		.update(JSON.stringify(["still-v1", input, info.size, info.mtimeMs, time]))
		.digest("hex");
	await mkdir(dir, { recursive: true });
	const file = path.join(dir, "still-" + key + ".mp4");
	try {
		if ((await stat(file)).size > 0) return { path: file, duration: freezeLimit };
	} catch (err) {
		if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
	}
	const tmp = path.join(dir, randomUUID() + ".mp4");
	try {
		await run(
			ffmpeg,
			[
				"-nostdin",
				"-v",
				"error",
				"-n",
				"-ss",
				time,
				"-i",
				input,
				"-map",
				"0:v:0",
				"-an",
				"-vf",
				"trim=end_frame=1,setpts=PTS-STARTPTS,tpad=stop_mode=clone:stop_duration=" +
					freezeLimit +
					",fps=15,pad=ceil(iw/2)*2:ceil(ih/2)*2",
				"-t",
				String(freezeLimit),
				"-c:v",
				process.platform === "win32" ? "h264_mf" : "libx264",
				"-b:v",
				"8000000",
				"-pix_fmt",
				"yuv420p",
				tmp,
			],
			{ windowsHide: true, timeout: 90000, maxBuffer: 1024 * 1024 },
		);
		if ((await stat(tmp)).size < 512) throw Error("No frame decoded");
		await rename(tmp, file);
		return { path: file, duration: freezeLimit };
	} catch (error) {
		await unlink(tmp).catch(() => undefined);
		throw error;
	}
}
