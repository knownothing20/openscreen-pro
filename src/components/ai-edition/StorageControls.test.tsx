// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { insertAssetClip } from "@/lib/ai-edition/document/timeline";
import { makeTitle } from "@/lib/ai-edition/document/titleTemplates";
import { createEmptyDocument } from "@/lib/ai-edition/schema";
import { StorageControls } from "./StorageControls";
import { changedPositions, reviewFrames } from "./TurnReview";

vi.mock("@/contexts/I18nContext", () => ({ useScopedT: () => (key: string) => key }));
afterEach(cleanup);
it("requires confirmation to clear cached previews and never passes export paths", async () => {
	const editorStorage = vi.fn(async () => ({
		mb: 0,
		count: 2,
		bytes: 1048576,
		interrupted: ["keep.mp4"],
		failed: 0,
	}));
	window.electronAPI = { ...window.electronAPI, editorStorage };
	render(<StorageControls />);
	fireEvent.click(screen.getByText("phase.storage"));
	expect(await screen.findByText("1.00 MiB")).toBeTruthy();
	fireEvent.click(screen.getByText("phase.clear"));
	expect(editorStorage.mock.calls).toEqual([[{ op: "inspect" }]]);
	fireEvent.click(screen.getByText("phase.cancel"));
	expect(editorStorage).toHaveBeenCalledOnce();
	fireEvent.click(screen.getByText("phase.clear"));
	fireEvent.click(screen.getByText("phase.confirm"));
	await waitFor(() => expect(editorStorage).toHaveBeenLastCalledWith({ op: "clear" }));
	expect(screen.getByText("keep.mp4")).toBeTruthy();
});
it("previews changed positions in the candidate without mutating the open project", async () => {
	const doc = createEmptyDocument({ projectId: "test", title: "test" });
	doc.assets.push({
		id: "screen",
		kind: "video",
		label: "test",
		originalPath: "screen.mp4",
		durationSec: 8,
		cameraTrack: null,
		video: { codec: "h264", width: 640, height: 360, fps: 30 },
	});
	const base = insertAssetClip(doc, 0, {
		id: "clip",
		origin: "user",
		assetId: "screen",
		sourceStartSec: 0,
		sourceEndSec: 8,
		reason: "",
	});
	const next = makeTitle(base, "chapter", "Demo", "", 2, 2);
	expect(changedPositions(base, next)).toEqual([37.5]);
	const editorReviewFrames = vi.fn(async () => [{ index: 90, src: "data:image/jpeg;base64,abc" }]);
	window.electronAPI = { ...window.electronAPI, editorReviewFrames };
	await reviewFrames(next, 0.375);
	expect(editorReviewFrames).toHaveBeenCalledWith(
		expect.any(Array),
		expect.stringContaining("Demo"),
		[90],
	);
	await reviewFrames(next, 1);
	expect(editorReviewFrames).toHaveBeenLastCalledWith(expect.any(Array), expect.any(String), [239]);
	expect(base.annotations).toHaveLength(0);
});
