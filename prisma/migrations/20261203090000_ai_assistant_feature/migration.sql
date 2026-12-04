-- Plan feature "aiAssistant" (assistant ນ້ອງ PLC): switched on once for the paid plans
-- (Starter, Business, Enterprise), so trials of those plans get it too. FREE stays without it.
-- Runs once: later edits by the Super Admin in /platform/plans are kept.
UPDATE "Plan"
SET "features" = array_append(COALESCE("features", ARRAY[]::TEXT[]), 'aiAssistant'),
    "updatedAt" = CURRENT_TIMESTAMP
WHERE "code" IN ('STARTER', 'BUSINESS', 'ENTERPRISE')
  AND NOT ('aiAssistant' = ANY(COALESCE("features", ARRAY[]::TEXT[])));
