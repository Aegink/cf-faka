import { Hono } from "hono";
import { ensureSchema } from "./db";
import type { AppEnv, Platform } from "./platform";
import { admin } from "./routes/admin";
import { shop } from "./routes/shop";
import { supplyApi } from "./routes/supply-api";

export function createApp(getPlatform: (c: any) => Platform, schemaKey: (c: any) => object) {
  const app = new Hono<AppEnv>();

  app.use("*", async (c, next) => {
    const platform = getPlatform(c);
    await ensureSchema(platform.db, schemaKey(c));
    c.set("platform", platform);
    await next();
  });

  app.onError((err, c) => {
    console.error(err);
    return c.json({ error: err.message || "服务器错误" }, 500);
  });

  app.route("/api/admin", admin);
  app.route("/api/supply/v1", supplyApi);
  app.route("/api", shop);
  app.all("/api/*", (c) => c.json({ error: "Not Found" }, 404));

  app.get("/uploads/*", async (c) => {
    const key = decodeURIComponent(c.req.path.replace(/^\/uploads\//, ""));
    if (!key || key.includes("..")) return c.notFound();
    const obj = await c.get("platform").storage.get(key);
    if (!obj) return c.notFound();
    return new Response(obj.body as BodyInit, {
      headers: { "content-type": obj.contentType, "cache-control": "public, max-age=31536000, immutable" },
    });
  });

  return app;
}
