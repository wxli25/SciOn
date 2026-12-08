// @effect-diagnostics nodeBuiltinImport:off - This test verifies subject files on disk.
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { ProjectId, ThreadId } from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import * as ServerConfig from "../config.ts";
import { runMigrations } from "../persistence/Migrations.ts";
import { subjectMemory } from "./MemoryService.ts";
import { readSubjectDescription, writeSubjectDescription } from "./PaperLibrary.ts";
import * as SubjectContext from "./SubjectContext.ts";

const paperId = "a".repeat(64);

it("keeps every context entry inside the size an agent receives whole", () => {
  const entries = SubjectContext.subjectContext({
    title: "视觉语言模型的指代消解",
    root: "D:\\Research\\指代消解",
    // Longer than one entry: the agent is told where the rest is.
    description: "比较".repeat(3000),
    materials: {
      papers: Array.from({ length: 200 }, (_, index) => ({
        id: paperId,
        title: `第 ${index} 篇：关于跨模态注意力的长标题论文.pdf`,
        pages: 12,
        available: index !== 0,
      })),
      notes: [],
    },
    // The largest entry a user can save, repeated: three-byte characters at the length limit.
    memory: Array.from({ length: 4 }, (_, index) => ({ id: index + 1, text: "术".repeat(1000) })),
  });
  assert.deepEqual(
    entries.map((entry) => entry.key),
    [
      "scion_1_subject",
      "scion_2_materials",
      "scion_3_memory_01",
      "scion_3_memory_02",
      "scion_3_memory_03",
      "scion_3_memory_04",
    ],
  );
  for (const entry of entries) assert.isAtMost(Buffer.byteLength(entry.text), 3_600, entry.key);
  const [subject, materials, memory] = entries.map((entry) => entry.text);
  assert.include(subject, "Subject: 视觉语言模型的指代消解");
  assert.include(subject, "(The description continues in subject.md.)");
  // How to compare papers and draw the result stays in front of the description, however long.
  assert.include(subject, "research_save_comparison");
  assert.include(subject, "html_render");
  assert.include(subject, "](<its full path>)");
  // So does how to treat a passage picked on a web page.
  assert.include(subject, "give the page's url as its source");
  assert.notInclude(subject, "\uFFFD");
  assert.include(materials, "Papers: 200. Saved notes: 0.");
  assert.include(
    materials,
    "- 第 0 篇：关于跨模态注意力的长标题论文.pdf (12 pages, original file missing)",
  );
  const listed = materials!.split("\n").filter((line) => line.startsWith("- ")).length;
  assert.include(materials, `(${200 - listed} more papers.)`);
  assert.include(memory, "4 entries in 4 part(s)");
  assert.include(entries[5]!.text, "part 4 of 4");
});

it("tells the agent when a subject has no memory or no readable materials", () => {
  const entries = SubjectContext.subjectContext({
    title: "Drift",
    root: "/subjects/drift",
    description: "",
    materials: undefined,
    memory: [],
  });
  assert.deepEqual(
    entries.map((entry) => entry.key),
    ["scion_1_subject", "scion_3_memory_01"],
  );
  assert.include(entries[0]!.text, "(empty)");
  assert.include(entries[1]!.text, "no entries");
});

const database = NodeSqliteClient.layer({ filename: ":memory:" });

