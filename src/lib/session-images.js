"use strict";
const fs = require("node:fs/promises");
const path = require("node:path");
const { blockValue, MAX_IMAGE_BYTES } = require("./session-blocks");
const MEDIA = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
};
async function readImage(options) {
  const sessions = require("./sessions");
  const session = await sessions.readSession(options);
  if (session.revision !== options.revision)
    throw Object.assign(
      new Error("Session changed; reload before loading an image"),
      { status: 409 },
    );
  if (options.ref) {
    const value = blockValue(session, options.ref);
    const match = value.match(
      /^data:(image\/(?:png|jpeg|gif|webp|avif));base64,([A-Za-z0-9+/]+={0,2})$/,
    );
    if (!match || match[2].length % 4 !== 0)
      throw new Error("Invalid inline image");
    const bytes = Buffer.from(match[2], "base64");
    if (bytes.length > MAX_IMAGE_BYTES) throw new Error("Image exceeds 20 MiB");
    return { bytes, mediaType: match[1] };
  }
  if (
    typeof options.imagePath !== "string" ||
    !path.isAbsolute(options.imagePath)
  )
    throw new Error("Invalid image path");
  const source = require("./session-sources").splitReference(
    options.sourcePath,
  ).file;
  const roots = sessions.rootsForApp(
    options.app,
    sessions.resolveHome(options),
    options.env,
  );
  const directories = [...roots, path.dirname(source)];
  const row = (await sessions.listSessions(options)).find(
    (row) => row.sourcePath === options.sourcePath,
  );
  if (
    row?.projectDir &&
    path.isAbsolute(row.projectDir) &&
    path.dirname(row.projectDir) !== row.projectDir
  )
    directories.push(row.projectDir);
  if (options.app === "codex")
    directories.push(
      path.join(sessions.resolveHome(options), ".codex", "visualizations"),
    );
  const file = await fs.realpath(options.imagePath),
    allowed = [];
  for (const dir of directories)
    try {
      allowed.push(await fs.realpath(dir));
    } catch {}
  if (
    !allowed.some((dir) => {
      const relative = path.relative(dir, file);
      return (
        relative &&
        relative !== ".." &&
        !relative.startsWith(`..${path.sep}`) &&
        !path.isAbsolute(relative)
      );
    })
  )
    throw new Error(
      "Image is outside the session's project and tool directories",
    );
  const mediaType = MEDIA[path.extname(file).toLowerCase()];
  if (!mediaType) throw new Error("Unsupported image format");
  const handle = await fs.open(file, "r");
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.size > MAX_IMAGE_BYTES)
      throw new Error("Image exceeds 20 MiB");
    const bytes = Buffer.alloc(stat.size);
    let offset = 0;
    while (offset < bytes.length) {
      const { bytesRead } = await handle.read(
        bytes,
        offset,
        bytes.length - offset,
        offset,
      );
      if (!bytesRead) break;
      offset += bytesRead;
    }
    const after = await handle.stat();
    if (
      offset !== bytes.length ||
      stat.size !== after.size ||
      stat.mtimeMs !== after.mtimeMs ||
      (await fs.realpath(options.imagePath)) !== file
    )
      throw new Error("Image changed during reading");
    if ((await sessions.sessionRevision(options)) !== options.revision)
      throw Object.assign(
        new Error("Session changed; reload before loading an image"),
        { status: 409 },
      );
    return { bytes, mediaType };
  } finally {
    await handle.close();
  }
}
module.exports = { readImage };
