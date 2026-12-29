import test from "node:test";
import assert from "node:assert/strict";
import mongoose from "mongoose";
import jwt from "jsonwebtoken";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { getJwtSecret } from "../src/utils/jwtSecret.js";
import { generateAccessToken } from "../src/utils/jwtTokenGenerator.js";
import { authenticate } from "../src/middleware/auth.middleware.js";
import { createUser } from "../src/controllers/auth.controller.js";
import {
    createTicket,
    updateTicket,
    deleteTicket,
} from "../src/controllers/ticket.controller.js";
import { createTenancy } from "../src/controllers/tenancy.controller.js";
import { requireTenantOwner } from "../src/controllers/tenantSetting.controller.js";
import { canAccessTicket } from "../src/socket/index.js";
import { sendMessage } from "../src/controllers/chat.controller.js";
import { backfillOwnerMemberships } from "../scripts/backfillOwnerMemberships.js";

import { User } from "../src/models/user.model.js";
import { Tenancy } from "../src/models/tenancy.model.js";
import { Ticket } from "../src/models/ticket.model.js";
import { TicketMessage } from "../src/models/ticketMessage.model.js";
import { TenantDocument } from "../src/models/tenantDocument.model.js";
import { OrganizationMember } from "../src/models/OrganizationMember.model.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeRes() {
    const res = {
        statusCode: 200,
        body: null,
        status(code) {
            this.statusCode = code;
            return this;
        },
        json(payload) {
            this.body = payload;
            return this;
        },
    };
    return res;
}

function leanable(value) {
    return {
        select() {
            return this;
        },
        lean: async () => value,
    };
}

// ---------------------------------------------------------------------------
// 1. Signup crash fixed & role from req.body is ignored
// ---------------------------------------------------------------------------
test("1. createUser succeeds without role and ignores req.body.role", async (t) => {
    const origFindOne = User.findOne;
    const origCreate = User.create;
    t.after(() => {
        User.findOne = origFindOne;
        User.create = origCreate;
    });

    let captured = null;
    User.findOne = async () => null;
    User.create = async (doc) => {
        captured = doc;
        return { _id: new mongoose.Types.ObjectId(), ...doc, avatar: "" };
    };

    const req = {
        body: {
            username: "Alice",
            email: "alice@example.com",
            password: "strong-password-123",
            role: "admin",
        },
    };
    const res = makeRes();
    await createUser(req, res);

    assert.equal(res.statusCode, 201);
    assert.equal(captured.role, "customer");
});

// ---------------------------------------------------------------------------
// 2. Socket.IO join_ticket / typing access check
// ---------------------------------------------------------------------------
test("2. canAccessTicket allows creator or active tenant member, denies others", async (t) => {
    const origTicketFind = Ticket.findById;
    const origMemberFind = OrganizationMember.findOne;
    t.after(() => {
        Ticket.findById = origTicketFind;
        OrganizationMember.findOne = origMemberFind;
    });

    const tenantId = new mongoose.Types.ObjectId();
    const ticketId = new mongoose.Types.ObjectId();
    const creatorId = new mongoose.Types.ObjectId();
    const memberId = new mongoose.Types.ObjectId();
    const strangerId = new mongoose.Types.ObjectId();

    Ticket.findById = (id) =>
        leanable(
            String(id) === String(ticketId)
                ? { _id: ticketId, tenantId, createdBy: creatorId }
                : null
        );

    OrganizationMember.findOne = (query) =>
        leanable(
            String(query.tenantId) === String(tenantId) &&
                String(query.userId) === String(memberId) &&
                query.status === "active"
                ? { _id: new mongoose.Types.ObjectId() }
                : null
        );

    assert.equal(await canAccessTicket("not-an-id", creatorId), false);
    assert.equal(await canAccessTicket(ticketId, creatorId), true);
    assert.equal(await canAccessTicket(ticketId, memberId), true);
    assert.equal(await canAccessTicket(ticketId, strangerId), false);
});

// ---------------------------------------------------------------------------
// 3. Ticket creator cannot change status/priority or delete ticket
// ---------------------------------------------------------------------------
test("3a. updateTicket blocks ticket creator from changing status or priority", async (t) => {
    const origFind = Ticket.findById;
    const origMemberFind = OrganizationMember.findOne;
    t.after(() => {
        Ticket.findById = origFind;
        OrganizationMember.findOne = origMemberFind;
    });

    const ticketId = new mongoose.Types.ObjectId();
    const tenantId = new mongoose.Types.ObjectId();
    const creatorId = new mongoose.Types.ObjectId();

    Ticket.findById = () => leanable({ _id: ticketId, tenantId, createdBy: creatorId });
    OrganizationMember.findOne = () =>
        leanable({ role: "owner", status: "active" }); // even if creator owns tenant

    const req = {
        params: { ticketId: ticketId.toString() },
        user: { id: creatorId.toString() },
        body: { status: "resolved" },
    };
    const res = makeRes();
    await updateTicket(req, res);
    assert.equal(res.statusCode, 403);

    const res2 = makeRes();
    await updateTicket({ ...req, body: { priority: "urgent" } }, res2);
    assert.equal(res2.statusCode, 403);
});

