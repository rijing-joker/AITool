"use strict";
const sessions = require("./sessions");
const operations = require("./session-operations");
const blocks = require("./session-blocks");
async function price(session) {
  if (session.usage?.perModel?.length) {
    const snapshot = await require("./proxy/pricing").getPricingSnapshot(
      require("./proxy/paths").pricingPath,
    );
    require("./session-pricing").priceSessionUsage(
      session.usage,
      snapshot.models,
    );
  }
  return session;
}
function turnIndex(messages) {
  const turns = [];
  for (const [index, row] of messages.entries()) {
    let turn = turns.at(-1);
    if (!turn || turn.turnId !== row.turnId) {
      turn = {
        turnId: row.turnId,
        firstMessageIndex: index,
        lastMessageIndex: index,
        questionPreview: "",
        stepCount: 0,
        hasFinalReply: false,
      };
      turns.push(turn);
    }
    turn.lastMessageIndex = index;
    if (row.injected) continue;
    if (row.role === "user") turn.questionPreview ||= row.content.slice(0, 160);
    turn.stepCount += row.blocks.filter((block) =>
      ["tool_call", "thinking"].includes(block.type),
    ).length;
    if (
      row.role === "assistant" &&
      row.blocks.some((block) => block.type === "text" && block.text?.trim())
    )
      turn.hasFinalReply = true;
  }
  return turns;
}
const identity = (body) => ({
  app: body?.app,
  sessionId: body?.sessionId,
  sourcePath: body?.sourcePath,
  revision: body?.revision,
});
async function handle(req, res, url, ctx) {
  const p = url.pathname;
  if (!p.startsWith("/api/cli-sessions")) return false;
  if (["/api/cli-sessions/recovery", "/api/cli-sessions/recover"].includes(p)) res.setHeader("Cache-Control", "no-store");
  const options = {
    app: url.searchParams.get("app") || "claude",
    sourcePath: url.searchParams.get("path") || "",
    revision: url.searchParams.get("revision"),
  };
  const mutations = [
    "/api/cli-sessions/launch",
    "/api/cli-sessions/reveal",
    "/api/cli-sessions/delete-preview",
    "/api/cli-sessions/delete",
    "/api/cli-sessions/recover",
    "/api/cli-sessions/recovery",
    "/api/cli-sessions/settings",
  ];
  const owned =
    [
      "/api/cli-sessions/stream",
      "/api/cli-sessions/image",
      "/api/cli-sessions/list",
      "/api/cli-sessions",
    ].includes(p) || mutations.includes(p);
  if (!owned) return false;
  try {
    if (p === "/api/cli-sessions" && req.method === "GET") {
      ctx.json(res, {
        ok: true,
        schemaVersion: 2,
        apps: sessions.listSessionApps().map((app) => ({
          ...app,
          roots: sessions.rootsForApp(app.id, sessions.resolveHome()),
        })),
      });
      return true;
    }
    if (p === "/api/cli-sessions/list" && req.method === "GET") {
      if (options.app !== "all" && !sessions.SESSION_APPS.includes(options.app))
        throw new Error("Unsupported session app");
      const ids = options.app === "all" ? sessions.SESSION_APPS : [options.app];
      const results = await Promise.allSettled(
        ids.map((app) => sessions.listSessions({ app })),
      );
      const rows = [],
        errors = [];
      results.forEach((result, index) =>
        result.status === "fulfilled"
          ? rows.push(
              ...result.value.map((row) => ({
                ...row,
                ...operations.capabilities(row),
              })),
            )
          : errors.push({ app: ids[index], error: result.reason.message }),
      );
      rows.sort(
        (a, b) =>
          (b.lastActiveAt || b.createdAt || 0) -
          (a.lastActiveAt || a.createdAt || 0),
      );
      ctx.json(res, {
        ok: true,
        sessions: rows,
        errors,
        counts: Object.fromEntries(
          ids.map((app) => [
            app,
            rows.filter((row) => row.appId === app).length,
          ]),
        ),
      });
      return true;
    }
    if (p === "/api/cli-sessions/stream" && req.method === "GET") {
      const full = await price(await sessions.readSession(options));
      const preview = blocks.transcriptBlocks(full, true);
      res.writeHead(200, {
        "Content-Type": "application/x-ndjson; charset=utf-8",
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
      });
      const send = async (chunk) => {
        if (res.destroyed || res.writableEnded) return false;
        if (!res.write(JSON.stringify(chunk) + "\n")) {
          await new Promise((resolve, reject) => {
            const cleanup = () => {
              res.removeListener("drain", resume);
              res.removeListener("close", resume);
              res.removeListener("error", fail);
            };
            const resume = () => { cleanup(); resolve(); };
            const fail = error => { cleanup(); reject(error); };
            res.once("drain", resume);
            res.once("close", resume);
            res.once("error", fail);
          });
        }
        return !res.destroyed;
      };
      if (
        !(await send({
          type: "header",
          schemaVersion: 2,
          revision: full.revision,
          total: preview.messages.length,
          turns: turnIndex(preview.messages),
          usage: full.usage,
        }))
      )
        return true;
      for (let start = 0; start < preview.messages.length; start += 32) {
        if (
          !(await send({
            type: "messages",
            start,
            messages: preview.messages.slice(start, start + 32),
          }))
        )
          return true;
        await new Promise((resolve) => setImmediate(resolve));
      }
      if (!res.destroyed) {
        await send({ type: "done", revision: full.revision });
        res.end();
      }
      return true;
    }
    if (p === "/api/cli-sessions/image" && req.method === "GET") {
      const image = await require("./session-images").readImage({
        ...options,
        ref: url.searchParams.get("ref"),
        imagePath: url.searchParams.get("imagePath"),
      });
      res.writeHead(200, {
        "Content-Type": image.mediaType,
        "Content-Length": image.bytes.length,
        "Cache-Control": "no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Security-Policy": "default-src 'none'",
      });
      res.end(image.bytes);
      return true;
    }
    if (p === "/api/cli-sessions/settings" && req.method === "GET") {
      ctx.json(res, { ok: true, ...(await operations.terminalSettings()) });
      return true;
    }
    if (!ctx.isAuthorizedLocalMutation(req)) {
      ctx.json(res, { ok: false, error: "Unauthorized" }, 401);
      return true;
    }
    if (p === "/api/cli-sessions/recovery" && req.method === "GET") {
      res.setHeader("Cache-Control", "no-store");
      ctx.json(res, { ok: true, ...await require("./agy-session-delete").recoveryList() }); return true;
    }
    const body = await ctx.readJsonBody(req);
    if (p === "/api/cli-sessions/settings" && req.method === "PUT") {
      ctx.json(res, {
        ok: true,
        ...(await operations.saveSettings(body.preferredTerminal)),
      });
      return true;
    }
    if (p === "/api/cli-sessions/reveal" && req.method === "POST") {
      ctx.json(res, { ok: true, ...(await operations.reveal(body.path)) });
      return true;
    }
    if (p === "/api/cli-sessions/launch" && req.method === "POST") {
      ctx.json(res, { ok: true, ...(await operations.launch(identity(body))) });
      return true;
    }
    if (p === "/api/cli-sessions/recover" && req.method === "POST") {
      ctx.json(res, { ok: true, ...await operations.restoreAgySession({ ...identity(body), recoveryId: body.recoveryId, recoveryRevision: body.recoveryRevision }) });
      return true;
    }
    if (
      ["/api/cli-sessions/delete-preview", "/api/cli-sessions/delete"].includes(
        p,
      ) &&
      req.method === "POST"
    ) {
      if (
        !Array.isArray(body.items) ||
        !body.items.length ||
        body.items.length > 200
      )
        throw new Error("Select between 1 and 200 sessions");
      const items = body.items.map(identity);
      if (p.endsWith("/delete")) {
        const outcomes = await operations.deleteSessions(items);
        for (const row of outcomes.filter(row => row.ok)) {
          try {
            await ctx.sessionSearch.forget(row.app, row.sourcePath);
          } catch (error) {
            Object.assign(row, {
              ok: false, error: error.message, status: error.status || 400,
            });
          }
        }
        ctx.json(res, { ok: true, outcomes });
        return true;
      }
      const outcomes = [];
      for (const item of items) {
        try {
          outcomes.push({ ...(await operations.previewDelete(item)), ok: true });
        } catch (error) {
          outcomes.push({
            app: item.app,
            sessionId: item.sessionId,
            sourcePath: item.sourcePath,
            ok: false,
            error: error.message,
            status: error.status || 400,
            ...(error.recovery ? { recovery: error.recovery } : {}),
          });
        }
      }
      ctx.json(res, { ok: true, outcomes });
      return true;
    }
    ctx.json(res, { ok: false, error: "Method Not Allowed" }, 405);
    return true;
  } catch (error) {
    if (res.headersSent) {
      if (!res.destroyed)
        res.end(JSON.stringify({ type: "error", error: error.message }) + "\n");
    } else
      ctx.json(res, { ok: false, error: error.message }, error.status || 400);
    return true;
  }
}
module.exports = { handle, turnIndex };
