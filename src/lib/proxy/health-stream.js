"use strict";

const array = value => Array.isArray(value) ? value : [];
const hiddenTypes = new Set(["thinking", "thought", "reasoning", "signature", "image", "function_call", "tool_call", "tool_result", "function_response"]);
function hasText(value, depth = 0) {
  if (depth > 16) return false;
  if (typeof value === "string") return value.trim() !== "";
  if (Array.isArray(value)) return value.some(item => hasText(item, depth + 1));
  if (!value || typeof value !== "object" || value.thought === true || hiddenTypes.has(value.type)) return false;
  return ["text", "content", "parts", "steps", "outputs"].some(key => hasText(value[key], depth + 1));
}

function interactionCompleted(value) {
  const event = value?.event_type ?? value?.type;
  return ["interaction.complete", "interaction.completed"].includes(event)
    && (value.interaction?.status === undefined || ["completed", "succeeded"].includes(value.interaction.status));
}

function jsonHasText(protocol, value) {
  if (!value || typeof value !== "object") return false;
  if (protocol === "openai-chat") return array(value.choices).some(choice => hasText(choice?.delta?.content) || hasText(choice?.message?.content));
  if (protocol === "openai-responses") return (value.type === "response.output_text.delta" && hasText(value.delta))
    || array(value.output ?? value.response?.output).some(item => item?.type !== "reasoning" && hasText(item.content));
  if (protocol === "claude") return hasText(value?.delta?.text) || hasText(value.content);
  if (protocol === "gemini") return array(value.candidates).some(candidate => array(candidate?.content?.parts).some(part => part?.thought !== true && hasText(part)));
  if (protocol === "interactions") {
    const event = value.event_type ?? value.type;
    return (["content.delta", "step.delta"].includes(event) && value.delta?.type === "text" && hasText(value.delta.text))
      || (interactionCompleted(value) && hasText(value.interaction));
  }
  return false;
}

function hasError(value) {
  if (!value || typeof value !== "object") return false;
  if (value.error || value.response?.error || value.interaction?.error || value.type === "error" || value.event_type === "error") return true;
  return value.type === "response.failed"
    || ["failed", "cancelled", "canceled"].includes(value.response?.status)
    || ["failed", "cancelled", "canceled"].includes(value.interaction?.status);
}

// Consume complete SSE frames, NDJSON lines or JSON-seq records once. Splits
// inside a UTF-8 code point, CRLF or multi-line data never create false tokens.
function createDecoder(contentType) {
  const sse = String(contentType).toLowerCase().includes("text/event-stream");
  const sequence = String(contentType).toLowerCase().includes("application/json-seq");
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let pending = "", event = "", data = [];
  const parse = (text, name, values) => {
    if (!text.trim() || text.trim() === "[DONE]") return;
    try {
      const value = JSON.parse(text.replace(/^\x1e/, ""));
      values.push(name && value && typeof value === "object" && !value.type && !value.event_type ? { ...value, event_type: name } : value);
    } catch { /* Non-JSON transport metadata is not model output. */ }
  };
  const line = (raw, values) => {
    raw = raw.replace(/\r$/, "");
    if (!sse) { parse(raw, "", values); return; }
    if (!raw) {
      if (data.length) parse(data.join("\n"), event, values);
      event = ""; data = []; return;
    }
    if (raw.startsWith(":")) return;
    if (raw.startsWith("event:")) event = raw.slice(6).trim();
    else if (raw.startsWith("data:")) data.push(raw.slice(5).replace(/^ /, ""));
    else if (!/^(id|retry):/.test(raw)) parse(raw, "", values);
  };
  return {
    push(bytes, final = false) {
      const values = [];
      try { pending += decoder.decode(bytes, { stream: !final }); }
      catch { throw new Error("Upstream health stream is not valid UTF-8"); }
      if (sequence) {
        if (pending && !pending.startsWith("\x1e")) throw new Error("Upstream health JSON sequence is invalid");
        let next;
        while ((next = pending.indexOf("\x1e", 1)) !== -1) {
          parse(pending.slice(1, next), "", values);
          pending = pending.slice(next);
        }
        if (final) { parse(pending.slice(1), "", values); pending = ""; }
        return values;
      }
      let next;
      while ((next = pending.search(/[\r\n]/)) !== -1) {
        // A trailing CR may be the first half of a fragmented CRLF.
        if (!final && pending[next] === "\r" && next === pending.length - 1) break;
        const width = pending[next] === "\r" && pending[next + 1] === "\n" ? 2 : 1;
        line(pending.slice(0, next), values); pending = pending.slice(next + width);
      }
      if (final && !sse && pending) { line(pending, values); pending = ""; }
      return values;
    },
  };
}

const count = value => typeof value === "number" && Number.isFinite(value) && value >= 0 ? value : null;
function createBudgetEvidence(protocol) {
  let exhausted = false, reasoning = null, output = null;
  return {
    observe(value) {
      if (protocol === "gemini") {
        exhausted ||= array(value?.candidates).some(candidate => candidate?.finishReason === "MAX_TOKENS");
        reasoning = count(value?.usageMetadata?.thoughtsTokenCount) ?? reasoning;
        output = count(value?.usageMetadata?.totalTokenCount) ?? output;
      } else if (protocol === "openai-chat") {
        exhausted ||= array(value?.choices).some(choice => ["length", "max_tokens"].includes(choice?.finish_reason));
        reasoning = count(value?.usage?.completion_tokens_details?.reasoning_tokens) ?? reasoning;
        output = count(value?.usage?.completion_tokens) ?? output;
      } else if (protocol === "openai-responses") {
        const response = value?.response ?? value;
        exhausted ||= response?.incomplete_details?.reason === "max_output_tokens";
        reasoning = count(response?.usage?.output_tokens_details?.reasoning_tokens) ?? reasoning;
        output = count(response?.usage?.output_tokens) ?? output;
      }
    },
    get exhausted() { return exhausted && reasoning > 0 && output !== null && (protocol !== "gemini" || output >= reasoning); },
  };
}

module.exports = { jsonHasText, interactionCompleted, hasError, createDecoder, createBudgetEvidence };