test("3b. deleteTicket blocks ticket creator even if they own the tenant", async (t) => {
    const origFind = Ticket.findById;
    const origMemberFind = OrganizationMember.findOne;
    const origDelete = Ticket.findByIdAndDelete;
    t.after(() => {
        Ticket.findById = origFind;
        OrganizationMember.findOne = origMemberFind;
        Ticket.findByIdAndDelete = origDelete;
    });

    const ticketId = new mongoose.Types.ObjectId();
    const tenantId = new mongoose.Types.ObjectId();
    const creatorId = new mongoose.Types.ObjectId();

    let deleted = false;
    Ticket.findById = () => leanable({ _id: ticketId, tenantId, createdBy: creatorId });
    OrganizationMember.findOne = () => leanable({ role: "owner", status: "active" });
    Ticket.findByIdAndDelete = async () => {
        deleted = true;
    };

    const req = {
        params: { ticketId: ticketId.toString() },
        user: { id: creatorId.toString() },
    };
    const res = makeRes();
    await deleteTicket(req, res);

    assert.equal(res.statusCode, 403);
    assert.equal(deleted, false);
});

// ---------------------------------------------------------------------------
// 4. JWT_SECRET required (no fallback) & Authorization header not logged
// ---------------------------------------------------------------------------
test("4. getJwtSecret throws when missing; authenticate does not log Authorization header", (t) => {
    const origSecret = process.env.JWT_SECRET;
    const origLog = console.log;
    t.after(() => {
        if (origSecret === undefined) delete process.env.JWT_SECRET;
        else process.env.JWT_SECRET = origSecret;
        console.log = origLog;
    });

    delete process.env.JWT_SECRET;
    assert.throws(() => getJwtSecret(), /JWT_SECRET/);

    process.env.JWT_SECRET = "test-secret-xyz";
    const token = generateAccessToken({
        _id: new mongoose.Types.ObjectId(),
        tenantId: null,
        role: "customer",
    });

    const logged = [];
    console.log = (...args) => logged.push(args.join(" "));

    let nextCalled = false;
    authenticate(
        { headers: { authorization: `Bearer ${token}` } },
        makeRes(),
        () => {
            nextCalled = true;
        }
    );

    assert.equal(nextCalled, true);
    assert.equal(logged.some((l) => l.includes(token)), false);

    // Also verify fallback literal does not exist in source files
    const srcFiles = [
        "../src/middleware/auth.middleware.js",
        "../src/utils/jwtTokenGenerator.js",
        "../src/socket/index.js",
    ];
    for (const rel of srcFiles) {
        const content = fs.readFileSync(path.join(__dirname, rel), "utf8");
        assert.equal(content.includes("development-secret"), false, `${rel} still contains fallback secret`);
    }
});

// ---------------------------------------------------------------------------
// 5. requireTenantOwner runs before multer writes uploaded file
// ---------------------------------------------------------------------------
test("5. tenantSetting route places requireTenantOwner before uploadMiddleware and rejects non-owner", async (t) => {
    const routeSrc = fs.readFileSync(
        path.join(__dirname, "../src/routes/tenantSetting.route.js"),
        "utf8"
    );
    const ownerIdx = routeSrc.indexOf("requireTenantOwner");
    const multerIdx = routeSrc.indexOf('uploadMiddleware.single("file")');
    assert.ok(ownerIdx > -1 && multerIdx > -1 && ownerIdx < multerIdx);

    const origFindOne = Tenancy.findOne;
    t.after(() => {
        Tenancy.findOne = origFindOne;
    });

    Tenancy.findOne = () => leanable(null);

    let nextCalled = false;
    const req = {
        params: { tenantId: new mongoose.Types.ObjectId().toString() },
        user: { id: new mongoose.Types.ObjectId().toString() },
    };
    const res = makeRes();
    await requireTenantOwner(req, res, () => {
        nextCalled = true;
    });

    assert.equal(nextCalled, false);
    assert.equal(res.statusCode, 404);
});

