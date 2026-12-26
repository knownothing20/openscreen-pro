// Voiceover dialog: record a narration take against the timeline, live from the
// microphone (MediaRecorder → webm/opus, written to the recordings dir by the
// main process), or import a file if the user already has one.
//
// Music and other imports do NOT come through here — they are a plain file
// import on the timeline toolbar (`tl.addAudio`). Recording is the only audio
// gesture that needs a dialog, because it has a live state to show.
//
// The dialog resolves the AUDIO ASSET and its duration, then reports back via
// `onComplete` — placing the track on the timeline (span, anchor, inspector
// selection) is the caller's job, exactly like the other add* flows.

import { Mic, Pause, Play, StopCircle, Upload } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { toFileUrl } from "@/components/video-editor/projectPersistence";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutAsset } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { probeAudioDuration } from "@/lib/ai-edition/timeline/duration";
import styles from "./EditorShellV4.module.css";
import { VoiceMeter } from "./VoiceMeter";

const RECORDER_MIME_PREFERENCES = ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];

function pickRecorderMimeType(): string {
	if (typeof MediaRecorder === "undefined") return "";
	for (const mime of RECORDER_MIME_PREFERENCES) {
		if (MediaRecorder.isTypeSupported(mime)) return mime;
	}
	return "";
}

/** Reuse an already-imported asset over importing the same file twice. */
function findExistingAsset(path: string): AxcutAsset | null {
	const doc = useProjectStore.getState().document;
	if (!doc) return null;
	return (
		doc.assets.find((a) => a.kind === "audio" && a.originalPath === path) ??
		doc.assets.find((a) => a.originalPath === path) ??
		null
	);
}

