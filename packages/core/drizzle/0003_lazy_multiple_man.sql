CREATE TABLE `week_plan` (
	`task_id` text PRIMARY KEY NOT NULL,
	`week` text NOT NULL,
	`added_at` text DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')) NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE cascade ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `week_plan_week_idx` ON `week_plan` (`week`);