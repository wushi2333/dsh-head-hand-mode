window.__ModuleLoader__.load({
	id: "@deepseek-ai/dsh-client-brain-hands",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		Object.defineProperty(exports, Symbol.toStringTag, { value: "Module" });
		let react = require("react");
		let _deepseek_ai_dsh_client_ui_primitives = require("@deepseek-ai/dsh-client-ui-primitives");
		//#region \0dsh-css:E:\deepseek-harness\packages\client\brain-hands\src\client\views.module.css.mjs
		const css = ".r6r9Wq_root{flex-direction:column;gap:12px;padding:16px;font-size:13px;line-height:1.6;display:flex;overflow-y:auto}.r6r9Wq_empty{color:var(--color-text-muted,#8a8f98);text-align:center;padding:24px 16px}.r6r9Wq_brainTask{border-left:3px solid var(--color-accent,#4f7cff);border-radius:6px;padding:8px 12px}.r6r9Wq_brainTaskLabel{letter-spacing:.08em;text-transform:uppercase;color:var(--color-accent,#4f7cff);align-items:center;gap:6px;margin-bottom:4px;font-size:11px;font-weight:600;display:flex}.r6r9Wq_brainIcon{font-size:13px}.r6r9Wq_brainMessage{border:1px solid var(--color-border,#e3e5ea);border-radius:8px;padding:8px 12px}.r6r9Wq_brainMessageLabel{letter-spacing:.08em;text-transform:uppercase;color:var(--color-text-muted,#8a8f98);margin-bottom:4px;font-size:11px}.r6r9Wq_brain-done{border-color:var(--color-success,#2f9e6e)}.r6r9Wq_handsMessage{border:1px solid var(--color-border,#e3e5ea);border-radius:8px;padding:8px 12px}.r6r9Wq_handsMessageLabel{letter-spacing:.08em;text-transform:uppercase;color:var(--color-text-muted,#8a8f98);align-items:center;gap:6px;margin-bottom:4px;font-size:11px;font-weight:600;display:flex}.r6r9Wq_handsIcon{font-size:12px}.r6r9Wq_toolRow{border:1px solid var(--color-border,#e3e5ea);border-radius:8px;padding:8px 12px}.r6r9Wq_toolError{border-color:var(--color-danger,#d64545)}.r6r9Wq_toolHead{align-items:center;gap:8px;display:flex}.r6r9Wq_toolName{font-family:var(--font-mono,ui-monospace, monospace);font-weight:600}.r6r9Wq_toolSeq{color:var(--color-text-muted,#8a8f98);font-size:11px}.r6r9Wq_errorBadge{color:#fff;background:var(--color-danger,#d64545);border-radius:999px;padding:1px 6px;font-size:10px}.r6r9Wq_args{font-family:var(--font-mono,ui-monospace, monospace);white-space:pre-wrap;word-break:break-all;color:var(--color-text-muted,#8a8f98);border-radius:6px;margin:6px 0 0;padding:6px 8px;font-size:11px;overflow-x:auto}.r6r9Wq_result{font-family:var(--font-mono,ui-monospace, monospace);white-space:pre-wrap;word-break:break-all;border-radius:6px;margin:0;padding:8px;font-size:11px;overflow-x:auto}";
		const tagId = "@deepseek-ai/dsh-client-brain-hands/views.module.css";
		if (typeof document !== "undefined" && document.querySelector("style[data-plugin-css=" + JSON.stringify(tagId) + "]") === null) {
			const tag = document.createElement("style");
			tag.dataset.plugin = "@deepseek-ai/dsh-client-brain-hands";
			tag.dataset.pluginCss = tagId;
			tag.textContent = css;
			document.head.appendChild(tag);
		}
		var views_module_css_default = {
			"args": "r6r9Wq_args",
			"toolError": "r6r9Wq_toolError",
			"brainMessage": "r6r9Wq_brainMessage",
			"empty": "r6r9Wq_empty",
			"result": "r6r9Wq_result",
			"toolRow": "r6r9Wq_toolRow",
			"brain-done": "r6r9Wq_brain-done",
			"toolName": "r6r9Wq_toolName",
			"brainIcon": "r6r9Wq_brainIcon",
			"handsMessageLabel": "r6r9Wq_handsMessageLabel",
			"brainTaskLabel": "r6r9Wq_brainTaskLabel",
			"errorBadge": "r6r9Wq_errorBadge",
			"brainMessageLabel": "r6r9Wq_brainMessageLabel",
			"handsMessage": "r6r9Wq_handsMessage",
			"toolSeq": "r6r9Wq_toolSeq",
			"toolHead": "r6r9Wq_toolHead",
			"root": "r6r9Wq_root",
			"brainTask": "r6r9Wq_brainTask",
			"handsIcon": "r6r9Wq_handsIcon"
		};
		//#endregion
		//#region src/client/BrainView.js
		/**
		* BrainView — 大脑对话视图 (纯 JS, React.createElement).
		*
		* 大脑消息由 brain-orchestrator 以 source.kind='brain-orchestrator' 注入会话。
		* 客户端投影: source.kind !== 'user' 的 user/message 成为 'context' 节点,
		* 被 agent 认领的 next-step 注入成为 'steering' 节点 — 两种都是大脑消息。
		* 人类任务消息是 source.kind='user' 的 'user' 节点, 以 "发给大脑" 呈现。
		* 思维链 ([brain:reasoning]) 用 DisclosureRow 折叠显示 (🧠), 最新一条自动展开。
		*/
		/** 解析 [brain:kind] 前缀. */
		function parseBrainMessage(text) {
			const m = text.match(/^\[brain:([a-z]+)\]\s*([\s\S]*)$/);
			if (m) return {
				kind: m[1] || "plain",
				body: m[2] || ""
			};
			return {
				kind: "plain",
				body: text
			};
		}
		/** 从快照节点抽 text (仅叶子字段, 不序列化活数据). */
		function nodeText(node) {
			const blocks = node && node.content ? node.content : [];
			let out = "";
			for (const b of blocks) if (b && b.type === "text" && typeof b.text === "string") out += b.text;
			return out;
		}
		/** 读取节点的 source.kind (source 在快照里是 opaque JSON). */
		function sourceKind(node) {
			const src = node && node.source;
			return src && typeof src === "object" ? src.kind : void 0;
		}
		/**
		* 从会话快照抽取大脑消息条目。
		*  - 人类任务消息: kind='user' 且 source.kind='user'
		*  - 大脑消息: source.kind='brain-orchestrator' (投影为 context/steering/user 皆可)
		*/
		function extractBrainEntries(snapshot) {
			if (!snapshot) return [];
			const nodes = snapshot.nodes;
			if (!Array.isArray(nodes)) return [];
			const entries = [];
			for (const node of nodes) {
				if (!node) continue;
				const kind = sourceKind(node);
				if (node.kind === "user" && kind === "user") {
					entries.push({
						kind: "task",
						body: nodeText(node),
						reasoning: ""
					});
					continue;
				}
				if (kind !== "brain-orchestrator") continue;
				if (node.kind !== "context" && node.kind !== "steering" && node.kind !== "user") continue;
				const text = nodeText(node);
				let reasoning = "";
				let body = text;
				const rm = text.match(/^\[brain:reasoning\]\s*([\s\S]*?)\n\n\[brain:[a-z]+\]/);
				if (rm) {
					reasoning = rm[1] || "";
					body = text.slice(rm[0].length);
				}
				const parsed = parseBrainMessage(body);
				entries.push({
					kind: parsed.kind,
					body: parsed.body,
					reasoning
				});
			}
			return entries;
		}
		function BrainView({ useSession, t }) {
			const snapshot = useSession((s) => s);
			const [openReasoning, setOpenReasoning] = (0, react.useState)({});
			const entries = extractBrainEntries(snapshot);
			const lastReasoningIndex = entries.reduce((acc, entry, i) => entry.reasoning ? i : acc, -1);
			(0, react.useEffect)(() => {
				if (lastReasoningIndex < 0) return;
				setOpenReasoning((prev) => prev[lastReasoningIndex] ? prev : {
					...prev,
					[lastReasoningIndex]: true
				});
			}, [lastReasoningIndex]);
			if (entries.length === 0) return (0, react.createElement)("div", { className: views_module_css_default.empty }, t && t("view.empty") || "Waiting for the brain…");
			const labels = {
				directive: t ? t("directive") : "Brain directive",
				progress: t ? t("progress") : "Brain",
				done: t ? t("done") : "Brain result"
			};
			return (0, react.createElement)("div", { className: views_module_css_default.root }, entries.map((entry, i) => {
				if (entry.kind === "task") return (0, react.createElement)("div", {
					key: i,
					className: views_module_css_default.brainTask
				}, (0, react.createElement)("div", { className: views_module_css_default.brainTaskLabel }, (0, react.createElement)("span", { className: views_module_css_default.brainIcon }, "🧠"), t && t("sentToBrain") || "Sent to brain"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MessageText, { text: entry.body }));
				const label = labels[entry.kind] || "Brain";
				const children = [];
				if (entry.reasoning) children.push((0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					key: "r",
					icon: (0, react.createElement)("span", null, "🧠"),
					title: t && t("reasoning") || "Thinking",
					open: !!openReasoning[i],
					expandable: true,
					onToggle: () => setOpenReasoning((prev) => ({
						...prev,
						[i]: !prev[i]
					}))
				}, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MessageText, { text: entry.reasoning })));
				children.push((0, react.createElement)("div", {
					key: "l",
					className: views_module_css_default.brainMessageLabel
				}, label));
				children.push((0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MessageText, {
					key: "b",
					text: entry.body
				}));
				return (0, react.createElement)("div", {
					key: i,
					className: `${views_module_css_default.brainMessage} ${views_module_css_default["brain-" + entry.kind] || ""}`
				}, children);
			}));
		}
		//#endregion
		//#region src/client/HandsView.js
		/**
		* HandsView — 手脚执行视图 (纯 JS, React.createElement).
		* 按 seq 合并两类节点, 呈现手脚的完整轨迹:
		*  - assistant 节点 → 手脚思维链(reasoning 块, 💭 折叠)+ 手脚输出(text 块)
		*  - tool-result 节点 → 工具名/参数/结果(折叠)/错误标记
		*/
		function blockText(content) {
			if (!Array.isArray(content)) return "";
			let out = "";
			for (const b of content) if (b && b.type === "text" && typeof b.text === "string") out += b.text;
			return out;
		}
		/** 从会话快照提取手脚轨迹 (assistant 思维链/输出 + tool-result), 按 seq 排序. */
		function extractHandsEntries(snapshot) {
			if (!snapshot) return [];
			const nodes = snapshot.nodes;
			if (!Array.isArray(nodes)) return [];
			const entries = [];
			for (const node of nodes) {
				if (!node) continue;
				if (node.kind === "assistant") {
					const blocks = Array.isArray(node.blocks) ? node.blocks : [];
					for (const b of blocks) if (b && b.kind === "reasoning" && typeof b.text === "string" && b.text.trim()) entries.push({
						seq: node.seq,
						kind: "reasoning",
						text: b.text
					});
					const text = blocks.filter((b) => b && b.kind === "text" && typeof b.text === "string").map((b) => b.text).join("");
					if (text.trim()) entries.push({
						seq: node.seq,
						kind: "message",
						text
					});
					continue;
				}
				if (node.kind !== "tool-result") continue;
				const call = node.call;
				entries.push({
					seq: node.seq,
					kind: "tool",
					name: call && call.name ? call.name : "tool",
					args: call && call.argsRaw ? call.argsRaw.slice(0, 500) : "",
					result: blockText(node.content).slice(0, 2e3),
					isError: !!node.isError
				});
			}
			entries.sort((a, b) => a.seq - b.seq);
			return entries;
		}
		function HandsView({ useSession, t }) {
			const snapshot = useSession((s) => s);
			const [open, setOpen] = (0, react.useState)({});
			const entries = extractHandsEntries(snapshot);
			if (entries.length === 0) return (0, react.createElement)("div", { className: views_module_css_default.empty }, t && t("empty") || "No tool executions yet");
			return (0, react.createElement)("div", { className: views_module_css_default.root }, entries.map((entry, i) => {
				if (entry.kind === "reasoning") return (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					key: i,
					icon: (0, react.createElement)("span", null, "💭"),
					title: t && t("handsThinking") || "Hands thinking",
					open: !!open[i],
					expandable: true,
					onToggle: () => setOpen((prev) => ({
						...prev,
						[i]: !prev[i]
					}))
				}, (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MessageText, { text: entry.text }));
				if (entry.kind === "message") return (0, react.createElement)("div", {
					key: i,
					className: views_module_css_default.handsMessage
				}, (0, react.createElement)("div", { className: views_module_css_default.handsMessageLabel }, (0, react.createElement)("span", { className: views_module_css_default.handsIcon }, "🛠️"), t && t("handsSays") || "Hands"), (0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.MessageText, { text: entry.text }));
				const children = [(0, react.createElement)("div", {
					key: "head",
					className: views_module_css_default.toolHead
				}, (0, react.createElement)("span", { className: views_module_css_default.toolName }, entry.name), (0, react.createElement)("span", { className: views_module_css_default.toolSeq }, "#" + entry.seq), entry.isError ? (0, react.createElement)("span", { className: views_module_css_default.errorBadge }, t && t("error") || "error") : null), (0, react.createElement)("pre", {
					key: "args",
					className: views_module_css_default.args
				}, entry.args)];
				if (entry.result) children.push((0, react.createElement)(_deepseek_ai_dsh_client_ui_primitives.DisclosureRow, {
					key: "res",
					icon: (0, react.createElement)("span", null, "🔧"),
					title: t && t("result") || "Result",
					open: !!open[i],
					expandable: true,
					onToggle: () => setOpen((prev) => ({
						...prev,
						[i]: !prev[i]
					}))
				}, (0, react.createElement)("pre", { className: views_module_css_default.result }, entry.result)));
				return (0, react.createElement)("div", {
					key: i,
					className: `${views_module_css_default.toolRow}${entry.isError ? ` ${views_module_css_default.toolError}` : ""}`
				}, children);
			}));
		}
		//#endregion
		//#region src/client/AutoBrainView.js
		/**
		* AutoBrainView — brain-hands 会话门控 + 自动进入大脑视图 (纯 JS).
		*
		* 两个行为只在「当前会话的 agentPreset === 'brain-hands'」时生效:
		*
		*  1. 视图播种: ui-conversation 的会话视图选择持久化在 chat store
		*     (persist: 'dsh.conversation.chat', 会话实例键 = `<persist>.<sessionId>`),
		*     store 实例构造时 rehydrate。这里在 React 渲染会话视图组件之前把该
		*     单元格的 view 预置为 'brain' —— 打开会话即落在大脑页, 无需刷新。
		*  2. 视图注册门控: 由调用方 (index.js) 在 onEnter/onLeave 里注册/注销
		*     'brain'/'hands' 两个 conversation.view 条目 —— 非 brain-hands 会话
		*     完全不显示"大脑/执行"标签。
		*
		* 节奏保证: 订阅 sessions.list (服务级快照源)。会话切换先写 list 快照,
		* 再同步通知所有订阅者, 最后 React 才异步渲染 —— 本回调注册得足够早,
		* 播种与条目注册/注销都发生在会话视图组件挂载之前。
		*
		* 播种只写 localStorage 单元格(无官方 API 可用); 全部包在 try/catch 里:
		* 存储不可用/结构变化时静默跳过, 绝不破坏会话打开。会话被移除时官方
		* pruneStoreScope 会清掉该键, 不会泄漏。
		*/
		const BRAIN_PRESET = "brain-hands";
		const CHAT_PERSIST = "dsh.conversation.chat";
		const BRAIN_VIEW_ID = "brain";
		/** 把一个会话的持久化视图选择预置为大脑视图. */
		function seedBrainView(sessionId) {
			if (typeof localStorage === "undefined") return;
			try {
				const key = `${CHAT_PERSIST}.${sessionId}`;
				const raw = localStorage.getItem(key);
				if (raw === null) {
					localStorage.setItem(key, JSON.stringify({
						selection: null,
						draft: "",
						view: BRAIN_VIEW_ID,
						inspect: null
					}));
					return;
				}
				const state = JSON.parse(raw);
				if (state && typeof state === "object" && !Array.isArray(state)) {
					if (state.view === BRAIN_VIEW_ID) return;
					state.view = BRAIN_VIEW_ID;
					localStorage.setItem(key, JSON.stringify(state));
				}
			} catch {}
		}
		/**
		* 安装 brain-hands 会话门控: 当前会话进入 brain-hands 预设时调用
		* onEnter(并先播种大脑视图), 离开时调用 onLeave。订阅归插件 fiber 所有
		* (ctx.effect), 卸载自动清理。
		* @param ctx - 插件上下文 (生命周期归属).
		* @param sessions - 客户端 sessions 服务 (list 快照源, 可选).
		* @param handlers - { onEnter, onLeave } 门控回调.
		*/
		function installBrainHandsGate(ctx, sessions, handlers) {
			if (sessions === void 0) return;
			const { onEnter, onLeave } = handlers;
			let entered = false;
			const refresh = () => {
				try {
					const { current, byId } = sessions.list.getSnapshot();
					const isBrainHands = current !== void 0 && byId[current]?.agentPreset === BRAIN_PRESET;
					if (isBrainHands && !entered) {
						entered = true;
						seedBrainView(current);
						try {
							onEnter();
						} catch {}
					} else if (!isBrainHands && entered) {
						entered = false;
						try {
							onLeave();
						} catch {}
					}
				} catch {}
			};
			ctx.effect(() => sessions.list.subscribe(refresh), "brain-hands: session gate");
			refresh();
		}
		//#endregion
		//#region src/client/locales.js
		/**
		* Locale dictionaries for the brain-hands client plugin.
		* Namespace registered through ctx.locale.register at apply time.
		*/
		const zh = {
			"view.brain": "大脑",
			"view.hands": "执行",
			"view.empty": "等待大脑…",
			"task": "任务",
			"sentToBrain": "发给大脑",
			"directive": "大脑指令",
			"progress": "大脑",
			"done": "大脑结果",
			"reasoning": "大脑思考",
			"empty": "暂无执行记录",
			"result": "结果",
			"error": "错误",
			"handsThinking": "手脚思考",
			"handsSays": "手脚输出"
		};
		const en = {
			"view.brain": "Brain",
			"view.hands": "Hands",
			"view.empty": "Waiting for the brain…",
			"task": "Task",
			"sentToBrain": "Sent to brain",
			"directive": "Brain directive",
			"progress": "Brain",
			"done": "Brain result",
			"reasoning": "Brain thinking",
			"empty": "No execution yet",
			"result": "Result",
			"error": "error",
			"handsThinking": "Hands thinking",
			"handsSays": "Hands"
		};
		//#endregion
		//#region src/client/index.js
		/**
		* brain-hands 客户端插件 — 纯 JS 实现 (Cordis plugin rules: plain JS only).
		* 仅在当前会话的 agentPreset === 'brain-hands' 时:
		*  - 注册 'brain'(大脑对话) / 'hands'(手脚思维链+工具轨迹) 两个会话视图
		*  - 自动进入大脑视图 (见 AutoBrainView.js 的门控与播种机制)
		* 非 brain-hands 会话不显示"大脑/执行"标签。
		* 大脑消息经 brain-orchestrator 以 source.kind='brain-orchestrator' 注入会话,
		* 客户端投影为 context/steering 节点, 由 BrainView 按 [brain:kind] 前缀渲染。
		*/
		const name = "brain-hands";
		const inject = ["slots", "locale"];
		const NS = "brain-hands";
		function apply(ctx) {
			ctx.effect(() => ctx.locale.register(NS, {
				zh,
				en
			}), "brain-hands: dictionaries");
			const t = ctx.locale.bind(NS);
			let viewsOn = false;
			let disposeViews = () => {};
			const registerViews = () => {
				if (viewsOn) return;
				const d1 = ctx.slots.register({
					name: "conversation.view",
					id: "brain",
					order: 0,
					locale: NS,
					label: () => t("view.brain")
				}, BrainView);
				const d2 = ctx.slots.register({
					name: "conversation.view",
					id: "hands",
					order: 20,
					locale: NS,
					label: () => t("view.hands")
				}, HandsView);
				disposeViews = () => {
					d1();
					d2();
				};
				viewsOn = true;
			};
			const unregisterViews = () => {
				if (!viewsOn) return;
				viewsOn = false;
				disposeViews();
				disposeViews = () => {};
			};
			let slotReady = false;
			let wantViews = false;
			const reconcileViews = () => {
				if (slotReady && wantViews) registerViews();
				if (!wantViews) unregisterViews();
			};
			ctx.slots.inject("conversation.view", () => {
				slotReady = true;
				viewsOn = false;
				reconcileViews();
			});
			installBrainHandsGate(ctx, ctx.get("sessions"), {
				onEnter: () => {
					wantViews = true;
					reconcileViews();
				},
				onLeave: () => {
					wantViews = false;
					reconcileViews();
				}
			});
		}
		//#endregion
		exports.apply = apply;
		exports.inject = inject;
		exports.name = name;
		return module.exports;
	}
});

//# sourceMappingURL=client.js.map