"use strict";
// Magpie a22c0332 (MIT), adapted for the opt-in AiTool Hub. Never send
// defaults in tools/list or project them into a client's native configuration.
const { isDeepStrictEqual } = require("node:util");

const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const unsafe = key => ["__proto__", "constructor", "prototype"].includes(key);
function clean(input) {
  if (!object(input) || Buffer.byteLength(JSON.stringify(input)) > 64 * 1024) {
    throw new Error("MCP tool defaults must be an object of at most 64 KiB");
  }
  function validate(value, depth) {
    if (depth > 16 || (typeof value === "number" && !Number.isFinite(value))) {
      throw new Error("Invalid MCP tool default value");
    }
    if (value && typeof value === "object") {
      for (const [key, child] of Object.entries(value)) {
        if (unsafe(key) || !key.trim() || key !== key.trim() || key.length > 128 || /[\x00-\x1f\x7f]/.test(key)) {
          throw new Error("Invalid MCP tool default name");
        }
        validate(child, depth + 1);
      }
    }
  }
  validate(input, 0);
  const tools = [];
  for (const [name, args] of Object.entries(input)) {
    if (!/^[A-Za-z0-9_.:-]{1,128}$/.test(name) || !object(args)) throw new Error("Invalid MCP tool defaults");
    const values = Object.entries(args).filter(([, value]) => value !== null);
    if (values.length) tools.push([name, Object.fromEntries(values)]);
  }
  return Object.fromEntries(tools);
}

// Check top-level types, local references and choices against the latest
// catalog. The server still validates the full schema, including nested data.
function accepts(root, schema, value, budget) {
  if (--budget.remaining < 0 || !object(schema)) return false;
  if (Object.hasOwn(schema, "$ref")) {
    if (typeof schema.$ref !== "string" || !schema.$ref.startsWith("#/")) return false;
    let target = root;
    for (const part of schema.$ref.slice(2).split("/")) {
      const key = part.replace(/~1/g, "/").replace(/~0/g, "~");
      if (!object(target) || !Object.hasOwn(target, key)) return false;
      target = target[key];
    }
    if (!accepts(root, target, value, budget)) return false;
  }
  if (Object.hasOwn(schema, "type")) {
    const types = Array.isArray(schema.type) ? schema.type : [schema.type];
    const type = Array.isArray(value) ? "array" : typeof value;
    if (!types.includes(type) && !(types.includes("integer") && Number.isSafeInteger(value))) return false;
  }
  if (Object.hasOwn(schema, "const") && !isDeepStrictEqual(schema.const, value)) return false;
  if (Array.isArray(schema.enum) && !schema.enum.some(item => isDeepStrictEqual(item, value))) return false;
  for (const operator of ["oneOf", "anyOf", "allOf"]) {
    const choices = schema[operator];
    if (choices === undefined) continue;
    if (!Array.isArray(choices) || !choices.length || choices.length > 32) return false;
    const matches = choices.filter(choice => accepts(root, choice, value, budget)).length;
    if (budget.remaining < 0 || !matches || (operator === "oneOf" && matches !== 1) || (operator === "allOf" && matches !== choices.length)) return false;
  }
  return true;
}

function prepare(tool, defaults) {
  const schema = tool.inputSchema;
  if (!object(defaults) || !object(schema?.properties)) return { tool };
  const entries = Object.entries(defaults).filter(([key, value]) => !unsafe(key) && value != null
    && Object.hasOwn(schema.properties, key) && accepts(schema, schema.properties[key], value, { remaining: 32 }));
  if (!entries.length) return { tool };
  const values = Object.fromEntries(entries);
  const required = Array.isArray(schema.required) ? schema.required.filter(key => !Object.hasOwn(values, key)) : null;
  if (required && required.length !== schema.required.length) {
    const inputSchema = { ...schema };
    if (required.length) inputSchema.required = required;
    else delete inputSchema.required;
    tool = { ...tool, inputSchema };
  }
  return { tool, values };
}

function fill(values, args) {
  args ??= {};
  return values && object(args) ? { ...structuredClone(values), ...args } : args;
}

module.exports = { clean, prepare, fill };
