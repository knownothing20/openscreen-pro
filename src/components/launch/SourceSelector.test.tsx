// @vitest-environment jsdom
import "@testing-library/jest-dom";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { SourceSelector } from "./SourceSelector";

vi.mock("@/contexts/I18nContext", () => ({
	useScopedT: (namespace: string) => {
		if (namespace === "common") {
			return (key: string) => {
				if (key === "actions.cancel") return "Cancel";
				if (key === "actions.share") return "Share";
				if (key === "actions.reload") return "Reload";
				return key;
			};
		}

		return (key: string, vars?: Record<string, string>) => {
			if (key === "sourceSelector.loading") return "Loading sources...";
			if (key === "sourceSelector.emptyTitle") return "No screens or windows found";
			if (key === "sourceSelector.emptyDescription") {
				return "If you just granted screen recording permission, reload this picker. On macOS you may need to reopen OpenScreen.";
			}
			if (key === "sourceSelector.loadFailedDescription") {
				return "OpenScreen could not load capture sources. Reload this picker and try again.";
			}
			if (key === "sourceSelector.screens") return `Screens (${vars?.count ?? "0"})`;
			if (key === "sourceSelector.windows") return `Windows (${vars?.count ?? "0"})`;
			if (key === "sourceSelector.selectRegion") return "Custom region";
			return key;
		};
	},
}));

