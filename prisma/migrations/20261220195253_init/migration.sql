-- CreateEnum
CREATE TYPE "version_status" AS ENUM ('generating', 'published', 'failed');

-- CreateEnum
CREATE TYPE "attempt_status" AS ENUM ('pending', 'submitted');

-- CreateEnum
CREATE TYPE "multi_policy" AS ENUM ('proportional', 'penalized');

-- CreateEnum
CREATE TYPE "category" AS ENUM ('check_in_out', 'guests_visitors', 'noise', 'parking', 'smoking', 'pets', 'deposits_damages', 'trash', 'amenities', 'emergencies');

-- CreateTable
CREATE TABLE "buildings" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "rules_url" TEXT NOT NULL,
    "active_version_id" INTEGER,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "buildings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ruleset_versions" (
    "id" SERIAL NOT NULL,
    "building_id" INTEGER NOT NULL,
    "content_hash" TEXT NOT NULL,
    "raw_markdown" TEXT NOT NULL,
    "section_hashes" JSONB NOT NULL,
    "status" "version_status" NOT NULL DEFAULT 'generating',
    "claimed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "published_at" TIMESTAMPTZ(6),
    "failure_reason" TEXT,

    CONSTRAINT "ruleset_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "questions" (
    "id" SERIAL NOT NULL,
    "origin_version_id" INTEGER NOT NULL,
    "section_key" TEXT NOT NULL,
    "section_hash" TEXT NOT NULL,
    "category" "category" NOT NULL,
    "text" TEXT NOT NULL,
    "options" TEXT[],
    "correct_indices" INTEGER[],
    "is_multi" BOOLEAN NOT NULL,
    "source_quote" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "version_questions" (
    "version_id" INTEGER NOT NULL,
    "question_id" INTEGER NOT NULL,

    CONSTRAINT "version_questions_pkey" PRIMARY KEY ("version_id","question_id")
);

-- CreateTable
CREATE TABLE "attempts" (
    "id" SERIAL NOT NULL,
    "token" TEXT NOT NULL,
    "guest_ref" TEXT NOT NULL,
    "building_id" INTEGER NOT NULL,
    "version_id" INTEGER NOT NULL,
    "attempt_number" INTEGER NOT NULL,
    "status" "attempt_status" NOT NULL DEFAULT 'pending',
    "threshold_used" DOUBLE PRECISION NOT NULL,
    "multi_policy_used" "multi_policy" NOT NULL,
    "final_score" DOUBLE PRECISION,
    "passed" BOOLEAN,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "submitted_at" TIMESTAMPTZ(6),

    CONSTRAINT "attempts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attempt_questions" (
    "attempt_id" INTEGER NOT NULL,
    "position" INTEGER NOT NULL,
    "question_id" INTEGER NOT NULL,
    "weight" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "attempt_questions_pkey" PRIMARY KEY ("attempt_id","position")
);

-- CreateTable
CREATE TABLE "answers" (
    "attempt_id" INTEGER NOT NULL,
    "question_id" INTEGER NOT NULL,
    "selected" INTEGER[],
    "score" DOUBLE PRECISION NOT NULL,

    CONSTRAINT "answers_pkey" PRIMARY KEY ("attempt_id","question_id")
);

-- CreateTable
CREATE TABLE "llm_calls" (
    "id" SERIAL NOT NULL,
    "version_id" INTEGER NOT NULL,
    "section_key" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "try_number" INTEGER NOT NULL,
    "latency_ms" INTEGER NOT NULL,
    "input_tokens" INTEGER,
    "output_tokens" INTEGER,
    "accepted_count" INTEGER NOT NULL DEFAULT 0,
    "rejected" JSONB NOT NULL DEFAULT '[]',
    "error" TEXT,
    "fallback_used" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_calls_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "buildings_active_version_id_key" ON "buildings"("active_version_id");

-- CreateIndex
CREATE UNIQUE INDEX "ruleset_versions_building_id_content_hash_key" ON "ruleset_versions"("building_id", "content_hash");

-- CreateIndex
CREATE INDEX "version_questions_question_id_idx" ON "version_questions"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_token_key" ON "attempts"("token");

-- CreateIndex
CREATE INDEX "attempts_building_id_idx" ON "attempts"("building_id");

-- CreateIndex
CREATE UNIQUE INDEX "attempts_guest_ref_building_id_attempt_number_key" ON "attempts"("guest_ref", "building_id", "attempt_number");

-- CreateIndex
CREATE INDEX "attempt_questions_question_id_idx" ON "attempt_questions"("question_id");

-- CreateIndex
CREATE UNIQUE INDEX "attempt_questions_attempt_id_question_id_key" ON "attempt_questions"("attempt_id", "question_id");

-- CreateIndex
CREATE INDEX "answers_question_id_idx" ON "answers"("question_id");

-- CreateIndex
CREATE INDEX "llm_calls_version_id_idx" ON "llm_calls"("version_id");

-- AddForeignKey
ALTER TABLE "buildings" ADD CONSTRAINT "buildings_active_version_id_fkey" FOREIGN KEY ("active_version_id") REFERENCES "ruleset_versions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ruleset_versions" ADD CONSTRAINT "ruleset_versions_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "questions" ADD CONSTRAINT "questions_origin_version_id_fkey" FOREIGN KEY ("origin_version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "version_questions" ADD CONSTRAINT "version_questions_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "version_questions" ADD CONSTRAINT "version_questions_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_building_id_fkey" FOREIGN KEY ("building_id") REFERENCES "buildings"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempts" ADD CONSTRAINT "attempts_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_questions" ADD CONSTRAINT "attempt_questions_attempt_id_fkey" FOREIGN KEY ("attempt_id") REFERENCES "attempts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attempt_questions" ADD CONSTRAINT "attempt_questions_question_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "answers" ADD CONSTRAINT "answers_attempt_id_question_id_fkey" FOREIGN KEY ("attempt_id", "question_id") REFERENCES "attempt_questions"("attempt_id", "question_id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "llm_calls" ADD CONSTRAINT "llm_calls_version_id_fkey" FOREIGN KEY ("version_id") REFERENCES "ruleset_versions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
