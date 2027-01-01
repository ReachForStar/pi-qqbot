import type { ResolvedQuote } from "@tencent-connect/qqbot-nodejs";
import type { ImageAttachment } from "./types.ts";
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024; // 单张图片送入模型的上限
export const DOWNLOAD_TIMEOUT_MS = 15_000; // 单附件下载超时：慢链接不该把整轮对话卡住
export interface AttachmentLike { content_type?: string; url: string; size?: number; filename?: string;
	asr_refer_text?: string; // 语音消息的平台转写文本
	voice_wav_url?: string; // 语音消息的 WAV 地址，有值即视为语音
}
export type ImageSkipReason = "超过声明大小上限" | "下载失败" | "内容为空" | "实际大小超限";
const isImage = (a: AttachmentLike): boolean => a.content_type?.startsWith("image/") === true;
const isVoice = (a: AttachmentLike): boolean => a.content_type?.startsWith("audio/") === true || a.voice_wav_url !== undefined;
export function transcribeVoice(attachments: readonly AttachmentLike[]): string | undefined {
	const texts = attachments.filter(isVoice).map((a) => a.asr_refer_text?.trim()).filter((text): text is string => !!text);
	return texts.length === 0 ? undefined : texts.join("\n");
}
export function describeSkippedAttachments(attachments: readonly AttachmentLike[]): string | undefined {
	const skipped = attachments.filter((a) => !isImage(a) && !isVoice(a));
	if (skipped.length === 0) return undefined;
	const names = skipped.map((a) => a.filename ?? a.content_type ?? "未知附件");
	return `已收到 ${skipped.length} 个暂不支持的附件：${names.join("、")}（当前只处理文本与图片）`;
}
export function quotedAttachments(quote: ResolvedQuote | undefined): AttachmentLike[] {
	return (quote?.attachments ?? []).map((a) => ({ content_type: a.contentType, url: a.url, filename: a.filename, asr_refer_text: a.asrText }));
}
export async function downloadImages(
	attachments: readonly AttachmentLike[], maxBytes: number = MAX_IMAGE_BYTES, onSkip?: (attachment: AttachmentLike, reason: ImageSkipReason) => void,
): Promise<ImageAttachment[]> { const images: ImageAttachment[] = [];
	for (const attachment of attachments) { if (!attachment.content_type?.startsWith("image/")) continue;
		if (attachment.size !== undefined && attachment.size > maxBytes) { onSkip?.(attachment, "超过声明大小上限"); continue; }
		const buffer = await fetchBytes(attachment.url).catch(() => undefined);  // 单个附件失败（链接过期、网络抖动）不该让整轮回复失败
		const reason: ImageSkipReason | undefined = !buffer ? "下载失败" : buffer.byteLength === 0 ? "内容为空" : buffer.byteLength > maxBytes ? "实际大小超限" : undefined;
		if (!buffer || reason) { onSkip?.(attachment, reason ?? "下载失败"); continue; }
		images.push({ data: buffer.toString("base64"), mimeType: sniffImageMime(buffer) ?? attachment.content_type });
	}
	return images;
}
async function fetchBytes(url: string): Promise<Buffer | undefined> {
	const response = await fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
	return response.ok ? Buffer.from(await response.arrayBuffer()) : undefined;
}
export function sniffImageMime(buffer: Buffer): string | undefined { const head = buffer.subarray(0, 12);
	const ascii = (start: number, end: number): string => head.subarray(start, end).toString("ascii");
	if (head.subarray(0, 3).toString("hex") === "ffd8ff") return "image/jpeg";
	if (head.subarray(0, 8).toString("hex") === "89504e470d0a1a0a") return "image/png";
	if (ascii(0, 4) === "GIF8") return "image/gif";
	if (ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
	return undefined;
}
