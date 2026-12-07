// @effect-diagnostics nodeBuiltinImport:off - These local files are also read by researchers outside SciOn.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  PAPER_MAX_BYTES,
  ResearchPaper,
  ResearchNote,
  type PaperPassage,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { extractPdf } from "./PdfTextExtract.ts";

const digest = (data: Buffer | string) =>
  NodeCrypto.createHash("sha256").update(data).digest("hex");
const isMissing = (error: unknown) => (error as NodeJS.ErrnoException)?.code === "ENOENT";
const decodePapers = Schema.decodeUnknownSync(Schema.Array(ResearchPaper));
const decodeNote = Schema.decodeUnknownSync(ResearchNote);

// Multiple WebSocket connections share one writer per subject. Append-only note writes preserve hand-written text.
const writers = new Map<string, Promise<unknown>>();
async function serialize<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const result = (writers.get(key) ?? Promise.resolve()).catch(() => undefined).then(operation);
  writers.set(key, result);
  try {
    return await result;
  } finally {
    if (writers.get(key) === result) writers.delete(key);
  }
}

async function safeEntry(file: string, directory = false) {
  try {
    const info = await NodeFSP.lstat(file);
    if (!(directory ? info.isDirectory() : info.isFile()))
      throw new Error("Invalid research material NodePath.");
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

async function readOptional(file: string) {
  await safeEntry(file);
  try {
    return await NodeFSP.readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

async function atomicWrite(file: string, data: Buffer | string) {
  const temp = file + "." + NodeCrypto.randomUUID() + ".tmp";
  try {
    await NodeFSP.writeFile(temp, data, { flag: "wx" });
    await NodeFSP.rename(temp, file);
  } finally {
    await NodeFSP.rm(temp, { force: true });
  }
}

async function links(root: string) {
  const directory = NodePath.join(root, ".scion");
  await safeEntry(directory, true);
  const raw = await readOptional(NodePath.join(directory, "papers.json"));
  if (raw === null) return [];
  const doc = JSON.parse(raw);
  if (doc.version !== 1) throw new Error("Unknown paper index version.");
  return decodePapers(doc.papers);
}

async function notes(root: string) {
  const raw = (await readOptional(NodePath.join(root, "notes.md"))) ?? "";
  const result: ResearchNote[] = [];
  for (const match of raw.matchAll(
    /^<!-- scion-note:([A-Za-z0-9+/=]+) -->\r?\n((?:>[^\n]*\n)+)\r?\n([\s\S]*?)\r?\n<!-- \/scion-note -->$/gm,
  )) {
    const source = JSON.parse(Buffer.from(match[1]!, "base64").toString("utf8"));
    result.push(
      decodeNote({
        ...source,
        comment: match[3]!.replaceAll("&lt;!--", "<!--").replaceAll("&amp;", "&"),
      }),
    );
  }
  return result;
}

export function paperLibrary(stateDir: string) {
  const library = NodePath.join(stateDir, "papers");
  const original = (id: string) => NodePath.join(library, id + ".pdf");
  async function linkedPaper(root: string, id: string) {
    const found = (await links(root)).find((paper) => paper.id === id);
    if (!found) throw new Error("Paper is not linked to this subject.");
    return found;
  }
  async function readOriginal(id: string) {
    try {
      await safeEntry(library, true);
      await safeEntry(original(id));
      const bytes = await NodeFSP.readFile(original(id));
      if (digest(bytes) !== id)
        throw new Error("Original PDF has changed. Import the same PDF to restore it.");
      return bytes;
    } catch (error) {
      if (isMissing(error))
        throw new Error("Original PDF is missing. Import the same PDF to restore it.", {
          cause: error,
        });
      throw error;
    }
  }
  return {
    async list(root: string) {
      const papers = await links(root);
      return {
        papers: await Promise.all(
          papers.map(async (paper) => ({
            ...paper,
            available: await NodeFSP.access(original(paper.id)).then(
              () => true,
              (error) => {
                if (isMissing(error)) return false;
                throw error;
              },
            ),
          })),
        ),
        notes: await notes(root),
      };
    },
    async import(root: string, title: string, data: string) {
      const bytes = Buffer.from(data, "base64");
      if (bytes.length > PAPER_MAX_BYTES || !bytes.subarray(0, 1024).includes("%PDF-"))
        throw new Error("Select a PDF of 32 MiB or less.");
      const id = digest(bytes);
      const { pages } = await extractPdf(bytes);
      await safeEntry(library, true);
      await NodeFSP.mkdir(library, { recursive: true });
      await serialize(original(id), async () => {
        await safeEntry(original(id));
        try {
          if (digest(await NodeFSP.readFile(original(id))) === id) return;
        } catch (error) {
          if (!isMissing(error)) throw error;
        }
        await atomicWrite(original(id), bytes);
      });
      return serialize(root, async () => {
        const papers = await links(root);
        const known = papers.find((paper) => paper.id === id);
        if (known) return known;
        const paper = { id, title, pages };
        const directory = NodePath.join(root, ".scion");
        await NodeFSP.mkdir(directory, { recursive: true });
        await atomicWrite(
          NodePath.join(directory, "papers.json"),
          JSON.stringify({ version: 1, papers: [...papers, paper] }, null, 2) + "\n",
        );
        return paper;
      });
    },
    async read(root: string, id: string) {
      await linkedPaper(root, id);
      return (await readOriginal(id)).toString("base64");
    },
    async save(root: string, passage: PaperPassage, comment: string) {
      const paper = await linkedPaper(root, passage.paperId);
      const { text } = await extractPdf(await readOriginal(paper.id), passage.page);
      if (
        !passage.text.trim() ||
        text.slice(passage.start, passage.start + passage.text.length) !== passage.text
      )
        throw new Error("The selected passage does not match the original PDF page.");
      const id = digest(
        JSON.stringify([paper.id, passage.page, passage.start, passage.text, comment]),
      );
      return serialize(root, async () => {
        const existing = (await notes(root)).find((note) => note.id === id);
        if (existing) return existing;
        const metadata = Buffer.from(JSON.stringify({ id, passage })).toString("base64");
        const quote = passage.text.replace(/\r?\n/g, "\n> ");
        const body = comment.replaceAll("&", "&amp;").replaceAll("<!--", "&lt;!--");
        const heading = paper.title.replace(/[\r\n]/g, " ");
        await NodeFSP.appendFile(
          NodePath.join(root, "notes.md"),
          `\n### ${heading} · p. ${passage.page}\n<!-- scion-note:${metadata} -->\n> ${quote}\n\n${body}\n<!-- /scion-note -->\n`,
          "utf8",
        );
        return { id, passage, comment };
      });
    },
  };
}
