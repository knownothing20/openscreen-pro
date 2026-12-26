import { FolderOpen, Plus, Trash2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useScopedT } from "@/contexts/I18nContext";
import type { AxcutDocument } from "@/lib/ai-edition/schema";
import {
	loadBatchList,
	type NamedRange,
	saveBatchList,
	splitAtMarkers,
} from "@/lib/exporter/batchList";
import { batchNames } from "@/lib/exporter/batchNames";
import type { ExportInterval } from "@/lib/exporter/partialExport";
import type { ExportFormat } from "@/lib/exporter/types";

export interface BatchRow {
	id: string;
	name: string;
	start: string;
	end: string;
}
export interface BatchStatus {
	index: number;
	paths: string[];
	state: "running" | "stopped" | "failed" | "done";
}

export function batchRow(start: string, end: string): BatchRow {
	return { id: crypto.randomUUID(), name: "", start, end };
}

export function batchInterval(row: BatchRow, total: number): ExportInterval | null {
	const start = Number(row.start);
	const end = Number(row.end);
	return row.start.trim() &&
		row.end.trim() &&
		start >= 0 &&
		end > start &&
		end <= total + 1e-7 &&
		Number.isFinite(end)
		? { start, end }
		: null;
}

export function planBatch(rows: BatchRow[], total: number, format: ExportFormat) {
	const names = batchNames(
		rows.map((row) => row.name),
		format,
	);
	const ranges = rows.map((row) => batchInterval(row, total));
	const seconds = ranges.map((range) => (range ? range.end - range.start : 0));
	const duration = seconds.reduce((sum, value) => sum + value, 0);

	return { rows, names, ranges, seconds, duration };
}
type BatchProps = {
	plan: ReturnType<typeof planBatch>;
	onChange: (rows: BatchRow[]) => void;
	status: BatchStatus | null;
};

export function BatchExport({
	plan: { rows, names, ranges, seconds, duration },
	total,
	document,
	onChange: changeRows,
	status,
}: BatchProps & { total: number; document: AxcutDocument }) {
	const running = status?.state === "running";
	const t = useScopedT("editor");
	const markerRanges = useMemo(() => splitAtMarkers(document), [document]);
	const [notice, setNotice] = useState("");
	const onChange = (next: BatchRow[]) => {
		setNotice("");
		changeRows(next);
	};
	const [previous, setPrevious] = useState<BatchRow[] | null>(null);
	const replace = (next: NamedRange[]) => {
		setPrevious(rows);
		setNotice("");
		onChange(
			next.map((item) => ({ ...batchRow(String(item.start), String(item.end)), name: item.name })),
		);
	};
	const list = useRef<HTMLDivElement>(null);
	const previousCount = useRef(rows.length);
	useEffect(() => {
		if (rows.length > previousCount.current && list.current) {
			list.current.scrollTop = list.current.scrollHeight;
			list.current.lastElementChild?.querySelector("input")?.focus();
		}
		previousCount.current = rows.length;
	}, [rows.length]);

	const input =
		"min-w-0 w-full rounded-md border border-[var(--border)] bg-transparent px-2 py-1.5 text-xs";
	const last = rows.at(-1);
	const nextStart = last && Number(last.end) < total ? last.end : "";
	return (
		<div className="flex w-full min-w-0 flex-col gap-2">
			<p style={{ color: "var(--muted)" }}>{t("batch.hint")}</p>
			<div className="flex flex-wrap items-center gap-2">
				<button
					type="button"
					className="rounded-md border border-[var(--border)] px-2 py-1 disabled:opacity-50"
					disabled={!markerRanges.length}
					title={!markerRanges.length ? t("enhance.noMarkers") : undefined}
					onClick={() => replace(markerRanges)}
				>
					{t("enhance.split")}
				</button>
				<button
					type="button"
					className="rounded-md border border-[var(--border)] px-2 py-1 disabled:opacity-50"
					disabled={ranges.some((r) => !r)}
					onClick={() => {
						try {
							saveBatchList(
								document,
								ranges.flatMap((r, i) => (r ? [{ ...r, name: rows[i].name }] : [])),
							);
							setNotice(t("enhance.saved"));
						} catch {
							setNotice(t("enhance.saveError"));
						}
					}}
				>
					{t("enhance.saveList")}
				</button>
				<button
					type="button"
					className="rounded-md border border-[var(--border)] px-2 py-1"
					onClick={() => {
						try {
							const saved = loadBatchList(document);
							if (saved) replace(saved);
							else setNotice(t("enhance.noList"));
						} catch {
							setNotice(t("enhance.listChanged"));
						}
					}}
				>
					{t("enhance.restore")}
				</button>
				{previous && (
					<button
						type="button"
						className="underline"
						onClick={() => {
							onChange(previous);
							setPrevious(null);
							setNotice("");
						}}
					>
						{t("enhance.undoList")}
					</button>
				)}
			</div>
			{notice && <span role="status">{notice}</span>}
			<div className="grid grid-cols-[1.5rem_minmax(0,1.6fr)_1fr_1fr_1.75rem] items-center gap-x-2 gap-y-1 text-xs">
				<span>#</span>
				<span>{t("batch.name")}</span>
				<span>{t("partial.start")}</span>
				<span>{t("partial.end")}</span>
				<span />
			</div>
			<div ref={list} className="flex max-h-52 flex-col gap-2 overflow-y-auto">
				{rows.map((row, i) => {
					const patch = (change: Partial<BatchRow>) =>
						onChange(rows.map((item) => (item.id === row.id ? { ...item, ...change } : item)));
					const path = status?.paths[i];
					return (
						<div
							key={row.id}
							className="grid grid-cols-[1.5rem_minmax(0,1.6fr)_1fr_1fr_1.75rem] items-center gap-x-2 gap-y-1"
						>
							<span className="tabular-nums">{i + 1}</span>
							<input
								aria-label={t("batch.name") + " " + (i + 1)}
								className={input}
								maxLength={56}
								placeholder={names[i]}
								value={row.name}
								onChange={(e) => patch({ name: e.target.value })}
							/>
							{(["start", "end"] as const).map((key) => (
								<input
									key={key}
									type="number"
									min={0}
									max={total}
									step="any"
									className={input}
									aria-invalid={!ranges[i]}
									aria-label={
										(key === "start" ? t("partial.start") : t("partial.end")) + " " + (i + 1)
									}
									value={row[key]}
									onChange={(e) => patch({ [key]: e.target.value })}
								/>
							))}
							<button
								type="button"
								aria-label={t("batch.remove") + " " + (i + 1)}
								className="p-1 disabled:opacity-30"
								disabled={rows.length === 1}
								onClick={() => onChange(rows.filter((item) => item.id !== row.id))}
							>
								<Trash2 size={14} />
							</button>
							{ranges[i] ? (
								<span
									className="col-span-4 col-start-2 truncate"
									title={names[i]}
									style={{
										color:
											path || (running && status?.index === i) ? "var(--brand)" : "var(--muted)",
									}}
								>
									{path ? "✓ " : running && status?.index === i ? "▶ " : ""}
									{seconds[i].toFixed(2)} s · {names[i]}
								</span>
							) : (
								<span role="alert" className="col-span-4 col-start-2 text-red-400">
									{t("partial.invalid")}
								</span>
							)}
						</div>
					);
				})}
			</div>
			<div className="flex items-center justify-between gap-2">
				<button
					type="button"
					className="flex items-center gap-1 rounded-md border border-[var(--border)] px-2 py-1"
					onClick={() => onChange([...rows, batchRow(nextStart, String(total))])}
				>
					<Plus size={14} />
					{t("batch.add")}
				</button>
				<span className="tabular-nums">
					{t("batch.sum", { files: rows.length, seconds: duration.toFixed(2) })}
				</span>
			</div>
		</div>
	);
}

