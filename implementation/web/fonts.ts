import { createHash } from "node:crypto";
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SettingsError } from "./render.ts";

export interface FontSource {
  source: string;
  destination: string;
  digest: string;
}

export interface FontAsset extends FontSource {
  licence: FontSource;
}

const relative = (value: string) => typeof value === "string" && value.length > 0 && !/[\\:\x00-\x1f<>?"|*]/.test(value)
  && value.split("/").every(part => part !== "" && part !== "." && part !== ".." && !/[. ]$/.test(part)
    && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part));
const types: Record<string, string> = { ttf: "font/ttf", otf: "font/otf", woff2: "font/woff2" };

export function fontAssets(root: string, fonts: FontAsset[] = []) {
  const files: Record<string, { type: string; body: Uint8Array }> = {};
  const seen = new Map<string, string>();
  const leaves = new Set<string>();
  if (!Array.isArray(fonts)) throw new SettingsError("Fonts must be a list");
  const declared = new Map<string, string>();
  const add = (font: FontSource, licence: boolean) => {
    if (!font || typeof font !== "object" || !relative(font.source) || !relative(font.destination) || !/^[0-9a-f]{64}$/.test(font.digest)) {
      throw new SettingsError("A font needs safe source and destination paths and a source digest");
    }
    const type = licence ? "text/plain" : types[font.destination.split(".").at(-1) ?? ""];
    if (!type) throw new SettingsError("Font destinations must be TrueType, OpenType or WOFF2 paths");
    if (licence && !/(?:\.(?:txt|md)|(?:^|\/)(?:licen[cs]e|copying|ofl|notice))$/i.test(font.destination)) {
      throw new SettingsError("Font licences must be text documents");
    }
    const shared = licence && declared.get(font.destination) === font.digest && files[font.destination]?.type === "text/plain";
    const destinations = font.destination.split("/");
    for (let count = 1; count <= destinations.length; count++) {
      const prefix = destinations.slice(0, count).join("/");
      const key = prefix.normalize("NFC").toUpperCase().toLowerCase().toUpperCase().toLowerCase();
      if (seen.has(key) && (seen.get(key) !== prefix || !shared && (leaves.has(key) || count === destinations.length))) {
        throw new SettingsError("Font destinations must not repeat or use case or normalization aliases");
      }
      seen.set(key, prefix);
      if (count === destinations.length) leaves.add(key);
    }
    let path = root;
    const parts = font.source.split("/");
    for (let index = 0; index <= parts.length; index++) {
      const info = lstatSync(path);
      if (info.isSymbolicLink() || (index === parts.length ? !info.isFile() : !info.isDirectory())) {
        throw new SettingsError("Font sources and their directories must not be links");
      }
      if (index < parts.length) path = join(path, parts[index]);
    }
    const body = readFileSync(path);
    if (!body.length || licence && !body.toString("utf8").trim()) throw new SettingsError("Font files and licences must not be empty");
    if (createHash("sha256").update(body).digest("hex") !== font.digest) throw new SettingsError("Font source digest differs");
    files[font.destination] = { type, body };
    declared.set(font.destination, font.digest);
  };
  for (const font of fonts) {
    add(font, false);
    add(font.licence, true);
  }
  return files;
}
