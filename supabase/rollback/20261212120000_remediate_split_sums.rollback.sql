-- [DB] rollback for 20261212120000_remediate_split_sums.sql
--
-- Restores the exact pre-image of the 49 split rows the remediation changed in the dev copy, and
-- nothing else. The pre-image below was read from the dev copy before the change, not reconstructed:
-- a largest-remainder allocation cannot be inverted, so the old values have to be carried.
--
-- RUN THIS BEFORE THE INVARIANT TRIGGER MIGRATION IS APPLIED, or after it has been rolled back.
-- Restoring these rows puts 16 expenses back into the state where their splits do not sum to their
-- amount, which the deferred trigger rejects at commit. That is the trigger working, not a fault in
-- this file.
--
-- Each row is restored only if its amount is still the value the remediation wrote, so a split that
-- somebody has edited since is left alone rather than silently overwritten with a stale number. The
-- file reports the rows it skipped.
--
-- On a database other than the dev copy these ids do not exist and the file changes nothing. The
-- capture query, for the record, is:
--
--   SELECT es.expense_id, es.user_id, es.amount
--   FROM public.expense_splits es
--   WHERE es.expense_id IN (
--     SELECT e.id FROM public.expenses e
--     LEFT JOIN public.expense_splits s ON s.expense_id = e.id
--     GROUP BY e.id, e.amount HAVING COALESCE(SUM(s.amount), 0) <> e.amount)
--   ORDER BY es.expense_id, es.user_id;

BEGIN;

CREATE TEMP TABLE rollback_preimage (
  expense_id uuid NOT NULL,
  user_id uuid NOT NULL,
  old_amount numeric(12,2) NOT NULL,
  new_amount numeric(12,2) NOT NULL,
  PRIMARY KEY (expense_id, user_id)
) ON COMMIT DROP;

