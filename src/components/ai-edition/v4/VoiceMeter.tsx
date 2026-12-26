import { useEffect, useState } from "react";
export function VoiceMeter({ stream, label }: { stream: MediaStream; label: string }) {
	const [peak, setPeak] = useState<number | null>(null);
	useEffect(() => {
		if (typeof AudioContext === "undefined") return;
		let ctx: AudioContext | undefined;
		let timer: ReturnType<typeof setInterval> | undefined;
		try {
			ctx = new AudioContext();
			const input = ctx.createMediaStreamSource(stream);
			const analyser = ctx.createAnalyser();
			analyser.fftSize = 2048;
			input.connect(analyser);
			const samples = new Float32Array(analyser.fftSize);
			timer = setInterval(() => {
				analyser.getFloatTimeDomainData(samples);
				let value = 0;
				for (const sample of samples) value = Math.max(Math.abs(sample), value);
				setPeak(Math.max(-60, Math.round(20 * Math.log10(value || 0.0001))));
			}, 100);
		} catch {
			/* An unavailable meter must not interrupt the take. */
		}
		return () => {
			clearInterval(timer);
			void ctx?.close().catch(() => undefined);
		};
	}, [stream]);
	return peak === null ? null : (
		<span className="flex items-center gap-2 text-xs tabular-nums">
			<meter
				aria-label={label}
				min={-60}
				max={0}
				high={-3}
				low={-45}
				optimum={-18}
				value={peak}
				className="w-20"
			/>
			<span className={peak >= -3 ? "text-red-400" : ""}>{peak} dB</span>
		</span>
	);
}
