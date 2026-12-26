import { AudioLines, Camera, Clapperboard, Frame, Keyboard, Type } from "lucide-react";
import { useState } from "react";
import {
	Dialog,
	DialogContent,
	DialogDescription,
	DialogTitle,
	DialogTrigger,
} from "@/components/ui/dialog";
import { Tooltip } from "@/components/ui/tooltip";
import { useScopedT } from "@/contexts/I18nContext";
import {
	addKeyHints,
	applyCinema,
	type Cinema,
	type Cue,
	cinema,
	frameAt,
	insertStill,
	motionCues,
	placeSounds,
	recordedHints,
	resizeStill,
} from "@/lib/ai-edition/document/studio";
import { makeTitle } from "@/lib/ai-edition/document/titleTemplates";
import { type EffectFile, freezeLimit, type Sound } from "@/lib/ai-edition/effectMedia";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import { useProjectStore } from "@/lib/ai-edition/store/projectStore";
import { shortcutsOf } from "@/lib/ai-edition/timeline/shortcutOverlayScene";
import { SoundTools } from "./SoundTools";
import { TitleTools } from "./TitleTools";

const tabs = [
	["freeze", Frame],
	["motion", Camera],
	["keys", Keyboard],
	["audio", AudioLines],
	["titles", Type],
] as const;
const input = "rounded-md border border-white/15 bg-zinc-900 px-3 py-2 text-sm text-white";
const action =
	"rounded-md bg-emerald-400 px-3 py-2 text-sm font-medium text-zinc-950 hover:bg-emerald-300 disabled:opacity-40";
const secondary =
	"rounded-md border border-white/15 px-3 py-2 text-sm hover:bg-white/10 disabled:opacity-40";
type Mode = (typeof tabs)[number][0];