INSERT INTO rollback_preimage (expense_id, user_id, old_amount, new_amount) VALUES
  ('02947667-1542-4d42-a7f8-e8d3094f88ae', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 63.33, 63.34),
  ('02947667-1542-4d42-a7f8-e8d3094f88ae', '5eea6051-834c-4e77-a596-5c08ef454873', 63.33, 63.33),
  ('02947667-1542-4d42-a7f8-e8d3094f88ae', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 63.33, 63.33),
  ('0e4d0c11-b68d-4ea2-b727-160e0285c7d5', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 133.33, 133.34),
  ('0e4d0c11-b68d-4ea2-b727-160e0285c7d5', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 133.33, 133.33),
  ('0e4d0c11-b68d-4ea2-b727-160e0285c7d5', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 133.33, 133.33),
  ('1371c788-2f35-4898-93c7-dfe6e6558f05', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 18.33, 18.34),
  ('1371c788-2f35-4898-93c7-dfe6e6558f05', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 18.33, 18.33),
  ('1371c788-2f35-4898-93c7-dfe6e6558f05', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 18.33, 18.33),
  ('1e1d0bf6-6082-48da-83fb-397b2f3ef269', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 460.33, 460.34),
  ('1e1d0bf6-6082-48da-83fb-397b2f3ef269', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 460.33, 460.33),
  ('1e1d0bf6-6082-48da-83fb-397b2f3ef269', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 460.33, 460.33),
  ('26246b9a-0c5b-4765-940d-1f5fe2344b81', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 66.67, 66.67),
  ('26246b9a-0c5b-4765-940d-1f5fe2344b81', '5eea6051-834c-4e77-a596-5c08ef454873', 66.67, 66.67),
  ('26246b9a-0c5b-4765-940d-1f5fe2344b81', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 66.67, 66.66),
  ('333a38d3-9127-432e-955b-37523b9133ab', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 92.67, 92.67),
  ('333a38d3-9127-432e-955b-37523b9133ab', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 92.67, 92.67),
  ('333a38d3-9127-432e-955b-37523b9133ab', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 92.67, 92.66),
  ('436e7491-ad50-413e-8faf-7a91f8dee4f0', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 93.33, 93.34),
  ('436e7491-ad50-413e-8faf-7a91f8dee4f0', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 93.33, 93.33),
  ('436e7491-ad50-413e-8faf-7a91f8dee4f0', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 93.33, 93.33),
  ('71f6b3e8-1da1-4fc7-bbe6-52cbe7c582a6', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 56.67, 56.67),
  ('71f6b3e8-1da1-4fc7-bbe6-52cbe7c582a6', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 56.67, 56.67),
  ('71f6b3e8-1da1-4fc7-bbe6-52cbe7c582a6', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 56.67, 56.66),
  ('7412e5c4-77c7-44a2-bfe4-ddffaf697de7', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 36.67, 36.67),
  ('7412e5c4-77c7-44a2-bfe4-ddffaf697de7', '5eea6051-834c-4e77-a596-5c08ef454873', 36.67, 36.67),
  ('7412e5c4-77c7-44a2-bfe4-ddffaf697de7', 'f756e605-0570-4cf5-9139-324b5c3400bd', 36.67, 36.66),
  ('aabe39d1-ced5-4f1b-a888-12844ee7321a', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 43.33, 43.34),
  ('aabe39d1-ced5-4f1b-a888-12844ee7321a', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 43.33, 43.33),
  ('aabe39d1-ced5-4f1b-a888-12844ee7321a', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 43.33, 43.33),
  ('b2368a06-abef-44d8-9071-03a04da31bc7', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 18.33, 18.34),
  ('b2368a06-abef-44d8-9071-03a04da31bc7', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 18.33, 18.33),
  ('b2368a06-abef-44d8-9071-03a04da31bc7', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 18.33, 18.33),
  ('bb074aa4-c269-4ae2-912d-7c281054ff9b', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 33.33, 33.34),
  ('bb074aa4-c269-4ae2-912d-7c281054ff9b', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 33.33, 33.33),
  ('bb074aa4-c269-4ae2-912d-7c281054ff9b', 'f756e605-0570-4cf5-9139-324b5c3400bd', 33.33, 33.33),
  ('d84a8a63-56ee-49f0-8a5b-e34308eb2eff', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 58.33, 58.34),
  ('d84a8a63-56ee-49f0-8a5b-e34308eb2eff', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 58.33, 58.33),
  ('d84a8a63-56ee-49f0-8a5b-e34308eb2eff', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 58.33, 58.33),
  ('d99af149-6e2e-412f-a137-740d77730ecd', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 21.67, 21.67),
  ('d99af149-6e2e-412f-a137-740d77730ecd', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 21.67, 21.67),
  ('d99af149-6e2e-412f-a137-740d77730ecd', 'f756e605-0570-4cf5-9139-324b5c3400bd', 21.67, 21.66),
  ('e2a62c1d-b504-4828-a829-8ca1e9317b5b', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 83.33, 83.34),
  ('e2a62c1d-b504-4828-a829-8ca1e9317b5b', '5eea6051-834c-4e77-a596-5c08ef454873', 83.33, 83.33),
  ('e2a62c1d-b504-4828-a829-8ca1e9317b5b', 'f756e605-0570-4cf5-9139-324b5c3400bd', 83.33, 83.33),
  ('ee378223-9ba7-4c37-b194-04671be701af', '233f2956-d554-45a5-8ea9-dcdf60d2fda7', 85.71, 85.72),
  ('ee378223-9ba7-4c37-b194-04671be701af', 'da1a37c6-313f-4080-a7ea-aa6c149ecd8a', 85.71, 85.71),
  ('ee378223-9ba7-4c37-b194-04671be701af', 'da483f58-490a-4b03-bda8-1a8a2bd2b264', 85.71, 85.71),
  ('ee378223-9ba7-4c37-b194-04671be701af', 'f756e605-0570-4cf5-9139-324b5c3400bd', 42.86, 42.86);

UPDATE public.expense_splits s
SET amount = p.old_amount
FROM rollback_preimage p
WHERE s.expense_id = p.expense_id
  AND s.user_id = p.user_id
  AND s.amount = p.new_amount;

DO $$
DECLARE
  v_restored bigint;
  v_skipped bigint;
BEGIN
  SELECT count(*) INTO v_restored
  FROM public.expense_splits s
  JOIN rollback_preimage p ON p.expense_id = s.expense_id AND p.user_id = s.user_id
  WHERE s.amount = p.old_amount;

  SELECT count(*) INTO v_skipped
  FROM rollback_preimage p
  WHERE NOT EXISTS (
    SELECT 1 FROM public.expense_splits s
    WHERE s.expense_id = p.expense_id AND s.user_id = p.user_id AND s.amount = p.old_amount);

  RAISE NOTICE 'rollback: % row(s) restored to their pre-remediation amount, % row(s) skipped', v_restored, v_skipped;

  IF v_skipped > 0 THEN
    RAISE WARNING 'rollback: % row(s) were not restored because their amount had changed since the remediation', v_skipped;
  END IF;
END $$;

DROP FUNCTION IF EXISTS public.remediate_split_sums();

COMMIT;
