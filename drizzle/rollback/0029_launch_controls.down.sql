-- Rollback for 0029_launch_controls. Run only after a snapshot, with checkout closed (refused otherwise). The old view
-- treats the six approvals alone as purchasable, so services that were approved but not activated become purchasable
-- again; with checkout closed nothing can be ordered, and the commerce-lock preflight refuses the next release until
-- that is resolved. The launch history and requests are lost.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM platform_settings WHERE key = 'commerce.checkout_enabled' AND value = 'true'::jsonb) THEN
    RAISE EXCEPTION 'close checkout before rolling back 0029_launch_controls';
  END IF;
END $$;
DROP TRIGGER IF EXISTS service_eligibility_deactivate ON service_eligibility;
DROP FUNCTION IF EXISTS sv_eligibility_deactivate();
CREATE OR REPLACE VIEW purchasable_services AS
SELECT s.id AS service_id, pv.id AS price_version_id
FROM services s
JOIN service_eligibility e ON e.service_id = s.id
JOIN LATERAL (
  SELECT v.id FROM service_price_versions v
  WHERE v.service_id = s.id AND v.effective_from <= now()
  ORDER BY v.effective_from DESC
  LIMIT 1
) pv ON true
WHERE s.visible
  AND s.archived_at IS NULL
  AND e.policy_reviewed_at IS NOT NULL
  AND e.supplier_verified_at IS NOT NULL
  AND e.fulfillment_verified_at IS NOT NULL
  AND e.payment_accepted_at IS NOT NULL
  AND e.legal_reviewed_at IS NOT NULL
  AND e.technical_ready_at IS NOT NULL;
ALTER TABLE "service_eligibility" DROP CONSTRAINT IF EXISTS "service_eligibility_activation_check";
ALTER TABLE "service_eligibility" DROP COLUMN IF EXISTS "activated_by";
ALTER TABLE "service_eligibility" DROP COLUMN IF EXISTS "activated_at";
DROP TABLE IF EXISTS "launch_requests";
DROP FUNCTION IF EXISTS sv_launch_request_change();
DROP TABLE IF EXISTS "launch_events";
DELETE FROM drizzle."__drizzle_migrations" WHERE id = (SELECT max(id) FROM drizzle."__drizzle_migrations");
