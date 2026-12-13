import { mkdir, rm, writeFile } from "node:fs/promises";

const file = new URL("../public/_qa/mobile.html", import.meta.url);
if (process.env.VERCEL_ENV === "preview") {
  await mkdir(new URL(".", file), { recursive: true });
  await writeFile(file, `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="robots" content="noindex,nofollow"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ShadowScore mobile preview</title>
<style>body{margin:0;background:#171717;color:#eee;font:14px system-ui}main{width:390px;margin:16px auto}p{line-height:1.5}iframe{display:block;width:390px;height:900px;border:0;background:#000}</style></head>
<body><main><p>Preview viewport: 390px. This frame loads the investigation app.</p><iframe title="Mobile investigation" src="/intake"></iframe></main></body></html>`);
} else {
  await rm(file, { force: true });
}
