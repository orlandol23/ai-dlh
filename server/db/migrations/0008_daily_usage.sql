CREATE TABLE "daily_usage" (
	"day" date NOT NULL,
	"resource" varchar(20) NOT NULL,
	"used" integer NOT NULL,
	CONSTRAINT "daily_usage_day_resource_pk" PRIMARY KEY("day","resource")
);
