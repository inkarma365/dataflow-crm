CREATE TABLE `todo_order` (
	`userId` text NOT NULL,
	`kind` text NOT NULL,
	`refId` text NOT NULL,
	`position` integer NOT NULL,
	CONSTRAINT `todo_order_pk` PRIMARY KEY(`userId`, `kind`, `refId`)
);
