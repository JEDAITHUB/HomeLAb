import path from "node:path";
import fs from "node:fs";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";

export const DATA_DIR = path.resolve(/* turbopackIgnore: true */ process.env.DATA_DIR || "./data");

const g = globalThis as unknown as { __homelabDb?: PrismaClient };

function create() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const url = process.env.DATABASE_URL || `file:${path.join(DATA_DIR, "homelab.db")}`;
  return new PrismaClient({ adapter: new PrismaBetterSqlite3({ url }) });
}

export const db = (g.__homelabDb ??= create());
