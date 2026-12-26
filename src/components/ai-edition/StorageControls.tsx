import { useEffect, useState } from "react";
import { toast } from "sonner";
import { useScopedT } from "@/contexts/I18nContext";
import type { StorageCommand, StorageSummary } from "../../../electron/media/editorStorage";

export function StorageReminder() {
	const t = useScopedT("editor");
	useEffect(() => {
		let live = true;
		window.electronAPI
			?.interruptedExports?.()
			.then((count) => {
				if (live && count)
					toast.warning(t("phase.leftovers"), { id: "editor-export-recovery", duration: 12000 });
			})
			.catch(() => undefined);
		return () => {
			live = false;
		};
	}, [t]);
	return null;
}
export function StorageControls() {
	const t = useScopedT("editor");
	const [status, setStatus] = useState<StorageSummary | null>(null);
	const [limit, setLimit] = useState(0);
	const [busy, setBusy] = useState(false);
	const [failed, setFailed] = useState(false);
	const [confirm, setConfirm] = useState<StorageCommand | null>(null);
	async function run(cmd: StorageCommand) {
		if (busy) return;
		setBusy(true);
		setFailed(false);
		setConfirm(null);
		try {
			const data = await window.electronAPI.editorStorage(cmd);
			setStatus(data);
			setLimit(data.mb);
			setFailed(data.failed > 0);
		} catch {
			setFailed(true);
		} finally {
			setBusy(false);
		}
	}
	if (!window.electronAPI?.editorStorage) return null;
	return (
		<details
			className="rounded-lg border border-white/10 px-3 py-2 text-xs"
			onToggle={(e) => {
				setConfirm(null);
				if (e.currentTarget.open) void run({ op: "inspect" });
			}}
		>
			<summary className="cursor-pointer font-medium">{t("phase.storage")}</summary>
			{status && (
				<fieldset className="mt-3 grid gap-3" disabled={busy}>
					<div className="flex justify-between">
						<span>
							{t("phase.peaks")} · {status.count}
						</span>
						<strong>{(status.bytes / 1048576).toFixed(2)} MiB</strong>
					</div>
					<div className="flex flex-wrap items-center gap-2">
						<select
							aria-label={t("phase.limit")}
							className="rounded bg-zinc-800 p-1.5"
							value={limit}
							onChange={(e) => {
								setLimit(Number(e.target.value));
								setConfirm(null);
							}}
						>
							{[0, 64, 256, 512, 1024].map((mb) => (
								<option key={mb} value={mb}>
									{mb ? mb + " MiB" : t("phase.unlimited")}
								</option>
							))}
						</select>
						<button
							type="button"
							className="text-emerald-300 disabled:opacity-40"
							disabled={limit === status.mb}
							onClick={() => setConfirm({ op: "limit", mb: limit })}
						>
							{t("phase.limit")}
						</button>
						<button
							type="button"
							className="ml-auto text-amber-300 disabled:opacity-40"
							disabled={!status.count}
							onClick={() => setConfirm({ op: "clear" })}
						>
							{t("phase.clear")}
						</button>
					</div>
					<p className="text-zinc-400">{t("phase.cacheNote")}</p>
					{confirm && (
						<div className="flex flex-wrap items-center gap-3 rounded bg-amber-400/10 p-2">
							<span>{confirm.op === "clear" ? t("phase.clearAsk") : t("phase.limitAsk")}</span>
							<button type="button" className="text-amber-300" onClick={() => void run(confirm)}>
								{t("phase.confirm")}
							</button>
							<button type="button" onClick={() => setConfirm(null)}>
								{t("phase.cancel")}
							</button>
						</div>
					)}
					{status.interrupted.length > 0 && (
						<div className="max-h-24 overflow-auto text-amber-300">
							<p>{t("phase.leftovers")}</p>
							{status.interrupted.map((path) => (
								<p className="select-text break-all" key={path}>
									{path}
								</p>
							))}
						</div>
					)}
				</fieldset>
			)}
			{failed && <p role="alert">{t("phase.cacheError")}</p>}
		</details>
	);
}