describe("SourceSelector", () => {
	beforeEach(() => {
		window.electronAPI = {
			...window.electronAPI,
			getSources: vi.fn().mockResolvedValue([]),
			restorePickerWindow: undefined,
			pickerWindowStates: undefined,
			pickerWindowThumbnail: undefined,
			selectSource: vi.fn(),
		} as typeof window.electronAPI;
	});

	it("shows a retry state when no capture sources are available", async () => {
		render(<SourceSelector />);

		await screen.findByText("No screens or windows found");
		expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
	});

	it("reloads capture sources from the empty state", async () => {
		const getSources = vi
			.fn()
			.mockResolvedValueOnce([])
			.mockResolvedValueOnce([
				{
					id: "screen:1:0",
					name: "Display 1",
					thumbnail: "data:image/png;base64,abc",
					display_id: "1",
					appIcon: null,
				},
			]);
		window.electronAPI = {
			...window.electronAPI,
			getSources,
			selectSource: vi.fn(),
		} as typeof window.electronAPI;

		render(<SourceSelector />);

		await screen.findByText("No screens or windows found");
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));

		await waitFor(() => {
			expect(screen.getByText("Display 1")).toBeInTheDocument();
		});
		expect(getSources).toHaveBeenCalledTimes(2);
	});

	it("opens the region overlay from the custom region button", async () => {
		const openRegionSelector = vi.fn().mockResolvedValue({ opened: true });
		window.electronAPI = {
			...window.electronAPI,
			getSources: vi.fn().mockResolvedValue([
				{
					id: "screen:1:0",
					name: "Display 1",
					thumbnail: "data:image/png;base64,abc",
					display_id: "1",
					appIcon: null,
				},
			]),
			selectSource: vi.fn(),
			getPlatform: () => "win32",
			openRegionSelector,
		} as typeof window.electronAPI;

		render(<SourceSelector />);

		await screen.findByText("Display 1");
		fireEvent.click(screen.getByTestId("source-selector-region-button"));

		await waitFor(() => {
			expect(openRegionSelector).toHaveBeenCalledTimes(1);
		});
	});

	const missing = {
		id: "window:101:0",
		name: "Codex — OpenScreen",
		appName: "Codex",
		display_id: "",
		thumbnail: "data:,",
		appIcon: "data:,",
		canRetryThumbnail: true,
	};
	it("recovers missing previews and keeps the complete window title and handle", async () => {
		window.electronAPI.getSources = vi.fn().mockResolvedValue([missing]);
		const read = vi.fn().mockResolvedValue("data:image/png;base64,dmlldw==");
		window.electronAPI.pickerWindowThumbnail = read;
		render(<SourceSelector />);
		const title = await screen.findByText("Codex — OpenScreen");
		await waitFor(() => expect(read).toHaveBeenCalledWith(missing.id));
		const card = screen.getByTestId("source-selector-card");
		await waitFor(() =>
			expect(card.querySelector("img")).toHaveAttribute("src", "data:image/png;base64,dmlldw=="),
		);
		fireEvent.click(title);
		fireEvent.click(screen.getByTestId("source-selector-share-button"));
		expect(window.electronAPI.selectSource).toHaveBeenCalledWith(
			expect.objectContaining({ id: missing.id }),
		);
	});
	it("avoids failed images, retries only once, and shows a useful placeholder", async () => {
		const read = vi.fn().mockResolvedValue(null);
		window.electronAPI.pickerWindowThumbnail = read;
		window.electronAPI.getSources = vi
			.fn()
			.mockResolvedValue([{ ...missing, thumbnail: "broken", appIcon: "broken" }]);
		render(<SourceSelector />);
		const card = await screen.findByTestId("source-selector-card");
		const images = card.querySelectorAll("img");
		fireEvent.error(images[0]);
		fireEvent.error(images[1]);
		await screen.findByText("sourceSelector.noThumbnail");
		expect(read).toHaveBeenCalledTimes(1);
		expect(card.querySelector("img")).toBeNull();
	});
	it("restores a minimized app after refresh without switching tabs", async () => {
		const display = { ...missing, id: "screen:1:0", name: "Display", canRetryThumbnail: false };
		const read = vi.fn().mockResolvedValue(null);
		window.electronAPI.pickerWindowThumbnail = read;
		window.electronAPI.getSources = vi
			.fn()
			.mockResolvedValueOnce([{ ...missing, minimized: true }])
			.mockResolvedValueOnce([display, missing]);
		render(<SourceSelector />);
		expect(await screen.findByTestId("source-selector-card")).toBeDisabled();
		expect(read).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Reload" }));
		expect(await screen.findByText(missing.name)).toBeInTheDocument();
		expect(screen.getByTestId("source-selector-card")).toBeEnabled();
		expect(read).toHaveBeenCalledTimes(1);
	});

	it("labels a packaged Codex host with a ChatGPT caption without renaming standalone ChatGPT", async () => {
		window.electronAPI.getSources = vi.fn().mockResolvedValue([
			{ ...missing, name: "ChatGPT", appName: "Codex", canRetryThumbnail: false },
			{
				...missing,
				id: "window:202:0",
				name: "ChatGPT",
				appName: "ChatGPT",
				canRetryThumbnail: false,
			},
		]);
		render(<SourceSelector />);
		expect(await screen.findByText("Codex · ChatGPT")).toBeInTheDocument();
		expect(screen.getByText("ChatGPT")).toBeInTheDocument();
	});

	it("restores only the clicked window, then previews and selects without sharing", async () => {
		const restore = vi.fn().mockResolvedValue(true);
		const read = vi.fn().mockResolvedValue("data:image/png;base64,cmVzdG9yZWQ=");
		window.electronAPI.restorePickerWindow = restore;
		window.electronAPI.pickerWindowThumbnail = read;
		window.electronAPI.getSources = vi.fn().mockResolvedValue([
			{ ...missing, minimized: true, canRetryThumbnail: false },
			{
				...missing,
				id: "window:102:0",
				name: "WorkBuddy",
				minimized: true,
				canRetryThumbnail: false,
			},
		]);
		render(<SourceSelector />);
		const cards = await screen.findAllByTestId("source-selector-card");
		expect(cards[0]).toBeEnabled();
		expect(restore).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
		fireEvent.click(cards[0]);
		await waitFor(() =>
			expect(cards[0].querySelector("img")).toHaveAttribute(
				"src",
				"data:image/png;base64,cmVzdG9yZWQ=",
			),
		);
		expect(restore).toHaveBeenCalledExactlyOnceWith(missing.id);
		expect(read).toHaveBeenCalledExactlyOnceWith(missing.id);
		expect(cards[0]).toHaveAttribute("aria-pressed", "true");
		expect(cards[1]).toHaveAttribute("aria-pressed", "false");
		expect(screen.getByTestId("source-selector-share-button")).toBeEnabled();
		expect(window.electronAPI.selectSource).not.toHaveBeenCalled();
	});
	it("refreshes a stale minimized flag on focus without restoring or sharing", async () => {
		const restore = vi.fn();
		const states = vi
			.fn()
			.mockResolvedValueOnce({ [missing.id]: true })
			.mockResolvedValue({ [missing.id]: false });
		window.electronAPI.pickerWindowStates = states;
		window.electronAPI.restorePickerWindow = restore;
		window.electronAPI.pickerWindowThumbnail = vi
			.fn()
			.mockResolvedValue("data:image/png;base64,cmVzdG9yZWQ=");
		window.electronAPI.getSources = vi
			.fn()
			.mockResolvedValue([{ ...missing, minimized: true, canRetryThumbnail: false }]);
		render(<SourceSelector />);
		await screen.findByText("sourceSelector.restorePreview");
		await waitFor(() => expect(states).toHaveBeenCalledTimes(1));
		fireEvent.focus(window);
		await waitFor(() =>
			expect(screen.getByTestId("source-selector-card").querySelector("img")).toBeTruthy(),
		);
		expect(restore).not.toHaveBeenCalled();
		expect(window.electronAPI.selectSource).not.toHaveBeenCalled();
	});
	it("keeps an existing thumbnail on a minimized card and allows retry if restore fails", async () => {
		window.electronAPI.restorePickerWindow = vi.fn().mockResolvedValue(false);
		window.electronAPI.getSources = vi
			.fn()
			.mockResolvedValue([
				{ ...missing, minimized: true, thumbnail: "data:image/png;base64,b2xk" },
			]);
		render(<SourceSelector />);
		const card = await screen.findByTestId("source-selector-card");
		expect(card.querySelector("img")).toBeTruthy();
		fireEvent.click(card);
		await screen.findByText("sourceSelector.restoreWindow");
		expect(card).toBeEnabled();
		expect(screen.getByTestId("source-selector-share-button")).toBeDisabled();
	});
});
