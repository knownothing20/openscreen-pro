import { useEffect, useRef, useState } from "react";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { useScopedT } from "@/contexts/I18nContext";
import { motionCues, placeSounds } from "@/lib/ai-edition/document/studio";
import type { EffectFile, Sound } from "@/lib/ai-edition/effectMedia";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { audioGainScalar } from "@/lib/ai-edition/store/editorSettings";
import { probeAudioDuration } from "@/lib/ai-edition/timeline/duration";

const button =
	"rounded-md border border-white/15 px-3 py-2 text-xs hover:bg-white/10 disabled:opacity-40";

export function SoundTools({
	sound,
	keyGain,
	windGain,
	at,
	apply,
}: {
	sound: Sound;
	keyGain: number;
	windGain: number;
	at: number;
	apply: (edit: (doc: AxcutDocument) => Promise<AxcutDocument>) => Promise<void>;
}) {
	const t = useScopedT("editor");
	const [sample, setSample] = useState<(EffectFile & { name: string }) | null>(null);
	const [gain, setGain] = useState(-6);
	const [error, setError] = useState(false);
	const [picking, setPicking] = useState(false);
	const [playing, setPlaying] = useState<Sound | "custom" | null>(null);
	const active = useRef<(() => void) | null>(null);
	const generation = useRef(0);
	useEffect(
		() => () => {
			generation.current++;
			active.current?.();
		},
		[],
	);
	function stop() {
		active.current?.();
		active.current = null;
		setPlaying(null);
	}
	async function listen(key: Sound | "custom", db: number) {
		stop();
		setError(false);
		if (playing === key) return;
		setPlaying(key);
		let url = "";
		let audio: HTMLAudioElement | undefined;
		let context: AudioContext | undefined;
		const release = () => {
			if (audio) {
				audio.onended = audio.onerror = null;
				audio.pause();
				audio.removeAttribute("src");
			}
			if (url) URL.revokeObjectURL(url);
			if (context) void context.close().catch(() => undefined);
		};
		active.current = release;
		const failed = () => {
			if (active.current === release) {
				stop();
				setError(true);
			}
		};
		try {
			audio = new Audio();
			// Preview uses the same dB gain as the timeline, including positive values.
			context = new AudioContext();
			const level = context.createGain();
			level.gain.value = audioGainScalar(db);
			context.createMediaElementSource(audio).connect(level).connect(context.destination);
			await context.resume();
			if (active.current !== release) return;
			if (key === "custom") {
				if (!sample) throw Error("Missing sample");
				audio.src = toFileUrl(sample.path);
			} else {
				const bytes = await window.electronAPI.previewEditorSound(key);
				if (active.current !== release) return;
				url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: "audio/wav" }));
				audio.src = url;
			}
			audio.onerror = failed;
			audio.onended = () => {
				if (active.current === release) stop();
			};
			await audio.play();
		} catch {
			failed();
		}
	}
	async function pick() {
		stop();
		setError(false);
		setPicking(true);
		const ticket = ++generation.current;
		try {
			const result = await window.electronAPI.openAudioFilePicker();
			if (ticket !== generation.current || result.canceled) return;
			if (!result.success || !result.path) throw Error("Invalid source");
			const duration = await probeAudioDuration(toFileUrl(result.path));
			if (!duration || !Number.isFinite(duration) || duration <= 0) throw Error("Invalid duration");
			if (ticket === generation.current)
				setSample({
					path: result.path,
					duration,
					name: result.name || result.path.split(/[\\/]/).pop() || t("enhance.custom"),
				});
		} catch {
			if (ticket === generation.current) setError(true);
		} finally {
			if (ticket === generation.current) setPicking(false);
		}
	}
	function insert(target: "here" | "keys" | "motion") {
		if (!sample) return;
		stop();
		void apply(async (d) => {
			const times =
				target === "here"
					? [at]
					: target === "keys"
						? d.annotations.filter((a) => a.keyHint).map((a) => a.startMs / 1000)
						: motionCues(d).map((c) => c.time);
			return placeSounds<"custom">(
				d,
				times.map((time) => ({ time, sound: "custom" })),
				new Map([["custom", sample]]),
				gain,
				() => sample.name,
			);
		});
	}
	const preview = (key: Sound | "custom", label: string, db: number) => (
		<button
			type="button"
			className={button}
			aria-pressed={playing === key}
			onClick={() => void listen(key, db)}
		>
			{playing === key ? t("enhance.stop") : t("enhance.listen")} · {label}
		</button>
	);
	return (
		<div className="grid gap-3">
			<div className="flex flex-wrap gap-2">
				{preview(sound, t("studio.tone"), keyGain)}
				{preview("push", t("studio.push"), windGain)}
				{preview("pull", t("studio.pull"), windGain)}
			</div>
			<div className="grid gap-2 rounded-lg border border-white/15 p-3">
				<div className="flex items-center justify-between gap-2">
					<strong>{t("enhance.custom")}</strong>
					<button type="button" disabled={picking} className={button} onClick={() => void pick()}>
						{t("enhance.import")}
					</button>
				</div>
				{sample && (
					<>
						<p className="truncate" title={sample.name}>
							{sample.name} · {sample.duration.toFixed(2)} s
						</p>
						<label className="flex items-center gap-2">
							{t("enhance.level")}
							<input
								className="min-w-0 flex-1 accent-emerald-400"
								type="range"
								min={-36}
								max={6}
								value={gain}
								onChange={(e) => {
									stop();
									setGain(Number(e.target.value));
								}}
							/>
							{gain} dB
						</label>
						<div className="flex flex-wrap gap-2">
							{preview("custom", t("enhance.custom"), gain)}
							<button type="button" className={button} onClick={() => insert("here")}>
								{t("enhance.insert")}
							</button>
							<button type="button" className={button} onClick={() => insert("keys")}>
								{t("studio.keySync")}
							</button>
							<button type="button" className={button} onClick={() => insert("motion")}>
								{t("studio.motionSync")}
							</button>
						</div>
						<p className="text-xs text-zinc-400">{t("enhance.keep")}</p>
					</>
				)}
				{error && (
					<span role="alert" className="text-amber-300">
						{t("enhance.soundError")}
					</span>
				)}
			</div>
		</div>
	);
}
