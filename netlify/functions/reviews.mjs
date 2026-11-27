// Отзывы Phyto Kids — хранятся во встроенном хранилище Netlify (Netlify Blobs).
import { getStore } from "@netlify/blobs";
import crypto from "node:crypto";

const PRODUCTS = ["Immunité Boost", "Croissance Plus", "Easy Digest", "Relaxation", "Sommeil Paisible",
                  "Phyto Kids (Umumiy)", "Phyto Kids (Общий)"];
const MAX_SHOW = 100;   // сколько последних отзывов показывать
const MAX_KEEP = 1000;  // сколько хранить максимум
const MIN_DELAY = 30;   // секунд между отзывами с одного адреса

const json = (code, data) =>
  new Response(JSON.stringify(data), {
    status: code,
    headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
  });
const sha = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

export default async (req, context) => {
  const store = getStore({ name: "reviews", consistency: "strong" });
  const data = (await store.get("all", { type: "json" })) || { reviews: [], ips: {} };
  if (!data.ips) data.ips = {};

  if (req.method === "GET") {
    const list = data.reviews.slice(0, MAX_SHOW).map(({ id, name, product, rating, comment, created }) => ({
      id, name, product, rating, comment, created,       // ключ удаления наружу не отдаём
    }));
    return json(200, { reviews: list });
  }
  if (req.method !== "POST") return json(405, { error: "method" });

  let body;
  try { body = await req.json(); } catch { return json(400, { error: "bad request" }); }

  if (body.action === "add") {
    const name = String(body.name || "").trim();
    const comment = String(body.comment || "").trim();
    const product = PRODUCTS.includes(body.product) ? body.product : "Phyto Kids";
    const rating = parseInt(body.rating, 10);
    if (!name || !comment || name.length > 50 || comment.length > 1000 || !(rating >= 1 && rating <= 5)) {
      return json(400, { error: "invalid" });
    }
    const now = Math.floor(Date.now() / 1000);
    const ip = sha(context.ip || req.headers.get("x-nf-client-connection-ip") || "");
    if (data.ips[ip] && now - data.ips[ip] < MIN_DELAY) return json(429, { error: "too fast" });
    for (const k of Object.keys(data.ips)) if (now - data.ips[k] > 3600) delete data.ips[k];
    data.ips[ip] = now;

    const id = crypto.randomBytes(8).toString("hex");
    const key = crypto.randomBytes(16).toString("hex");   // секретный ключ удаления — только у автора
    const review = { id, name, product, rating, comment, created: now };
    data.reviews.unshift({ ...review, keyHash: sha(key) });
    data.reviews = data.reviews.slice(0, MAX_KEEP);
    await store.setJSON("all", data);
    return json(200, { review, deleteKey: key });
  }

  if (body.action === "delete") {
    const i = data.reviews.findIndex((r) => r.id === String(body.id || ""));
    if (i === -1) return json(404, { error: "not found" });
    const given = Buffer.from(sha(body.key || ""));
    const stored = Buffer.from(data.reviews[i].keyHash);
    if (given.length !== stored.length || !crypto.timingSafeEqual(given, stored)) {
      return json(403, { error: "not yours" });
    }
    data.reviews.splice(i, 1);
    await store.setJSON("all", data);
    return json(200, { ok: true });
  }
  return json(400, { error: "unknown action" });
};

export const config = { path: "/api/reviews" };
