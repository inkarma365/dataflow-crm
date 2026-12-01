CREATE TABLE `assignment_rule` (
	`id` text PRIMARY KEY,
	`workspace` text NOT NULL,
	`deviceType` text,
	`category` text,
	`urgency` text,
	`userIds` text NOT NULL,
	`position` integer NOT NULL,
	`enabled` integer DEFAULT true NOT NULL
);
--> statement-breakpoint
CREATE TABLE `attachment` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`kind` text NOT NULL,
	`path` text NOT NULL,
	`mime` text NOT NULL,
	`size` integer NOT NULL,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_attachment_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `customer` (
	`id` text PRIMARY KEY,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`companyName` text,
	`taxCode` text,
	`phone` text,
	`email` text,
	`address` text,
	`privacyAcceptedAt` integer,
	`notes` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `device` (
	`id` text PRIMARY KEY,
	`type` text NOT NULL,
	`brand` text,
	`model` text,
	`capacity` text,
	`serial` text NOT NULL UNIQUE,
	`serialGenerated` integer DEFAULT false NOT NULL,
	`printedSerial` text,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `event` (
	`id` text PRIMARY KEY,
	`title` text NOT NULL,
	`kind` text NOT NULL,
	`startsAt` integer NOT NULL,
	`endsAt` integer,
	`allDay` integer DEFAULT false NOT NULL,
	`workspace` text,
	`jobId` text,
	`notes` text,
	`createdById` text NOT NULL,
	CONSTRAINT `fk_event_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `event_assignee` (
	`eventId` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `event_assignee_pk` PRIMARY KEY(`eventId`, `userId`),
	CONSTRAINT `fk_event_assignee_eventId_event_id_fk` FOREIGN KEY (`eventId`) REFERENCES `event`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job` (
	`id` text PRIMARY KEY,
	`code` text NOT NULL UNIQUE,
	`workspace` text NOT NULL,
	`customerId` text NOT NULL,
	`status` text NOT NULL,
	`urgency` text NOT NULL,
	`category` text,
	`symptoms` text NOT NULL,
	`description` text NOT NULL,
	`priorityData` text,
	`secretEnc` text,
	`destinationMedia` text,
	`accessories` text,
	`visualCondition` text,
	`intakeMode` text NOT NULL,
	`tracking` text,
	`linkedJobId` text,
	`publicToken` text NOT NULL UNIQUE,
	`signToken` text,
	`signTokenExpiresAt` integer,
	`signature` text,
	`quoteAmountCents` integer,
	`quoteDescription` text,
	`quoteVersion` integer DEFAULT 0 NOT NULL,
	`quoteSentAt` integer,
	`quoteResponse` text,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`statusChangedAt` integer NOT NULL,
	CONSTRAINT `fk_job_customerId_customer_id_fk` FOREIGN KEY (`customerId`) REFERENCES `customer`(`id`),
	CONSTRAINT `fk_job_linkedJobId_job_id_fk` FOREIGN KEY (`linkedJobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_assignee` (
	`jobId` text NOT NULL,
	`userId` text NOT NULL,
	CONSTRAINT `job_assignee_pk` PRIMARY KEY(`jobId`, `userId`),
	CONSTRAINT `fk_job_assignee_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `job_device` (
	`jobId` text NOT NULL,
	`deviceId` text NOT NULL,
	`position` integer,
	CONSTRAINT `job_device_pk` PRIMARY KEY(`jobId`, `deviceId`),
	CONSTRAINT `fk_job_device_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`),
	CONSTRAINT `fk_job_device_deviceId_device_id_fk` FOREIGN KEY (`deviceId`) REFERENCES `device`(`id`)
);
--> statement-breakpoint
CREATE TABLE `note` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`authorId` text NOT NULL,
	`body` text NOT NULL,
	`createdAt` integer NOT NULL,
	CONSTRAINT `fk_note_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `push_subscription` (
	`id` text PRIMARY KEY,
	`userId` text NOT NULL,
	`endpoint` text NOT NULL UNIQUE,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`createdAt` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `secret_reveal` (
	`jobId` text NOT NULL,
	`userId` text NOT NULL,
	`at` integer NOT NULL,
	CONSTRAINT `fk_secret_reveal_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE TABLE `sequence` (
	`name` text PRIMARY KEY,
	`value` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `setting` (
	`key` text PRIMARY KEY,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `status_event` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`from` text,
	`to` text NOT NULL,
	`byUserId` text,
	`byCustomer` integer DEFAULT false NOT NULL,
	`at` integer NOT NULL,
	`emailStatus` text NOT NULL,
	`whatsappClickedAt` integer,
	CONSTRAINT `fk_status_event_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
CREATE INDEX `attachment_jobId_idx` ON `attachment` (`jobId`);--> statement-breakpoint
CREATE INDEX `device_printedSerial_idx` ON `device` (`printedSerial`);--> statement-breakpoint
CREATE INDEX `event_startsAt_idx` ON `event` (`startsAt`);--> statement-breakpoint
CREATE INDEX `job_customerId_idx` ON `job` (`customerId`);--> statement-breakpoint
CREATE INDEX `job_status_idx` ON `job` (`status`);--> statement-breakpoint
CREATE INDEX `job_signToken_idx` ON `job` (`signToken`);--> statement-breakpoint
CREATE INDEX `job_device_deviceId_idx` ON `job_device` (`deviceId`);--> statement-breakpoint
CREATE INDEX `note_jobId_idx` ON `note` (`jobId`);--> statement-breakpoint
CREATE INDEX `secret_reveal_jobId_idx` ON `secret_reveal` (`jobId`);--> statement-breakpoint
CREATE INDEX `status_event_jobId_idx` ON `status_event` (`jobId`);