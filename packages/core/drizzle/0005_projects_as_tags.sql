ALTER TABLE `tasks` ADD `projects` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `tasks` SET `projects` = json_array(`project`) WHERE `project` IS NOT NULL;
