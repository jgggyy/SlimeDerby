ALTER TABLE slimes ADD COLUMN breed_energy integer NOT NULL DEFAULT 3;
--> statement-breakpoint
CREATE TABLE market_listings (
  id integer PRIMARY KEY AUTOINCREMENT,
  name text NOT NULL,
  c integer NOT NULL,
  m integer NOT NULL,
  y integer NOT NULL,
  intel integer NOT NULL,
  kind text NOT NULL,
  price integer NOT NULL,
  created_at integer NOT NULL
);
