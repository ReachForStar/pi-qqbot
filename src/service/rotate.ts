import { existsSync, renameSync, statSync } from "node:fs";
export function rotateLog(path: string, maxBytes: number): boolean {
	if (maxBytes <= 0 || !existsSync(path) || statSync(path).size < maxBytes) return false;
	renameSync(path, `${path}.1`);
	return true;
}
