import { basename } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {
  CustomEditor,
  createBashToolDefinition,
  createEditToolDefinition,
  createReadToolDefinition,
  createWriteToolDefinition,
} from "@earendil-works/pi-coding-agent";
import { Text, truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

const THEME_NAME = "phone-tmux-compact";
const AUTO_WIDTH_COLUMNS = 100;
const BOTTOM_SPACER_WIDGET_KEY = "phone-mode-bottom-spacer";

const TMUX_STEALTH_OPTIONS: Record<string, string> = {
  status: "on",
  "status-style": "fg=colour235,bg=default,none",
  "window-status-style": "fg=colour235,bg=default,none",
  "window-status-current-style": "fg=colour236,bg=default,none",
  "window-status-activity-style": "fg=colour238,bg=default,none",
  "window-status-format": "#[fg=colour235,bg=default]#I:#W ",
  "window-status-current-format": "#[fg=colour236,bg=default]#I:#W* ",
  "window-status-separator": "",
  "status-left": "",
  "status-right": "",
  // Hides tmux copy-mode's yellow scroll position badge, e.g. "[10/1855]".
  // Tradeoff: copy-mode selections also become very subtle while phone-mode is active.
  "mode-style": "fg=colour235,bg=default,none",
};

type AgentVisualState = "idle" | "thinking" | "tools";
type TmuxStatusMode = "none" | "stealth" | "off";

type TextContentBlock = { type: string; text?: string; data?: string; mimeType?: string };

const ANSI_PATTERN = /\x1b\[[0-?]*[ -/]*[@-~]/g;
const FAKE_EDITOR_CURSOR_PATTERN = /\x1b\[7m([\s\S]*?)\x1b\[0m/g;

function stripAnsi(value: string): string {
  return value.replace(ANSI_PATTERN, "");
}

function stripFakeEditorCursor(value: string): string {
  return value.replace(FAKE_EDITOR_CURSOR_PATTERN, "$1");
}

function isEditorBorderLine(line: string): boolean {
  const text = stripAnsi(line);
  return /^─+$/.test(text) || /^─── [↑↓] \d+ more ─*$/.test(text);
}

function componentChildren(component: any): any[] | undefined {
  return Array.isArray(component?.children) ? component.children : undefined;
}

function containsComponent(component: any, target: unknown, seen = new Set<any>()): boolean {
  if (component === target) return true;
  if (!component || typeof component !== "object" || seen.has(component)) return false;
  seen.add(component);
  return componentChildren(component)?.some((child) => containsComponent(child, target, seen)) ?? false;
}

function measureComponentHeight(component: any, width: number, skip: unknown, seen = new Set<any>()): number {
  if (!component || component === skip) return 0;
  if (typeof component === "object") {
    if (seen.has(component)) return 0;
    seen.add(component);
  }

  const children = componentChildren(component);
  if (children && containsComponent(component, skip)) {
    return children.reduce((total, child) => total + measureComponentHeight(child, width, skip, seen), 0);
  }

  if (typeof component.render === "function") {
    try {
      const lines = component.render(width);
      return Array.isArray(lines) ? lines.length : 0;
    } catch {
      return 0;
    }
  }

  return children?.reduce((total, child) => total + measureComponentHeight(child, width, skip, seen), 0) ?? 0;
}

function measureTuiHeightWithout(tui: any, width: number, skip: unknown): number {
  return componentChildren(tui)?.reduce((total, child) => total + measureComponentHeight(child, width, skip), 0) ?? 0;
}

function bottomAnchoringEnabled(): boolean {
  const explicit = boolEnv(process.env.PI_PHONE_MODE_BOTTOM);
  return explicit ?? true;
}

class BottomAnchorSpacer {
  constructor(private readonly tui: any) {}

  invalidate() {}

  render(width: number): string[] {
    if (!bottomAnchoringEnabled()) return [];
    const rows = this.tui?.terminal?.rows ?? process.stdout.rows ?? 24;
    const fixedHeight = measureTuiHeightWithout(this.tui, width, this);
    const spacerLines = Math.max(0, rows - fixedHeight);
    return Array.from({ length: spacerLines }, () => "");
  }
}

class BorderlessPhoneEditor extends CustomEditor {
  render(width: number): string[] {
    return super
      .render(width)
      .filter((line) => !isEditorBorderLine(line))
      .map(stripFakeEditorCursor);
  }
}

type RenderOptions = { expanded?: boolean; isPartial?: boolean };

type RenderContext = {
  args?: any;
  state: Record<string, any>;
  lastComponent?: unknown;
  executionStarted?: boolean;
  argsComplete?: boolean;
  expanded?: boolean;
  showImages?: boolean;
  isError?: boolean;
};

function boolEnv(value: string | undefined): boolean | undefined {
  if (value === undefined) return undefined;
  if (/^(1|true|yes|on)$/i.test(value)) return true;
  if (/^(0|false|no|off)$/i.test(value)) return false;
  return undefined;
}

function terminalColumns(): number {
  const stdoutColumns = typeof process.stdout.columns === "number" ? process.stdout.columns : undefined;
  const envColumns = Number(process.env.COLUMNS || "");
  return stdoutColumns || (Number.isFinite(envColumns) && envColumns > 0 ? envColumns : 999);
}

function shouldAutoEnable(): boolean {
  const explicit = boolEnv(process.env.PI_PHONE_MODE);
  if (explicit !== undefined) return explicit;
  return Boolean(process.env.TMUX) && terminalColumns() <= AUTO_WIDTH_COLUMNS;
}

function tmuxStatusMode(): TmuxStatusMode {
  const raw = process.env.PI_PHONE_MODE_TMUX?.trim().toLowerCase();
  // Default to leaving tmux alone. The Pi theme handles Pi colors; tmux status
  // styling should stay user/host controlled unless explicitly requested.
  if (!raw) return "none";
  if (["0", "false", "no", "none", "keep", "unchanged", "on"].includes(raw)) return "none";
  if (["off", "hide", "hidden", "status-off"].includes(raw)) return "off";
  return "stealth";
}

function plain(value: unknown): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function shortenMiddle(value: string, max = 48): string {
  if (value.length <= max) return value;
  if (max <= 8) return value.slice(0, max);
  const keepStart = Math.max(3, Math.floor((max - 1) * 0.35));
  const keepEnd = Math.max(4, max - keepStart - 1);
  return `${value.slice(0, keepStart)}…${value.slice(-keepEnd)}`;
}

function shortPath(value: unknown, max = 44): string {
  const raw = plain(value);
  if (!raw) return "…";
  const home = process.env.HOME;
  const normalized = home && raw.startsWith(home) ? `~${raw.slice(home.length)}` : raw;
  if (normalized.length <= max) return normalized;
  const base = basename(normalized);
  if (base && base.length + 2 <= max) return `…/${base}`;
  return shortenMiddle(normalized, max);
}

function shortCommand(value: unknown, max = 64): string {
  const raw = plain(value)?.replace(/\s+/g, " ").trim();
  return raw ? shortenMiddle(raw, max) : "…";
}

function shortModel(modelId: string | undefined): string {
  if (!modelId) return "no-model";
  return modelId
    .replace(/^claude-/, "")
    .replace(/^gemini-/, "g-")
    .replace(/^gpt-/, "gpt-")
    .replace(/-\d{8}$/, "")
    .replace(/-\d{4}-\d{2}-\d{2}$/, "")
    .replace(/-preview$/, "p")
    .replace(/-latest$/, "")
    .replace(/-thinking$/, "")
    .slice(0, 28);
}

function shortThinking(level: unknown): string | undefined {
  switch (level) {
    case "minimal":
      return "min";
    case "low":
      return "lo";
    case "medium":
      return "med";
    case "high":
      return "hi";
    case "xhigh":
      return "xh";
    default:
      return undefined;
  }
}

function joinStyled(parts: string[], theme: any, sep = " · "): string {
  return parts.filter(Boolean).join(theme.fg("dim", sep));
}

function textFromResult(result: { content?: TextContentBlock[] } | undefined): string {
  return (result?.content ?? [])
    .filter((block) => block.type === "text" && typeof block.text === "string")
    .map((block) => block.text ?? "")
    .join("\n");
}

function firstUsefulLine(text: string): string {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .find((line) => line.length > 0) ?? "";
}

function lineCount(text: string): number {
  const trimmed = text.replace(/\s+$/g, "");
  return trimmed ? trimmed.split(/\r?\n/).length : 0;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "";
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(bytes < 10 * 1024 ? 1 : 0)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function formatElapsed(ms: number | undefined): string | undefined {
  if (!ms || ms < 0) return undefined;
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
}

function countDiff(diff: string | undefined): { added: number; removed: number } {
  let added = 0;
  let removed = 0;
  for (const line of (diff ?? "").split("\n")) {
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    if (line.startsWith("+")) added++;
    if (line.startsWith("-")) removed++;
  }
  return { added, removed };
}

function setText(context: RenderContext, value: string): Text {
  const component = context.lastComponent instanceof Text ? context.lastComponent : new Text("", 0, 0);
  component.setText(value);
  return component;
}

function compactCall(context: RenderContext, theme: any, name: string, detail?: string): Text {
  const title = theme.fg("toolTitle", theme.bold(name));
  const body = detail ? ` ${theme.fg("accent", detail)}` : "";
  return setText(context, `${title}${body}`);
}

function compactResult(
  context: RenderContext,
  theme: any,
  result: { content?: TextContentBlock[]; details?: any } | undefined,
  options: RenderOptions,
  summary: string,
): Text {
  const output = textFromResult(result);

  if (options.expanded) {
    const expanded = output.trimEnd() || summary;
    return setText(context, theme.fg(context.isError ? "error" : "toolOutput", expanded));
  }

  if (options.isPartial) {
    return setText(context, theme.fg("dim", "↳ running…"));
  }

  if (context.isError) {
    const line = firstUsefulLine(output) || "error";
    return setText(context, theme.fg("error", `↳ ${shortenMiddle(line, 76)}`));
  }

  return setText(context, theme.fg("dim", `↳ ${summary}`));
}

function summarizeGeneric(result: { content?: TextContentBlock[] } | undefined): string {
  const output = textFromResult(result);
  const lines = lineCount(output);
  if (lines > 1) return `ok · ${lines} lines`;
  if (lines === 1) return `ok · ${formatBytes(Buffer.byteLength(output, "utf8"))}`;
  return "ok";
}

function summarizeRead(result: { content?: TextContentBlock[]; details?: any } | undefined): string {
  const hasImage = (result?.content ?? []).some((block) => block.type === "image");
  if (hasImage) return "ok · image";
  const truncation = result?.details?.truncation;
  if (truncation?.truncated && truncation.outputLines && truncation.totalLines) {
    return `ok · ${truncation.outputLines}/${truncation.totalLines} lines`;
  }
  const output = textFromResult(result);
  const lines = lineCount(output);
  return lines > 0 ? `ok · ${lines} lines` : "ok";
}

function summarizeWrite(result: { content?: TextContentBlock[] } | undefined): string {
  const output = textFromResult(result);
  const match = output.match(/Successfully wrote\s+(\d+)\s+bytes/i);
  if (match) return `ok · ${formatBytes(Number(match[1]))}`;
  return summarizeGeneric(result);
}

function summarizeEdit(result: { content?: TextContentBlock[]; details?: any } | undefined): string {
  const { added, removed } = countDiff(result?.details?.diff);
  if (added || removed) return `ok · +${added} -${removed}`;
  return summarizeGeneric(result);
}

function summarizeBash(result: { content?: TextContentBlock[]; details?: any } | undefined, context: RenderContext): string {
  const output = textFromResult(result);
  const lines = lineCount(output);
  const elapsed = formatElapsed(
    context.state.phoneEndedAt && context.state.phoneStartedAt
      ? context.state.phoneEndedAt - context.state.phoneStartedAt
      : undefined,
  );
  const parts = ["ok"];
  if (lines > 0) parts.push(`${lines} line${lines === 1 ? "" : "s"}`);
  if (elapsed) parts.push(elapsed);
  return parts.join(" · ");
}

function totalCost(ctx: ExtensionContext): number {
  let cost = 0;
  for (const entry of ctx.sessionManager.getBranch()) {
    const message = (entry as any).message;
    if ((entry as any).type === "message" && message?.role === "assistant") {
      cost += Number(message.usage?.cost?.total ?? 0);
    }
  }
  return cost;
}

function formatCost(value: number): string | undefined {
  if (!value) return undefined;
  return `$${value < 1 ? value.toFixed(3) : value.toFixed(2)}`;
}

function contextPercent(ctx: ExtensionContext): number | undefined {
  const usage = ctx.getContextUsage?.();
  const percent = (usage as any)?.percent;
  return typeof percent === "number" && Number.isFinite(percent) ? percent : undefined;
}

export default function phoneMode(pi: ExtensionAPI) {
  let enabled = false;
  let compactToolsRegistered = false;
  let previousThemeName: string | undefined;
  let previousToolsExpanded: boolean | undefined;
  let previousEditorComponent: any | undefined;
  let previousShowHardwareCursor: boolean | undefined;
  let activeTui: any | undefined;
  let requestFooterRender: (() => void) | undefined;
  let visualState: AgentVisualState = "idle";
  const previousTmuxOptions = new Map<string, string>();
  let tmuxStatusModified = false;
  const activeTools = new Map<string, string>();

  pi.registerFlag("phone-mode", {
    description: "Enable the compact phone/tmux Pi UI.",
    type: "boolean",
    default: false,
  });

  function rerenderFooter() {
    requestFooterRender?.();
  }

  function enableHardwareCursor(tui: any) {
    activeTui = tui;
    previousShowHardwareCursor ??= tui.getShowHardwareCursor?.() ?? false;
    tui.setShowHardwareCursor?.(true);
  }

  function restoreHardwareCursor() {
    if (activeTui && previousShowHardwareCursor !== undefined) {
      activeTui.setShowHardwareCursor?.(previousShowHardwareCursor);
    }
    activeTui = undefined;
    previousShowHardwareCursor = undefined;
  }

  async function saveTmuxOption(name: string) {
    if (previousTmuxOptions.has(name)) return;
    try {
      const current = await pi.exec("tmux", ["show-options", "-qv", name], { timeout: 1000 });
      previousTmuxOptions.set(name, current.stdout.replace(/\n$/, ""));
    } catch {
      // Unsupported tmux option or detached session. Skip restore for this key.
    }
  }

  async function setTmuxOption(name: string, value: string) {
    try {
      await saveTmuxOption(name);
      await pi.exec("tmux", ["set-option", "-q", name, value], { timeout: 1000 });
    } catch {
      // Keep going: tmux versions differ on supported status options.
    }
  }

  async function applyStealthTmuxStatus(ctx: ExtensionContext, force = false) {
    if (!process.env.TMUX || (!force && tmuxStatusMode() !== "stealth")) return;
    try {
      for (const [name, value] of Object.entries(TMUX_STEALTH_OPTIONS)) {
        await setTmuxOption(name, value);
      }
      tmuxStatusModified = true;
    } catch {
      if (ctx.hasUI) ctx.ui.notify("phone-mode: could not dim tmux status", "warning");
    }
  }

  async function hideTmuxStatus(ctx: ExtensionContext, force = false) {
    if (!process.env.TMUX || (!force && tmuxStatusMode() !== "off")) return;
    try {
      await setTmuxOption("status", "off");
      tmuxStatusModified = true;
    } catch {
      if (ctx.hasUI) ctx.ui.notify("phone-mode: could not hide tmux status", "warning");
    }
  }

  async function restoreTmuxStatus(force = false) {
    if (!process.env.TMUX || (!tmuxStatusModified && !force)) return;
    try {
      for (const [name, value] of Array.from(previousTmuxOptions.entries()).reverse()) {
        await pi.exec("tmux", ["set-option", "-q", name, value], { timeout: 1000 });
      }
    } catch {
      // Non-fatal. The tmux session may already be gone.
    } finally {
      tmuxStatusModified = false;
    }
  }

  function installBottomAnchor(ctx: ExtensionContext) {
    ctx.ui.setWidget(BOTTOM_SPACER_WIDGET_KEY, (tui: any) => new BottomAnchorSpacer(tui), {
      placement: "aboveEditor",
    });
  }

  function installFooter(ctx: ExtensionContext) {
    ctx.ui.setFooter((tui, theme, footerData) => {
      const unsubscribe = footerData.onBranchChange(() => tui.requestRender());
      requestFooterRender = () => tui.requestRender();

      return {
        dispose() {
          unsubscribe?.();
          requestFooterRender = undefined;
        },
        invalidate() {},
        render(width: number): string[] {
          const cwdName = basename(ctx.cwd) || ctx.cwd;
          const branch = footerData.getGitBranch();
          const thinking = shortThinking(pi.getThinkingLevel?.());
          const model = shortModel(ctx.model?.id);
          const modelText = thinking ? `${model}/${thinking}` : model;

          const left = joinStyled(
            [
              theme.fg("muted", shortenMiddle(cwdName, 26)),
              branch ? theme.fg("dim", shortenMiddle(branch, 18)) : "",
              theme.fg("dim", modelText),
            ],
            theme,
          );

          const percent = contextPercent(ctx);
          const percentText =
            percent === undefined
              ? undefined
              : theme.fg(percent > 90 ? "error" : percent > 70 ? "warning" : "dim", `${percent.toFixed(0)}%`);
          const costText = formatCost(totalCost(ctx));
          const stateText = (() => {
            if (activeTools.size > 0) {
              const names = Array.from(new Set(activeTools.values()));
              const label = names.length === 1 ? names[0] : `${names.length} tools`;
              return theme.fg("accent", `● ${label}`);
            }
            if (visualState === "thinking") return theme.fg("accent", "●");
            return theme.fg("dim", "·");
          })();

          const right = joinStyled(
            [percentText ?? "", costText ? theme.fg("dim", costText) : "", stateText],
            theme,
          );

          const rightWidth = visibleWidth(right);
          const gap = rightWidth > 0 ? 1 : 0;
          const leftWidth = Math.max(0, width - rightWidth - gap);
          const trimmedLeft = truncateToWidth(left, leftWidth, theme.fg("dim", "…"));
          const padding = " ".repeat(Math.max(gap, width - visibleWidth(trimmedLeft) - rightWidth));
          return [truncateToWidth(trimmedLeft + padding + right, width, "")];
        },
      };
    });
  }

  function registerCompactToolRenderers(ctx: ExtensionContext) {
    if (compactToolsRegistered) return;
    compactToolsRegistered = true;

    const readBase = createReadToolDefinition(ctx.cwd);
    pi.registerTool({
      ...readBase,
      renderShell: "self",
      renderCall(args: any, theme: any, context: RenderContext) {
        if (!enabled && readBase.renderCall) return readBase.renderCall(args, theme, context as any);
        return compactCall(context, theme, "read", shortPath(args?.path ?? args?.file_path));
      },
      renderResult(result: any, options: RenderOptions, theme: any, context: RenderContext) {
        if (!enabled && readBase.renderResult) return readBase.renderResult(result, options as any, theme, context as any);
        return compactResult(context, theme, result, options, summarizeRead(result));
      },
    });

    const bashBase = createBashToolDefinition(ctx.cwd);
    pi.registerTool({
      ...bashBase,
      renderShell: "self",
      renderCall(args: any, theme: any, context: RenderContext) {
        if (!enabled && bashBase.renderCall) return bashBase.renderCall(args, theme, context as any);
        if (context.executionStarted && context.state.phoneStartedAt === undefined) {
          context.state.phoneStartedAt = Date.now();
          context.state.phoneEndedAt = undefined;
        }
        return compactCall(context, theme, "bash", shortCommand(args?.command));
      },
      renderResult(result: any, options: RenderOptions, theme: any, context: RenderContext) {
        if (!enabled && bashBase.renderResult) return bashBase.renderResult(result, options as any, theme, context as any);
        if (!options.isPartial || context.isError) context.state.phoneEndedAt ??= Date.now();
        return compactResult(context, theme, result, options, summarizeBash(result, context));
      },
    });

    const writeBase = createWriteToolDefinition(ctx.cwd);
    pi.registerTool({
      ...writeBase,
      renderShell: "self",
      renderCall(args: any, theme: any, context: RenderContext) {
        if (!enabled && writeBase.renderCall) return writeBase.renderCall(args, theme, context as any);
        return compactCall(context, theme, "write", shortPath(args?.path ?? args?.file_path));
      },
      renderResult(result: any, options: RenderOptions, theme: any, context: RenderContext) {
        if (!enabled && writeBase.renderResult) return writeBase.renderResult(result, options as any, theme, context as any);
        return compactResult(context, theme, result, options, summarizeWrite(result));
      },
    });

    const editBase = createEditToolDefinition(ctx.cwd);
    pi.registerTool({
      ...editBase,
      renderShell: "self",
      renderCall(args: any, theme: any, context: RenderContext) {
        if (!enabled && editBase.renderCall) return editBase.renderCall(args, theme, context as any);
        return compactCall(context, theme, "edit", shortPath(args?.path ?? args?.file_path));
      },
      renderResult(result: any, options: RenderOptions, theme: any, context: RenderContext) {
        if (!enabled && editBase.renderResult) return editBase.renderResult(result, options as any, theme, context as any);
        return compactResult(context, theme, result, options, summarizeEdit(result));
      },
    });
  }

  async function applyPhoneMode(ctx: ExtensionContext, source: "auto" | "manual") {
    enabled = true;
    if (!ctx.hasUI) return;

    registerCompactToolRenderers(ctx);

    previousThemeName ??= (ctx.ui.theme as any)?.name;
    previousToolsExpanded ??= ctx.ui.getToolsExpanded();

    ctx.ui.setHeader(() => ({
      render: () => [],
      invalidate() {},
    }));
    ctx.ui.setWorkingVisible(false);
    ctx.ui.setWorkingIndicator({ frames: [] });
    ctx.ui.setWorkingMessage("");
    ctx.ui.setToolsExpanded(false);
    previousEditorComponent ??= ctx.ui.getEditorComponent();
    ctx.ui.setEditorComponent((tui: any, theme: any, keybindings: any) => {
      enableHardwareCursor(tui);
      return new BorderlessPhoneEditor(tui, theme, keybindings);
    });
    installBottomAnchor(ctx);
    ctx.ui.setTitle(`π ${basename(ctx.cwd) || "phone"}`);

    const themeResult = ctx.ui.setTheme(THEME_NAME);
    if (!themeResult.success && source === "manual") {
      ctx.ui.notify(`phone-mode: failed to set ${THEME_NAME}: ${themeResult.error}`, "warning");
    }
    setTimeout(() => {
      try {
        if (enabled && ctx.hasUI) ctx.ui.setTheme(THEME_NAME);
      } catch {
        // Ignore stale context after reload/session switch.
      }
    }, 50);

    installFooter(ctx);
    await applyStealthTmuxStatus(ctx);
    await hideTmuxStatus(ctx);
    rerenderFooter();
  }

  async function disablePhoneMode(ctx: ExtensionContext) {
    enabled = false;
    visualState = "idle";
    activeTools.clear();

    if (ctx.hasUI) {
      ctx.ui.setHeader(undefined);
      ctx.ui.setFooter(undefined);
      ctx.ui.setWorkingVisible(true);
      ctx.ui.setWorkingIndicator();
      ctx.ui.setWorkingMessage();
      ctx.ui.setWidget(BOTTOM_SPACER_WIDGET_KEY, undefined);
      if (previousToolsExpanded !== undefined) ctx.ui.setToolsExpanded(previousToolsExpanded);
      ctx.ui.setEditorComponent(previousEditorComponent);
      previousEditorComponent = undefined;
      if (previousThemeName && previousThemeName !== THEME_NAME) ctx.ui.setTheme(previousThemeName);
      ctx.ui.setTitle("pi");
    }
    restoreHardwareCursor();
    await restoreTmuxStatus();
  }

  pi.on("session_start", async (_event, ctx) => {
    const flagEnabled = pi.getFlag("phone-mode") === true;
    if (flagEnabled || shouldAutoEnable()) {
      await applyPhoneMode(ctx, "auto");
    }
  });

  pi.on("agent_start", async (_event, _ctx) => {
    if (!enabled) return;
    visualState = "thinking";
    activeTools.clear();
    rerenderFooter();
  });

  pi.on("agent_end", async (_event, _ctx) => {
    if (!enabled) return;
    visualState = "idle";
    activeTools.clear();
    rerenderFooter();
  });

  pi.on("tool_execution_start", async (event, _ctx) => {
    if (!enabled) return;
    visualState = "tools";
    activeTools.set(event.toolCallId, event.toolName);
    rerenderFooter();
  });

  pi.on("tool_execution_end", async (event, _ctx) => {
    if (!enabled) return;
    activeTools.delete(event.toolCallId);
    visualState = activeTools.size > 0 ? "tools" : "thinking";
    rerenderFooter();
  });

  pi.on("model_select", async () => {
    if (enabled) rerenderFooter();
  });

  pi.on("thinking_level_select", async () => {
    if (enabled) rerenderFooter();
  });

  pi.on("turn_end", async () => {
    if (enabled) rerenderFooter();
  });

  pi.on("session_shutdown", async () => {
    restoreHardwareCursor();
    await restoreTmuxStatus();
  });

  pi.registerCommand("phone-mode", {
    description: "Compact Pi for narrow phone/tmux terminals: minimal theme, one-line footer, hidden working row/status bar.",
    handler: async (args, ctx) => {
      const command = args.trim().toLowerCase() || "status";

      if (command === "on") {
        await applyPhoneMode(ctx, "manual");
        ctx.ui.notify("phone-mode enabled", "info");
        return;
      }

      if (command === "off" || command === "restore") {
        await disablePhoneMode(ctx);
        ctx.ui.notify("phone-mode disabled", "info");
        return;
      }

      if (command === "toggle") {
        if (enabled) {
          await disablePhoneMode(ctx);
          ctx.ui.notify("phone-mode disabled", "info");
        } else {
          await applyPhoneMode(ctx, "manual");
          ctx.ui.notify("phone-mode enabled", "info");
        }
        return;
      }

      if (command === "tmux-stealth" || command === "tmux-dim") {
        await applyStealthTmuxStatus(ctx, true);
        ctx.ui.notify("tmux status dimmed; swipe gestures should keep working", "info");
        return;
      }

      if (command === "tmux-off") {
        await hideTmuxStatus(ctx, true);
        ctx.ui.notify("tmux status hidden; this may disable phone swipe gestures", "warning");
        return;
      }

      if (command === "tmux-on") {
        await restoreTmuxStatus(true);
        ctx.ui.notify("tmux status restored", "info");
        return;
      }

      if (command === "status") {
        const auto = shouldAutoEnable();
        const cols = terminalColumns();
        ctx.ui.notify(
          `phone-mode ${enabled ? "on" : "off"} · cols ${cols} · auto ${auto ? "yes" : "no"} · tmux ${process.env.TMUX ? "yes" : "no"}`,
          "info",
        );
        return;
      }

      ctx.ui.notify("Usage: /phone-mode [on|off|toggle|status|tmux-stealth|tmux-off|tmux-on]", "warning");
    },
  });
}
