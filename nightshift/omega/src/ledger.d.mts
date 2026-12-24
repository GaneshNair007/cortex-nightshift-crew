export type Receipt = {sessionId: string; status: string; slot: string; patchHash: string};
export function claim(root: string, repository: string, fingerprint: string, missing: string[]): {
 key: string; owner: boolean; receipt: Receipt | null;
 complete(data: {sessionId: string; slot: string; patchHash: string}): boolean;
};
