const CLOSE_FENCE = "```";  // 按 QQ 单条消息上限切分文本。 不变量：每一片长度 ≤ limit；围栏放得下时（围栏行长度 + 6 ≤ limit）片内代码围栏成对， 跨片闭合并在下一片重开。超限单行先硬切；放不下的围栏行当普通行处理，片长上限优先。
const FENCE_RESERVE = CLOSE_FENCE.length + 1; // 闭合围栏连换行占 4 字符
export function chunkMarkdown(text: string, limit: number): string[] {
	if (!Number.isInteger(limit) || limit <= 0) throw new Error(`切分上限必须是正整数：${limit}`);
	const chunks: string[] = [];
	let buffer: string[] = [];
	let size = 0;
	let fence: string | undefined; // 当前代码块的围栏行（去空白）；不在块内为 undefined
	const flush = (): void => { if (buffer.length === 0) return;
		if (fence) { chunks.push([...buffer, CLOSE_FENCE].join("\n"));
			buffer = [fence];
			size = fence.length;
			return;
		}
		chunks.push(buffer.join("\n"));
		buffer = [];
		size = 0;
	};
	for (const raw of text.split("\n")) { for (const line of raw.length <= limit ? [raw] : cutTo(raw, limit)) { const trimmed = line.trim();
			const closing = fence !== undefined && trimmed === fence.slice(0, 3) && line.length + fence.length + 1 <= limit;
			const opening = fence === undefined && line.length + FENCE_RESERVE + 2 <= limit && /^\s*(```|~~~)/.test(line);
			const reserve = (fence !== undefined && !closing) || opening ? FENCE_RESERVE : 0;
			const room = fence === undefined || closing ? limit : limit - fence.length - 1 - FENCE_RESERVE;  // 围栏内的内容行按「围栏行 + 换行 + 闭合围栏」扣掉后的宽度再切
			for (const piece of room >= limit ? [line] : cutTo(line, room)) { if (buffer.length > 0 && size + 1 + piece.length + reserve > limit) flush();
				size += (buffer.length > 0 ? 1 : 0) + piece.length;
				buffer.push(piece);
			}
			if (opening) fence = trimmed;
			else if (closing) fence = undefined;
		}
	}
	flush();
	return chunks.map((chunk) => chunk.trimEnd()).filter((chunk) => chunk.length > 0);
}
function cutTo(line: string, size: number): string[] { const width = Math.max(1, size);
	const pieces: string[] = [];
	for (let index = 0; index < line.length; index += width) pieces.push(line.slice(index, index + width));
	return pieces;
}
