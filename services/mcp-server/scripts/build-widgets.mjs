// Bundles each widget (with the ext-apps App class) into one self-contained HTML file.
import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";

const WIDGETS = { shortlist: "Shortlist", board: "Project board" };
await mkdir(new URL("../dist-widgets/", import.meta.url), { recursive: true });
for (const [name, title] of Object.entries(WIDGETS)) {
  const result = await build({
    entryPoints: [new URL(`../widgets/${name}.ts`, import.meta.url).pathname],
    bundle: true, minify: true, format: "esm", target: "es2022", platform: "browser", write: false, legalComments: "none",
  });
  const js = result.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${title}</title></head><body><script type="module">${js}</script></body></html>`;
  await writeFile(new URL(`../dist-widgets/${name}.html`, import.meta.url), html);
  console.log(`${name}.html ${(html.length / 1024).toFixed(1)} KiB`);
}
