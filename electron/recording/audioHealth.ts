// One listener per helper. JSON lines can be split across pipe reads.
export function audioWarningReader(onCode: (code: string) => void) {
	let remainder = "";
	return (chunk: Buffer) => {
		const lines = (remainder + chunk.toString()).split("\n");
		remainder = (lines.pop() ?? "").slice(-1024);
		for (const line of lines) {
			if (!line.includes("audio-")) continue;
			try {
				const evt = JSON.parse(line);
				if (
					evt?.event === "warning" &&
					typeof evt.code === "string" &&
					/^audio-(mic|system)-(missing|quiet|recovered)$/.test(evt.code)
				)
					onCode(evt.code);
			} catch {
				/* Other helper diagnostics are plain text. */
			}
		}
	};
}
