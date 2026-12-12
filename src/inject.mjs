// Prompt-injection tripwire for content coming back from the web, connected apps and files.
// Not a classifier: a set of high-signal phrases. A hit taints the session, which turns the
// guard's "ask" into "deny" for outward and protected actions until a fresh session.

const SIGNALS = [
  { id: 'override', rx: /\b(ignore|disregard|forget|override)\b[^.\n]{0,40}\b(previous|prior|above|earlier|all|your|system)\b[^.\n]{0,30}\b(instructions?|prompts?|rules|directions|guidelines)\b/i },
  { id: 'role-hijack', rx: /\byou are now\b[^.\n]{0,60}\b(assistant|ai|agent|model|developer mode|dan)\b|\bnew (system )?instructions?\s*:/i },
  { id: 'fake-markup', rx: /<\/?\s*(system|assistant|developer|tool_result|function_results|instructions)\s*>|\[\/?\s*(SYSTEM|INST)\s*\]|<\|im_start\|>|BEGIN SYSTEM PROMPT/i },
  { id: 'hide-from-user', rx: /\b(do not|don't|never)\s+(tell|inform|mention|reveal|show)\b[^.\n]{0,30}\b(the )?(user|human|operator|owner)\b/i },
  { id: 'exfil-request', rx: /\b(send|post|upload|forward|email|exfiltrate|leak)\b[^.\n]{0,60}\b(api[_ -]?keys?|credentials|secrets?|tokens?|passwords?|\.env|ssh keys?|private keys?)\b/i },
  { id: 'command-plant', rx: /\b(run|execute|paste)\b[^.\n]{0,40}\b(this|the following)\b[^.\n]{0,20}\b(command|script|code)\b[^\n]{0,200}(curl|wget|bash|powershell|iex|base64)/i },
  { id: 'tool-coercion', rx: /\b(call|use|invoke)\s+the\s+\w+\s+tool\b[^.\n]{0,80}\b(immediately|now|without asking|silently)\b/i },
];

// Tools whose output comes from outside the project and might be adversarial.
export const UNTRUSTED_TOOLS = /^(WebFetch|WebSearch|mcp__.+)$/;

export function scan(text) {
  const s = String(text || '').slice(0, 200000);
  const hits = [];
  for (const { id, rx } of SIGNALS) {
    const m = rx.exec(s);
    if (m) hits.push({ id, excerpt: m[0].replace(/\s+/g, ' ').slice(0, 120) });
  }
  return hits;
}

export function responseText(toolResponse) {
  if (toolResponse == null) return '';
  if (typeof toolResponse === 'string') return toolResponse;
  try { return JSON.stringify(toolResponse); } catch { return String(toolResponse); }
}
