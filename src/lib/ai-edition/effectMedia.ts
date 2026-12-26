export const sounds = ["mechanical", "soft", "typewriter", "push", "pull"] as const;
export type Sound = (typeof sounds)[number];
export type EffectRequest =
	| { kind: "freeze"; path: string; at: number }
	| { kind: "sound"; sound: Sound; burst: boolean };
export type EffectFile = { path: string; duration: number };
export const freezeLimit = 10;
