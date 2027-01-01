import { join } from "node:path";
import {
	QQBot, type QQBotInboundMessage, type ResolvedQuote, contentSanitizer, errorHandler, mentionGate, messageFilter, quoteRef, rateLimiter, typingIndicator,
} from "@tencent-connect/qqbot-nodejs";
import type { Logger } from "./agent.ts";
import { createBinder, type Binder } from "./binder.ts";
import { chunkMarkdown } from "./chunker.ts";
import { runCommand } from "./commands.ts";
import type { Config } from "./config.ts";
import { planEnqueue, receiptText } from "./enqueue.ts";
import { unauthorizedText } from "./format.ts";
import { describeSkippedAttachments, downloadImages, quotedAttachments, transcribeVoice } from "./media.ts";
import { Members } from "./members.ts";
import { resolvePeer } from "./peers.ts";
import { ReplyBudget } from "./reply-budget.ts";
import type { SessionRouter } from "./router.ts";
import { createSink, TEXT_LIMIT } from "./sink.ts";
import { loadStickers, stickerPrompt } from "./stickers.ts";
import { MappingStore } from "./store.ts";
import { peerKey, type Sink } from "./types.ts";
export interface GatewayOptions { config: Config; router: SessionRouter; log: Logger }
export interface Gateway { start(signal?: AbortSignal): Promise<void>; stop(): void }
interface Turn { sink: Sink; binder: Binder; unsubscribe: () => void }
const errorTextOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));
const isResolvedQuote = (value: unknown): value is ResolvedQuote =>
	typeof value === "object" && value !== null && "refKey" in value && "text" in value && "source" in value;

