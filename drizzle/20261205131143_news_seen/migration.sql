CREATE TABLE `news_seen` (
	`userId` text PRIMARY KEY,
	`lastSeen` integer NOT NULL,
	`seenAt` integer NOT NULL
);
