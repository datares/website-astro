#!/usr/bin/env node
// Snapshot one quarter of demo day projects into the site.
//
//   npm run import-projects -- --term "Fall 2026" --api https://dataresdemoday.netlify.app
//   npm run import-projects -- --term "Fall 2026" --dir ./path/to/export
//
// --api pulls /api/projects and each deck from a live demo day site.
// --dir reads a folder holding a projects file (.json / .jsonl / .txt with
// one or more project objects) and <id>.pptx decks.
//
// Writes src/data/projects/<term-slug>.json and copies decks (plus a
// first-slide .jpg thumbnail, macOS only) to public/projects/<term-slug>/.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const DIVISIONS = ["Blog", "Consulting", "Learn", "Research"];
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!key.startsWith("--")) continue;
    args[key.slice(2)] = argv[i + 1];
    i++;
  }
  return args;
}

function fail(message) {
  console.error(`Error: ${message}`);
  console.error('Usage: npm run import-projects -- --term "Fall 2026" (--api <url> | --dir <folder>)');
  process.exit(1);
}

// Pull every top-level {...} object out of a text blob (handles JSON arrays,
// JSONL, and objects pasted one after another with blank lines between).
function extractObjects(text) {
  const trimmed = text.trim();
  try {
    const parsed = JSON.parse(trimmed);
    return Array.isArray(parsed) ? parsed : [parsed];
  } catch {}
  const objects = [];
  let depth = 0, start = -1, inString = false, escaped = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (c === "\\") escaped = true;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "{") { if (depth++ === 0) start = i; }
    else if (c === "}" && --depth === 0) objects.push(JSON.parse(text.slice(start, i + 1)));
  }
  return objects;
}

const cleanText = (v) =>
  String(v ?? "")
    .replace(/\\r\\n|\\n|\\r/g, "\n") // literal escape sequences left over from double-encoding
    .replace(/\r\n?/g, "\n")
    .replace(/\\"/g, '"')
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const cleanUrl = (v) => {
  try {
    const u = new URL(String(v ?? "").trim());
    return ["http:", "https:"].includes(u.protocol) ? u.toString() : "";
  } catch {
    return "";
  }
};

function makeThumbnail(deckPath, outPath) {
  if (process.platform !== "darwin") return false;
  const tmp = mkdtempSync(join(tmpdir(), "datares-thumb-"));
  try {
    execFileSync("qlmanage", ["-t", "-s", "1600", "-o", tmp, deckPath], { stdio: "ignore", timeout: 60_000 });
    const png = readdirSync(tmp).find((f) => f.endsWith(".png"));
    if (!png) return false;
    try {
      execFileSync("magick", [join(tmp, png), "-resize", "800x", "-quality", "82", outPath], { stdio: "ignore" });
    } catch {
      execFileSync("sips", ["-s", "format", "jpeg", "-Z", "800", join(tmp, png), "--out", outPath], { stdio: "ignore" });
    }
    return existsSync(outPath);
  } catch {
    return false;
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const term = (args.term ?? "").trim();
  const match = term.match(/^(Winter|Spring|Summer|Fall) (\d{4})$/);
  if (!match) fail('--term must look like "Fall 2026" (Winter, Spring, Summer or Fall + year).');
  if (!args.api === !args.dir) fail("Pass exactly one of --api or --dir.");

  const slug = `${match[1].toLowerCase()}-${match[2]}`;
  const dataDir = join(ROOT, "src/data/projects");
  const assetDir = join(ROOT, "public/projects", slug);
  mkdirSync(dataDir, { recursive: true });
  rmSync(assetDir, { recursive: true, force: true });
  mkdirSync(assetDir, { recursive: true });

  let raw;
  let getDeck; // (id) => Promise<Buffer | null>
  if (args.api) {
    const base = args.api.replace(/\/+$/, "");
    const res = await fetch(`${base}/api/projects`);
    if (!res.ok) fail(`GET ${base}/api/projects returned ${res.status}`);
    raw = await res.json();
    getDeck = async (id) => {
      const r = await fetch(`${base}/api/projects?presentation=${encodeURIComponent(id)}`);
      return r.ok ? Buffer.from(await r.arrayBuffer()) : null;
    };
  } else {
    const dir = resolve(args.dir);
    const files = readdirSync(dir);
    const dataFile = files.find((f) => /\.(json|jsonl|txt)$/i.test(f));
    if (!dataFile) fail(`No .json/.jsonl/.txt projects file found in ${dir}`);
    raw = extractObjects(readFileSync(join(dir, dataFile), "utf8"));
    getDeck = async (id) => {
      const f = files.find((name) => name.toLowerCase() === `${id}.pptx`.toLowerCase());
      return f ? readFileSync(join(dir, f)) : null;
    };
  }

  const projects = [];
  for (const p of raw) {
    if (!p?.id || !p.title) continue;
    if (!DIVISIONS.includes(p.category)) {
      console.warn(`! Skipping "${p.title}": division "${p.category || "(none)"}" is not one of ${DIVISIONS.join(", ")}`);
      continue;
    }
    const project = {
      id: String(p.id),
      createdAt: Number(p.createdAt) || 0,
      title: cleanText(p.title),
      team: cleanText(p.team),
      members: cleanText(p.members),
      division: p.category,
      description: cleanText(p.description),
      link: cleanUrl(p.link),
      github: cleanUrl(p.github),
      deck: "",
      thumbnail: "",
    };
    // A bare URL pasted at the start of the description becomes the code link.
    const leadingUrl = project.description.match(/^(https?:\/\/\S+)\s+/);
    if (leadingUrl) {
      const url = cleanUrl(leadingUrl[1].replace(/\\_/g, "_"));
      if (url && !project.github) project.github = url;
      if (url && (project.github === url || project.link === url)) project.description = project.description.slice(leadingUrl[0].length);
    }
    // The demo day form caps descriptions at 600 chars; mark ones cut mid-sentence.
    if (project.description && !/[.!?)"'”’]$/.test(project.description)) {
      project.description = project.description.replace(/[\s,;:–-]+$/, "") + "…";
    }
    if (p.hasPresentation !== false) {
      const buf = await getDeck(project.id);
      if (buf) {
        const deckPath = join(assetDir, `${project.id}.pptx`);
        writeFileSync(deckPath, buf);
        project.deck = `/projects/${slug}/${project.id}.pptx`;
        if (makeThumbnail(deckPath, join(assetDir, `${project.id}.jpg`))) {
          project.thumbnail = `/projects/${slug}/${project.id}.jpg`;
        } else {
          console.warn(`! No thumbnail for "${project.title}" (needs macOS Quick Look)`);
        }
      } else if (p.hasPresentation) {
        console.warn(`! Deck missing for "${project.title}"`);
      }
    }
    projects.push(project);
    console.log(`✓ ${project.division.padEnd(10)} ${project.title}${project.deck ? " [deck]" : ""}`);
  }

  projects.sort((a, b) => a.createdAt - b.createdAt);
  const out = join(dataDir, `${slug}.json`);
  writeFileSync(out, JSON.stringify({ term, projects }, null, 2) + "\n");
  console.log(`\nWrote ${projects.length} projects to ${out.replace(ROOT + "/", "")}`);
}

main().catch((e) => fail(e.message));
