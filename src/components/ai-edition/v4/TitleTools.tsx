import { useEffect, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import { getTextAnimationState } from "@/lib/ai-edition/annotations/textAnimation";
import { type TitleTemplate, templates } from "@/lib/ai-edition/document/titleTemplates";

export function TitleTools({
	disabled,
	add,
}: {
	disabled: boolean;
	add: (key: TitleTemplate, title: string, subtitle: string) => void;
}) {
	const t = useScopedT("editor");
	const [title, setTitle] = useState("");
	const [sub, setSub] = useState("");
	const [preset, setPreset] = useState<TitleTemplate>("chapter");
	const [epoch, setEpoch] = useState(0);
	const [time, setTime] = useState(0);
	const p = templates[preset];
	const names = {
		chapter: t("phase.chapter"),
		lower: t("phase.lower"),
		note: t("phase.note"),
		code: t("phase.code"),
	};
	useEffect(() => {
		if (epoch < 0) return;
		const start = performance.now();
		let handle = 0;
		const tick = () => {
			const elapsed = performance.now() - start;
			setTime(elapsed);
			if (elapsed < 1200) handle = requestAnimationFrame(tick);
		};
		handle = requestAnimationFrame(tick);
		return () => cancelAnimationFrame(handle);
	}, [epoch]);
	const anim = getTextAnimationState({ startMs: 0, style: { textAnimation: p.animation } }, time);
	const text = Array.from(title.trim() || t("phase.headline"));
	const input = "rounded-md border border-white/10 bg-black/20 px-3 py-2";
	return (
		<>
			<div className="relative aspect-video overflow-hidden rounded-xl bg-gradient-to-br from-zinc-800 via-slate-700 to-emerald-950">
				<div
					className="absolute flex items-center px-2 font-bold"
					style={{
						left: p.x + "%",
						top: p.y + "%",
						width: p.width + "%",
						height: "12%",
						backgroundColor: p.bg,
						color: p.fg,
						opacity: anim.opacity,
						justifyContent: p.align === "center" ? "center" : "start",
						fontSize: Math.min(18, 300 / (text.length + 1)),
						transform:
							"translate(" +
							anim.translateX +
							"px," +
							anim.translateY +
							"px) scale(" +
							anim.scale +
							")",
					}}
				>
					{text.slice(0, Math.ceil(text.length * anim.revealProgress)).join("")}
				</div>
				{sub.trim() && (
					<div
						className="absolute truncate bg-[#10172A] px-2 text-xs"
						style={{
							left: p.x + "%",
							top: p.y + 13 + "%",
							width: p.width + "%",
							height: "8%",
							color: p.accent,
							textAlign: p.align,
							opacity: Math.min(1, Math.max(0, (time - 180) / 300)),
						}}
					>
						{sub}
					</div>
				)}
			</div>
			<div className="grid grid-cols-4 gap-1">
				{(Object.keys(templates) as TitleTemplate[]).map((k) => (
					<button
						type="button"
						key={k}
						aria-pressed={preset === k}
						className={
							"rounded-md p-2 text-xs " +
							(preset === k ? "bg-emerald-400/15 text-emerald-300" : "bg-white/5")
						}
						onClick={() => {
							setPreset(k);
							setEpoch((e) => e + 1);
						}}
					>
						{names[k]}
					</button>
				))}
			</div>
			<input
				className={input}
				aria-label={t("phase.headline")}
				placeholder={t("phase.headline")}
				maxLength={48}
				value={title}
				onChange={(e) => setTitle(e.target.value)}
			/>
			<input
				className={input}
				aria-label={t("phase.subtitle")}
				placeholder={t("phase.subtitle")}
				maxLength={64}
				value={sub}
				onChange={(e) => setSub(e.target.value)}
			/>
			<div className="flex items-center justify-between gap-2">
				<button
					type="button"
					className="text-xs text-zinc-300"
					onClick={() => setEpoch((e) => e + 1)}
				>
					{t("phase.replay")}
				</button>
				<button
					type="button"
					className="rounded-md bg-emerald-400 px-4 py-2 text-black disabled:opacity-40"
					disabled={disabled || !title.trim()}
					onClick={() => add(preset, title, sub)}
				>
					{t("phase.addTitle")}
				</button>
			</div>
		</>
	);
}