export function AddAudioLayerDialog({
	open,
	/** Timeline length in seconds — recording stops by itself when reached. */
	maxDurationSec,
	onClose,
	onComplete,
	onRecordingStart,
	onRetake,
	onRecordingStop,
	onRecordingPause,
	onRecordingResume,
}: {
	open: boolean;
	maxDurationSec: number;
	onClose: () => void;
	onComplete: (assetId: string, durationSec: number) => void;
	onRecordingStart: () => void | Promise<void>;
	onRetake?: () => void;
	onRecordingStop: () => void;
	onRecordingPause: () => void;
	onRecordingResume: () => void | boolean | Promise<void | boolean>;
}) {
	const t = useScopedT("timeline");
	const tc = useScopedT("common");
	const te = useScopedT("editor");
	const [listen, setListen] = useState(false);
	const [delay, setDelay] = useState(0);
	const [count, setCount] = useState(0);
	const [devices, setDevices] = useState<MediaDeviceInfo[]>([]);
	const [device, setDevice] = useState("");
	const [review, setReview] = useState<{ blob: Blob; duration: number; url: string } | null>(null);
	const generation = useRef(0);
	const starting = useRef(false);
	const [preparing, setPreparing] = useState(false);
	useEffect(() => {
		if (!open) return;
		let active = true;
		navigator.mediaDevices
			?.enumerateDevices?.()
			.then((rows) => {
				if (active)
					setDevices(
						rows.filter((d) => d.kind === "audioinput" && d.deviceId && d.deviceId !== "default"),
					);
			})
			.catch(() => undefined);
		return () => {
			active = false;
		};
	}, [open]);
	useEffect(
		() => () => {
			if (review) URL.revokeObjectURL(review.url);
		},
		[review],
	);

	const [busy, setBusy] = useState(false);
	const [resuming, setResuming] = useState(false);
	const [recording, setRecording] = useState(false);
	const [paused, setPaused] = useState(false);
	const [elapsedSec, setElapsedSec] = useState(0);
	const recorderRef = useRef<MediaRecorder | null>(null);
	const streamRef = useRef<MediaStream | null>(null);

	const startedAtRef = useRef<number | null>(null);
	const activeDurationMsRef = useRef(0);
	const resumingRef = useRef(false);
	const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
	// Set when the user cancels (closes the dialog mid-take) — the stop handler
	// then discards the blob instead of importing it as a layer.
	const discardRef = useRef(false);
	// Read by the Escape handler, which must not re-subscribe every time the
	// elapsed-time state ticks.
	const recordingRef = useRef(false);
	/** Return accumulated active time plus the current segment, excluding pauses. */
	const elapsed = useCallback(() => {
		const liveMs = startedAtRef.current === null ? 0 : performance.now() - startedAtRef.current;
		return (activeDurationMsRef.current + liveMs) / 1000;
	}, []);
	/** Commit the current segment once and freeze the effective recording clock. */
	const freezeClock = useCallback(() => {
		if (startedAtRef.current !== null) {
			activeDurationMsRef.current += performance.now() - startedAtRef.current;
			startedAtRef.current = null;
		}
		return activeDurationMsRef.current / 1000;
	}, []);

	// Reset whenever the dialog opens again — a cancelled recording must not
	// leak its stream or timer into the next session.
	useEffect(() => {
		setReview(null);
		setCount(0);
		setPreparing(false);
		starting.current = false;
		if (open) {
			setBusy(false);
			setResuming(false);
			setRecording(false);
			setPaused(false);
			resumingRef.current = false;
			recordingRef.current = false;
			setElapsedSec(0);
		}
		return () => {
			generation.current++;
			if (timerRef.current) clearInterval(timerRef.current);
			timerRef.current = null;
			// Stop the RECORDER, not just the stream. Tearing the dialog down
			// mid-take (a project close, a shell unmount) used to drop the take on
			// the floor: `onstop` never fired, so the blob was never flushed and
			// `onRecordingStop` never ran — leaving the video element playing.
			// Discard rather than import: nobody is left to place the layer.
			const recorder = recorderRef.current;
			if (recorder && recorder.state !== "inactive") {
				discardRef.current = true;
				try {
					recorder.stop();
				} catch {
					// already torn down by the browser
				}
			}
			for (const track of streamRef.current?.getTracks() ?? []) track.stop();
			streamRef.current = null;
			recorderRef.current = null;
		};
	}, [open]);

	/** Stop capture and release its stream; the recorder's stop handler owns saving. */
	const stopRecording = useCallback(() => {
		resumingRef.current = false;
		setResuming(false);
		if (timerRef.current) {
			clearInterval(timerRef.current);
			timerRef.current = null;
		}
		const recorder = recorderRef.current;
		// `recorder.onstop` (registered at start) owns the save path.
		if (recorder && recorder.state !== "inactive") {
			freezeClock();
			recorder.stop();
		}
		for (const track of streamRef.current?.getTracks() ?? []) track.stop();
		streamRef.current = null;
	}, [freezeClock]);

	/** Pause the recorder and clock, then ask the shell to freeze the picture. */
	const pauseRecording = useCallback(() => {
		const recorder = recorderRef.current;
		if (!recorder || recorder.state !== "recording" || resumingRef.current) return;
		recorder.pause();
		setElapsedSec(freezeClock());
		setPaused(true);
		onRecordingPause();
	}, [freezeClock, onRecordingPause]);

	/** Resume audio after playback is ready, retaining pause on failure or cancellation. */
	const resumeRecording = useCallback(async () => {
		const recorder = recorderRef.current;
		if (!recorder || recorder.state !== "paused" || resumingRef.current) return;
		resumingRef.current = true;
		setResuming(true);
		try {
			// As on the first start, the picture must be playing before audio resumes.
			const canResume = await onRecordingResume();
			// Stop, cancel or teardown may have won while play() was pending.
			if (recorderRef.current !== recorder || recorder.state !== "paused") return;
			if (canResume === false) {
				stopRecording();
				return;
			}
			recorder.resume();
			startedAtRef.current = performance.now();
			setPaused(false);
		} catch {
			if (recorderRef.current === recorder && recorder.state === "paused") {
				onRecordingPause();
				toast.error(t("audio.recordingUnavailable"));
			}
		} finally {
			if (recorderRef.current === recorder) {
				resumingRef.current = false;
				setResuming(false);
			}
		}
	}, [onRecordingPause, onRecordingResume, stopRecording, t]);

	const cancelRecording = useCallback(() => {
		discardRef.current = true;
		stopRecording();
		onRecordingStop();
		setRecording(false);
		recordingRef.current = false;
		setElapsedSec(0);
	}, [stopRecording, onRecordingStop]);

	const finishWithPath = useCallback(
		async (path: string, durationSec: number) => {
			setBusy(true);
			try {
				const existing = findExistingAsset(path);
				// `addAudioAsset` files it as audio explicitly: a recorded voiceover
				// lands as `.webm`, the same extension as a screen recording, so
				// extension guessing would import it as a video asset.
				const asset = existing ?? (await useProjectStore.getState().addAudioAsset(path));
				if (!asset) {
					toast.error(t("audio.importFailed"));
					return;
				}
				onComplete(asset.id, durationSec);
			} catch (err) {
				toast.error(t("audio.importFailed"), {
					description: err instanceof Error ? err.message : String(err),
				});
			} finally {
				setBusy(false);
			}
		},
		[onComplete, t],
	);

	const saveTake = useCallback(
		async (blob: Blob, duration: number) => {
			const token = generation.current;
			setBusy(true);
			try {
				const saved = await window.electronAPI.saveRecordedVoiceover(await blob.arrayBuffer());
				if (token !== generation.current) return;
				if (!saved.success || !saved.path) {
					toast.error(t("audio.saveFailed"));
					return;
				}
				await finishWithPath(saved.path, duration);
			} catch (err) {
				toast.error(t("audio.saveFailed"), {
					description: err instanceof Error ? err.message : String(err),
				});
			} finally {
				if (token === generation.current) setBusy(false);
			}
		},
		[finishWithPath, t],
	);

	/** Acquire the microphone and create one recorder for the entire pauseable take. */
	const startRecording = useCallback(async () => {
		if (starting.current || recordingRef.current) return;
		const token = generation.current;
		const saveRecordedVoiceover = window.electronAPI?.saveRecordedVoiceover;
		if (
			typeof navigator === "undefined" ||
			!navigator.mediaDevices?.getUserMedia ||
			!saveRecordedVoiceover
		) {
			toast.error(t("audio.recordingUnavailable"));
			return;
		}
		try {
			starting.current = true;
			setPreparing(true);
			const storage = await window.electronAPI?.checkRecordingStorage?.();
			if (token !== generation.current) return;
			if (storage && !storage.success) {
				toast.error(storage.error);
				return;
			}
			const stream = await navigator.mediaDevices.getUserMedia({
				audio: {
					echoCancellation: true,
					noiseSuppression: true,
					...(device ? { deviceId: { exact: device } } : {}),
				},
			});
			if (token !== generation.current) {
				for (const track of stream.getTracks()) track.stop();
				return;
			}
			streamRef.current = stream;
			const mimeType = pickRecorderMimeType();
			const recorder = mimeType
				? new MediaRecorder(stream, { mimeType })
				: new MediaRecorder(stream);
			recorderRef.current = recorder;
			resumingRef.current = false;
			const chunks: Blob[] = [];
			recorder.ondataavailable = (event) => {
				if (event.data.size > 0) chunks.push(event.data);
			};
			recorder.onstop = () => {
				if (recorderRef.current && recorderRef.current !== recorder) return;
				if (timerRef.current) clearInterval(timerRef.current);
				timerRef.current = null;
				if (streamRef.current === stream) {
					for (const track of stream.getTracks()) track.stop();
					streamRef.current = null;
				}
				const blob = new Blob(chunks, {
					type: recorder.mimeType || "audio/webm",
				});
				const duration = freezeClock();
				const discarded = token !== generation.current || discardRef.current;
				discardRef.current = false;
				setRecording(false);
				setPaused(false);
				setResuming(false);
				resumingRef.current = false;
				recordingRef.current = false;
				setElapsedSec(0);
				onRecordingStop();
				if (discarded) return;
				// A device can stay live while delivering no audio packets. Do not
				// send an empty take to disk or disguise it as an import failure.
				if (blob.size === 0) {
					toast.error(t("audio.emptyRecording"));
					return;
				}
				if (listen) {
					setReview({ blob, duration, url: URL.createObjectURL(blob) });
					return;
				}
				void saveTake(blob, duration);
			};
			try {
				await onRecordingStart();
				if (token !== generation.current) {
					for (const track of stream.getTracks()) track.stop();
					return;
				}
			} catch {
				if (token !== generation.current) return;
				for (const track of streamRef.current?.getTracks() ?? []) track.stop();
				streamRef.current = null;
				recorderRef.current = null;
				onRecordingStop();
				toast.error(t("audio.recordingUnavailable"));
				return;
			}
			startedAtRef.current = performance.now();
			activeDurationMsRef.current = 0;
			discardRef.current = false;
			recorder.start(250);
			setRecording(true);
			setPaused(false);
			recordingRef.current = true;
			setElapsedSec(0);
			timerRef.current = setInterval(() => {
				setElapsedSec(elapsed());
			}, 200);
		} catch {
			if (token !== generation.current) return;
			for (const track of streamRef.current?.getTracks() ?? []) track.stop();
			streamRef.current = null;
			if (recorderRef.current) {
				recorderRef.current = null;
				onRecordingStop();
			}
			if (token === generation.current) toast.error(t("audio.micDenied"));
		} finally {
			if (token === generation.current) {
				starting.current = false;
				setPreparing(false);
			}
		}
	}, [device, listen, elapsed, freezeClock, saveTake, onRecordingStart, onRecordingStop, t]);
	const startRef = useRef(startRecording);
	startRef.current = startRecording;
	useEffect(() => {
		if (!open || count <= 0) return;
		const handle = setTimeout(() => {
			setCount(count - 1);
			if (count === 1) void startRef.current();
		}, 1000);
		return () => clearTimeout(handle);
	}, [count, open]);

	// Stop by itself at the end of the timeline so a layer can never outlive
	// the video it was recorded over.
	useEffect(() => {
		if (!recording || !Number.isFinite(maxDurationSec) || maxDurationSec <= 0) return;
		if (elapsedSec >= maxDurationSec) {
			stopRecording();
			// `onRecordingStop` fires from the recorder's stop handler.
		}
	}, [recording, elapsedSec, maxDurationSec, stopRecording]);

	// Re-entrancy guard: the shell passes an inline `onComplete` and re-renders on
	// every playhead tick during playback, so a dialog left open while the video
	// plays re-creates this callback constantly. Without the guard a second click
	// (or any caller that fires on re-render) would stack `showOpenDialog` calls.
	const pickerOpenRef = useRef(false);

	const importFile = useCallback(async () => {
		if (pickerOpenRef.current) return;
		pickerOpenRef.current = true;
		try {
			const picker = await window.electronAPI?.openAudioFilePicker?.();
			if (!picker?.success || !picker.path) return;
			const url = toFileUrl(picker.path);
			// The probe needs the real duration to size the layer; when it fails the
			// caller falls back to the default span.
			const duration = (await probeAudioDuration(url)) ?? 0;
			await finishWithPath(picker.path, duration);
		} finally {
			pickerOpenRef.current = false;
		}
	}, [finishWithPath]);

	// Escape closes, the way it did when this was a modal — cancelling a take in
	// progress rather than saving a half-recorded one.
	useEffect(() => {
		if (!open) return;
		const onKey = (e: KeyboardEvent) => {
			if (e.key !== "Escape") return;
			e.preventDefault();
			if (recordingRef.current) cancelRecording();
			onClose();
		};
		window.addEventListener("keydown", onKey);
		return () => window.removeEventListener("keydown", onKey);
	}, [open, cancelRecording, onClose]);

	if (!open) return null;

	return (
		// A toolbar, not a dialog: no backdrop, nothing dimmed, and the preview
		// keeps playing behind it. `aria-live` so a screen reader hears the take
		// start and stop without the focus trap a modal would impose.
		<div className={styles.voiceoverBar} role="group" aria-label={t("audio.addVoiceover")}>
			<span className={styles.voiceoverBarTitle}>
				<strong>{t("audio.addVoiceover")}</strong>
				<span>
					{recording ? t(paused ? "audio.pausedHint" : "audio.recordingHint") : t("audio.subtitle")}
				</span>
			</span>
			{review ? (
				<>
					<audio controls src={review.url} className="h-9 w-60">
						<track kind="captions" />
					</audio>
					<button
						type="button"
						className={styles.voiceoverBarBtn}
						disabled={busy}
						onClick={() => void saveTake(review.blob, review.duration)}
					>
						{te("phase.keep")}
					</button>
					<button
						type="button"
						className={styles.voiceoverBarBtn}
						disabled={busy}
						onClick={() => {
							setReview(null);
							onRetake?.();
						}}
					>
						{te("phase.retake")}
					</button>
					<button
						type="button"
						className={styles.voiceoverBarBtn}
						disabled={busy}
						onClick={onClose}
					>
						{tc("actions.cancel")}
					</button>
				</>
			) : count > 0 || preparing ? (
				<>
					<strong role="status" className="text-emerald-300">
						{count || te("phase.loading")}
					</strong>
					<button
						type="button"
						className={styles.voiceoverBarBtn}
						onClick={() => {
							setCount(0);
							if (preparing) onClose();
						}}
					>
						{tc("actions.cancel")}
					</button>
				</>
			) : recording ? (
				<>
					{!paused && streamRef.current && (
						<VoiceMeter stream={streamRef.current} label={te("phase.level")} />
					)}
					<span className={styles.voiceoverBarLive} aria-live="polite">
						<span className={`${styles.voiceoverBarDot} ${paused ? "" : "animate-pulse"}`} />
						{t(paused ? "audio.paused" : "audio.recording")} {elapsedSec.toFixed(1)}s
					</span>
					<button
						type="button"
						onClick={paused ? () => void resumeRecording() : pauseRecording}
						disabled={busy || resuming}
						className={styles.voiceoverBarBtn}
					>
						{paused ? <Play size={16} /> : <Pause size={16} />}
						{t(paused ? "audio.resume" : "audio.pause")}
					</button>
					<button
						type="button"
						onClick={stopRecording}
						className={`${styles.voiceoverBarBtn} ${styles.voiceoverBarBtnDanger}`}
					>
						<StopCircle size={16} />
						{t("audio.stop")}
					</button>
					<button
						type="button"
						onClick={() => {
							cancelRecording();
							onClose();
						}}
						className={styles.voiceoverBarBtn}
					>
						{tc("actions.cancel")}
					</button>
				</>
			) : (
				<>
					<select
						aria-label={te("phase.mic")}
						className="max-w-36 rounded bg-zinc-800 p-1.5 text-xs"
						value={device}
						onChange={(e) => setDevice(e.target.value)}
					>
						<option value="">{te("phase.mic")}</option>
						{devices.map((d, i) => (
							<option key={d.deviceId} value={d.deviceId}>
								{d.label || "Mic " + (i + 1)}
							</option>
						))}
					</select>
					<select
						className="rounded bg-zinc-800 p-1.5 text-xs"
						aria-label={te("phase.delay")}
						value={delay}
						onChange={(e) => setDelay(Number(e.target.value))}
					>
						{[0, 3, 5, 10].map((n) => (
							<option key={n} value={n}>
								{n ? te("phase.delay") + " " + n + "s" : te("phase.now")}
							</option>
						))}
					</select>
					<label className="flex items-center gap-1 whitespace-nowrap text-xs">
						<input type="checkbox" checked={listen} onChange={(e) => setListen(e.target.checked)} />
						{te("phase.listen")}
					</label>
					<button
						type="button"
						disabled={busy}
						onClick={() => (delay ? setCount(delay) : void startRecording())}
						className={styles.voiceoverBarBtn}
					>
						<Mic size={16} />
						{t("audio.record")}
					</button>
					<button
						type="button"
						onClick={() => void importFile()}
						disabled={busy}
						className={styles.voiceoverBarBtn}
					>
						<Upload size={16} />
						{t("audio.importFile")}
					</button>
					<button type="button" onClick={onClose} className={styles.voiceoverBarBtn}>
						{tc("actions.close")}
					</button>
				</>
			)}
		</div>
	);
}
