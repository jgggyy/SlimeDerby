ALTER TABLE slimes ADD COLUMN style TEXT NOT NULL DEFAULT 'closer';
--> statement-breakpoint
ALTER TABLE market_listings ADD COLUMN style TEXT NOT NULL DEFAULT 'closer';
--> statement-breakpoint
ALTER TABLE game_state ADD COLUMN market_refresh_cost INTEGER NOT NULL DEFAULT 100;
--> statement-breakpoint
UPDATE slimes SET style = CASE
  WHEN c >= 85 AND m >= 85 AND y >= 85 THEN 'front'
  WHEN c < 25 AND m < 25 AND y < 25 THEN 'closer'
  WHEN intel >= 60 THEN 'closer'
  ELSE 'front'
END;
--> statement-breakpoint
UPDATE market_listings SET style = CASE WHEN intel >= 55 THEN 'closer' ELSE 'front' END;
