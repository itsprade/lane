ALTER TABLE `sessions` ADD `cwd` text;--> statement-breakpoint
ALTER TABLE `sessions` ADD `kind` text DEFAULT 'handoff' NOT NULL;