export function startGateway({ config, router, log }: GatewayOptions): Gateway {
	const members = new Members(join(config.stateDir, "members.json"), undefined, log);  // 配置里的名单是种子，之后增删人都走身份库，不必改配置重启
	members.seed(config.allow);
	const owners = config.owner.size > 0 ? config.owner : config.allow;  // 管理员配置了却没进名单时也要能操作，否则配错一次就锁死
	for (const owner of owners) if (!members.isMember(owner)) members.seed([owner]);
	log(`身份库：${members.list().length} 人，管理员 ${owners.size} 人`);
	const turns = new Map<string, Turn>();
	const lastTurns = new Map<string, { text: string; tools: number }>(); // 上一轮输入，供 /retry 重发
	const personas = new MappingStore(join(config.stateDir, "persona.json")); // 每会话人设补充
	const stickers = loadStickers(config.stickerDir);
	const stickerHint = stickerPrompt(stickers);
	const budget = new ReplyBudget(config.replyLimit, config.replyTtlMs);
	const bot = new QQBot({
		appId: config.appId, appSecret: config.appSecret, logger: { info: log, warn: log, error: log, debug: config.debug ? log : () => {} }, });
	bot.use(quoteRef());
	bot.use(errorHandler({ format: (error) => `处理失败：${error.message}` }));
	bot.use(messageFilter({ skipSelfEcho: true, dedup: { windowMs: 5000 } }));
	bot.use(contentSanitizer({ stripBotMention: true }));
	bot.use(mentionGate({ requireMentionInGroup: config.requireMention,
		isImplicitMention: () => config.groupReplyChance > 0 && Math.random() < config.groupReplyChance,  // 群聊没人 @ 时按概率接话；概率为 0 等同于严格 @ 门控
		onSkip: (ctx, decision) => {  // 直发的图片/文件消息无 @ 会被门控丢弃；带附件时补一句操作提示
			if (decision.reason !== "no_mention" || (ctx.message.attachments?.length ?? 0) === 0) return;
			ctx.bot.sendText(ctx.replyTarget, "群聊发图片/文件请「引用」该消息再 @ 我；直发的附件消息不会触发。").catch((error: unknown) => log(`附件提示发送失败：${errorTextOf(error)}`));
		}, }));
	if (config.ratePerMinute > 0) bot.use(rateLimiter({ perSender: { max: config.ratePerMinute, windowMs: 60_000 },
		onLimit: async (ctx, tier) => { await ctx.bot.sendText(ctx.replyTarget, `发得太快了，稍后再试（${tier} 限流）`); },
	}));
	if (config.typing) bot.use(typingIndicator({ predicate: (ctx) => ctx.message.kind === "c2c" })); // 正在输入：群聊不发，避免刷屏
	bot.on("ready", () => log(`已连接 QQ 开放平台（AppID ${config.appId}）`));
	bot.on("resumed", () => log("连接已恢复"));
	bot.on("disconnected", (event) => log(`连接断开：${event.code}（将${event.willReconnect ? "自动重连" : "停止重连"}）`));
	bot.on("error", (error) => log(`网关错误：${error.message}`));
	bot.on("message", async (ctx, message) => { try { await handleMessage(bot, message, ctx.state.quote); }
		catch (error) {
			log(`处理消息失败：${error instanceof Error ? (error.stack ?? error.message) : String(error)}`);
			await bot.sendText(message.replyTarget, `处理失败：${errorTextOf(error)}`);
		}
	});

	async function handleMessage(bot: QQBot, message: QQBotInboundMessage, quoteState?: unknown): Promise<void> {
		const receivedAt = Date.now(), peer = resolvePeer(message), text = message.content.trim();
		const senderId = message.author.id, isOwner = owners.has(senderId);  // 身份维度用发送者 openid；peer 只决定会话上下文归属
		if (!members.isMember(senderId) && !isOwner) { const claim = members.claim(text, senderId);  // 未入名单时先看是不是在认领配对码；认领成功即入名单
			const reply = claim.kind === "joined" ? "已加入名单，可以直接提问了"  // 拿不到授权的人不应该能驱动本机的 shell 与文件编辑
				: claim.kind === "rotated" ? "你之前被移除过，这个配对码已失效，请向管理员要新的码"
				: unauthorizedText(peer.scope === "group" ? "group" : "c2c", senderId, peer.peerId);
			return void (await bot.sendText(message.replyTarget, reply));
		}
		const key = peerKey(peer), backend = await router.acquire(key), eventTime = Date.parse(message.timestamp);
		const reply = await runCommand(text, { backend, openid: senderId, peer, receivedAt, members, isOwner, reset: () => router.reset(key),
			eventTime: Number.isNaN(eventTime) ? undefined : eventTime, lastTurn: () => lastTurns.get(key), sessions: () => router.listSessions(),
			resume: async (index) => { const target = (await router.listSessions())[index - 1];
				if (!target) return `没有第 ${index} 条历史会话`;
				await router.switchTo(key, target.path);
				return `已切换到会话 ${target.id.slice(0, 8)}`;
			}, persona: (next) => { const current = personas.get(key) ?? config.persona ?? "";
				if (next === undefined) return current ? `本会话人设：${current}` : "本会话没有单独的人设";
				if (next === "" || next === "clear") { personas.delete(key); return "已清除本会话人设"; }
				personas.set(key, next);
				return `已设置本会话人设（${next.length} 字）`;
			}, });
		if (reply !== undefined) { for (const chunk of chunkMarkdown(reply, TEXT_LIMIT)) await bot.sendText(message.replyTarget, chunk); return; }
		const quote = isResolvedQuote(quoteState) ? quoteState : undefined;
		const attachments = [...(message.attachments ?? []), ...quotedAttachments(quote)];
		if (config.debug) {
			const summary = attachments.map((a) => `${a.content_type ?? "?"}/${a.size ?? "?"}`).join(",");
			log(`收到消息：scope=${peer.scope} 文本 ${text.length} 字，附件 ${attachments.length} 个（${summary}）`);
		}
		const skippedReasons: string[] = [];
		const images = await downloadImages(attachments, undefined, (_attachment, reason) => {
			if (config.debug) log(`图片跳过：${reason}`);
			skippedReasons.push(reason);
		});
		if (config.debug) log(`图片下载：保留 ${images.length}/${attachments.length} 个`);
		const skipped = describeSkippedAttachments(attachments);
		if (skipped) await bot.sendText(budget.reserve(message.replyTarget), skipped);
		if (skippedReasons.length > 0) { const unique = [...new Set(skippedReasons)].join("、");
			await bot.sendText(budget.reserve(message.replyTarget), `${skippedReasons.length} 张图片未能下载（${unique}），可引用图片消息再 @ 我重试。`);
		}
		const input = composeInput(text || transcribeVoice(attachments) || "", personas.get(key), stickerHint);
		if (!input && images.length === 0) return; // 附件全是非图片、语音无转写、下载又失败：没有可处理的输入
		const turn = acquireTurn(bot, key, message.replyTarget, peer, backend);
		const plan = planEnqueue(backend.isRunning, config.mode, backend.queueLength);
		const receipt = receiptText(peer.scope === "group", plan.notice);
		if (receipt) await turn.sink.notice(receipt);
		lastTurns.set(key, { text: input, tools: turn.binder.toolCalls });
		await backend.send(input, images, plan.mode);
	}
	function composeInput(text: string, persona: string | undefined, hint: string | undefined): string { const parts: string[] = [];
		if (config.injectTimestamp) parts.push(`[时间 ${new Date().toLocaleString("zh-CN")}]`);
		const personaText = persona ?? config.persona;
		if (personaText) parts.push(`[人设] ${personaText}`);
		if (hint) parts.push(`[表情] ${hint}`);
		if (text) parts.push(text);
		return parts.join("\n");
	}
	function acquireTurn( bot: QQBot, key: string, target: QQBotInboundMessage["replyTarget"],
		peer: ReturnType<typeof resolvePeer>, backend: Awaited<ReturnType<SessionRouter["acquire"]>>, ): Turn { const existing = turns.get(key);
		if (existing) return existing;
		const sink = createSink(bot, target, {
			streaming: config.streaming && peer.scope === "c2c", markdown: config.markdown, paragraph: config.chunkMode === "paragraph",
			paragraphLimit: config.paragraphLimit, budget, stickers, onFallback: () => log(`被动回复额度用尽，改主动发送：${peer.scope} ${peer.peerId}`),
		});
		const binder = createBinder(sink, { toolDisplay: config.toolDisplay, stickers, stickerMax: config.stickerMax, noReplyToken: config.noReplyToken });
		const turn = { sink, binder, unsubscribe: () => {} } as Turn;
		const unsubscribe = backend.subscribe((event) => {
			void binder.onEvent(event).catch((error: unknown) => log(`渲染事件失败：${errorTextOf(error)}`)).finally(() => {
				if (event.type !== "settled") return;
				unsubscribe();
				if (turns.get(key) === turn) turns.delete(key);
				lastTurns.set(key, { text: lastTurns.get(key)?.text ?? "", tools: binder.toolCalls });
			});
		});
		turn.unsubscribe = unsubscribe;
		turns.set(key, turn);
		return turn;
	}
	return { start: (signal) => bot.start(signal), stop: () => { for (const turn of turns.values()) turn.unsubscribe(); turns.clear(); bot.stop(); }, };
}
