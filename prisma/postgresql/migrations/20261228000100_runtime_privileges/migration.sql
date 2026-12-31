BEGIN;
SET LOCAL search_path TO "workforce";

-- The schema is dedicated to this installation. Keep future objects private
-- until their migration explicitly grants the operations the application uses.
REVOKE ALL ON SCHEMA workforce FROM PUBLIC, workforce_app;
GRANT USAGE ON SCHEMA workforce TO workforce_app;
REVOKE ALL ON ALL TABLES IN SCHEMA workforce FROM PUBLIC, workforce_app;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA workforce FROM PUBLIC, workforce_app;

-- The responses CHECK constraint invokes this function as the writer.
GRANT EXECUTE ON FUNCTION workforce.responses_fit(jsonb) TO workforce_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
    "LoginThrottle", "WorkOrderTemplate", "WorkOrder" TO workforce_app;

GRANT SELECT, INSERT, UPDATE ON
    "User", "WorkOrderSequence", "WorkOrderReview", "WorkOrderAssignmentRequest" TO workforce_app;

GRANT SELECT, INSERT ON
    "WorkOrderTemplateVersion", "WorkOrderHistory" TO workforce_app;

GRANT SELECT, INSERT, DELETE ON "WorkOrderEvidence" TO workforce_app;
GRANT SELECT, DELETE ON "WorkOrderCurrentEvidence" TO workforce_app;

-- Only the owning triggers maintain assignment periods and submission snapshots.
GRANT SELECT ON
    "WorkOrderAssignment", "WorkOrderSubmission", "WorkOrderSubmissionEvidence" TO workforce_app;

-- No application access to template_name_reservation or _prisma_migrations.
COMMIT;
