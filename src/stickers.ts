import { readdirSync } from "node:fs";
import { extname, join } from "node:path";
const STICKER_EXTS = new Set([".jpg", ".jpeg", ".png", ".gif", ".webp", ".bmp"]);
const PROMPT_NAME_LIMIT = 100; // 注入提示词的表情名上限，防止目录太大撑爆上下文
export interface Sticker { name: string; path: string }
export function loadStickers(dir: string | undefined): Sticker[] { if (!dir) return [];
	let entries: string[];
	try { entries = readdirSync(dir); } catch { return []; }
	return entries.filter((entry) => STICKER_EXTS.has(extname(entry).toLowerCase())).sort()
		.map((entry) => ({ name: entry.slice(0, entry.length - extname(entry).length).toLowerCase(), path: join(dir, entry) }));
}
const MARK = /\[表情[:：]\s*([^[\]\n]+?)\s*\]/g;
// 抽出文本里的表情标记并剥离：所有标记都去掉，只有目录里真实存在的名字才会被发送， 模型写错名字时最多不发表情，不会把标记原样发给用户。
export function extractStickers(text: string, available: readonly Sticker[], max: number): { text: string; names: string[] } {
	const known = new Set(available.map((sticker) => sticker.name));
	const names: string[] = [];
	for (const match of text.matchAll(MARK)) { const name = match[1].trim().toLowerCase();
		if (known.has(name) && names.length < max) names.push(name);
	}
	return { text: text.replace(MARK, "").replace(/[ \t]+\n/g, "\n").trim(), names };
}
export function stickerPrompt(available: readonly Sticker[]): string | undefined { if (available.length === 0) return undefined;
	const names = available.slice(0, PROMPT_NAME_LIMIT).map((sticker) => sticker.name).join("、");
	return ["可直接在回复中插入表情标记来发一张表情包，格式 `[表情:名字]`，每轮最多一张。", `可用表情：${names}`].join("\n");
}
