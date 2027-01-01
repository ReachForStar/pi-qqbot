import type { Peer } from "./types.ts";
export interface InboundLike { kind: "c2c" | "group" | "guild" | "dm"; author: { id: string }; groupOpenid?: string; replyTarget: { targetId: string } }
export function resolvePeer(message: InboundLike): Peer {  // 会话键按聊天容器划分：私聊用发送者 openid，群聊用群 openid，频道与频道私信用回复目标 id。 身份校验另走发送者 openid，所以这里只决定「谁的上下文会串在一起」。
	if (message.kind === "group") return { scope: "group", peerId: message.groupOpenid ?? message.replyTarget.targetId };
	if (message.kind === "c2c") return { scope: "c2c", peerId: message.author.id };
	return { scope: message.kind, peerId: message.replyTarget.targetId };
}
