BEGIN TRANSACTION;
ALTER TABLE "WorkOrder" ADD COLUMN "latitude" REAL;
ALTER TABLE "WorkOrder" ADD COLUMN "longitude" REAL
    CONSTRAINT "WorkOrder_coordinates" CHECK (
        ("latitude" IS NULL AND "longitude" IS NULL)
        OR (typeof("latitude") IN ('integer', 'real') AND "latitude" BETWEEN -90 AND 90
            AND typeof("longitude") IN ('integer', 'real') AND "longitude" BETWEEN -180 AND 180)
    );
COMMIT;
