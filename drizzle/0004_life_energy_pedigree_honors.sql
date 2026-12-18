ALTER TABLE slimes ADD COLUMN sex TEXT NOT NULL DEFAULT 'F';
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN energy INTEGER NOT NULL DEFAULT 100;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN father_id INTEGER;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN mother_id INTEGER;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN pedigree TEXT;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN g1_satsuki INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN g1_derby INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN g1_kiku INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN triple_crown INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN crown_stage INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN g1_wins INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN losses INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN undefeated INTEGER NOT NULL DEFAULT 1;
--> statement-breakpoint
ALTER TABLE slimes ADD COLUMN pending_race TEXT;
--> statement-breakpoint
ALTER TABLE market_listings ADD COLUMN sex TEXT NOT NULL DEFAULT 'F';
--> statement-breakpoint
ALTER TABLE race_results ADD COLUMN race_type TEXT NOT NULL DEFAULT 'local';
--> statement-breakpoint
ALTER TABLE race_results ADD COLUMN race_name TEXT NOT NULL DEFAULT '地方賽事';
--> statement-breakpoint
UPDATE slimes SET sex = CASE WHEN id % 2 = 0 THEN 'M' ELSE 'F' END;
--> statement-breakpoint
UPDATE slimes SET sex = 'M' WHERE name IN ('青青', '蛋黃') AND generation = 1;
--> statement-breakpoint
UPDATE slimes SET sex = 'F' WHERE name IN ('桃桃', '雪球') AND generation = 1;
--> statement-breakpoint
UPDATE market_listings SET sex = CASE WHEN id % 2 = 0 THEN 'M' ELSE 'F' END;
--> statement-breakpoint
UPDATE slimes SET father_id = parent_a_id, mother_id = parent_b_id;
--> statement-breakpoint
UPDATE slimes SET losses = MAX(0, races - wins), undefeated = CASE WHEN races > wins THEN 0 ELSE 1 END;
