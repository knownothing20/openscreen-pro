import { expect, it } from "vitest";
import { audioWarningReader } from "./audioHealth";

it("separates audio alerts across stdout chunks from unrelated helper output", () => {
	const events: string[] = [];
	const read = audioWarningReader((code) => events.push(code));
	const line = (code: string) => JSON.stringify({ event: "warning", code }) + "\r\n";
	const data =
		line("audio-mic-quiet") +
		"audio-invalid\n" +
		line("audio-other-quiet") +
		line("audio-system-recovered");
	for (let i = 0; i < data.length; i += 7) read(Buffer.from(data.slice(i, i + 7)));
	expect(events).toEqual(["audio-mic-quiet", "audio-system-recovered"]);
});
