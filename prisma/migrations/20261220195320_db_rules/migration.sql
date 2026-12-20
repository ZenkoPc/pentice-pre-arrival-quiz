-- Rules Postgres enforces on its own, so they hold even if application code has a bug.
-- Prisma's schema language cannot express CHECK constraints or triggers, so they live here.

-- CHECK constraints ---------------------------------------------------------
-- Prisma creates array columns as nullable, and cardinality(NULL) passes a CHECK,
-- so every array check also requires NOT NULL.

ALTER TABLE "questions"
  ADD CONSTRAINT "questions_four_options"
    CHECK ("options" IS NOT NULL AND cardinality("options") = 4),
  ADD CONSTRAINT "questions_correct_count"
    CHECK ("correct_indices" IS NOT NULL AND cardinality("correct_indices") BETWEEN 1 AND 3),
  ADD CONSTRAINT "questions_correct_range"
    CHECK ("correct_indices" <@ ARRAY[0, 1, 2, 3]),
  ADD CONSTRAINT "questions_multi_flag"
    CHECK ("is_multi" = (cardinality("correct_indices") > 1));

ALTER TABLE "attempts"
  ADD CONSTRAINT "attempts_threshold_range"
    CHECK ("threshold_used" > 0 AND "threshold_used" <= 1),
  ADD CONSTRAINT "attempts_final_score_range"
    CHECK ("final_score" BETWEEN 0 AND 4);

ALTER TABLE "attempt_questions"
  ADD CONSTRAINT "attempt_questions_weight_positive"
    CHECK ("weight" > 0);

ALTER TABLE "answers"
  ADD CONSTRAINT "answers_selected_range"
    CHECK ("selected" IS NOT NULL AND "selected" <@ ARRAY[0, 1, 2, 3]),
  ADD CONSTRAINT "answers_score_range"
    CHECK ("score" BETWEEN 0 AND 4);

-- Immutability triggers -----------------------------------------------------
-- Questions, the questions shown in an attempt (order and weights) and answers
-- are insert-only. TRUNCATE does not fire row triggers, so tests can still clean up.

CREATE FUNCTION "reject_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% on % is not allowed: these rows are immutable', TG_OP, TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "questions_immutable"
  BEFORE UPDATE OR DELETE ON "questions"
  FOR EACH ROW EXECUTE FUNCTION "reject_change"();

CREATE TRIGGER "attempt_questions_immutable"
  BEFORE UPDATE OR DELETE ON "attempt_questions"
  FOR EACH ROW EXECUTE FUNCTION "reject_change"();

CREATE TRIGGER "answers_immutable"
  BEFORE UPDATE OR DELETE ON "answers"
  FOR EACH ROW EXECUTE FUNCTION "reject_change"();

-- An attempt freezes in two steps:
-- - pending: what the guest was given (token, guest, building, version, number,
--   threshold, policy) never changes; only the submit fields can be set.
-- - submitted: nothing changes any more, and the row cannot be deleted.
CREATE FUNCTION "guard_attempt_change"() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF OLD."status" = 'submitted' THEN
    RAISE EXCEPTION 'attempt % is submitted and cannot change', OLD."id";
  END IF;

  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;

  IF (NEW."token", NEW."guest_ref", NEW."building_id", NEW."version_id", NEW."attempt_number",
      NEW."threshold_used", NEW."multi_policy_used", NEW."created_at")
     IS DISTINCT FROM
     (OLD."token", OLD."guest_ref", OLD."building_id", OLD."version_id", OLD."attempt_number",
      OLD."threshold_used", OLD."multi_policy_used", OLD."created_at") THEN
    RAISE EXCEPTION 'attempt % keeps the quiz it was given; only the submit fields can change', OLD."id";
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER "attempts_guard"
  BEFORE UPDATE OR DELETE ON "attempts"
  FOR EACH ROW EXECUTE FUNCTION "guard_attempt_change"();
