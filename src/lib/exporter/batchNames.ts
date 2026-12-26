import type { ExportFormat } from "./types";

// Shared by the preview and main process. Never treat a renderer label as a path.
export function batchNames(labels: string[], format: ExportFormat): string[] {
	if (!Array.isArray(labels) || !labels.length || (format !== "mp4" && format !== "gif"))
		throw new Error("Invalid export batch");
	const used = new Set<string>();
	const next = new Map<string, number>();
	return labels.map((label, i) => {
		if (typeof label !== "string") throw new Error("Invalid clip name");
		const clean = Array.from(
			label
				.normalize("NFC")
				.trim()
				.replace(/\.(gif|mp4)$/i, ""),
		)
			.slice(0, 56)
			.map((c) =>
				c.charCodeAt(0) < 32 || /[<>:"/\\|?*\u202a-\u202e\u2066-\u2069]/.test(c) ? "_" : c,
			)
			.join("")
			.replace(/^[. ]+|[. ]+$/g, "");
		let base = clean || "Clip-" + String(i + 1).padStart(2, "0");
		if (/^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$) *(?:\.|$)/i.test(base))
			base = "_" + base;
		const key = base.toUpperCase();
		let number = next.get(key) ?? 1;
		let name = base;
		while (used.has(name.toUpperCase())) name = base + " (" + ++number + ")";
		next.set(key, number);
		used.add(name.toUpperCase());
		return name + "." + format;
	});
}
