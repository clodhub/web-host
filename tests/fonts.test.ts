import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fontAssets } from "../implementation/web/fonts.ts";
import { SettingsError, headTags, validateSettings } from "../implementation/web/render.ts";
import { webHostConfig } from "../implementation/web/vite.ts";

const settings = { applicationId: "example", applicationName: "Example", shortName: "Example", themeColour: "#123456",
  backgroundColour: "#ffffff", iconPath: "icon", webAddress: "https://example.test" };
const bytes = Buffer.from([0, 1, 0, 0, 4, 5, 6, 7]);
const digest = createHash("sha256").update(bytes).digest("hex");
const licenceBytes = Buffer.from("Example font licence text");
const licence = { source: "components/theme/fonts/OFL.txt", destination: "components/theme/fonts/OFL.txt",
  digest: createHash("sha256").update(licenceBytes).digest("hex") };
const font = { source: "components/theme/fonts/body.ttf", destination: "components/theme/fonts/body.ttf", digest, licence };

function application() {
  const root = mkdtempSync(join(tmpdir(), "web-host-fonts-"));
  mkdirSync(join(root, "web"));
  mkdirSync(join(root, "components/theme/fonts"), { recursive: true });
  writeFileSync(join(root, font.source), bytes);
  writeFileSync(join(root, licence.source), licenceBytes);
  return root;
}

test("both build modes emit checked font bytes and a linked stylesheet with the requested colour scheme", () => {
  const root = application();
  try {
    for (const mode of ["production", "desktop"]) {
      for (const scheme of ["dark", "light"] as const) {
        const fontCss = "@font-face{font-family:Example;src:url('./components/theme/fonts/body.ttf')}";
        const config = webHostConfig({ mode, root: join(root, "web"), settings, scheme, fonts: [font], fontCss });
        const tags = config.plugins[0].transformIndexHtml.handler("").tags;
        assert.ok(tags.some(tag => tag.attrs?.name === "color-scheme" && tag.attrs.content === scheme));
        assert.ok(tags.some(tag => tag.attrs?.rel === "stylesheet" && tag.attrs.href === "./theme-fonts.css"));
        const emitted: Record<string, string | Uint8Array> = {};
        config.plugins[0].generateBundle.call({ emitFile(file) { emitted[file.fileName] = file.source; return file.fileName; } });
        assert.deepEqual(emitted[font.destination], bytes);
        assert.deepEqual(emitted[licence.destination], licenceBytes);
        assert.equal(emitted["theme-fonts.css"], fontCss);
        assert.equal("manifest.webmanifest" in emitted, mode !== "desktop");
      }
    }
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("the development server serves the checked font bytes and stylesheet", () => {
  const root = application();
  try {
    const config = webHostConfig({ mode: "development", root: join(root, "web"), settings, fonts: [font], fontCss: "@font-face{}" });
    let handler: any;
    config.plugins[0].configureServer({ middlewares: { use(value) { handler = value; } } });
    const response = { type: "", body: null as string | Uint8Array | null };
    handler({ url: "/" + font.destination }, { setHeader(_name: string, value: string) { response.type = value; },
      end(value: string | Uint8Array) { response.body = value; } }, () => assert.fail("font not served"));
    assert.equal(response.type, "font/ttf");
    assert.deepEqual(response.body, bytes);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("unsafe paths, changed source bytes, aliases and unsupported font formats fail before emission", () => {
  const root = application();
  try {
    for (const change of [{ source: "../private.ttf" }, { source: "/private.ttf" }, { destination: "../font.ttf" },
      { destination: "fonts/CON.ttf" }, { destination: "fonts/font.ttf " }, { destination: "fonts/font.html" }, { digest: "a".repeat(64) }]) {
      assert.throws(() => fontAssets(root, [{ ...font, ...change }]), SettingsError);
    }
    assert.throws(() => fontAssets(root, [font, font]), SettingsError);
    assert.throws(() => fontAssets(root, [font, { ...font, destination: "Components/theme/fonts/other.ttf" }]), SettingsError);
    assert.throws(() => fontAssets(root, [font, { ...font, destination: font.destination + "/other.ttf" }]), SettingsError);
    assert.throws(() => fontAssets(root, [{ ...font, licence: undefined as any }]), SettingsError);
    assert.throws(() => fontAssets(root, [{ ...font, licence: { ...licence, digest: "a".repeat(64) } }]), SettingsError);
    assert.throws(() => fontAssets(root, [{ ...font, licence: { ...licence, destination: "licence.html" } }]), SettingsError);
    const shared = fontAssets(root, [font, { ...font, destination: "components/theme/fonts/other.ttf" }]);
    assert.equal(Object.keys(shared).length, 3);
    writeFileSync(join(root, font.source), "changed");
    assert.throws(() => fontAssets(root, [font]), /digest differs/);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("font source links and linked ancestors are refused", { skip: process.platform === "win32" && "link creation needs Windows permission" }, () => {
  const root = application();
  try {
    symlinkSync(join(root, "components/theme/fonts/body.ttf"), join(root, "linked.ttf"));
    assert.throws(() => fontAssets(root, [{ ...font, source: "linked.ttf" }]), SettingsError);
    symlinkSync(join(root, "components/theme/fonts"), join(root, "linked"));
    assert.throws(() => fontAssets(root, [{ ...font, source: "linked/body.ttf" }]), SettingsError);
  } finally {
    rmSync(root, { recursive: true });
  }
});

test("invalid schemes and non-text font rules are refused", () => {
  assert.throws(() => headTags(validateSettings(settings), true, { scheme: "automatic" as any }), SettingsError);
  assert.throws(() => headTags(validateSettings(settings), true, { fontCss: [] as any }), SettingsError);
});