it.effect("stores a subject's memory and hands its background to the subject's threads", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    const sql = yield* SqlClient.SqlClient;
    const root = yield* Effect.promise(() =>
      NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "scion-subject-")),
    );
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => NodeFSP.rm(root, { recursive: true, force: true })),
    );
    const projectId = ProjectId.make("subject-a");
    for (const id of [projectId, ProjectId.make("subject-b")])
      yield* sql`
        INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES (${id}, ${"Title of " + id}, ${root}, '[]', '2026-01-01', '2026-01-01')
      `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES ('thread-a', ${projectId}, 'Main', 'codex', 'full-access', 'default', '2026-01-01', '2026-01-01', '{}')
    `;
    const memory = subjectMemory(sql);

    const [term] = yield* memory.save({ projectId, text: "  grounding 译作“指代定位”  " });
    assert.deepEqual(term, { id: 1, text: "grounding 译作“指代定位”" });
    yield* memory.save({ projectId: ProjectId.make("subject-b"), text: "Another subject." });
    assert.deepEqual(yield* memory.save({ projectId, id: 1, text: "grounding 译作“定位”" }), [
      { id: 1, text: "grounding 译作“定位”" },
    ]);
    // An entry of another subject is out of reach, also for deletion.
    for (const text of ["Overwrite.", ""]) {
      const refused = yield* Effect.flip(memory.save({ projectId, id: 2, text }));
      assert.equal(refused.message, "This memory entry no longer exists.");
    }
    assert.equal(
      (yield* Effect.flip(memory.save({ projectId, text: "   " }))).message,
      "Write the entry before saving.",
    );

    // Four of the largest entries fill the memory; the fifth is refused instead of being cut.
    for (let index = 0; index < 4; index += 1)
      yield* memory.save({ projectId, text: "术".repeat(1000) });
    const full = yield* Effect.flip(memory.save({ projectId, text: "术".repeat(1000) }));
    assert.equal(full.message, "Long-term memory is full. Shorten or delete an entry first.");
    assert.lengthOf(yield* memory.list(projectId), 5);
    // Deleting makes room, and a deleted number is not reused.
    assert.lengthOf(yield* memory.save({ projectId, id: 6, text: "" }), 4);
    assert.lengthOf(yield* memory.save({ projectId, id: 5, text: "" }), 3);
    const after = yield* memory.save({ projectId, text: "Prefers tables over prose." });
    assert.deepEqual(after.at(-1), { id: 7, text: "Prefers tables over prose." });

    yield* Effect.promise(() => NodeFSP.writeFile(NodePath.join(root, "subject.md"), "# Drift\n"));
    assert.equal(
      yield* Effect.promise(() =>
        writeSubjectDescription(root, "# Drift\n\nCompare baselines.\n", "# Drift"),
      ),
      "# Drift\n\nCompare baselines.",
    );
    // The file changed after the panel loaded it: the stale save is refused, the file is kept.
    const stale = yield* Effect.promise(() =>
      writeSubjectDescription(root, "Mine.", "# Drift").then(
        () => "",
        (error: Error) => error.message,
      ),
    );
    assert.include(stale, "has changed since it was opened");
    assert.equal(
      yield* Effect.promise(() => readSubjectDescription(root)),
      "# Drift\n\nCompare baselines.",
    );

    const context = yield* SubjectContext.SubjectContext;
    const entries = yield* context.forThread(ThreadId.make("thread-a"));
    assert.deepEqual(
      entries.map((entry) => entry.key),
      ["scion_1_subject", "scion_2_materials", "scion_3_memory_01", "scion_3_memory_02"],
    );
    assert.include(entries[0]!.text, "Subject: Title of subject-a");
    assert.include(entries[0]!.text, "Compare baselines.");
    assert.include(entries[1]!.text, "Papers: 0. Saved notes: 0.");
    assert.include(entries[2]!.text, "#1 grounding 译作“定位”");
    assert.include(entries.at(-1)!.text, "#7 Prefers tables over prose.");
    assert.notInclude(entries.map((entry) => entry.text).join("\n"), "Another subject.");
    assert.deepEqual(yield* context.forThread(ThreadId.make("thread-unknown")), []);
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Layer.merge(
        database,
        SubjectContext.layer.pipe(
          Layer.provide(database),
          Layer.provide(
            Layer.succeed(ServerConfig.ServerConfig, {
              stateDir: NodePath.join(NodeOS.tmpdir(), "scion-subject-state"),
            } as ServerConfig.ServerConfig["Service"]),
          ),
        ),
      ),
    ),
  ),
);
