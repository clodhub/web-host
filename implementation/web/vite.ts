import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { headTags, renderHeaders, renderManifest, validateSettings, type ShellOptions, type WebShellSettings } from "./render.ts";
import { fontAssets, type FontAsset } from "./fonts.ts";

// The application's Vite configuration for the installable web shell. The application's vite.config.ts returns
// webHostConfig({ mode, root, settings: webHostSettings, colours }) (settings from ./settings.ts, colours from the theme).
// The web build writes dist/ with the page head, manifest.webmanifest, _headers and sw.js; the desktop build
// (mode "desktop" or VITE_DESKTOP=1) writes dist-desktop/ with the head only: no manifest, no service worker.

export interface WebHostOptions extends ShellOptions {
  mode: string;
  // The application's web folder (where index.html is); its parent is served too, for the components folder.
  root: string;
  settings: WebShellSettings;
  fonts?: FontAsset[];
}

interface EmitContext { emitFile(file: { type: "asset"; fileName: string; source: string | Uint8Array }): string }
interface Middleware { use(handler: (request: { url?: string }, response: { setHeader(name: string, value: string): void; end(body: string | Uint8Array): void }, next: () => void) => void): void }

export function webHostConfig(options: WebHostOptions) {
  const settings = validateSettings(options.settings, options.colours);
  const desktop = options.mode === "desktop" || process.env.VITE_DESKTOP === "1";
  const tags = headTags(settings, !desktop, options);
  const files: Record<string, { type: string; body: string | Uint8Array }> = desktop ? {} : {
    "manifest.webmanifest": { type: "application/manifest+json", body: renderManifest(settings, options) },
    "sw.js": { type: "text/javascript", body: readFileSync(new URL("./public/sw.js", import.meta.url), "utf8") },
    "_headers": { type: "text/plain", body: renderHeaders() },
  };
  Object.assign(files, fontAssets(dirname(resolve(options.root)), options.fonts));
  if (options.fontCss) files["theme-fonts.css"] = { type: "text/css", body: options.fontCss };
  const plugin = {
    name: "web-host",
    transformIndexHtml: { order: "pre" as const, handler: (html: string) => ({ html, tags }) },
    configureServer(server: { middlewares: Middleware }) {
      server.middlewares.use((request, response, next) => {
        const file = files[(request.url ?? "").split("?")[0].replace(/^\//, "")];
        if (!file) return next();
        response.setHeader("content-type", file.type);
        response.end(file.body);
      });
    },
    generateBundle(this: EmitContext) {
      for (const [fileName, file] of Object.entries(files)) this.emitFile({ type: "asset", fileName, source: file.body });
    },
  };
  return {
    base: "./",
    root: options.root,
    server: { fs: { allow: [dirname(options.root.replace(/\/+$/, ""))] } },
    define: {
      "import.meta.env.VITE_DESKTOP": JSON.stringify(desktop ? "1" : "0"),
      "import.meta.env.VITE_APPLICATION_ID": JSON.stringify(settings.applicationId),
    },
    publicDir: "public",
    build: { target: "es2022", outDir: desktop ? "dist-desktop" : "dist" },
    plugins: [plugin],
  };
}