export function StudioTools({ className, pause }: { className: string; pause: () => void }) {
	const t = useScopedT("editor");
	const [open, setOpen] = useState(false);
	const [at, setAt] = useState(0);
	const [mode, setMode] = useState<Mode>("freeze");
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState("");
	const [duration, setDuration] = useState("2");
	const [motion, setMotion] = useState<Cinema>("dolly");
	const [combo, setCombo] = useState("");
	const [sound, setSound] = useState<Sound>("mechanical");
	const [keyGain, setKeyGain] = useState(-6);
	const [windGain, setWindGain] = useState(-9);
	const [withSound, setWithSound] = useState(false);
	const doc = useProjectStore((s) => s.document);
	const point = open && doc ? frameAt(doc, at) : null;
	const still = point?.clip.id.startsWith("still_") ? point.clip : null;
	const seconds = Number(duration);
	const invalid = !point || !Number.isFinite(seconds) || seconds < 0.2 || seconds > freezeLimit;
	const labels = {
		mechanical: t("studio.mechanical"),
		soft: t("studio.soft"),
		typewriter: t("studio.typewriter"),
		push: t("studio.push"),
		pull: t("studio.pull"),
	};
	const title = {
		freeze: t("studio.freeze"),
		motion: t("studio.motion"),
		keys: t("studio.keys"),
		audio: t("studio.audio"),
		titles: t("phase.titles"),
	};
	const presets = {
		dolly: t("studio.dolly"),
		left: t("studio.left"),
		right: t("studio.right"),
		lift: t("studio.lift"),
	};

	async function apply(edit: (d: AxcutDocument) => Promise<AxcutDocument>) {
		if (!doc || busy) return;
		setBusy(true);
		setError("");
		try {
			const next = await edit(doc);
			if (next === doc) {
				setError(t("studio.empty"));
				return;
			}
			const state = useProjectStore.getState();
			if (state.document !== doc) {
				setError(t("studio.changed"));
				return;
			}
			if (await state.saveDocument(next, { history: true })) setOpen(false);
			else setError(t("studio.failed"));
		} catch {
			setError(t("studio.failed"));
		} finally {
			setBusy(false);
		}
	}

	async function addAudio(d: AxcutDocument, cues: Cue[], gain: number) {
		const files = new Map<Sound, EffectFile>();
		for (const cue of cues) {
			if (!files.has(cue.sound))
				files.set(
					cue.sound,
					await window.electronAPI.createEditorEffect({
						kind: "sound",
						sound: cue.sound,
						burst: !!cue.burst,
					}),
				);
		}
		return placeSounds(d, cues, files, gain, (s) => labels[s]);
	}

	async function addRecorded(d: AxcutDocument) {
		const paths = new Set(
			d.timeline.clips
				.map((c) => d.assets.find((a) => a.id === c.assetId)?.originalPath)
				.filter((p): p is string => !!p),
		);
		const events = new Map(
			await Promise.all([...paths].map(async (p) => [p, await shortcutsOf(p)] as const)),
		);
		const hints = recordedHints(d, events);
		const next = addKeyHints(d, hints, seconds, true);
		return next !== d && withSound
			? addAudio(
					next,
					hints.map((h) => ({ time: h.timeMs / 1000, sound })),
					keyGain,
				)
			: next;
	}
	const durationField = (
		<label className="flex items-center justify-between gap-3">
			{t("studio.duration")}
			<input
				className={input + " w-28"}
				type="number"
				step="0.1"
				min={0.2}
				max={freezeLimit}
				value={duration}
				onChange={(e) => setDuration(e.target.value)}
			/>
		</label>
	);
	const check = (
		<label className="flex items-center gap-2">
			<input type="checkbox" checked={withSound} onChange={(e) => setWithSound(e.target.checked)} />
			{t("studio.withSound")}
		</label>
	);
	const tone = (
		<select
			className={input}
			aria-label={t("studio.tone")}
			value={sound}
			onChange={(e) => setSound(e.target.value as Sound)}
		>
			{(["mechanical", "soft", "typewriter"] as const).map((k) => (
				<option key={k} value={k}>
					{labels[k]}
				</option>
			))}
		</select>
	);
	const slider = (label: string, value: number, change: (n: number) => void) => (
		<label className="flex items-center gap-3">
			{label}
			<input
				type="range"
				className="min-w-0 flex-1 accent-emerald-400"
				min={-36}
				max={6}
				value={value}
				onChange={(e) => change(Number(e.target.value))}
			/>
			<span className="w-14 text-right tabular-nums">{value} dB</span>
		</label>
	);
	return (
		<Dialog
			open={open}
			onOpenChange={(next) => {
				if (busy) return;
				if (next) {
					pause();
					const state = useProjectStore.getState();
					const frame = state.document && frameAt(state.document, state.currentTimeSec);
					const clip = frame?.clip;
					setAt(state.currentTimeSec);
					setError("");
					setDuration(
						clip?.id.startsWith("still_")
							? String(Number((clip.timelineEndSec - clip.timelineStartSec).toFixed(3)))
							: "2",
					);
				}
				setOpen(next);
			}}
		>
			<Tooltip content={t("studio.title")}>
				<DialogTrigger asChild>
					<button type="button" className={className} aria-label={t("studio.title")}>
						<Clapperboard size={16} />
					</button>
				</DialogTrigger>
			</Tooltip>
			<DialogContent className="max-h-[88vh] overflow-y-auto">
				<DialogTitle>{t("studio.title")}</DialogTitle>
				<DialogDescription>
					{t("studio.playhead")} · {at.toFixed(2)} s
				</DialogDescription>
				<fieldset disabled={busy} className="grid min-w-0 gap-4 text-sm">
					<div className="grid grid-cols-5 gap-1 rounded-xl bg-black/20 p-1">
						{tabs.map(([k, Icon]) => (
							<button
								key={k}
								type="button"
								aria-pressed={mode === k}
								onClick={() => {
									setMode(k);
									setError("");
									setWithSound(false);
									setDuration(
										k === "keys"
											? "1.5"
											: k === "motion"
												? "3"
												: k === "freeze" && still
													? String(
															Number((still.timelineEndSec - still.timelineStartSec).toFixed(3)),
														)
													: "2",
									);
								}}
								className={
									"flex flex-col items-center gap-1 rounded-lg p-2 text-xs " +
									(mode === k ? "bg-white/10 text-emerald-300" : "text-zinc-400")
								}
							>
								<Icon size={17} />
								{title[k]}
							</button>
						))}
					</div>
					{mode !== "audio" && durationField}
					{mode === "titles" && (
						<TitleTools
							disabled={invalid}
							add={(key, line, sub) =>
								void apply(async (d) => makeTitle(d, key, line, sub, at, seconds))
							}
						/>
					)}
					{mode === "freeze" && (
						<>
							<p className="text-zinc-400">{t("studio.stillNote")}</p>
							<button
								type="button"
								className={action}
								disabled={invalid}
								onClick={() =>
									void apply(async (d) => {
										if (still) return resizeStill(d, still.id, seconds);
										if (!point) return d;
										const file = await window.electronAPI.createEditorEffect({
											kind: "freeze",
											path: point.asset.originalPath,
											at: point.at,
										});
										return insertStill(d, at, file, seconds, t("studio.freeze"));
									})
								}
							>
								{still ? t("studio.resize") : t("studio.insert")}
							</button>
						</>
					)}
					{mode === "motion" && (
						<>
							<div className="grid grid-cols-2 gap-2">
								{(Object.keys(cinema) as Cinema[]).map((key) => {
									const p = cinema[key];
									return (
										<button
											key={key}
											type="button"
											aria-pressed={motion === key}
											className={
												secondary + (motion === key ? " border-emerald-400 bg-emerald-400/10" : "")
											}
											onClick={() => setMotion(key)}
										>
											<span
												aria-hidden="true"
												className="mx-auto mb-2 mt-1 block h-8 w-14 rounded border border-emerald-300/80 bg-gradient-to-br from-teal-500/80 to-indigo-600/80"
												style={{
													transform:
														"perspective(85px) rotateX(" +
														p.rx +
														"deg) rotateY(" +
														p.ry +
														"deg) rotateZ(" +
														p.rz +
														"deg) scale(" +
														p.scale +
														")",
												}}
											/>
											{presets[key]}
										</button>
									);
								})}
							</div>
							{check}
							{withSound && slider(t("studio.motionGain"), windGain, setWindGain)}
							<button
								type="button"
								className={action}
								disabled={invalid}
								onClick={() =>
									void apply(async (d) => {
										const next = applyCinema(d, motion, at, seconds);
										return withSound
											? addAudio(
													next,
													motionCues({
														...next,
														screenMotionRegions: next.screenMotionRegions.slice(-1),
														zoomRanges: [],
														cameraMotionRegions: [],
													}),
													windGain,
												)
											: next;
									})
								}
							>
								{t("studio.applyMove")}
							</button>
						</>
					)}
					{mode === "keys" && (
						<>
							<div className="flex gap-2">
								<input
									className={input + " min-w-0 flex-1"}
									value={combo}
									maxLength={48}
									placeholder="Ctrl + Shift + S"
									aria-label={t("studio.keys")}
									onChange={(e) => setCombo(e.target.value)}
								/>
								<button
									type="button"
									className={action}
									disabled={invalid || !combo.trim()}
									onClick={() =>
										void apply(async (d) => {
											const next = addKeyHints(
												d,
												[{ timeMs: Math.round(at * 1000), combo: combo.trim() }],
												seconds,
											);
											return withSound && next !== d
												? addAudio(next, [{ time: at, sound }], keyGain)
												: next;
										})
									}
								>
									{t("studio.addKey")}
								</button>
							</div>
							{check}
							{withSound && (
								<>
									{tone}
									{slider(t("studio.keyGain"), keyGain, setKeyGain)}
								</>
							)}
							<p className="text-zinc-400">{t("studio.keyNote")}</p>
							<button
								className={secondary}
								type="button"
								disabled={!(seconds >= 0.2 && seconds <= freezeLimit)}
								onClick={() => void apply(addRecorded)}
							>
								{t("studio.import")}
							</button>
						</>
					)}
					{mode === "audio" && (
						<>
							{tone}
							{slider(t("studio.keyGain"), keyGain, setKeyGain)}
							<div className="flex flex-wrap gap-2">
								<button
									className={action}
									type="button"
									disabled={!point}
									onClick={() =>
										void apply((d) => addAudio(d, [{ time: at, sound, burst: true }], keyGain))
									}
								>
									{t("studio.burst")}
								</button>
								<button
									className={secondary}
									type="button"
									onClick={() =>
										void apply((d) =>
											addAudio(
												d,
												d.annotations
													.filter((a) => a.keyHint)
													.map((a) => ({ time: a.startMs / 1000, sound })),
												keyGain,
											),
										)
									}
								>
									{t("studio.keySync")}
								</button>
							</div>
							{slider(t("studio.motionGain"), windGain, setWindGain)}
							<button
								type="button"
								className={secondary}
								onClick={() => void apply((d) => addAudio(d, motionCues(d), windGain))}
							>
								{t("studio.motionSync")}
							</button>
							{open && (
								<SoundTools
									key={doc?.project.id}
									sound={sound}
									keyGain={keyGain}
									windGain={windGain}
									at={at}
									apply={apply}
								/>
							)}
							<p className="text-zinc-400">{t("studio.soundNote")}</p>
						</>
					)}
					{(!point || busy || error) && (
						<p role="status" className="text-amber-300">
							{busy ? t("studio.busy") : error || t("studio.pick")}
						</p>
					)}
				</fieldset>
			</DialogContent>
		</Dialog>
	);
}
