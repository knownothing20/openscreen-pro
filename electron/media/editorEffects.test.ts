import { expect, it } from "vitest";
import { sounds } from "../../src/lib/ai-edition/effectMedia";
import { createEffectFile, synthesize } from "./editorEffects";

it("synthesizes distinct, deterministic, bounded mono WAV samples with a silent tail", () => {
	const set = new Set<string>();
	for (const sound of sounds) {
		const { bytes, duration } = synthesize(sound, false);
		expect(bytes.readUInt32LE(24)).toBe(48000);
		expect(bytes.length).toBe(44 + duration * 96000);
		expect(synthesize(sound, false).bytes.equals(bytes)).toBe(true);
		let peak = 0;
		for (let i = 44; i < bytes.length; i += 2)
			peak = Math.max(peak, Math.abs(bytes.readInt16LE(i)));
		expect(peak).toBeGreaterThan(1000);
		expect(peak).toBeLessThan(32767);
		expect(Math.abs(bytes.readInt16LE(bytes.length - 2))).toBeLessThan(20);
		set.add(bytes.toString("base64"));
	}
	expect(set.size).toBe(sounds.length);
	expect(synthesize("soft", true).duration).toBe(1.2);
});
it("rejects unapproved source video and invalid seek times before invoking an encoder", async () => {
	for (const at of [-1, 0, Number.NaN])
		await expect(
			createEffectFile("unused", { kind: "freeze", path: "outside.mp4", at }, () => null, "unused"),
		).rejects.toThrow();
});
