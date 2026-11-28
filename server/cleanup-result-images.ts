export interface ExpiredImageDatabase {
  prepare(sql: string): {
    bind(...values: (string | number)[]): {
      all<T>(): Promise<{ results: T[] }>;
      run(): Promise<unknown>;
    };
  };
}

/** Called by a scheduled Worker with the same D1 and R2 bindings. */
export async function cleanupResultImages(env: {
  BRACKETS: ExpiredImageDatabase;
  RESULT_IMAGES: { delete(key: string): Promise<void> };
}) {
  const { results } = await env.BRACKETS.prepare(
    "SELECT id FROM shared_brackets WHERE id LIKE 'image:%' AND length(id) = 38 AND created_at <= ? LIMIT 100",
  )
    .bind(Date.now() - 30 * 86400000)
    .all<{ id: string }>();
  for (const { id } of results) {
    await env.RESULT_IMAGES.delete(id);
    await env.BRACKETS.prepare(
      "DELETE FROM shared_brackets WHERE id >= ? AND id < ?",
    )
      .bind(id, id + ";")
      .run();
  }
  return results.length;
}

export default {
  async scheduled(
    _event: unknown,
    env: Parameters<typeof cleanupResultImages>[0],
  ) {
    const deleted = await cleanupResultImages(env);
    console.log(
      JSON.stringify({ event: "expired_result_images_deleted", deleted }),
    );
  },
};
