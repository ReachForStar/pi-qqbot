export type ChatScope = "c2c" | "group" | "guild" | "dm";
export interface Peer { scope: ChatScope; peerId: string }
export function peerKey(peer: Peer): string { return `${peer.scope}:${peer.peerId}`; }
export interface ImageAttachment { data: string; mimeType: string }
export type AgentEvent = | { type: "text_delta"; delta: string }
	| { type: "tool_start"; name: string; args: unknown }
	| { type: "tool_end"; name: string; isError: boolean; durationMs?: number; preview?: string }
	| { type: "retry"; attempt: number; maxAttempts: number; delayMs: number; reason: string }
	| { type: "compaction"; phase: "start" | "end" }
	| { type: "timeout" }
	| { type: "settled"; aborted: boolean };
export interface Sink { update(text: string): void; // 流式刷新全量文本；非流式实现可忽略
	finish(text: string): Promise<void>; // 本轮结束，text 为最终全量文本；实现负责切分与发送
	notice(text: string): Promise<void>; // 短提示：工具活动、错误、系统消息
	sticker(name: string): Promise<void>; // 发送一张表情；不支持时忽略
}
export interface AgentBackend { readonly sessionFile: string | undefined; // 会话文件路径，用于下次按 peer 恢复历史；内存会话为 undefined
	readonly isRunning: boolean;
	readonly queueLength: number; // 待处理的插话与排队消息总数
	readonly skillNames: readonly string[]; // 本次后端加载到的技能名；reload() 后重新扫描
	subscribe(listener: (event: AgentEvent) => void): () => void;
	send(text: string, images: ImageAttachment[], mode: "queue" | "steer"): Promise<void>;
	abort(): Promise<void>;
	compact(): Promise<string>;
	reload(): Promise<string>; // 重新扫描技能与资源（settings + 技能 + 扩展），保留当前上下文
	status(): Promise<string>;
	model(query?: string): Promise<string>; // 无参数时返回模型列表，有参数时切换
	dispose(): void;
}
