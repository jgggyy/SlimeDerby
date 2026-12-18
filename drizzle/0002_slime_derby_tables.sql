DROP TABLE IF EXISTS entry_details;
--> statement-breakpoint
DROP TABLE IF EXISTS entries;
--> statement-breakpoint
CREATE TABLE slimes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  c INTEGER NOT NULL,
  m INTEGER NOT NULL,
  y INTEGER NOT NULL,
  intel INTEGER NOT NULL,
  generation INTEGER NOT NULL DEFAULT 1,
  parent_a_id INTEGER,
  parent_b_id INTEGER,
  parent_a_cmy TEXT,
  parent_b_cmy TEXT,
  glass_foot INTEGER NOT NULL DEFAULT 0,
  races INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  best_time_ms INTEGER,
  created_at INTEGER NOT NULL
);
--> statement-breakpoint
CREATE TABLE game_state (
  id INTEGER PRIMARY KEY,
  gold INTEGER NOT NULL DEFAULT 0,
  mode TEXT NOT NULL DEFAULT 'test',
  total_races INTEGER NOT NULL DEFAULT 0,
  total_breeds INTEGER NOT NULL DEFAULT 0,
  seeded INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
CREATE TABLE race_results (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  slime_id INTEGER NOT NULL,
  slime_name TEXT NOT NULL,
  rank INTEGER NOT NULL,
  prize INTEGER NOT NULL,
  time_ms INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
