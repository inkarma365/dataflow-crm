CREATE TABLE `shipment` (
	`id` text PRIMARY KEY,
	`jobId` text NOT NULL,
	`direction` text NOT NULL,
	`status` text NOT NULL,
	`environment` text NOT NULL,
	`pfShipmentId` integer,
	`serviceId` integer,
	`carrier` text,
	`serviceName` text,
	`pickupDate` text,
	`pickupRange` text,
	`sender` text NOT NULL,
	`recipient` text NOT NULL,
	`parcels` text NOT NULL,
	`insuranceCents` integer,
	`costCents` integer,
	`pricingMode` text NOT NULL,
	`customerPriceCents` integer DEFAULT 0 NOT NULL,
	`quoteSnapshot` text,
	`trackingNumbers` text DEFAULT '[]' NOT NULL,
	`printerRequired` integer DEFAULT false NOT NULL,
	`labelFiles` text DEFAULT '[]' NOT NULL,
	`labelAttempts` integer DEFAULT 0 NOT NULL,
	`labelNextAttemptAt` integer,
	`lastError` text,
	`saveStartedAt` integer,
	`buyStartedAt` integer,
	`customerNotifiedAt` integer,
	`customerLabelSentAt` integer,
	`labelPurgedAt` integer,
	`createdById` text NOT NULL,
	`createdAt` integer NOT NULL,
	`updatedAt` integer NOT NULL,
	`purchasedAt` integer,
	`deliveredAt` integer,
	CONSTRAINT `fk_shipment_jobId_job_id_fk` FOREIGN KEY (`jobId`) REFERENCES `job`(`id`)
);
--> statement-breakpoint
ALTER TABLE `customer` ADD `addressParts` text;--> statement-breakpoint
ALTER TABLE `job` ADD `quoteShippingCents` integer;--> statement-breakpoint
CREATE INDEX `shipment_jobId_idx` ON `shipment` (`jobId`);--> statement-breakpoint
CREATE INDEX `shipment_status_label_idx` ON `shipment` (`status`,`labelNextAttemptAt`);