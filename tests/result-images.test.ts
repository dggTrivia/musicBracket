import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readFileSync } from "node:fs";
import { createResultImage, loadResultImage } from "../server/result-images.ts";

test("result PNG links round trip, deduplicate and reject invalid data", async () => {
  const db = new DatabaseSync(":memory:");
  db.exec(readFileSync("migrations/0002_shared_brackets.sql", "utf8"));
  function prepare(sql: string, values: (string | number)[] = []) {
    return {
      bind: (...args: (string | number)[]) => prepare(sql, args),
      first: async <T>() =>
        (db.prepare(sql).get(...values) ?? null) as T | null,
      all: async <T>() => ({ results: db.prepare(sql).all(...values) as T[] }),
      run: () => db.prepare(sql).run(...values),
    };
  }
  const env = {
    BRACKETS: {
      prepare,
      batch: async (commands: ReturnType<typeof prepare>[]) => {
        db.exec("BEGIN");
        try {
          commands.forEach((command) => command.run());
          db.exec("COMMIT");
        } catch (error) {
          db.exec("ROLLBACK");
          throw error;
        }
      },
    },
  };
  const origin = "https://musicbracket.pages.dev";
  const bytes = new Uint8Array(460_000);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  for (let i = 8; i < bytes.length; i++) bytes[i] = i % 251;
  const upload = (body: Uint8Array) =>
    createResultImage(
      new Request(origin + "/api/result-images", {
        method: "POST",
        headers: { origin, "Content-Type": "image/png" },
        body,
      }),
      env,
    );
  const created = await upload(bytes);
  assert.equal(created.status, 201);
  const { id } = await created.json();
  assert.match(id, /^[a-f0-9]{32}$/);
  const repeated = await upload(bytes);
  assert.deepEqual(await repeated.json(), { id });
  assert.equal(repeated.status, 200);
  const link = origin + "/api/result-images/" + id;
  const image = await loadResultImage(new Request(link), env, id);
  assert.equal(image.status, 200);
  assert.equal(image.headers.get("content-type"), "image/png");
  assert.deepEqual(new Uint8Array(await image.arrayBuffer()), bytes);
  assert.equal(
    (await loadResultImage(new Request(link), env, "0".repeat(32))).status,
    404,
  );
  assert.equal((await upload(new Uint8Array([1, 2, 3]))).status, 400);
  db.prepare("UPDATE shared_brackets SET created_at = 1 WHERE id = ?").run(
    "image:" + id,
  );
  assert.equal((await loadResultImage(new Request(link), env, id)).status, 410);
  assert.equal(
    db.prepare("SELECT COUNT(*) as n FROM shared_brackets").get()!.n,
    0,
  );
  const objects = new Map<string, Uint8Array>();
  let failNextPut = true;
  const r2 = {
    ...env,
    RESULT_IMAGES: {
      async put(key: string, data: Uint8Array) {
        if (failNextPut) {
          failNextPut = false;
          throw Error("Temporary upload failure");
        }
        objects.set(key, data);
      },
      async get(key: string) {
        const data = objects.get(key);
        return data ? { body: new Blob([data]).stream() } : null;
      },
      async delete(key: string) {
        objects.delete(key);
      },
    },
  };
  const request = () =>
    new Request(origin + "/api/result-images", {
      method: "POST",
      headers: { origin, "Content-Type": "image/png" },
      body: bytes,
    });
  assert.equal((await createResultImage(request(), r2)).status, 503);
  assert.equal((await createResultImage(request(), r2)).status, 200);
  assert.equal(
    db.prepare("SELECT COUNT(*) as n FROM shared_brackets").get()!.n,
    1,
  );
  const remote = await loadResultImage(new Request(link), r2, id);
  assert.deepEqual(new Uint8Array(await remote.arrayBuffer()), bytes);
  db.close();
});
