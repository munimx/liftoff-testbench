-- Initial testbench schema.
-- Applied by `prisma migrate deploy`, which Liftoff runs as a PRE_DEPLOY job when
-- the service sets a preDeployCommand. If these tables exist at boot, the
-- migration path ran; if they do not, the app reports MIGRATIONS as failing
-- instead of crash-looping.

CREATE TABLE "notes" (
    "id" SERIAL NOT NULL,
    "body" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'web',
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notes_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "boot_logs" (
    "id" SERIAL NOT NULL,
    "service" TEXT NOT NULL,
    "commit_sha" TEXT,
    "image_digest" TEXT,
    "region" TEXT,
    "project" TEXT,
    "environment" TEXT,
    "booted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "boot_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "worker_heartbeats" (
    "id" SERIAL NOT NULL,
    "iteration" INTEGER NOT NULL,
    "note" TEXT,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "worker_heartbeats_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "boot_logs_booted_at_idx" ON "boot_logs"("booted_at");
CREATE INDEX "worker_heartbeats_at_idx" ON "worker_heartbeats"("at");
