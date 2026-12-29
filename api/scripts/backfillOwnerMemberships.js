import "dotenv/config";
import mongoose from "mongoose";
import { fileURLToPath } from "url";
import { Tenancy } from "../src/models/tenancy.model.js";
import { OrganizationMember } from "../src/models/OrganizationMember.model.js";

/**
 * Safely and idempotently backfills active "owner" OrganizationMember records
 * for every non-deleted Tenancy that has a createdBy user.
 */
export async function backfillOwnerMemberships({ dryRun = false } = {}) {
    const tenants = await Tenancy.find({
        status: { $ne: "deleted" },
        createdBy: { $ne: null },
    })
        .select("_id createdBy createdAt")
        .lean();

    let created = 0;
    let existing = 0;

    for (const tenant of tenants) {
        if (dryRun) {
            const found = await OrganizationMember.findOne({
                tenantId: tenant._id,
                userId: tenant.createdBy,
            })
                .select("_id")
                .lean();
            if (found) existing += 1;
            else created += 1;
            continue;
        }

        const result = await OrganizationMember.updateOne(
            {
                tenantId: tenant._id,
                userId: tenant.createdBy,
            },
            {
                $setOnInsert: {
                    role: "owner",
                    status: "active",
                    joinedAt: tenant.createdAt || new Date(),
                },
            },
            { upsert: true }
        );

        if (result.upsertedCount > 0) created += 1;
        else existing += 1;
    }

    return { scanned: tenants.length, created, existing, dryRun };
}

async function main() {
    const dryRun = process.argv.includes("--dry-run");
    const mongoUri = process.env.MONGO_URI || process.env.MONGODB_URI;
    if (!mongoUri) {
        throw new Error("MONGO_URI (or MONGODB_URI) environment variable is required");
    }

    await mongoose.connect(mongoUri);
    try {
        const summary = await backfillOwnerMemberships({ dryRun });
        console.log(
            `[Backfill] scanned=${summary.scanned} created=${summary.created} existing=${summary.existing} dryRun=${summary.dryRun}`
        );
    } finally {
        await mongoose.disconnect();
    }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    main().catch((err) => {
        console.error("[Backfill] Failed:", err.message);
        process.exit(1);
    });
}
