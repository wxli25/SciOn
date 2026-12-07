import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  // AUTOINCREMENT: a deleted entry's number is never handed to a later one, so an agent
  // holding an old number cannot overwrite an unrelated entry.
  yield* sql`CREATE TABLE research_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projection_projects(project_id) ON DELETE CASCADE,
    text TEXT NOT NULL
  )`;
  yield* sql`CREATE INDEX research_memory_by_project ON research_memory (project_id, id)`;
});
