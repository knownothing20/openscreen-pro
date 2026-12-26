// Non-interactive Windows capture. Only the explicitly identified HWND is ever opened.
// One operation per child and one receipt tied to that child's exact output path.
import { execFileSync, spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { constants, copyFileSync, existsSync, mkdirSync, readFileSync, unlinkSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const report = (event, data) => console.log(JSON.stringify({ event, ...data }));
const home = fileURLToPath(new URL("../", import.meta.url));
const helper = [
	"electron/native/wgc-capture/build/wgc-capture.exe",
	"electron/native/bin/win32-x64/wgc-capture.exe",
]
	.map((p) => resolve(home, p))
	.find(existsSync);
function check(condition, message) {
	if (!condition) throw new Error(message);
}
function media(program, args, input) {
	return execFileSync(program, args, {
		input,
		windowsHide: true,
		timeout: 15000,
		maxBuffer: 1024 * 1024,
		encoding: "utf8",
		stdio: ["pipe", "pipe", "pipe"],
	});
}
async function main() {
	const { positionals, values: v } = parseArgs({
		allowPositionals: true,
		options: Object.fromEntries(
			["hwnd", "output", "frame", "crop", "preset", "duration", "audio", "fps"].map((k) => [
				k,
				{ type: "string" },
			]),
		),
	});
	const [mode] = positionals;
	const presets = () => {
		check(process.env.LOCALAPPDATA, "LOCALAPPDATA missing");
		let rows;
		try {
			rows = JSON.parse(
				readFileSync(
					join(process.env.LOCALAPPDATA, "OpenScreen-2.5-Preview", "window-presets.json"),
					"utf8",
				),
			);
		} catch (err) {
			if (err.code === "ENOENT") return [];
			throw err;
		}
		check(Array.isArray(rows), "Invalid preset catalog");
		return rows.map(({ name, width, height, rect, audio }) => {
			const values = [width, height, rect.x, rect.y, rect.width, rect.height];
			check(
				typeof name === "string" &&
					typeof audio === "boolean" &&
					values.every((n) => Number.isSafeInteger(n) && n >= 0) &&
					rect.width >= 16 &&
					rect.height >= 16 &&
					!(rect.width % 2 || rect.height % 2) &&
					rect.x + rect.width <= width &&
					rect.y + rect.height <= height,
				"Invalid preset",
			);
			return { name, width, height, crop: values.slice(2).join(","), audio: audio ? "app" : "off" };
		});
	};
	if (mode === "presets" && positionals.length === 1) {
		report("presets", { items: presets() });
		return;
	}
	check(!(v.crop !== undefined && v.preset !== undefined), "Choose --crop or --preset");
	check(
		positionals.length === 1 && ["preview", "record"].includes(mode),
		"preview|record --hwnd HWND --output PATH. record also requires --frame PID,W,H (--crop X,Y,W,H | --preset NAME) --duration SECONDS [--audio app|off|system] [--fps 30|60]",
	);
	check(process.platform === "win32" && helper, "Windows WGC helper required");
	check(/^[1-9]\d{0,9}$/.test(v.hwnd) && Number(v.hwnd) <= 0xffffffff, "Pass one decimal HWND");
	check(
		v.output && extname(v.output).toLowerCase() === (mode === "preview" ? ".png" : ".mp4"),
		"Use a new .png or .mp4 output",
	);
	const output = resolve(v.output);
	check(!existsSync(output), "Output already exists");
	const preview = mode === "preview";
	const raw = execFileSync(helper, [preview ? "--window-preview" : "--window-info", v.hwnd], {
		windowsHide: true,
		timeout: 7500,
		maxBuffer: 128000128,
		stdio: ["ignore", "pipe", "pipe"],
	});
	const offset = raw.indexOf(10);
	const [pid, width, height] = raw.subarray(0, offset).toString("ascii").split(" ").map(Number);
	check(
		offset > 0 &&
			offset < 48 &&
			[pid, width, height].every((n) => Number.isSafeInteger(n) && n > 0) &&
			width * height <= 32000000 &&
			raw.length === offset + 1 + (preview ? width * height * 4 : 0),
		"Invalid window metadata",
	);
	const frame = [pid, width, height].join(",");
	if (v.preset !== undefined) {
		const matches = presets().filter((p) => p.name === v.preset);
		check(matches.length === 1, "Unknown or ambiguous preset");
		const saved = matches[0];
		check(
			saved.width === width && saved.height === height,
			"Preset does not match window size. Select again.",
		);
		v.crop = saved.crop;
		// Presets never authorize audio in unattended mode.
	}
	if (preview) {
		mkdirSync(dirname(output), { recursive: true });
		media(
			"ffmpeg",
			[
				"-v",
				"error",
				"-n",
				"-f",
				"rawvideo",
				"-pix_fmt",
				"bgra",
				"-s",
				width + "x" + height,
				"-i",
				"pipe:0",
				"-frames:v",
				"1",
				output,
			],
			raw.subarray(offset + 1),
		);
		report("preview", {
			hwnd: v.hwnd,
			frame,
			width,
			height,
			output,
			...(v.preset ? { preset: v.preset, crop: v.crop } : {}),
		});
		return;
	}
	check(frame === v.frame, "Window process or size changed. Preview again.");
	check(/^\d+,\d+,\d+,\d+$/.test(v.crop), "Expected crop X,Y,W,H in original preview pixels");
	const [x, y, w, h] = v.crop.split(",").map(Number);
	check(
		w >= 16 && h >= 16 && w % 2 === 0 && h % 2 === 0 && x + w <= width && y + h <= height,
		"Crop must stay inside preview with even width and height >=16",
	);
	const seconds = Number(v.duration);
	check(
		Number.isFinite(seconds) && seconds >= 0.5 && seconds <= 86400,
		"Expected duration in seconds (0.5 to 86400)",
	);
	const fps = Number(v.fps ?? 30),
		audio = v.audio ?? "off";
	check([30, 60].includes(fps) && ["app", "off", "system"].includes(audio), "Invalid fps or audio");
	media("ffprobe", ["-version"]);
	mkdirSync(dirname(output), { recursive: true });
	// Never let the encoder overwrite a pre-existing clip, even on concurrent invocations.
	const temp = join(dirname(output), ".openscreen-" + randomUUID() + ".mp4");
	const cfg = {
		schemaVersion: 2,
		recordingId: Date.now(),
		sourceType: "window",
		sourceId: "window-region:" + v.hwnd,
		windowHandle: v.hwnd,
		windowWidth: width,
		windowHeight: height,
		windowPid: pid,
		windowAudio: audio === "app",
		captureSystemAudio: audio !== "off",
		captureMic: false,
		captureCursor: false,
		webcamEnabled: false,
		cropX: x,
		cropY: y,
		cropWidth: w,
		cropHeight: h,
		fps,
		outputPath: temp,
	};
	const child = spawn(helper, [JSON.stringify(cfg)], {
		stdio: ["pipe", "pipe", "pipe"],
		windowsHide: true,
	});
	let timer,
		watchdog,
		reason,
		confirmed = false,
		started = false,
		stopped = false,
		err = "";
	function stop(why) {
		if (reason) return;
		reason = why;
		clearTimeout(timer);
		child.stdin.end("stop\n");
		watchdog = setTimeout(() => child.kill(), 35000);
	}
	child.stdin.on("error", () => {
		// A helper may close the pipe first. Its exit and receipt decide success.
	});
	child.stderr.on("data", (buf) => {
		err = (err + buf.toString()).slice(-1800);
	});
	const onSignal = () => stop("user");
	process.on("SIGINT", onSignal);
	process.on("SIGTERM", onSignal);
	const input = createInterface({ input: process.stdin });
	input.on("line", (line) => {
		if (line.trim() === "stop") stop("user");
	});
	timer = setTimeout(() => stop("start-timeout"), 20000);
	const lines = createInterface({ input: child.stdout });
	lines.on("line", (line) => {
		let e;
		try {
			e = JSON.parse(line);
		} catch {
			return;
		}
		if (e.event === "warning") report("warning", { code: e.code });
		if (e.event === "capture-crop")
			confirmed = e.x === x && e.y === y && e.width === w && e.height === h;
		if (e.event === "window-invalid") stop("window-changed");
		if (e.event === "recording-started" && !started && !reason) {
			started = true;
			if (!confirmed) return stop("crop-not-confirmed");
			clearTimeout(timer);
			timer = setTimeout(() => stop("duration"), seconds * 1000);
			report("started", { hwnd: v.hwnd, frame, crop: v.crop, seconds, audio, temp });
		}
		if (e.event === "recording-stopped" && e.screenPath === temp) stopped = true;
	});
	let code;
	try {
		code = await new Promise((ok, fail) => {
			child.once("error", fail);
			child.once("close", ok);
		});
	} finally {
		clearTimeout(timer);
		clearTimeout(watchdog);
		input.close();
		process.stdin.pause();
		process.off("SIGINT", onSignal);
		process.off("SIGTERM", onSignal);
	}
	check(
		started && confirmed && stopped && code === 0,
		"Capture not confirmed (" + (reason ?? code) + "). Check " + temp + " before retry. " + err,
	);
	const data = JSON.parse(
		media("ffprobe", [
			"-v",
			"error",
			"-show_entries",
			"stream=codec_type,width,height,duration:format=duration",
			"-of",
			"json",
			temp,
		]),
	);
	const video = data.streams.find((s) => s.codec_type === "video");
	const hasAudio = data.streams.some((s) => s.codec_type === "audio");
	const duration = Number(video?.duration ?? data.format.duration);
	check(
		video?.width === w && video.height === h && duration > 0,
		"Unexpected video. Inspect " + temp,
	);
	copyFileSync(temp, output, constants.COPYFILE_EXCL);
	unlinkSync(temp);
	const complete =
		reason === "duration" &&
		Math.abs(duration - seconds) <= Math.max(0.5, seconds * 0.001) &&
		hasAudio === (audio !== "off");
	report(complete ? "done" : "partial", {
		reason,
		output,
		width: w,
		height: h,
		duration,
		hasAudio,
	});
	if (!complete) process.exitCode = 2;
}
main().catch((error) => {
	report("error", { message: error.message });
	process.exitCode = 1;
});
