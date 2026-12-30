import { mkdirSync } from "node:fs";
import { Readable } from "node:stream";
import { createParty, partyRoom } from "./party.ts";

export function sqlitePartyDatabase(database) {
  return {
    prepare(sql) {
      const query = database.prepare(sql);
      const statement = (params) => ({
        bind: (...values) => statement(values),
        async first() {
          return query.get(...params) ?? null;
        },
        async run() {
          return { meta: { changes: Number(query.run(...params).changes) } };
        },
      });
      return statement([]);
    },
  };
}

export function localParty() {
  function configure(server) {
    let database;
    let binding;
    server.httpServer?.once("close", () => database?.close());
    server.middlewares.use(async (req, res, next) => {
      const path = /^\/api\/party(?:\/([^/?]+))?\/?(?:\?|$)/.exec(
        req.url ?? "",
      );
      if (!path) return next();
      try {
        if (!binding) {
          const { DatabaseSync } = await import("node:sqlite");
          if (!binding) {
            mkdirSync(".runtime", { recursive: true });
            database = new DatabaseSync(".runtime/party.sqlite");
            binding = sqlitePartyDatabase(database);
          }
        }
        const headers = new Headers();
        for (const [name, value] of Object.entries(req.headers)) {
          for (const part of Array.isArray(value) ? value : [value])
            if (part !== undefined) headers.append(name, part);
        }
        const request = new Request(
          new URL(req.url, `http://${req.headers.host}`),
          {
            method: req.method,
            headers,
            ...(req.method !== "GET" && req.method !== "HEAD"
              ? { body: Readable.toWeb(req), duplex: "half" }
              : {}),
          },
        );
        const env = { BRACKETS: binding };
        const response = await (path[1]
          ? partyRoom(request, env, path[1])
          : createParty(request, env));
        res.writeHead(response.status, Object.fromEntries(response.headers));
        res.end(Buffer.from(await response.arrayBuffer()));
      } catch (cause) {
        server.config.logger.error(
          cause instanceof Error ? cause.message : "Local party voting failed.",
        );
        res.writeHead(503, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error:
              "Party voting could not load. Restart MusicBracket and try again.",
          }),
        );
      }
    });
  }
  return {
    name: "musicbracket-local-party",
    configureServer: configure,
    configurePreviewServer: configure,
  };
}