// ---------------------------------------------------------------------------
// 6. createTicket validates tenantId and requires an active tenant
// ---------------------------------------------------------------------------
test("6. createTicket rejects invalid tenantId and inactive tenant", async (t) => {
    const origFindOne = Tenancy.findOne;
    const origCreate = Ticket.create;
    t.after(() => {
        Tenancy.findOne = origFindOne;
        Ticket.create = origCreate;
    });

    let created = false;
    Ticket.create = async () => {
        created = true;
        return {};
    };

    const userId = new mongoose.Types.ObjectId().toString();

    const resBad = makeRes();
    await createTicket(
        { body: { tenantId: "bad-id", title: "Help" }, user: { id: userId } },
        resBad
    );
    assert.equal(resBad.statusCode, 400);
    assert.equal(created, false);

    Tenancy.findOne = () => leanable(null);
    const resInactive = makeRes();
    await createTicket(
        {
            body: { tenantId: new mongoose.Types.ObjectId().toString(), title: "Help" },
            user: { id: userId },
        },
        resInactive
    );
    assert.equal(resInactive.statusCode, 404);
    assert.equal(created, false);
});

// ---------------------------------------------------------------------------
// 7. createTenancy creates active owner membership + idempotent backfill
// ---------------------------------------------------------------------------
test("7. createTenancy upserts active owner membership and backfill is idempotent", async (t) => {
    const origTenancyFindOne = Tenancy.findOne;
    const origTenancyCreate = Tenancy.create;
    const origTenancyFind = Tenancy.find;
    const origMemberUpdateOne = OrganizationMember.updateOne;
    t.after(() => {
        Tenancy.findOne = origTenancyFindOne;
        Tenancy.create = origTenancyCreate;
        Tenancy.find = origTenancyFind;
        OrganizationMember.updateOne = origMemberUpdateOne;
    });

    const userId = new mongoose.Types.ObjectId();
    const tenantId = new mongoose.Types.ObjectId();

    const upsertCalls = [];
    Tenancy.findOne = async () => null;
    Tenancy.create = async (doc) => ({ _id: tenantId, ...doc, createdAt: new Date() });
    OrganizationMember.updateOne = async (filter, update, opts) => {
        upsertCalls.push({ filter, update, opts });
        return { upsertedCount: 1 };
    };

    const res = makeRes();
    await createTenancy({ body: { name: "Acme", slug: "acme" }, user: { id: userId } }, res);
    assert.equal(res.statusCode, 201);
    assert.equal(upsertCalls.length, 1);
    assert.equal(upsertCalls[0].update.$setOnInsert.role, "owner");
    assert.equal(upsertCalls[0].update.$setOnInsert.status, "active");
    assert.equal(upsertCalls[0].opts.upsert, true);

    // Backfill run twice over same tenant is idempotent
    const seen = new Set();
    Tenancy.find = () => leanable([{ _id: tenantId, createdBy: userId, createdAt: new Date() }]);
    OrganizationMember.updateOne = async (filter) => {
        const key = `${filter.tenantId}:${filter.userId}`;
        if (seen.has(key)) return { upsertedCount: 0 };
        seen.add(key);
        return { upsertedCount: 1 };
    };

    const run1 = await backfillOwnerMemberships();
    const run2 = await backfillOwnerMemberships();
    assert.deepEqual(run1, { scanned: 1, created: 1, existing: 0, dryRun: false });
    assert.deepEqual(run2, { scanned: 1, created: 0, existing: 1, dryRun: false });
});

// ---------------------------------------------------------------------------
// 8. Ticket creator is always senderType "customer" even if tenant owner
// ---------------------------------------------------------------------------
test("8. sendMessage sets senderType to customer for creator even when they own the tenant", async (t) => {
    const origTicketFind = Ticket.findById;
    const origMemberFind = OrganizationMember.findOne;
    const origMsgCreate = TicketMessage.create;
    const origSettingsFind = TenantDocument.findOne;
    const origTenancyFindById = Tenancy.findById;
    t.after(() => {
        Ticket.findById = origTicketFind;
        OrganizationMember.findOne = origMemberFind;
        TicketMessage.create = origMsgCreate;
        TenantDocument.findOne = origSettingsFind;
        Tenancy.findById = origTenancyFindById;
    });

    const tenantId = new mongoose.Types.ObjectId();
    const ticketId = new mongoose.Types.ObjectId();
    const ownerCreatorId = new mongoose.Types.ObjectId();

    Ticket.findById = () => leanable({ _id: ticketId, tenantId, createdBy: ownerCreatorId });
    OrganizationMember.findOne = () => leanable({ role: "owner", status: "active" });
    TenantDocument.findOne = () => leanable(null);
    Tenancy.findById = () => leanable({ _id: tenantId, name: "Acme" });

    let savedSenderType = null;
    TicketMessage.create = async (doc) => {
        savedSenderType = doc.senderType;
        return { _id: new mongoose.Types.ObjectId(), ...doc };
    };

    const req = {
        params: { ticketId: ticketId.toString() },
        user: { id: ownerCreatorId.toString() },
        body: { content: "Help me with billing" },
        io: null,
    };
    const res = makeRes();
    await sendMessage(req, res);

    assert.equal(res.statusCode, 201);
    assert.equal(savedSenderType, "customer");
});
