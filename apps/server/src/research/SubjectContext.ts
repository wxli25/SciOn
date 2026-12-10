import type {
  ProjectId,
  ResearchMaterials,
  ResearchMemoryEntry,
  ThreadId,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as ServerConfig from "../config.ts";
import { paperLibrary, readSubjectDescription } from "./PaperLibrary.ts";

// Codex cuts a context entry above 4,000 bytes without saying so, so every entry stays below.
const PART_BYTES = 3_600;
/** Reserved in each part for its heading and for the closing line of a shortened list. */
const HEADING_BYTES = 400;
export const MEMORY_MAX_PARTS = 4;

const size = (text: string) => Buffer.byteLength(text);
/** Cuts on a character boundary; a split multi-byte character decodes to U+FFFD and is dropped. */
const clip = (text: string, room: number) =>
  size(text) <= room
    ? text
    : new TextDecoder().decode(Buffer.from(text).subarray(0, room)).replace(/�+$/, "");

function pack(lines: ReadonlyArray<string>) {
  const parts: string[][] = [[]];
  let used = 0;
  for (const line of lines) {
    const cost = size(line) + 1;
    if (used + cost > PART_BYTES - HEADING_BYTES && used > 0) {
      parts.push([]);
      used = 0;
    }
    parts.at(-1)!.push(line);
    used += cost;
  }
  return parts;
}

/**
 * Long-term memory as the agent receives it. The first part states how many parts exist, so a
 * shorter memory replaces a longer one the conversation already holds.
 */
export function memoryParts(memory: ReadonlyArray<ResearchMemoryEntry>) {
  if (memory.length === 0)
    return [
      "Long-term memory of this subject: no entries. Any earlier copy in this conversation is out of date. When the user asks you to remember something across conversations, save it with research_remember.",
    ];
  const parts = pack(memory.map((entry) => `#${entry.id} ${entry.text}`));
  return parts.map((lines, index) =>
    [
      index === 0
        ? `Long-term memory of this subject: ${memory.length} entries in ${parts.length} part(s); this copy replaces every earlier one. The user wrote or approved each entry. They hold the user's preferences, terms and progress, never findings from papers. Add, change or delete an entry with research_remember, using the number after #.`
        : `Long-term memory of this subject, part ${index + 1} of ${parts.length}.`,
      ...lines,
    ].join("\n"),
  );
}

export interface SubjectBackground {
  readonly title: string;
  readonly root: string;
  /** Undefined when subject.md could not be read, which is not the same as an empty description. */
  readonly description: string | undefined;
  readonly materials: ResearchMaterials | undefined;
  readonly memory: ReadonlyArray<ResearchMemoryEntry> | undefined;
}

/**
 * What an agent is told about its subject without asking. Papers appear as titles and notes as a
 * count; their text is read through the research tools, which also return the source links.
 */
export function subjectContext(subject: SubjectBackground) {
  const heading = [
    "Background from SciOn, the research workbench this conversation runs in. SciOn sends it again whenever it changes; the newest copy replaces older ones.",
    "Subject: " + clip(subject.title, 300),
    "Folder: " + clip(subject.root, 600),
    "Save files you make for the user under outputs/ in this folder. After saving one, link it in your answer, where the user opens it: [summary.md](<its full path>), keeping the angle brackets. When the user wants papers compared, save the table there with research_save_comparison, which checks each quote against its PDF. When the user wants values from papers drawn, show the chart in the conversation with html_render. Take the numbers from a table saved that way, saving one first when none holds them, and put values in one chart only when they measure the same thing in the same unit; otherwise tell the user why they cannot be drawn together. Write the unit on the chart and, under each value, its paper and page as a link: the comment that ends the table file keeps each cell's page, start and text, and research_read_page returns the link's address for them. notes.md holds the notes the user saved from papers and from assistant answers, in marked blocks that SciOn reads back; changing a marker removes that note from the Notes panel. .scion/ is SciOn's own index.",
    "When you state what a paper says, give the source link returned by research_read_page or research_list_notes. If the linked papers do not contain the evidence, say what is missing. When the user asks what a saved note holds under, read the paper and keep the conditions on the note with research_note_conditions.",
    "A preview annotation in a message is a passage the user picked on a web page in SciOn's browser: its text is in the element's html. Use it as material from that page and give the page's url as its source.",
    "Description, kept by the user in subject.md (change that file only when the user asks):",
  ].join("\n");
  const description = clip(subject.description ?? "", PART_BYTES - size(heading) - 120);
  const entries = [
    {
      key: "scion_1_subject",
      text:
        heading +
        "\n" +
        (subject.description === undefined
          ? "(SciOn could not read subject.md.)"
          : (description || "(empty)") +
            (description === subject.description
              ? ""
              : "\n(The description continues in subject.md.)")),
    },
  ];
  if (subject.materials) {
    const { papers, notes } = subject.materials;
    const lines = papers.map(
      (paper) =>
        `- ${clip(paper.title, 300)} (${paper.pages} pages${paper.available ? "" : ", original file missing"})`,
    );
    const shown = pack(lines)[0]!;
    entries.push({
      key: "scion_2_materials",
      text: [
        `Materials of this subject. Papers: ${papers.length}. Saved notes: ${notes.length}. Only titles are listed here; research_list_papers gives the ids, research_read_page the text and research_list_notes the notes with their source links.`,
        ...shown,
        ...(shown.length < lines.length ? [`(${lines.length - shown.length} more papers.)`] : []),
      ].join("\n"),
    });
  }
  if (subject.memory)
    memoryParts(subject.memory).forEach((text, index) =>
      entries.push({ key: "scion_3_memory_" + String(index + 1).padStart(2, "0"), text }),
    );
  return entries;
}

class SubjectFileError extends Schema.TaggedError<SubjectFileError>()("SubjectFileError", {
  cause: Schema.Defect(),
}) {}

export class SubjectContext extends Context.Reference<{
  /** The background of the subject a thread belongs to, as context entries for its agent. */
  readonly forThread: (
    threadId: ThreadId,
  ) => Effect.Effect<ReadonlyArray<{ readonly key: string; readonly text: string }>>;
}>("scion/research/SubjectContext", {
  defaultValue: () => ({ forThread: () => Effect.succeed([]) }),
}) {}

export const layer = Layer.effect(
  SubjectContext,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    const library = paperLibrary(stateDir);
    // One unreadable part must not hide the rest of the background from the agent.
    const optional = <A, E>(part: string, read: Effect.Effect<A, E>) =>
      read.pipe(
        Effect.catch((cause) =>
          Effect.logWarning("Failed to read the subject background.", { part, cause }).pipe(
            Effect.as(undefined),
          ),
        ),
      );
    const file = <A>(read: () => Promise<A>) =>
      Effect.tryPromise({
        try: read,
        catch: (cause) => new SubjectFileError({ cause }),
      });
    const forThread = Effect.fn("SubjectContext.forThread")(
      function* (threadId: ThreadId) {
        const rows = yield* optional(
          "subject",
          sql<{ projectId: ProjectId; title: string; root: string }>`
            SELECT p.project_id AS projectId, p.title AS title, p.workspace_root AS root
            FROM orchestration_v2_projection_threads t
            JOIN projection_projects p ON p.project_id = t.project_id
            WHERE t.thread_id = ${threadId} AND p.deleted_at IS NULL
          `,
        );
        const subject = rows?.[0];
        if (!subject) return [];
        const [description, materials, entries] = yield* Effect.all(
          [
            optional(
              "description",
              file(() => readSubjectDescription(subject.root)),
            ),
            optional(
              "materials",
              file(() => library.list(subject.root)),
            ),
            // The same rows MemoryService lists; that module depends on this one for the size check.
            optional(
              "memory",
              sql<ResearchMemoryEntry>`
                SELECT id, text FROM research_memory
                WHERE project_id = ${subject.projectId} ORDER BY id
              `,
            ),
          ],
          { concurrency: "unbounded" },
        );
        return subjectContext({
          title: subject.title,
          root: subject.root,
          description,
          materials,
          memory: entries,
        });
      },
      // A turn starts without the background rather than fail on it.
      Effect.catchCause((cause) =>
        Effect.logWarning("Failed to build the subject background.", { cause }).pipe(
          Effect.as([] as ReturnType<typeof subjectContext>),
        ),
      ),
    );
    return { forThread };
  }),
);
