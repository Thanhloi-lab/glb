const EXT_VERSION = '7.7.6';
const bootedWithExtRuntime = Boolean(typeof chrome !== 'undefined' && chrome?.runtime?.id);
function __glbShouldAbortBoot() {
  if (window._geminiAutoPilot) {
    const existingCtrl = window._geminiAutoPilotController;
    const isSameRelease = Boolean(
      existingCtrl &&
      existingCtrl.extVersion === EXT_VERSION &&
      existingCtrl.mcpIconWatcherVersion === 79 &&
      existingCtrl.mcpWhiteScreenGuard === 2 &&
      existingCtrl.mcpIsolationGuard === 3 &&
      existingCtrl.mcpAnnotationGuard === 1 &&
      existingCtrl.mcpSchedulerGuard === 1 &&
      existingCtrl.mcpBlankThinkingGuard === 2 &&
      existingCtrl.mcpAutoTagGuard === 3
    );
    if (!isSameRelease) {
      existingCtrl?.stop?.(`Upgrading to Auto-Pilot v${EXT_VERSION}`, true);
    } else if (bootedWithExtRuntime) {
      return true;
    } else {
      if (confirm(`Gemini Auto-Pilot v${EXT_VERSION} is active. Do you want to STOP it?`)) {
        existingCtrl?.stop?.('Stopped', true);
      }
      return true;
    }
  } else if (window._geminiAutoPilotController) {
    if (bootedWithExtRuntime && window._geminiAutoPilotController.extVersion === EXT_VERSION && window._geminiAutoPilotController.mcpBlankThinkingGuard === 2 && window._geminiAutoPilotController.mcpAutoTagGuard === 3) {
      return true;
    }
    try { window._geminiAutoPilotController.stop(`Restarting Auto-Pilot v${EXT_VERSION}`, true); } catch {}
  }
  if (((location.protocol !== 'https:' || location.hostname !== 'gemini.google.com') && window.__MCP_ALLOW_LOCAL_PREVIEW !== true) || window.top !== window || !document.body) {
    console.warn('[Auto-Pilot v7.0] Run in the top-level Gemini Web tab.');
    return true;
  }
  return false;
}
// @GLB_BOOT_GUARD
  const instanceId = 'ap_' + Date.now() + '_' + Math.random().toString(36).slice(2);
  const isExtensionContextDead = () => bootedWithExtRuntime && (!chrome?.runtime || !chrome.runtime.id);
  try {
    document.dispatchEvent(new CustomEvent('gemini-autopilot-stop-others', { detail: { instanceId } }));
  } catch {}
  window._geminiAutoPilot = true;

  if (window._geminiMcpIconInterval) { clearInterval(window._geminiMcpIconInterval); window._geminiMcpIconInterval = null; }
  if (window._geminiMcpIconObserver) { window._geminiMcpIconObserver.disconnect(); window._geminiMcpIconObserver = null; }
  if (window._geminiAutoPilotInterval) { clearInterval(window._geminiAutoPilotInterval); window._geminiAutoPilotInterval = null; }
  if (window._geminiAutoTagInterval) { clearInterval(window._geminiAutoTagInterval); window._geminiAutoTagInterval = null; }
  if (window._geminiAutoPilotObserver) { window._geminiAutoPilotObserver.disconnect(); window._geminiAutoPilotObserver = null; }

  const clickedButtons = new WeakSet();
  const processedResponses = new WeakSet();
  const processedTexts = new Set();
  const hydratedMediaNodes = new WeakSet();
  const timers = new Map();
  const config = window._geminiAutoPilotConfig || {};
  const autoApprove = config.autoApprove !== false;
  let startedAt = performance.now();
  let startUrl = location.href;
  function getConversationId(rawHref = location.href) {
    try {
      const u = new URL(rawHref, location.origin);
      const m = u.pathname.match(/^\/(?:u\/\d+\/)?app\/([A-Za-z0-9_-]+)/);
      if (m) return m[1];
      if (/^\/(?:u\/\d+\/)?app\/?$/.test(u.pathname)) return 'root';
    } catch {}
    return '';
  }
  let currentConversationId = getConversationId(location.href);
  let conversationEnteredWallMs = Date.now();
  const conversationOwnedJobIds = new Set();
  const isFixture = /^\/(?:u\/\d+\/)?app\/fixture\b/.test(location.pathname);
  const preferAlwaysAllow = config.alwaysAllow !== undefined ? Boolean(config.alwaysAllow) : !isFixture;
  const MAX_ACTIONS = Number.isInteger(config.maxActions) && config.maxActions > 0 ? config.maxActions : (isFixture ? 20 : 500);
  const MAX_RUNTIME_MS = Number.isFinite(config.maxRuntimeMs) && config.maxRuntimeMs > 0 ? config.maxRuntimeMs : (isFixture ? 30 * 60 * 1000 : 12 * 60 * 60 * 1000);
  const QUIET_MS = 1400;
  const MIN_ACTION_DELAY_MS = Number.isFinite(config.minDelayMs) && config.minDelayMs >= 0 ? Math.floor(config.minDelayMs) : 3000;
  const MAX_ACTION_DELAY_MS = Number.isFinite(config.maxDelayMs) && config.maxDelayMs >= MIN_ACTION_DELAY_MS ? Math.floor(config.maxDelayMs) : 15000;
  const MIN_APPROVAL_DELAY_MS = Number.isFinite(config.minApprovalDelayMs) && config.minApprovalDelayMs >= 0 ? Math.floor(config.minApprovalDelayMs) : (isFixture || config.minDelayMs !== undefined ? MIN_ACTION_DELAY_MS : 180);
  const MAX_APPROVAL_DELAY_MS = Number.isFinite(config.maxApprovalDelayMs) && config.maxApprovalDelayMs >= MIN_APPROVAL_DELAY_MS ? Math.floor(config.maxApprovalDelayMs) : (isFixture || config.maxDelayMs !== undefined ? MAX_ACTION_DELAY_MS : 420);
  const STALL_MS = Number.isFinite(config.stallTimeoutMs) && config.stallTimeoutMs > 0 ? config.stallTimeoutMs : 35000;
  const NUDGE_URL = typeof config.nudgeUrl === 'string' && config.nudgeUrl ? config.nudgeUrl : 'http://127.0.0.1:8788/api/autopilot/nudge';

  const RESPONSE_SELECTOR = 'model-response, [data-message-author-role="model"], [data-test-id="model-response"], [data-test-id*="task-response"], [data-test-id*="spark-response"], task-response, .task-response, message-content, structured-content-container, .markdown-main-panel';
  const USER_SELECTOR = 'user-query, [data-message-author-role="user"]';
  const EDITOR_SELECTOR = '.ql-editor, [contenteditable="true"], [contenteditable="plaintext-only"], [contenteditable=""], textarea[aria-label*="prompt" i], textarea[placeholder*="prompt" i], textarea[aria-label*="task" i], textarea[placeholder*="task" i], input[type="text"][aria-label*="prompt" i], input:not([type])[aria-label*="prompt" i], [data-test-id*="task-input"] [contenteditable]';
  const COMPOSER_SELECTOR = 'rich-textarea, input-container, .input-area, .input-area-container, .input-container, .text-input-field, .bottom-container, .chat-input-container, .chat-input, [data-test-id="textarea-wrapper"], form';
  const CHIP_SELECTOR = '.ql-mention, .mention-chip, .extension-chip, .mcp-chip, [data-mention], [data-mention-id], [data-extension-id], [data-type="mention"], [data-denotation-char="@"], at-mention, mat-chip, mat-chip-row, .mdc-evolution-chip';
  const AUXILIARY_SELECTOR = '.ql-mention-list-container, .ql-clipboard, .ql-tooltip, [role="searchbox"], [role="combobox"], [role="listbox"], [role="menu"], at-mentions-menu, at-mentions-menu-v2';

  const CONNECTOR_PATTERN = /^@?((?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?))$/i;
  const CONNECTOR_GLOBAL_PATTERN = /@?((?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?))\b/gi;
  const CONNECTOR_MULTI_PREFIX_PATTERN = /^(?:\s*@?(?:Local\s*MCP(?:\s*\d+)?|Note\s*MCP|S22\s*MCP|remote-workspace-bridge(?:\s*\d+)?)\b[\s\u00A0]*)+/i;
  const MAGIC_WORD_PATTERN = /say (?:the )?(?:magic )?word[\s:,-]*['"`*_~]*proceed['"`*_~]*/i;
  const REFUSAL_PATTERN = /\bI(?:'m| am) having a hard time fulfilling your request\.?\s*(?:Can I help you with something else instead\??)?|(?:^|\n)\s*(?:Something went wrong|Couldn['’]t complete your request|An error occurred while processing your request|(?:Failed|Unable) to (?:reach|connect to) (?:@?Local\s*MCP(?:\s*\d+)?|remote-workspace-bridge)|(?:@?Local\s*MCP(?:\s*\d+)?|remote-workspace-bridge) (?:didn['’]t|did not) respond)\.?\s*$/i;
  const REFUSAL_RECOVERY_TEXT = 'Call workspace_bootstrap to inspect the latest changes on disk, then continue the next pending item in TASK_PLAN.md in at most 2 tool calls.';
  const BLANK_THINKING_QUIET_MS = Number.isFinite(config.blankThinkingQuietMs) && config.blankThinkingQuietMs >= 0
    ? Math.floor(config.blankThinkingQuietMs)
    : (isFixture ? QUIET_MS : 4000);
  const BLANK_THINKING_MAX_RETRIES = Number.isFinite(config.blankThinkingMaxRetries) && config.blankThinkingMaxRetries >= 0
    ? Math.floor(config.blankThinkingMaxRetries)
    : 2;
  const BLANK_THINKING_RECOVERY_TEXT = 'Your last turn ended at "Finished thinking" with no visible response. Give a concise text response now without repeating heavy media reads.';
  const THOUGHT_CONTAINER_SELECTOR = 'model-thoughts, [data-test-id*="thought"], .thought-container, .thoughts-header, .thoughts-wrapper, .thoughts-content';
  const BLANK_THINKING_LABEL_RE = /\b(?:finished thinking|show thinking|hide thinking|thinking process)\b/i;
  const BLANK_THINKING_CHROME_RE = /^(?:finished thinking|show thinking|hide thinking|thinking process|gemini said|analysis|tools?|thought for \d+\s*(?:s|sec|secs|seconds?|m|min|mins|minutes?))$/i;
  const PROCEED_PATTERNS = [
    MAGIC_WORD_PATTERN,
    /just say ['"`*_~]*proceed['"`*_~]*/i,
    /reply (?:with )?['"`*_~]*proceed['"`*_~]*/i,
    /type ['"`*_~]*proceed['"`*_~]*/i,
    /say ['"`*_~]*proceed['"`*_~]* to continue/i,
    /send ['"`*_~]*proceed['"`*_~]*/i,
    /if you(?:'d| would)? (?:like|want) me to proceed/i,
    /would you like (?:me )?to proceed/i,
    /shall I proceed\??/i,
    /let me know if I should proceed/i,
    /ready to proceed\b/i
  ];

  let pending = null;
  let candidate = null;
  let busy = false;
  let lastApprovalAt = -Infinity;
  let lastProceedAt = -Infinity;
  let lastNudgeCheckAt = -Infinity;
  let lastNudgeId = config.honorInitialNudge ? 0 : null;
  let nudgeInFlight = false;
  let inserting = false;
  let lastRandomDelayMs = -1;
  let consecutiveRefusals = 0;
  let consecutiveBlankThinking = 0;
  const blankThinkingBannerNodes = new WeakSet();
  let lastDetectedConnectors = Array.isArray(config.defaultConnectors) && config.defaultConnectors.length
    ? [...config.defaultConnectors]
    : [config.defaultConnector || 'Local MCP'];
  let lastBridgeState = null;
  let lastStreamId = null;
  let lastHydratedMediaId = config.hydrateInitialMedia ? 0 : null;
  const mediaDataUriCache = new Map();
  let wasRunningJobs = false;
  let lastAutoContinuedResponse = null;
  let approvedCount = 0;
  let proceededCount = 0;
  const delayHistory = [];

  const MCP_PC_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none"><rect width="64" height="64" rx="14" fill="#000000"/><rect x="2" y="2" width="60" height="60" rx="12" stroke="#ffffff" stroke-width="2" stroke-opacity="0.95"/><rect x="8" y="13" width="38" height="27" rx="4" fill="#06121e" stroke="#00e5ff" stroke-width="2.5"/><path d="M15 22L22 26.5L15 31" stroke="#ffffff" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round"/><line x1="25" y1="31" x2="34" y2="31" stroke="#00e5ff" stroke-width="3.2" stroke-linecap="round"/><path d="M22 40V46M32 40V46" stroke="#ffffff" stroke-width="2.6" stroke-linecap="round"/><path d="M14 46H40" stroke="#00e5ff" stroke-width="3.2" stroke-linecap="round"/><rect x="11" y="51" width="32" height="4" rx="2" fill="#ffffff"/><rect x="49" y="22" width="9" height="33" rx="2.5" fill="#06121e" stroke="#ffffff" stroke-width="2"/><circle cx="53.5" cy="29" r="2" fill="#00e5ff"/><circle cx="53.5" cy="48" r="2" fill="#00ff88"/><rect x="38" y="4" width="22" height="14" rx="4" fill="#ffffff" stroke="#000000" stroke-width="1.5"/><text x="49" y="14" text-anchor="middle" fill="#000000" font-family="monospace, sans-serif" font-weight="900" font-size="9.5">N1</text></svg>';
  const MCP_PC_ICON_SVG_NODE2 = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none"><rect width="64" height="64" rx="14" fill="#000000"/><rect x="2" y="2" width="60" height="60" rx="12" stroke="#ffffff" stroke-width="2" stroke-opacity="0.95"/><rect x="8" y="14" width="48" height="11" rx="3" fill="#180d02" stroke="#ff9500" stroke-width="2.4"/><circle cx="15" cy="19.5" r="2.2" fill="#ffffff"/><circle cx="22" cy="19.5" r="2.2" fill="#ff9500"/><line x1="30" y1="19.5" x2="49" y2="19.5" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/><rect x="8" y="28" width="48" height="11" rx="3" fill="#180d02" stroke="#ff9500" stroke-width="2.4"/><circle cx="15" cy="33.5" r="2.2" fill="#00ff88"/><circle cx="22" cy="33.5" r="2.2" fill="#ff9500"/><line x1="30" y1="33.5" x2="49" y2="33.5" stroke="#ff9500" stroke-width="2.4" stroke-linecap="round"/><rect x="8" y="42" width="48" height="11" rx="3" fill="#180d02" stroke="#ff9500" stroke-width="2.4"/><circle cx="15" cy="47.5" r="2.2" fill="#ffffff"/><circle cx="22" cy="47.5" r="2.2" fill="#00ff88"/><line x1="30" y1="47.5" x2="49" y2="47.5" stroke="#ffffff" stroke-width="2.4" stroke-linecap="round"/><rect x="38" y="4" width="22" height="14" rx="4" fill="#ff9500" stroke="#000000" stroke-width="1.5"/><text x="49" y="14" text-anchor="middle" fill="#000000" font-family="monospace, sans-serif" font-weight="900" font-size="9.5">N2</text></svg>';
  const MCP_PC_ICON_DATA_URI = 'data:image/svg+xml;utf8,' + encodeURIComponent(MCP_PC_ICON_SVG);
  const MCP_PC_ICON_NODE2_DATA_URI = 'data:image/svg+xml;utf8,' + encodeURIComponent(MCP_PC_ICON_SVG_NODE2);
  const MCP_NOTE10_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none"><rect width="64" height="64" rx="14" fill="#000000"/><rect x="2" y="2" width="60" height="60" rx="12" stroke="#ffffff" stroke-width="2"/><rect x="10" y="10" width="26" height="46" rx="4" fill="#071926" stroke="#00e5ff" stroke-width="2.5"/><circle cx="23" cy="14" r="1.5" fill="#ffffff"/><line x1="18" y1="52" x2="28" y2="52" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/><path d="M46 20L52 26L34 44L27 45L28 38L46 20Z" fill="#00ff88" stroke="#000000" stroke-width="1.5"/><rect x="32" y="4" width="28" height="15" rx="4" fill="#ffffff" stroke="#000000" stroke-width="1.5"/><text x="46" y="14.5" text-anchor="middle" fill="#000000" font-family="monospace,sans-serif" font-weight="900" font-size="10">N10</text></svg>';
  const MCP_S22_ICON_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" fill="none"><rect width="64" height="64" rx="14" fill="#000000"/><rect x="2" y="2" width="60" height="60" rx="12" stroke="#ffffff" stroke-width="2"/><rect x="10" y="10" width="26" height="46" rx="3" fill="#1f0818" stroke="#ff2e93" stroke-width="2.5"/><circle cx="16" cy="18" r="2.2" fill="#ffd200"/><circle cx="16" cy="25" r="2.2" fill="#ffd200"/><circle cx="16" cy="32" r="2.2" fill="#ffd200"/><circle cx="22" cy="18" r="1.6" fill="#00ff88"/><line x1="18" y1="52" x2="28" y2="52" stroke="#ffffff" stroke-width="2" stroke-linecap="round"/><rect x="32" y="4" width="28" height="15" rx="4" fill="#ffd200" stroke="#000000" stroke-width="1.5"/><text x="46" y="14.5" text-anchor="middle" fill="#000000" font-family="monospace,sans-serif" font-weight="900" font-size="10">S22</text></svg>';
  const MCP_NOTE10_ICON_DATA_URI = 'data:image/svg+xml;utf8,' + encodeURIComponent(MCP_NOTE10_ICON_SVG);
  const MCP_S22_ICON_DATA_URI = 'data:image/svg+xml;utf8,' + encodeURIComponent(MCP_S22_ICON_SVG);

  const MCP_N1_PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABN0lEQVR4nO3XSw7CMAwE0K44AAfgvFyUc7RiAURpQhyn8SeekbygSNB5So3YNqSd3WnCFs8zXPx9yeOwIKwUVzkNVsrPfvqaANrlVQAslc8B8ms1pB5AlwCf65cDWCs/EyA7Sb4AWiUBEAGg9BoAUwFeu8rMCgC4ALf7Q3TCA+TzPR0X7hcAAAAAfIA04QEkEGoA1M0/5RGQRDAJIInQAmgc9blLUALBNIAEAgAoAOn/iZCPgAaARHmzAFLlTe4Aannq/3/XAKQbXw2g++hGBVh2BwAAAMEAzAwApAEYk4bzPue7AAAAAAAAAKIAwj93JID9+RsAAEBvB0iO3g4wMqIAWgHA4D0BYOUdwJkTQCSEYnkABEH4Wz4FWBEh61bPigjk8iUEzxCFHn05fYLTdBdfBWK4eIQceHIP7v+5nOoAAAAASUVORK5CYII=';
  const MCP_N2_PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABF0lEQVR4nO3WSw6DMAyEYdR99z1yL9DzpuqiEgTzCDFKxvktzQahlvkUQqaJOZ4kOsMWz6e6+O+SYi5B9FI8fe6JRPk7AXZXQi/lmwD0VD4HyK/t3XMIubUfKAD8r7sD9Fb+CoCx2Zn3zOomOQALo3QFAKAOcLQHnDgHxAYIuQI8Uwxw14O0CgBXAV7Ph1TmhVedagGm9F5k8cfZAGA9nPMAoAYg/wooxB1ANQDUAkQMAAAAwCYIAAchjsLtALwHADUA+VdAIXwGAXACiBgAAACATRAADkIchdsBeA8AagDyr4BC+AwC4AQQMQDkACMhmOUBGARht/wcICJC1m17IiKcLm8hKEMYPcpm9QuiU1w8CkR18RHmC2TDVABKkHwtAAAAAElFTkSuQmCC';
  const MCP_N10_PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABIklEQVR4nO3V2w3CMAyF4TwzABMwLIsyRxBIFVXkNA5xEl+OJasqL/T/1EtKmPZkoxM2vJzh8M9PFvcvCA/hjdUZv2KO/2kCaLhdlwPsjF8NQCJoASgxqHMKjINZBdgdXwJcgXCRagAkAgvglectEVwewwFQF6wC4HZ/iG/PO8AMwDEAEAaove25XwH1j8DMAYBmgJWrDuCLcPokAgAAAGhvfv4WANEAzvEAiAYwGA8A0wAC8QAwCyAUDwCTAILxADAHIBwPAFMAE+IBYAZgUjwATAIIxgPADMDEBQAAAAAAAAAAAAAAgCQAdwDgFSDMIzB9dwCwEJwAkPHsu8DBVgEiIFzGnwE8IhRtKRQCO55CsAxBdPRNdjLd4V4ghsNTgHkDEbUlUs6VQo4AAAAASUVORK5CYII=';
  const MCP_S22_PNG_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAABJ0lEQVR4nO3V3Q3CMAwE4DwzABMwCOMxBjOxUBBIRWlIE6f5950lvzSq1PvkuMaw0mUXLdjgfhUH/zxasU9BaAie6DnD21f73iImAYaM62iA0WPfEyCIMBOA9CwUMAZ6CDA6vPvBsWkIYUjOfKA/BAmAvT+btRQgBaICQDrKRWclAJfrrXqfHfuciegOsFVNgJLwywDk/B1i7zXbAb2vQM0mwMwAPXs6gO/OcH6JBFgFwL9ju7G2j18TgACAABA7AH4JEgAdAH4HEIAA4ADwS5AA6ADwO4AABAAHgF+CBCAAAQhAAAIQgAAEIAABCCAtAmgFgLkCrXsIgARBC0AwvHQKNPQhAAJCNLwLoBHBy2agEMThQwgrQwRy5JVVUtnBtUAUBzcA9QZn+tEnbMvKyAAAAABJRU5ErkJggg==';
  const ALL_MCP_ICON_URIS = new Set([
    MCP_PC_ICON_DATA_URI,
    MCP_PC_ICON_NODE2_DATA_URI,
    MCP_NOTE10_ICON_DATA_URI,
    MCP_S22_ICON_DATA_URI,
    MCP_N1_PNG_URI,
    MCP_N2_PNG_URI,
    MCP_N10_PNG_URI,
    MCP_S22_PNG_URI
  ]);

  const MCP_ICON_STYLE_TEXT = `
    img[data-mcp-icon-node="1"],
    img[data-mcp-icon-node="2"],
    img[data-mcp-icon-node="n10"],
    img[data-mcp-icon-node="s22"] {
      object-fit: contain !important;
      border-radius: 4px !important;
      width: 20px !important;
      height: 20px !important;
      display: inline-block !important;
    }
    [data-mcp-badge="node1"]:not(rich-textarea *):not(.input-area *):not(.ql-editor *):not(div):not(button)::before {
      content: "";
      display: inline-block;
      width: 16px;
      height: 16px;
      margin-right: 5px;
      vertical-align: -3px;
      background: url("${MCP_N1_PNG_URI}") no-repeat center / contain;
    }
    [data-mcp-badge="n10"]:not(rich-textarea *):not(.input-area *):not(.ql-editor *):not(div):not(button)::before {
      content: "";
      display: inline-block;
      width: 16px;
      height: 16px;
      margin-right: 5px;
      vertical-align: -3px;
      background: url("${MCP_N10_PNG_URI}") no-repeat center / contain;
    }
    [data-mcp-badge="s22"]:not(rich-textarea *):not(.input-area *):not(.ql-editor *):not(div):not(button)::before {
      content: "";
      display: inline-block;
      width: 16px;
      height: 16px;
      margin-right: 5px;
      vertical-align: -3px;
      background: url("${MCP_S22_PNG_URI}") no-repeat center / contain;
    }
    [data-mcp-badge="node2"]:not(rich-textarea *):not(.input-area *):not(.ql-editor *):not(div):not(button)::before {
      content: "";
      display: inline-block;
      width: 16px;
      height: 16px;
      margin-right: 5px;
      vertical-align: -3px;
      background: url("${MCP_N2_PNG_URI}") no-repeat center / contain;
    }
    .mcp-inline-media-card {
      margin: 12px 0;
      padding: 12px;
      border-radius: 12px;
      background: #0f172a;
      color: #f8fafc;
      border: 1px solid #334155;
      width: fit-content;
      max-width: min(100%, 1048px);
      box-sizing: border-box;
      box-shadow: 0 4px 16px rgba(0,0,0,0.25);
    }
    .mcp-inline-media-card img {
      width: auto !important;
      height: auto !important;
      max-width: min(100%, 1024px) !important;
      max-height: 1024px !important;
      object-fit: contain !important;
      image-orientation: from-image;
      border-radius: 8px;
      display: block;
      margin: 0 auto;
      background: #020617;
    }
    .mcp-inline-media-card video {
      width: 100%;
      max-width: min(100%, 1024px) !important;
      max-height: 1024px !important;
      height: auto !important;
      min-height: 180px;
      object-fit: contain !important;
      border-radius: 8px;
      display: block;
      margin: 0 auto;
      background: #020617;
      contain: layout paint;
    }
    model-response single-image,
    model-response .image-container,
    model-response .generated-image-container,
    model-response [class*="image-wrapper"],
    model-response [class*="media-container"] {
      max-height: none !important;
      height: auto !important;
      aspect-ratio: auto !important;
      overflow: visible !important;
    }
    model-response img:not([data-mcp-icon-patched]) {
      max-width: min(100%, 1024px) !important;
      max-height: 1024px !important;
      width: auto !important;
      height: auto !important;
      object-fit: contain !important;
      image-orientation: from-image;
    }
    .mcp-inline-media-caption {
      display: flex;
      justify-content: space-between;
      align-items: center;
      margin-top: 8px;
      font-size: 12px;
      color: #94a3b8;
      font-family: system-ui, sans-serif;
    }
    .mcp-inline-media-caption {
      gap: 8px;
      flex-wrap: wrap;
    }
    .mcp-inline-media-actions {
      display: inline-flex;
      gap: 6px;
      align-items: center;
    }
    .mcp-inline-media-caption a,
    .mcp-inline-media-caption a:link,
    .mcp-inline-media-caption a:visited,
    .mcp-inline-media-caption a:hover,
    .mcp-inline-media-caption a:active {
      color: #ffffff !important;
      background: #000000 !important;
      border: 1.5px solid #ffffff !important;
      padding: 4px 10px;
      border-radius: 8px;
      text-decoration: none !important;
      font-weight: 700;
      font-size: 12px;
      cursor: pointer;
    }
    .mcp-inline-media-caption a.mcp-download-link,
    .mcp-inline-media-caption a.mcp-download-link:link,
    .mcp-inline-media-caption a.mcp-download-link:visited,
    .mcp-inline-media-caption a.mcp-download-link:hover,
    .mcp-inline-media-caption a.mcp-download-link:active {
      background: #ffffff !important;
      border: 1.5px solid #000000 !important;
      color: #000000 !important;
    }
    .mcp-preview-badge {
      display: inline-flex;
      align-items: center;
      background: #000000 !important;
      color: #ffffff !important;
      border: 1px solid #cbd5e1 !important;
      border-radius: 6px;
      padding: 2px 7px;
      font-size: 11.5px;
      font-weight: 700;
      margin-left: 6px;
    }
    .mcp-preview-badge.is-hd {
      background: #ffffff;
      color: #000000;
      border-color: #ffffff;
    }
    .mcp-image-zoom-bar {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      flex-wrap: wrap;
      margin-top: 8px;
      padding: 6px 10px;
      border-radius: 8px;
      background: #09111f;
      border: 1px solid #283750;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .mcp-image-zoom-btns {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .mcp-image-zoom-btn {
      min-height: 34px;
      min-width: 40px;
      padding: 3px 10px;
      border-radius: 7px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      background: #000000 !important;
      color: #ffffff !important;
      border: 1.5px solid #ffffff !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 4px;
      line-height: 1.1;
    }
    .mcp-image-zoom-btn[aria-pressed="true"],
    .mcp-image-zoom-btn.is-active {
      background: #ffffff !important;
      color: #000000 !important;
      border: 1.5px solid #ffffff !important;
    }
    .mcp-image-zoom-readout {
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-variant-numeric: tabular-nums;
      font-size: 12px;
      font-weight: 700;
      color: #e2e8f0;
      white-space: nowrap;
    }
    .mcp-studio-card {
      background: #0b1120;
      border: 1px solid #334155;
      border-radius: 14px;
      overflow: hidden;
      margin: 12px 0;
      color: #f8fafc;
      box-shadow: 0 10px 28px rgba(0, 0, 0, 0.4);
      max-width: 100%;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .mcp-studio-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      padding: 10px 14px;
      background: #0f172a;
      border-bottom: 1px solid #1e293b;
      font-size: 13px;
      font-weight: 700;
      color: #f8fafc;
      flex-wrap: wrap;
    }
    .mcp-studio-meta {
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 12px;
      color: #cbd5e1;
      font-weight: 600;
    }
    .mcp-studio-toolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 8px;
      padding: 10px 14px;
      background: #0f172a;
      border-top: 1px solid #1e293b;
      align-items: center;
    }
    .mcp-studio-btn {
      min-height: 48px;
      min-width: 48px;
      padding: 0 14px;
      border-radius: 10px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 13px;
      font-weight: 700;
      cursor: pointer;
      background: #000000 !important;
      color: #ffffff !important;
      border: 1.5px solid #ffffff !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .mcp-studio-btn[aria-pressed="true"],
    .mcp-studio-btn.is-active {
      background: #ffffff !important;
      color: #000000 !important;
      border: 2px solid #ffffff !important;
    }
    .mcp-studio-subtoolbar {
      display: flex;
      flex-wrap: wrap;
      gap: 6px;
      padding: 8px 12px;
      background: #080f1d;
      border-top: 1px solid #1e293b;
      align-items: center;
    }
    .mcp-studio-subtoolbar:empty {
      display: none;
    }
    .mcp-studio-preset-btn {
      min-height: 36px;
      padding: 4px 10px;
      border-radius: 8px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      background: #000000 !important;
      color: #ffffff !important;
      border: 1.5px solid #cbd5e1 !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }
    .mcp-studio-preset-btn.is-active {
      background: #ffffff !important;
      color: #000000 !important;
      border: 1.5px solid #ffffff !important;
    }
    .mcp-3d-pin-banner {
      display: none;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      padding: 8px 12px;
      background: #091322;
      border-top: 1px solid #283750;
    }
    .mcp-collapse-toggle-btn {
      min-height: 36px;
      padding: 4px 12px;
      border-radius: 8px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      font-weight: 800;
      cursor: pointer;
      background: #000000 !important;
      color: #ffffff !important;
      border: 1.5px solid #ffffff !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      line-height: 1.1;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .mcp-collapse-toggle-btn[aria-expanded="false"] {
      background: #ffffff !important;
      color: #000000 !important;
      border: 1.5px solid #ffffff !important;
    }
    .mcp-media-card-header {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      margin-bottom: 8px;
      padding-bottom: 8px;
      border-bottom: 1px solid #1e293b;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12.5px;
      font-weight: 700;
      color: #f8fafc;
      cursor: pointer;
      user-select: none;
    }
    .mcp-media-card-title {
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      min-width: 0;
    }
    .mcp-inline-media-card.is-collapsed .mcp-media-card-header {
      margin-bottom: 0;
      padding-bottom: 0;
      border-bottom: none;
    }
    .mcp-inline-media-card.is-collapsed > img,
    .mcp-inline-media-card.is-collapsed > video,
    .mcp-inline-media-card.is-collapsed > audio,
    .mcp-inline-media-card.is-collapsed > .mcp-inline-media-caption,
    .mcp-inline-media-card.is-collapsed > .mcp-compare-stage,
    .mcp-inline-media-card.is-collapsed > .mcp-model-stage,
    .mcp-inline-media-card.is-collapsed > .mcp-studio-toolbar,
    .mcp-inline-media-card.is-collapsed > .mcp-studio-subtoolbar,
    .mcp-inline-media-card.is-collapsed > .mcp-3d-pin-banner,
    .mcp-inline-media-card.is-collapsed > .mcp-annot-stage-host,
    .mcp-inline-media-card.is-collapsed > .mcp-image-zoom-bar,
    .mcp-inline-media-card.is-collapsed > .mcp-threejs-stage,
    .mcp-inline-media-card.is-collapsed > .mcp-annot-panel {
      display: none !important;
    }
    .mcp-annot-stage-host {
      position: relative;
      display: block;
      width: 100%;
      max-width: min(100%, 1024px);
      margin: 0 auto;
      overflow: hidden;
      border-radius: 8px;
      background: #020617;
      touch-action: pan-y pinch-zoom;
    }
    .mcp-annot-stage-host.is-zoomed {
      display: flex;
      align-items: center;
      justify-content: center;
      touch-action: none;
      cursor: grab;
    }
    .mcp-annot-stage-host.is-dragging {
      cursor: grabbing;
    }
    .mcp-annot-stage-host > img {
      transform-origin: center center;
      user-select: none;
      -webkit-user-drag: none;
      flex-shrink: 0;
    }
    .mcp-threejs-stage {
      position: relative;
      width: min(860px, 100%);
      height: 440px;
      background: #070b12;
      overflow: hidden;
    }
    .mcp-threejs-stage iframe {
      width: 100%;
      height: 100%;
      border: 0;
      display: block;
      background: #070b12;
    }
    .mcp-annot-overlay {
      position: absolute;
      inset: 0;
      z-index: 22;
      pointer-events: none;
      touch-action: none;
      user-select: none;
    }
    .mcp-annot-overlay.is-selecting {
      pointer-events: auto;
      cursor: crosshair;
      outline: none;
    }
    .mcp-annot-svg {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      pointer-events: none;
      overflow: visible;
    }
    .mcp-annot-dot {
      position: absolute;
      width: 6px;
      height: 6px;
      background: #ffffff;
      border: 1px solid #000000;
      border-radius: 50%;
      transform: translate(-50%, -50%);
      pointer-events: none;
      box-sizing: border-box;
    }
    .mcp-annot-dot.is-start {
      width: 9px;
      height: 9px;
    }
    .mcp-annot-box-tag {
      position: absolute;
      background: #ffffff;
      color: #000000;
      border: 1px solid #000000;
      border-radius: 4px;
      padding: 0 5px;
      font-size: 11px;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      line-height: 1.35;
      white-space: nowrap;
      transform: translate(0, -100%);
      pointer-events: none;
    }
    .mcp-annot-toggle-btn {
      min-height: 34px;
      padding: 4px 11px;
      border-radius: 7px;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      background: #ffffff !important;
      color: #000000 !important;
      border: 1px solid #000000 !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
      line-height: 1.1;
      white-space: nowrap;
      flex-shrink: 0;
    }
    .mcp-annot-toggle-btn[aria-pressed="true"] {
      background: #e0ecff !important;
      color: #000000 !important;
      border: 1px solid #000000 !important;
    }
    .mcp-annot-panel {
      display: none;
      flex-direction: column;
      gap: 8px;
      margin-top: 8px;
      padding: 10px 12px;
      border-radius: 8px;
      background: #ffffff !important;
      border: 1px solid #000000 !important;
      color: #000000 !important;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .mcp-annot-panel.is-open {
      display: flex;
    }
    .mcp-annot-row {
      display: flex;
      align-items: center;
      gap: 8px;
      flex-wrap: wrap;
    }
    .mcp-annot-chip {
      background: #ffffff !important;
      color: #000000 !important;
      border: 1px solid #000000 !important;
      border-radius: 5px;
      padding: 3px 8px;
      font-size: 12px;
      font-weight: 700;
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      white-space: nowrap;
    }
    .mcp-annot-input {
      flex: 1;
      min-width: 180px;
      min-height: 36px;
      padding: 6px 10px;
      border-radius: 6px;
      border: 1px solid #000000 !important;
      background: #ffffff !important;
      color: #000000 !important;
      font-size: 13px;
      font-family: system-ui, -apple-system, sans-serif;
    }
    .mcp-annot-input::placeholder {
      color: #52525b !important;
    }
    .mcp-annot-cta-btn {
      min-height: 38px;
      padding: 6px 13px;
      border-radius: 6px;
      font-size: 12.5px;
      font-weight: 700;
      cursor: pointer;
      background: #ffffff !important;
      color: #000000 !important;
      border: 1px solid #000000 !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }
    .mcp-annot-sec-btn {
      min-height: 36px;
      padding: 5px 11px;
      border-radius: 6px;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      background: #ffffff !important;
      color: #000000 !important;
      border: 1px solid #000000 !important;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 5px;
    }
    .mcp-inline-media-card.is-collapsed.mcp-studio-card > .mcp-studio-header {
      border-bottom: none;
    }
    .mcp-studio-header {
      cursor: pointer;
      user-select: none;
    }
    .mcp-studio-header-right {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      flex-wrap: wrap;
    }
    .mcp-media-turn-controls {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      flex-wrap: wrap;
      margin: 10px 0 6px;
      padding: 8px 12px;
      border-radius: 10px;
      background: #0f172a;
      border: 1px solid #334155;
      color: #f8fafc;
      font-family: system-ui, -apple-system, sans-serif;
      font-size: 12.5px;
      font-weight: 700;
      max-width: min(100%, 1048px);
      box-sizing: border-box;
    }
    .mcp-media-turn-actions {
      display: inline-flex;
      align-items: center;
      gap: 6px;
      flex-wrap: wrap;
    }
    .mcp-compare-stage {
      position: relative;
      width: 100%;
      min-height: 180px;
      background: #020617;
      user-select: none;
      -webkit-user-select: none;
      touch-action: none;
      overflow: hidden;
      display: block;
      cursor: ew-resize;
      contain: layout paint;
      outline: none;
    }
    .mcp-compare-stage:focus-visible {
      box-shadow: inset 0 0 0 2px #38bdf8;
    }
    .mcp-compare-stage.is-zoomed {
      cursor: grab;
    }
    .mcp-compare-stage.is-zoomed.is-panning {
      cursor: grabbing;
    }
    .mcp-compare-stage img.mcp-compare-after {
      display: block;
      width: 100%;
      height: auto;
      max-height: 540px;
      object-fit: contain;
      transform-origin: center center;
      background: #020617;
      pointer-events: none;
      -webkit-user-drag: none;
    }
    .mcp-compare-before-clip {
      position: absolute;
      inset: 0;
      overflow: hidden;
      clip-path: inset(0 var(--mcp-clip-right, 50%) 0 0);
      will-change: clip-path;
      pointer-events: none;
    }
    .mcp-compare-stage img.mcp-compare-before {
      position: absolute;
      inset: 0;
      width: 100%;
      height: 100%;
      object-fit: contain;
      transform-origin: center center;
      pointer-events: none;
      -webkit-user-drag: none;
      background: #020617;
    }
    .mcp-compare-handle {
      position: absolute;
      top: 0;
      bottom: 0;
      left: 0;
      width: 0;
      transform: translate3d(var(--mcp-split-px, 0px), 0, 0);
      will-change: transform;
      pointer-events: none;
      z-index: 5;
    }
    .mcp-compare-stage:not([data-px-ready="1"]) .mcp-compare-handle {
      left: var(--mcp-split, 50%);
      transform: none;
    }
    .mcp-compare-divider {
      position: absolute;
      top: 0;
      bottom: 0;
      left: -1px;
      width: 2px;
      background: #ffffff;
      box-shadow: 0 0 6px rgba(0, 0, 0, 0.85);
    }
    .mcp-compare-knob {
      position: absolute;
      top: 50%;
      left: 0;
      width: 34px;
      height: 34px;
      border-radius: 999px;
      background: #ffffff;
      color: #000000;
      border: 2px solid #000000;
      font-weight: 900;
      font-size: 13px;
      display: flex;
      align-items: center;
      justify-content: center;
      transform: translate(-50%, -50%);
      box-shadow: 0 2px 10px rgba(0, 0, 0, 0.55);
      transition: transform 0.1s ease-out;
    }
    .mcp-compare-stage.is-dragging .mcp-compare-knob {
      transform: translate(-50%, -50%) scale(1.08);
    }
    .mcp-compare-pill {
      position: absolute;
      top: 10px;
      padding: 3px 9px;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.82);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.75);
      font-size: 11px;
      font-weight: 800;
      letter-spacing: 0.03em;
      z-index: 6;
      pointer-events: none;
      transition: opacity 0.12s ease-out;
    }
    .mcp-compare-stage.is-dragging .mcp-compare-pill {
      opacity: 0.25;
    }
    .mcp-compare-pill.is-before { left: 10px; }
    .mcp-compare-pill.is-after { right: 10px; }
    .mcp-compare-stage[data-mode="side"] {
      display: grid;
      grid-template-columns: 1fr 1fr;
      gap: 6px;
      padding: 6px;
      cursor: default;
    }
    .mcp-compare-stage[data-mode="side"] .mcp-compare-before-clip {
      display: contents;
    }
    .mcp-compare-stage[data-mode="side"] img.mcp-compare-before {
      position: static;
      clip-path: none;
      will-change: auto;
      height: auto;
      max-height: 520px;
    }
    .mcp-compare-stage[data-mode="side"] .mcp-compare-handle {
      display: none;
    }
    .mcp-compare-diff-canvas {
      display: none;
      width: 100%;
      height: auto;
      max-height: 540px;
      object-fit: contain;
      transform-origin: center center;
      background: #020617;
    }
    .mcp-compare-stage[data-mode="diff"] {
      cursor: crosshair;
    }
    .mcp-compare-stage[data-mode="diff"] .mcp-compare-before-clip,
    .mcp-compare-stage[data-mode="diff"] img.mcp-compare-before,
    .mcp-compare-stage[data-mode="diff"] img.mcp-compare-after,
    .mcp-compare-stage[data-mode="diff"] .mcp-compare-handle {
      display: none;
    }
    .mcp-compare-stage[data-mode="diff"] .mcp-compare-diff-canvas {
      display: block;
    }
    .mcp-compare-loupe {
      position: absolute;
      left: 0;
      top: 0;
      width: 160px;
      height: 160px;
      border-radius: 10px;
      border: 2px solid #ffffff;
      box-shadow: 0 6px 18px rgba(0, 0, 0, 0.75);
      pointer-events: none;
      z-index: 8;
      display: none;
      background: #000000;
      image-rendering: pixelated;
      will-change: transform;
    }
    .mcp-model-stage {
      position: relative;
      width: 100%;
      background: radial-gradient(circle at 50% 34%, #1e293b 0%, #020617 80%);
      overflow: hidden;
      touch-action: none;
      user-select: none;
    }
    canvas.mcp-model-canvas {
      display: block;
      width: 100%;
      height: 420px;
      cursor: grab;
    }
    canvas.mcp-model-canvas:active {
      cursor: grabbing;
    }
    .mcp-model-hud {
      position: absolute;
      left: 12px;
      bottom: 12px;
      padding: 5px 11px;
      border-radius: 8px;
      background: rgba(0, 0, 0, 0.84);
      color: #ffffff;
      border: 1px solid rgba(255, 255, 255, 0.4);
      font-family: ui-monospace, SFMono-Regular, Consolas, monospace;
      font-size: 12px;
      pointer-events: none;
    }
  `;

  function getPageCspNonce() {
    const el = document.querySelector('style[nonce], script[nonce], [nonce]');
    return el ? (el.nonce || el.getAttribute('nonce') || '') : '';
  }
