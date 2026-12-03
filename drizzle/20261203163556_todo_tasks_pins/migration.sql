CREATE TABLE `task` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`jobId` text,
	`assigneeId` text NOT NULL,
	`createdById` text NOT NULL,
	`dueDate` text,
	`doneAt` integer,
	`doneById` text,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_task_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`) ON DELETE CASCADE
);
--> statement-breakpoint
CREATE TABLE `todo_pin` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`kind` text NOT NULL,
	`refId` text NOT NULL,
	`position` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `task_assignee_done_idx` ON `task` (`assigneeId`,`doneAt`);--> statement-breakpoint
CREATE INDEX `task_jobId_idx` ON `task` (`jobId`);--> statement-breakpoint
CREATE UNIQUE INDEX `todo_pin_user_kind_ref_uq` ON `todo_pin` (`userId`,`kind`,`refId`);