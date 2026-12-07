import {
  MessageId,
  ProjectId,
  ProviderDriverKind,
  ThreadId,
  type ProviderInstanceId,
} from "@t3tools/contracts";
import { assert, it } from "@effect/vitest";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import { runMigrations } from "../persistence/Migrations.ts";
import { answerSource } from "./AnswerSource.ts";

const instances: Record<string, Pick<ProviderInstance, "driverKind" | "displayName">> = {
  codex: { driverKind: ProviderDriverKind.make("codex"), displayName: undefined },
  "lab-claude": { driverKind: ProviderDriverKind.make("claudeAgent"), displayName: "Lab Claude" },
};

it.effect("names the agent and model that wrote an answer of the subject", () =>
  Effect.gen(function* () {
    yield* runMigrations();
    const sql = yield* SqlClient.SqlClient;
    const subject = ProjectId.make("subject-a");
    const thread = ThreadId.make("thread-a");
    for (const id of [subject, ProjectId.make("subject-b")])
      yield* sql`
        INSERT INTO projection_projects (project_id, title, workspace_root, scripts_json, created_at, updated_at)
        VALUES (${id}, ${id}, ${"/subjects/" + id}, '[]', '2026-01-01', '2026-01-01')
      `;
    yield* sql`
      INSERT INTO orchestration_v2_projection_threads (
        thread_id, project_id, title, default_provider, runtime_mode, interaction_mode,
        created_at, updated_at, payload_json
      ) VALUES (${thread}, ${subject}, 'Main', 'codex', 'full-access', 'default', '2026-01-01', '2026-01-01', '{}')
    `;
    const run = (ordinal: number, instance: string, model: string) => sql`
      INSERT INTO orchestration_v2_projection_runs (
        run_id, thread_id, ordinal, provider, provider_instance_id, status, requested_at, payload_json
      ) VALUES (
        ${"run-" + ordinal}, ${thread}, ${ordinal}, ${instance}, ${instance}, 'completed', '2026-01-01',
        ${JSON.stringify({ modelSelection: { instanceId: instance, model } })}
      )
    `;
    yield* run(1, "codex", "gpt-6-astra");
    yield* run(2, "lab-claude", "claude-opus-5-5");
    yield* run(3, "removedAgent", "m-1");
    const message = (id: string, role: string, runId: string | null) => sql`
      INSERT INTO orchestration_v2_projection_messages (
        message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json
      ) VALUES (${id}, ${thread}, ${runId}, ${role}, 0, '2026-01-01', '2026-01-01', '{}')
    `;
    yield* message("question", "user", "run-1");
    yield* message("by-codex", "assistant", "run-1");
    yield* message("by-renamed", "assistant", "run-2");
    yield* message("by-removed", "assistant", "run-3");
    yield* message("without-run", "assistant", null);

    const source = answerSource(sql, {
      getInstance: (id: ProviderInstanceId) =>
        Effect.succeed(instances[id] as ProviderInstance | undefined),
    });
    const written = (id: string, project = subject, from = thread) =>
      source(project, from, MessageId.make(id));
    assert.deepEqual(yield* written("by-codex"), { agent: "Codex", model: "gpt-6-astra" });
    // The name the user gave the agent wins over the product's name.
    assert.deepEqual(yield* written("by-renamed"), {
      agent: "Lab Claude",
      model: "claude-opus-5-5",
    });
    // An agent removed from the settings keeps its id, so the note still says who wrote it.
    assert.deepEqual(yield* written("by-removed"), { agent: "removedAgent", model: "m-1" });
    assert.deepEqual(yield* written("without-run"), { agent: "", model: "" });
    // The user's own message, another subject, another thread and an unknown message are refused.
    for (const refused of [
      written("question"),
      written("by-codex", ProjectId.make("subject-b")),
      written("by-codex", subject, ThreadId.make("thread-b")),
      written("missing"),
    ])
      assert.equal(
        (yield* Effect.flip(refused)).message,
        "This answer is no longer in the subject's conversation.",
      );
  }).pipe(Effect.provide(NodeSqliteClient.layer({ filename: ":memory:" }))),
);
