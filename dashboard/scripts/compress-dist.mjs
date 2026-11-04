import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { promisify } from "node:util";
const gzip = promisify(zlib.gzip), brotli = promisify(zlib.brotliCompress);
async function walk(directory) {
  for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
    const file = path.join(directory, entry.name);
    if (entry.isDirectory()) { await walk(file); continue; }
    if (!/\.(html|css|m?js|json|svg|txt|xml|webmanifest)$/.test(file)) continue;
    const body = await fs.readFile(file);
    if (body.length < 1024) continue;
    const variants = await Promise.all([gzip(body), brotli(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } })]);
    for (const [index, suffix] of ["gz", "br"].entries()) {
      if (variants[index].length < body.length) await fs.writeFile(file + "." + suffix, variants[index]);
    }
  }
}
await walk(path.resolve("dist"));