export function BatchSummary({
	plan: { rows, names, seconds, duration },
	onChange,
	status,
	reveal,
	percent,
	stopping,
}: BatchProps & {
	reveal: (path: string) => void;
	percent: number;
	stopping: boolean;
}) {
	const t = useScopedT("editor");
	if (!status) return null;
	const completed = status?.paths.length ?? 0;
	const running = status?.state === "running";
	const fraction = running ? percent / 100 : 0;
	const overall = duration
		? Math.floor(
				(100 *
					(seconds.slice(0, completed).reduce((a, b) => a + b, 0) +
						(seconds[completed] ?? 0) * fraction)) /
					duration,
			)
		: 0;

	return (
		<div
			role="status"
			className="mb-2 flex flex-col gap-1 rounded-lg text-xs bg-[var(--brand-soft)] p-2"
		>
			{running ? (
				<>
					<span className="break-all">
						{stopping
							? t("batch.stopping")
							: t("batch.progress", {
									index: status.index + 1,
									files: rows.length,
									name: names[status.index],
								})}
					</span>
					<div className="flex items-center gap-2">
						<progress className="w-full accent-[var(--brand)]" max={100} value={overall} />
						{overall}%
					</div>
				</>
			) : (
				<>
					<span>
						{status.state === "failed"
							? t("batch.failed", { name: names[status.index] })
							: status.state === "stopped"
								? t("batch.stopped")
								: null}{" "}
						{t("batch.saved", { saved: completed, files: rows.length })}
					</span>
					{completed > 0 && status.state !== "done" && (
						<button
							type="button"
							className="flex items-center gap-2 self-start"
							onClick={() => reveal(status.paths[completed - 1])}
						>
							<FolderOpen size={14} />
							{t("exportDialog.showInFolder")}
						</button>
					)}
					{completed > 0 && completed < rows.length && (
						<button
							type="button"
							className="self-start underline"
							onClick={() =>
								onChange(
									rows.slice(completed).map((row, i) => ({
										...row,
										name: names[completed + i].slice(0, -4),
									})),
								)
							}
						>
							{t("batch.remaining")}
						</button>
					)}
				</>
			)}
		</div>
	);
}
