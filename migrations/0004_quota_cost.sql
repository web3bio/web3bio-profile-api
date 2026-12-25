ALTER TABLE quota_requests ADD COLUMN cost INTEGER NOT NULL DEFAULT 1 CHECK (cost > 0);

DROP TRIGGER charge_request;

CREATE TRIGGER charge_request AFTER UPDATE OF billable ON quota_requests
WHEN OLD.billable IS NULL AND NEW.billable = 1 BEGIN
  UPDATE api_keys
  SET remaining = MAX(0, remaining - NEW.cost)
  WHERE key_hash = NEW.key_hash AND remaining > 0;
END;
