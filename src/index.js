import "dotenv/config";
import fs from "node:fs";
import { URL } from "node:url";

const ORG_ID = process.env.SAL_ORG_ID;
const API_KEY = process.env.SAL_API_KEY;
const BASE_URL = process.env.SAL_BASE_URL || "https://app.salsify.com";
const PAGE_SIZE = Number(process.env.SAL_PAGE_SIZE || "200");
const OUTPUT = process.env.SAL_OUTPUT || "products.jsonl";
const FORMAT = (process.env.SAL_FORMAT || "jsonl").toLowerCase(); // jsonl | json
const MAX_PAGES = Number(process.env.SAL_MAX_PAGES || "0"); // 0 = unlimited
const FILTER = (process.env.SAL_FILTER || "").trim();

if (!ORG_ID || !API_KEY) {
  console.error("Missing SAL_ORG_ID or SAL_API_KEY in environment.");
  process.exit(1);
}

function parseLinkHeader(linkHeader) {
  if (!linkHeader) return null;
  const parts = linkHeader.split(",").map((p) => p.trim());
  for (const part of parts) {
    const m = part.match(/^<([^>]+)>\s*;\s*rel="([^"]+)"/);
    if (m && m[2] === "next") return m[1];
  }
  return null;
}

async function fetchJson(url) {
  const res = await fetch(url, { method: "GET", headers: { Accept: "application/json" } });

  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`HTTP ${res.status} ${res.statusText}\n${text.slice(0, 1000)}`);
  }

  const link = res.headers.get("link");
  const nextFromLink = parseLinkHeader(link);

  const data = await res.json();
  return { data, nextFromLink };
}

function guessItems(payload) {
  if (Array.isArray(payload)) return payload;
  if (payload && Array.isArray(payload.items)) return payload.items;
  if (payload && Array.isArray(payload.data)) return payload.data;
  if (payload && Array.isArray(payload.products)) return payload.products;
  return null;
}

function guessNextUrl(payload) {
  if (payload?.next && typeof payload.next === "string") return payload.next;
  if (payload?.links?.next && typeof payload.links.next === "string") return payload.links.next;
  if (payload?.meta?.next_page && typeof payload.meta.next_page === "string") return payload.meta.next_page;
  if (payload?.meta?.next && typeof payload.meta.next === "string") return payload.meta.next;
  return null;
}

async function main() {
  const outStream = FORMAT === "jsonl" ? fs.createWriteStream(OUTPUT, { flags: "w" }) : null;
  const all = FORMAT === "json" ? [] : null;

  let page = 1;
  let pagesFetched = 0;

  const start = new URL(`${BASE_URL}/api/v1/orgs/${encodeURIComponent(ORG_ID)}/products`);
  start.searchParams.set("access_token", API_KEY);
  start.searchParams.set("per_page", String(PAGE_SIZE));
  start.searchParams.set("page", String(page));
  if (FILTER) start.searchParams.set("filter", FILTER);

  let nextUrl = start.toString();

  while (nextUrl) {
    if (MAX_PAGES > 0 && pagesFetched >= MAX_PAGES) {
      console.warn(`Reached SAL_MAX_PAGES=${MAX_PAGES}. Stopping.`);
      break;
    }

    pagesFetched += 1;
    console.log(`Fetching page ${page} -> ${nextUrl}`);

    const { data: payload, nextFromLink } = await fetchJson(nextUrl);

    const items = guessItems(payload);
    if (!items) {
      console.warn("Unknown response shape; writing raw payload and exiting.");
      if (FORMAT === "jsonl") {
        outStream.write(JSON.stringify(payload) + "\n");
        outStream.end();
      } else {
        fs.writeFileSync(OUTPUT, JSON.stringify(payload, null, 2));
      }
      return;
    }

    if (FORMAT === "jsonl") {
      for (const obj of items) outStream.write(JSON.stringify(obj) + "\n");
    } else {
      all.push(...items);
    }

    nextUrl = nextFromLink || guessNextUrl(payload) || null;

    if (!nextUrl && items.length === PAGE_SIZE) {
      page += 1;
      const u = new URL(start.toString());
      u.searchParams.set("page", String(page));
      nextUrl = u.toString();
    } else {
      page += 1;
    }

    if (items.length === 0) break;
  }

  if (FORMAT === "jsonl") {
    outStream.end();
    console.log(`Done. Wrote JSONL to ${OUTPUT}`);
  } else {
    fs.writeFileSync(OUTPUT, JSON.stringify(all, null, 2));
    console.log(`Done. Wrote ${all.length} products to ${OUTPUT}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
