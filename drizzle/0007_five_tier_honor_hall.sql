ALTER TABLE slimes ADD COLUMN triple_crown_count INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN sprint_king INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN miler_king INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN marathon_king INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN g1_streak_type TEXT;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN g1_streak_count INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN triple_progress TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE game_state ADD COLUMN honor_hall_v2 INTEGER NOT NULL DEFAULT 0;
