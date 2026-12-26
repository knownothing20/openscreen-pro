import { mkdtemp } from "node:fs/promises";
import path from "node:path";
import { batchNames } from "../../src/lib/exporter/batchNames";
import type { ExportFormat } from "../../src/lib/exporter/types";

// A new directory per run prevents silent replacement of previous exports.
// The parent comes only from the system picker.
export async function createBatchPaths(parent: string, labels: string[], format: ExportFormat) {
	const names = batchNames(labels, format);
	const folder = await mkdtemp(path.join(parent, "OpenScreen-"));
	return names.map((name) => path.join(folder, name));
}
