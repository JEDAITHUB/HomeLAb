-- Full-text index over memories, kept in sync by triggers.
CREATE VIRTUAL TABLE "memory_fts" USING fts5(id UNINDEXED, content, tags, tokenize = 'porter unicode61');

CREATE TRIGGER "memory_fts_insert" AFTER INSERT ON "Memory" BEGIN
  INSERT INTO "memory_fts" (id, content, tags) VALUES (new.id, new.content, new.tags);
END;

CREATE TRIGGER "memory_fts_delete" AFTER DELETE ON "Memory" BEGIN
  DELETE FROM "memory_fts" WHERE id = old.id;
END;

CREATE TRIGGER "memory_fts_update" AFTER UPDATE ON "Memory" BEGIN
  DELETE FROM "memory_fts" WHERE id = old.id;
  INSERT INTO "memory_fts" (id, content, tags) VALUES (new.id, new.content, new.tags);
END;
