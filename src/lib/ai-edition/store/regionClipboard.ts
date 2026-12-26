// Per-region copy/paste clipboard. Backed by module-level state so Cmd+C in
// one component can be picked up by Cmd+V in another. Mirrors the legacy
// regionClipboard pattern but keeps it focused on zoom/annotation/speed
// regions (skip is stored in the timeline directly, so it doesn't go through
// this path).

import { useCallback, useEffect, useState } from "react";
import type { AxcutShaderEffect } from "../schema";

export type RegionSnapshot =
	| { kind: "zoom"; region: Record<string, unknown> }
	| { kind: "annotation"; region: Record<string, unknown> }
	| { kind: "speed"; region: Record<string, unknown> }
	| { kind: "cameraFullscreen"; region: Record<string, unknown> }
	// A camera move copies its AUTHORED target (position, size, shape, roundness,
	// opacity) plus its timing, so a paste is a second move with the same look and
	// a new span. Kept distinct from `cameraFullscreen` on purpose: that one is the
	// legacy span on `legacyEditor`, and a paste must not quietly migrate a new
	// camera move down to the old format (or an old span up to the new one).
	| { kind: "cameraMotion"; region: Record<string, unknown> }
	// A screen move copies the same way the camera's does: the authored target
	// (position, scale, rotations) plus its timing, so a paste is a second move with
	// the same look and a new span. Its own kind rather than a camera one, for the same
	// reason `cameraMotion` is its own rather than `cameraFullscreen` — the two move
	// different subjects, and a paste must not turn one into the other.
	| { kind: "screenMotion"; region: Record<string, unknown> }
	// An audio track copies its whole payload (asset, gain, fades, loop) so a
	// paste is a second placement of the same audio, like every other kind. The
	// snapshot is the COLLAPSED pill, never a stored fragment.
	| { kind: "audio"; region: Record<string, unknown> }
	// An effect region carries its definition: pasted into another project, the definition is
	// recreated there, since the region alone would name an effect that project does not have.
	| { kind: "shaderEffect"; region: Record<string, unknown>; definition: AxcutShaderEffect }
	| { kind: "layout"; region: Record<string, unknown> }
	// A trim carries no user-visible properties, so all there is to copy is how
	// LONG it was — `{ durationSec }`. That is not a special case so much as the
	// general one made obvious: every paste keeps the copied properties and takes
	// its start from the playhead, so a zoom's start/end already change too. A
	// trim just has nothing left once you remove position.
	| { kind: "trim"; region: { durationSec: number } };

let clipboard: RegionSnapshot | null = null;
const listeners = new Set<() => void>();
function notify() {
	for (const fn of listeners) fn();
}
export function copyRegion(snap: RegionSnapshot) {
	clipboard = { ...snap };
	notify();
}
export function pasteClipboard(): RegionSnapshot | null {
	return clipboard;
}
/** Empty it. What the user copied LAST is what Ctrl+V must paste, so copying a
 *  clip has to retire whatever region sat here — otherwise both clipboards stay
 *  loaded at once and paste is left guessing between them. */
export function clearRegionClipboard() {
	clipboard = null;
	notify();
}
export function useRegionClipboard() {
	const [, force] = useState(0);
	useEffect(() => {
		const fn = () => force((n) => n + 1);
		listeners.add(fn);
		return () => {
			listeners.delete(fn);
		};
	}, []);
	return {
		hasContent: clipboard !== null,
		kind: clipboard?.kind ?? null,
		read: () => clipboard,
	};
}

// React-friendly hook for components to use a stable callback reference.
export function useCopyRegion() {
	return useCallback((snap: RegionSnapshot) => copyRegion(snap), []);
}
