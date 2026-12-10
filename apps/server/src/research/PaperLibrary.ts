// @effect-diagnostics nodeBuiltinImport:off - These local files are also read by researchers outside SciOn.
import * as NodeCrypto from "node:crypto";
import * as NodeFSP from "node:fs/promises";
import * as NodePath from "node:path";
import {
  PAPER_MAX_BYTES,
  SUBJECT_DESCRIPTION_MAX_LENGTH,
  ResearchPaper,
  ResearchNote,
  type AnswerExcerpt,
  type NoteAgentConditions,
  type PaperPassage,
  ResearchErrorText,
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
export async function serialize<T>(key: string, operation: () => Promise<T>): Promise<T> {
  const result = (writers.get(key) ?? Promise.resolve()).catch(() => undefined).then(operation);
  writers.set(key, result);
  try {
    return await result;
  } finally {
    if (writers.get(key) === result) writers.delete(key);
  }
}

export async function safeEntry(file: string, directory = false) {
  try {
    const info = await NodeFSP.lstat(file);
    if (!(directory ? info.isDirectory() : info.isFile()))
      throw new Error(ResearchErrorText.invalidPath);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}

export async function readOptional(file: string) {
  await safeEntry(file);
  try {
    return await NodeFSP.readFile(file, "utf8");
  } catch (error) {
    if (isMissing(error)) return null;
    throw error;
  }
}

const DESCRIPTION_BYTES = SUBJECT_DESCRIPTION_MAX_LENGTH;

// Only the subject's own description is used. Bound reads even for a hand-edited file.
export async function readSubjectDescription(root: string) {
  const file = NodePath.join(root, "subject.md");
  await safeEntry(file);
  const handle = await NodeFSP.open(file, "r").catch((error: unknown) => {
    if (isMissing(error)) return null;
    throw error;
  });
  if (!handle) return "";
  try {
    const bytes = Buffer.alloc(DESCRIPTION_BYTES);
    const { bytesRead } = await handle.read(bytes, 0, bytes.length, 0);
    return new TextDecoder()
      .decode(bytes.subarray(0, bytesRead), { stream: bytesRead === bytes.length })
      .trim();
  } finally {
    await handle.close();
  }
}

/** Replaces subject.md with the text edited in the Memory panel. */
export function writeSubjectDescription(root: string, description: string, previous: string) {
  const file = NodePath.join(root, "subject.md");
  return serialize(root, async () => {
    // The panel shows a bounded read; saving over a longer file would cut its end off.
    const info = await NodeFSP.stat(file).catch((error: unknown) => {
      if (isMissing(error)) return null;
      throw error;
    });
    if (info && info.size > DESCRIPTION_BYTES)
      throw new Error(ResearchErrorText.descriptionFileTooLong);
    if ((await readSubjectDescription(root)) !== previous.trim())
      throw new Error(ResearchErrorText.descriptionChanged);
    const text = description.trim();
    if (Buffer.byteLength(text) >= DESCRIPTION_BYTES)
      throw new Error(ResearchErrorText.descriptionTooLong);
    await atomicWrite(file, text ? text + "\n" : "");
    return text;
  });
}

export async function atomicWrite(file: string, data: Buffer | string) {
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
  if (doc.version !== 1) throw new Error(ResearchErrorText.unknownIndexVersion);
  return decodePapers(doc.papers);
}

// Text a person wrote may hold "<!--", which would end the block it is stored in.
const shield = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<!--", "&lt;!--");
const unshield = (text: string) => text.replaceAll("&lt;!--", "<!--").replaceAll("&amp;", "&");

type ExcerptNote = Extract<ResearchNote, { passage: unknown }>;
type NoteRemarks = Pick<ExcerptNote, "comment" | "conditions" | "standing" | "checked"> & {
  readonly dropAgentConditions?: boolean | undefined;
};

/**
 * A note as notes.md keeps it, without its heading: the block SciOn reads back. The remark is
 * read from the text, so it can be edited in the file; conditions, standing and the checked mark
 * are read from the marker and repeated below the block for people who open the file.
 */
function noteBody(
  source: { readonly id: string; readonly [field: string]: unknown },
  quote: string,
  comment: string,
  /** Lines for readers of the file that are worded from the marker's fields. */
  shown: { readonly added?: string | undefined } = {},
) {
  const metadata = Buffer.from(JSON.stringify(source)).toString("base64");
  const origin = source.origin as { readonly subject?: unknown } | undefined;
  const details = [
    typeof source.conditions === "string" ? "Conditions: " + source.conditions : "",
    shown.added ?? "",
    source.standing === "speculated" ? "Supposed by the authors, not reported as a finding." : "",
    source.checked ? "Checked against the paper." : "",
    typeof origin?.subject === "string" ? `Linked from the subject "${origin.subject}".` : "",
  ].filter((line) => line !== "");
  return (
    `<!-- scion-note:${metadata} -->\n> ${quote.replace(/\r?\n/g, "\n> ")}\n\n${shield(comment)}\n<!-- /scion-note -->` +
    (details.length > 0
      ? `\n<!-- scion-note-details -->\n${details.map(shield).join("\n\n")}\n<!-- /scion-note-details -->`
      : "")
  );
}
/** An excerpt's block. What an agent added is spelled out with its name for readers of the file. */
function excerptBody(note: Omit<ExcerptNote, "comment" | "revision">, comment: string) {
  const by = note.agentConditions
    ? note.agentConditions.agent +
      (note.agentConditions.model ? ` (${note.agentConditions.model})` : "")
    : "";
  return noteBody(note, note.passage.text, comment, {
    added: note.agentConditions
      ? `Conditions (added by ${by || "the assistant"}): ${note.agentConditions.text}`
      : undefined,
  });
}
const noteBlock = (
  heading: string,
  source: Parameters<typeof noteBody>[0],
  quote: string,
  comment: string,
) => `\n### ${heading}\n${noteBody(source, quote, comment)}\n`;

/** A saved answer's block, then the passages it cited for people who open the file. */
function answerBlock(
  source: Omit<Extract<ResearchNote, { answer: unknown }>, "comment" | "revision">,
  titles: ReadonlyMap<string, string>,
  comment: string,
) {
  const line = (text: string) => text.replace(/\s+/g, " ").trim();
  const { answer } = source;
  const by = line(answer.agent + (answer.model ? ` (${answer.model})` : ""));
  // SciOn reads the marker; this list is for readers of the file.
  const sources = source.evidence.map((passage) => {
    const quote = line(passage.text);
    return `- ${line(titles.get(passage.paperId) ?? "Paper")} · p. ${passage.page}: ${quote.length > 300 ? quote.slice(0, 300) + "…" : quote}\n`;
  });
  return (
    noteBlock("Answer" + (by ? " by " + by : ""), source, answer.text, comment) +
    (sources.length > 0 ? "Paper passages cited next to it:\n" + sources.join("") : "")
  );
}

const NOTE_BLOCK =
  /^<!-- scion-note:([A-Za-z0-9+/=]+) -->\r?\n((?:>[^\n]*\n)+)\r?\n([\s\S]*?)\r?\n<!-- \/scion-note -->(?:\r?\n<!-- scion-note-details -->\r?\n[\s\S]*?<!-- \/scion-note-details -->)?$/gm;

/** Every note of notes.md with the stretch of the file that holds it. */
async function noteBlocks(root: string) {
  const raw = (await readOptional(NodePath.join(root, "notes.md"))) ?? "";
  const blocks: Array<{ note: ResearchNote; start: number; end: number }> = [];
  for (const match of raw.matchAll(NOTE_BLOCK)) {
    const source = JSON.parse(Buffer.from(match[1]!, "base64").toString("utf8"));
    blocks.push({
      note: decodeNote({ ...source, comment: unshield(match[3]!), revision: digest(match[0]) }),
      start: match.index,
      end: match.index + match[0].length,
    });
  }
  return { raw, blocks };
}
const notes = async (root: string) => (await noteBlocks(root)).blocks.map((block) => block.note);
/** The note as the file now holds it, which is what the next edit is checked against. */
async function storedNote(root: string, id: string) {
  const note = (await notes(root)).find((candidate) => candidate.id === id);
  if (!note) throw new Error(ResearchErrorText.noteGone);
  return note;
}

const sorted = (value: unknown): unknown =>
  Array.isArray(value)
    ? value.map(sorted)
    : value !== null && typeof value === "object"
      ? Object.fromEntries(
          Object.entries(value)
            .filter(([, field]) => field !== undefined)
            .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
            .map(([key, field]) => [key, sorted(field)]),
        )
      : value;
/**
 * What the copies of a note in different subjects are meant to agree on: everything but the
 * remark, which each subject writes for itself, and where the copy came from.
 */
export function noteContent(note: ResearchNote) {
  const { comment: _remark, origin: _origin, revision: _revision, ...content } = note;
  return digest(JSON.stringify(sorted(content)));
}

/** The shared library that keeps one copy of each imported PDF for every subject. */
export const paperLibraryDirectory = (stateDir: string) => NodePath.join(stateDir, "papers");

export function paperLibrary(stateDir: string) {
  const library = paperLibraryDirectory(stateDir);
  const original = (id: string) => NodePath.join(library, id + ".pdf");
  async function linkedPaper(root: string, id: string) {
    const found = (await links(root)).find((paper) => paper.id === id);
    if (!found) throw new Error(ResearchErrorText.paperNotLinked);
    return found;
  }
  async function readOriginal(id: string) {
    try {
      await safeEntry(library, true);
      await safeEntry(original(id));
      const bytes = await NodeFSP.readFile(original(id));
      if (digest(bytes) !== id) throw new Error(ResearchErrorText.pdfChanged);
      return bytes;
    } catch (error) {
      if (isMissing(error))
        throw new Error(ResearchErrorText.pdfMissing, {
          cause: error,
        });
      throw error;
    }
  }
  /** The whole text of one page of a paper linked to the subject. */
  async function pageText(root: string, paperId: string, page: number) {
    const paper = await linkedPaper(root, paperId);
    if (!Number.isSafeInteger(page) || page < 1 || page > paper.pages)
      throw new Error(ResearchErrorText.pageOutside);
    const { text } = await extractPdf(await readOriginal(paperId), page);
    return { paper, text };
  }
  async function readPage(root: string, paperId: string, page: number, start = 0, quote?: string) {
    const { paper, text } = await pageText(root, paperId, page);
    if (quote !== undefined && (!quote.trim() || text.slice(start, start + quote.length) !== quote))
      throw new Error(ResearchErrorText.passageMismatch);
    if (!Number.isSafeInteger(start) || start < 0 || start > text.length)
      throw new Error(ResearchErrorText.offsetOutside);
    // Include surrounding evidence for a selection. Ordinary page reads paginate from their requested offset.
    const offset = quote === undefined ? start : Math.max(0, start - 2000);
    const end = Math.min(text.length, offset + 12000);
    return {
      paper,
      page,
      offset,
      text: text.slice(offset, end),
      nextOffset: end < text.length ? end : null,
    };
  }
  /** `added` is false when the subject already listed the paper, as when its original is restored. */
  async function importPaper(root: string, title: string, data: string) {
    const bytes = Buffer.from(data, "base64");
    if (bytes.length > PAPER_MAX_BYTES) throw new Error(ResearchErrorText.pdfTooLarge);
    if (!bytes.subarray(0, 1024).includes("%PDF-")) throw new Error(ResearchErrorText.notPdf);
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
      if (known) return { paper: known, added: false };
      const paper = { id, title, pages };
      const directory = NodePath.join(root, ".scion");
      await NodeFSP.mkdir(directory, { recursive: true });
      await atomicWrite(
        NodePath.join(directory, "papers.json"),
        JSON.stringify({ version: 1, papers: [...papers, paper] }, null, 2) + "\n",
      );
      return { paper, added: true };
    });
  }
  return {
    pageText,
    readPage,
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
    importPaper,
    import: async (root: string, title: string, data: string) =>
      (await importPaper(root, title, data)).paper,
    async read(root: string, id: string) {
      await linkedPaper(root, id);
      return (await readOriginal(id)).toString("base64");
    },
    async save(root: string, passage: PaperPassage, comment: string) {
      const { paper } = await readPage(
        root,
        passage.paperId,
        passage.page,
        passage.start,
        passage.text,
      );
      const id = digest(
        JSON.stringify([paper.id, passage.page, passage.start, passage.text, comment]),
      );
      return serialize(root, async () => {
        const existing = (await notes(root)).find((note) => note.id === id);
        if (existing) return existing;
        const heading = paper.title.replace(/[\r\n]/g, " ");
        await NodeFSP.appendFile(
          NodePath.join(root, "notes.md"),
          noteBlock(`${heading} · p. ${passage.page}`, { id, passage }, passage.text, comment),
          "utf8",
        );
        return storedNote(root, id);
      });
    },
    /** Replaces what the researcher wrote on a note. Its excerpt and its id stay as saved. */
    async update(root: string, id: string, revision: string, remarks: NoteRemarks) {
      return serialize(root, async () => {
        const { raw, blocks } = await noteBlocks(root);
        const block = blocks.find(({ note }) => note.id === id);
        if (!block) throw new Error(ResearchErrorText.noteGone);
        if (block.note.revision !== revision) throw new Error(ResearchErrorText.noteChanged);
        const { note } = block;
        const conditions = remarks.conditions?.trim();
        const body =
          "passage" in note
            ? excerptBody(
                {
                  id,
                  passage: note.passage,
                  ...(conditions ? { conditions } : {}),
                  ...(remarks.standing === "speculated" ? { standing: remarks.standing } : {}),
                  ...(remarks.checked ? { checked: true } : {}),
                  ...(note.agentConditions && !remarks.dropAgentConditions
                    ? { agentConditions: note.agentConditions }
                    : {}),
                  ...(note.origin ? { origin: note.origin } : {}),
                },
                remarks.comment,
              )
            : noteBody(
                {
                  id,
                  answer: note.answer,
                  evidence: note.evidence,
                  ...(note.origin ? { origin: note.origin } : {}),
                },
                note.answer.text,
                remarks.comment,
              );
        // Only the note's own block is replaced; text written around it by hand stays.
        await atomicWrite(
          NodePath.join(root, "notes.md"),
          raw.slice(0, block.start) + body + raw.slice(block.end),
        );
        return storedNote(root, id);
      });
    },
    /**
     * Keeps the conditions an agent read for an excerpt, beside what the researcher wrote. A
     * later call replaces the agent's earlier text; empty text removes it.
     */
    async annotate(root: string, id: string, added: NoteAgentConditions) {
      return serialize(root, async () => {
        const { raw, blocks } = await noteBlocks(root);
        const block = blocks.find(({ note }) => note.id === id);
        if (!block) throw new Error(ResearchErrorText.noteGone);
        const { note } = block;
        if (!("passage" in note)) throw new Error(ResearchErrorText.noteNotExcerpt);
        const { revision: _revision, comment, agentConditions: _earlier, ...kept } = note;
        const text = added.text.trim();
        await atomicWrite(
          NodePath.join(root, "notes.md"),
          raw.slice(0, block.start) +
            excerptBody(
              { ...kept, ...(text ? { agentConditions: { ...added, text } } : {}) },
              comment,
            ) +
            raw.slice(block.end),
        );
        return storedNote(root, id);
      });
    },
    /** Removes a note with the heading and the source list SciOn wrote for it. */
    async remove(root: string, id: string, revision: string) {
      return serialize(root, async () => {
        const { raw, blocks } = await noteBlocks(root);
        const block = blocks.find(({ note }) => note.id === id);
        if (!block) return;
        if (block.note.revision !== revision) throw new Error(ResearchErrorText.noteChanged);
        const heading = /(?:\r?\n)?### [^\n]*\r?\n$/.exec(raw.slice(0, block.start));
        const trailer =
          /^(?:\r?\n|$)(?:Paper passages cited next to it:\r?\n(?:- [^\n]*(?:\r?\n|$))*)?/.exec(
            raw.slice(block.end),
          );
        await atomicWrite(
          NodePath.join(root, "notes.md"),
          raw.slice(0, block.start - (heading?.[0].length ?? 0)) +
            raw.slice(block.end + (trailer?.[0].length ?? 0)),
        );
      });
    },
    /**
     * Saves a sentence an agent wrote. `cited` are the paper passages the answer linked beside it;
     * only those that still match their PDF are kept, so a link the agent made up is not evidence.
     */
    async saveAnswer(
      root: string,
      answer: AnswerExcerpt,
      cited: ReadonlyArray<PaperPassage>,
      comment: string,
    ) {
      if (!answer.text.trim() || answer.end <= answer.start)
        throw new Error(ResearchErrorText.answerSelectionEmpty);
      const evidence: Array<{ passage: PaperPassage; title: string }> = [];
      for (const { paperId, page, start, text } of cited) {
        if (
          evidence.some(
            ({ passage }) =>
              passage.paperId === paperId &&
              passage.page === page &&
              passage.start === start &&
              passage.text === text,
          )
        )
          continue;
        const title = await readPage(root, paperId, page, start, text).then(
          ({ paper }) => paper.title,
          () => null,
        );
        if (title !== null) evidence.push({ passage: { paperId, page, start, text }, title });
      }
      const id = digest(
        JSON.stringify([
          "answer",
          answer.threadId,
          answer.messageId,
          answer.start,
          answer.text,
          comment,
        ]),
      );
      return serialize(root, async () => {
        const existing = (await notes(root)).find((note) => note.id === id);
        if (existing) return existing;
        await NodeFSP.appendFile(
          NodePath.join(root, "notes.md"),
          answerBlock(
            { id, answer, evidence: evidence.map(({ passage }) => passage) },
            new Map(evidence.map(({ passage, title }) => [passage.paperId, title])),
            comment,
          ),
          "utf8",
        );
        return storedNote(root, id);
      });
    },
    /** A subject's notes; none when they cannot be read. */
    heldNotes: (root: string) => notes(root).catch(() => [] as ResearchNote[]),
    /**
     * Puts a note into another subject as a copy with the same id, an empty remark, its origin,
     * and the papers it quotes, so that folder reads alone. A copy already there is left as it
     * is, unless `replace` names its revision: it then takes this note's content and keeps its
     * own remark and origin.
     */
    async link(root: string, id: string, toRoot: string, subject: string, replace?: string) {
      const note = await storedNote(root, id);
      const quoted = "passage" in note ? [note.passage] : note.evidence;
      const wanted = new Set(quoted.map((passage) => passage.paperId));
      const papers = (await links(root)).filter((paper) => wanted.has(paper.id));
      return serialize(toRoot, async () => {
        const held = await links(toRoot);
        const missing = papers.filter((paper) => !held.some((known) => known.id === paper.id));
        if (missing.length > 0) {
          const directory = NodePath.join(toRoot, ".scion");
          await NodeFSP.mkdir(directory, { recursive: true });
          await atomicWrite(
            NodePath.join(directory, "papers.json"),
            JSON.stringify({ version: 1, papers: [...held, ...missing] }, null, 2) + "\n",
          );
        }
        const { raw, blocks } = await noteBlocks(toRoot);
        const copy = blocks.find((block) => block.note.id === id);
        if (copy && replace === undefined) return copy.note;
        if (copy) {
          if (copy.note.revision !== replace) throw new Error(ResearchErrorText.noteChanged);
          const kept = copy.note.origin ? { origin: copy.note.origin } : {};
          let body: string;
          if ("passage" in note) {
            const { revision: _revision, comment: _remark, origin: _from, ...excerpt } = note;
            body = excerptBody({ ...excerpt, ...kept }, copy.note.comment);
          } else
            body = noteBody(
              { id, answer: note.answer, evidence: note.evidence, ...kept },
              note.answer.text,
              copy.note.comment,
            );
          await atomicWrite(
            NodePath.join(toRoot, "notes.md"),
            raw.slice(0, copy.start) + body + raw.slice(copy.end),
          );
          return storedNote(toRoot, id);
        }
        const origin = { subject: subject.slice(0, 255), revision: note.revision };
        const titles = new Map(papers.map((paper) => [paper.id, paper.title]));
        let block: string;
        if ("passage" in note) {
          const { revision: _revision, comment: _remark, ...excerpt } = note;
          const title = titles.get(note.passage.paperId) ?? "Paper";
          block = `\n### ${title.replace(/[\r\n]/g, " ")} · p. ${note.passage.page}\n${excerptBody({ ...excerpt, origin }, "")}\n`;
        } else
          block = answerBlock(
            { id, answer: note.answer, evidence: note.evidence, origin },
            titles,
            "",
          );
        await NodeFSP.appendFile(NodePath.join(toRoot, "notes.md"), block, "utf8");
        return storedNote(toRoot, id);
      });
    },
  };
}
